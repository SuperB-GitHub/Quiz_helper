(() => {
  console.log("[RefLookup] content.js loaded");

  const STORAGE_KEY = "ref_lookup_qa_v1";
  const extApi = typeof browser !== "undefined" ? browser : chrome;
  const parser = window.RefLookupParser || {};

  let qaList = [];
  let hoverReadEnabled = false;
  let pinned = false;
  let stealthHidden = false;
  let hideTimer = null;
  let lastHoveredEl = null;

  const host = document.createElement("div");
  host.id = "ref-box-host";
  host.style.cssText =
    "position:fixed;right:12px;bottom:12px;z-index:2147483647;font-family:system-ui,-apple-system,sans-serif;";

  const shadow = host.attachShadow({ mode: "closed" });

  const styleLink = document.createElement("link");
  styleLink.rel = "stylesheet";
  styleLink.href = extApi.runtime.getURL("styles.css");

  const trigger = document.createElement("div");
  trigger.className = "ref-trigger";
  trigger.textContent = "·";
  trigger.title = "Наведите для открытия, тяните ЛКМ для переноса";

  const panel = document.createElement("div");
  panel.className = "ref-panel";
  panel.innerHTML = `
    <div class="ref-header">
      <span class="ref-counter">Вопросов: <strong id="count-badge">0</strong></span>
      <div class="ref-toolbar">
        <button type="button" class="ref-btn" id="pin-btn" title="Закрепить окно">Закреп</button>
        <button type="button" class="ref-btn" id="hover-btn" title="Чтение текста при наведении">Навед.</button>
        <button type="button" class="ref-btn ref-btn--danger" id="delete-history-btn" title="Удалить сохранённую базу">Сброс</button>
      </div>
    </div>
    <div class="ref-body">
      <input type="file" id="file-input" accept=".txt,.docx" multiple />
      <div class="ref-search-wrap">
        <input type="text" class="ref-input" id="search-input" placeholder="Текст вопроса или слова..." />
        <button type="button" class="ref-btn ref-btn--icon" id="clear-btn" title="Очистить строку">✕</button>
      </div>
      <div class="ref-results" id="results"></div>
    </div>
  `;

  shadow.appendChild(styleLink);
  shadow.appendChild(trigger);
  shadow.appendChild(panel);

  function mount() {
    if (!document.getElementById("ref-box-host") && document.documentElement) {
      document.documentElement.appendChild(host);
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", mount, { once: true });
  } else {
    mount();
  }

  const fileInput = panel.querySelector("#file-input");
  const searchInput = panel.querySelector("#search-input");
  const clearBtn = panel.querySelector("#clear-btn");
  const resultsEl = panel.querySelector("#results");
  const badge = panel.querySelector("#count-badge");
  const pinBtn = panel.querySelector("#pin-btn");
  const deleteHistoryBtn = panel.querySelector("#delete-history-btn");
  const hoverBtn = panel.querySelector("#hover-btn");
  const dragHeader = panel.querySelector(".ref-header");

  function normalizeQuestion(q) {
    return String(q || "")
      .toLowerCase()
      .replace(/\s+/g, " ")
      .trim();
  }

  function mergeQaLists(existingList, newItems) {
    const seen = new Set(existingList.map((item) => normalizeQuestion(item.q)));
    const merged = [...existingList];
    let addedCount = 0;

    for (const item of newItems) {
      const key = normalizeQuestion(item.q);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      merged.push(item);
      addedCount += 1;
    }

    return { merged, addedCount };
  }

  function setQaList(list) {
    qaList = Array.isArray(list) ? list : [];
    badge.textContent = String(qaList.length);
    if (qaList.length === 0) {
      resultsEl.innerHTML = "";
      fileInput.value = "";
    } else if (searchInput.value.trim()) {
      runSearch(searchInput.value);
    }
  }

  function saveQaList(list) {
    try {
      if (extApi?.storage?.local) {
        extApi.storage.local.set({ [STORAGE_KEY]: list });
      }
    } catch (_) {}
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
    } catch (_) {}
  }

  function deleteHistory() {
    setQaList([]);
    try {
      if (extApi?.storage?.local) {
        extApi.storage.local.set({ [STORAGE_KEY]: [] });
      }
    } catch (_) {}
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch (_) {}
  }

  function loadSavedQaList() {
    let loadedFromStorage = false;
    try {
      if (extApi?.storage?.local) {
        const res = extApi.storage.local.get([STORAGE_KEY]);
        if (res && typeof res.then === "function") {
          res.then((data) => {
            if (Array.isArray(data?.[STORAGE_KEY])) {
              setQaList(data[STORAGE_KEY]);
            }
          }).catch(() => {});
          return;
        }
        extApi.storage.local.get([STORAGE_KEY], (data) => {
          if (Array.isArray(data?.[STORAGE_KEY])) {
            loadedFromStorage = true;
            setQaList(data[STORAGE_KEY]);
          }
        });
      }
    } catch (_) {}

    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw && !loadedFromStorage) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          setQaList(parsed);
        }
      }
    } catch (_) {}
  }

  if (extApi?.storage?.onChanged) {
    extApi.storage.onChanged.addListener((changes, areaName) => {
      if (areaName === "local" && changes[STORAGE_KEY]) {
        const nextList = Array.isArray(changes[STORAGE_KEY].newValue)
          ? changes[STORAGE_KEY].newValue
          : [];
        try {
          if (nextList.length === 0) {
            localStorage.removeItem(STORAGE_KEY);
          } else {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(nextList));
          }
        } catch (_) {}
        setQaList(nextList);
      }
    });
  }

  loadSavedQaList();

  function toggleStealth(forceState) {
    stealthHidden = typeof forceState === "boolean" ? forceState : !stealthHidden;
    if (stealthHidden) {
      clearTimeout(hideTimer);
      pinned = false;
      pinBtn.classList.remove("active");
      host.classList.remove("open");
      host.classList.add("stealth-hidden");
    } else {
      host.classList.remove("stealth-hidden");
    }
  }

  function openPanel() {
    if (stealthHidden) return;
    clearTimeout(hideTimer);
    host.classList.add("open");
  }

  function scheduleHide() {
    if (pinned || stealthHidden || isDragging) return;
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => {
      host.classList.remove("open");
    }, 220);
  }

  let isDragging = false;
  let dragMoved = false;
  let startX = 0;
  let startY = 0;
  let offsetX = 0;
  let offsetY = 0;

  function beginDrag(e) {
    if (e.button !== 0) return;
    if (e.target && e.target.tagName === "BUTTON") return;
    const rect = host.getBoundingClientRect();
    startX = e.clientX;
    startY = e.clientY;
    offsetX = e.clientX - rect.left;
    offsetY = e.clientY - rect.top;
    isDragging = true;
    dragMoved = false;
    clearTimeout(hideTimer);
  }

  trigger.addEventListener("mousedown", beginDrag);
  dragHeader.addEventListener("mousedown", beginDrag);

  window.addEventListener("mousemove", (e) => {
    if (!isDragging) return;
    if (Math.abs(e.clientX - startX) > 3 || Math.abs(e.clientY - startY) > 3) {
      dragMoved = true;
    }
    if (!dragMoved) return;

    const maxX = Math.max(0, window.innerWidth - host.offsetWidth);
    const maxY = Math.max(0, window.innerHeight - host.offsetHeight);
    const nextLeft = Math.min(maxX, Math.max(0, e.clientX - offsetX));
    const nextTop = Math.min(maxY, Math.max(0, e.clientY - offsetY));

    host.style.left = `${nextLeft}px`;
    host.style.top = `${nextTop}px`;
    host.style.right = "auto";
    host.style.bottom = "auto";
  });

  window.addEventListener("mouseup", () => {
    if (!isDragging) return;
    isDragging = false;
    if (!pinned && !host.matches(":hover")) {
      scheduleHide();
    }
  });

  trigger.addEventListener("mouseenter", () => {
    if (!dragMoved) openPanel();
  });
  host.addEventListener("mouseenter", openPanel);
  host.addEventListener("mouseleave", scheduleHide);

  panel.addEventListener("dblclick", (e) => {
    if (e.button !== 0) return;
    if (e.target && (e.target.tagName === "INPUT" || e.target.tagName === "BUTTON")) return;
    e.stopPropagation();
    toggleStealth(true);
  });

  document.addEventListener(
    "dblclick",
    (e) => {
      if (e.button !== 0) return;
      toggleStealth();
    },
    true
  );

  function handleHotKey(e) {
    if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === "KeyH") {
      e.preventDefault();
      e.stopPropagation();
      toggleStealth();
    }
  }

  window.addEventListener("keydown", handleHotKey, true);
  document.addEventListener("keydown", handleHotKey, true);
  shadow.addEventListener("keydown", handleHotKey, true);

  pinBtn.addEventListener("click", () => {
    pinned = !pinned;
    pinBtn.classList.toggle("active", pinned);
  });

  deleteHistoryBtn.addEventListener("click", () => {
    deleteHistory();
  });

  hoverBtn.addEventListener("click", () => {
    hoverReadEnabled = !hoverReadEnabled;
    hoverBtn.classList.toggle("active", hoverReadEnabled);
  });

  clearBtn.addEventListener("click", () => {
    searchInput.value = "";
    lastHoveredEl = null;
    resultsEl.innerHTML = "";
    searchInput.focus();
  });

  document.addEventListener(
    "mousemove",
    (e) => {
      if (!hoverReadEnabled || pinned || stealthHidden || isDragging) return;
      const target = e.target;
      if (!target || target === host || host.contains(target) || target === lastHoveredEl) return;

      const candidate = target.closest("p, li, div, label, h1, h2, h3, h4, td, th") || target;
      if (candidate === lastHoveredEl) return;
      lastHoveredEl = candidate;

      const text = (candidate.innerText || "").replace(/\s+/g, " ").trim();
      if (text.length >= 12 && text.length <= 600) {
        searchInput.value = text;
        runSearch(text);
      }
    },
    { passive: true }
  );

  function runSearch(queryText) {
    const qTokens = parser.tokenize ? parser.tokenize(queryText) : [];
    if (!qTokens.length || !qaList.length) {
      resultsEl.innerHTML = "";
      return;
    }

    const scored = qaList
      .map((item) => {
        const qLower = item.q.toLowerCase();
        const aLower = item.a.toLowerCase();
        let score = 0;
        for (const t of qTokens) {
          if (qLower.includes(t)) score += 2;
          else if (aLower.includes(t)) score += 1;
        }
        return { ...item, score };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 4);

    resultsEl.innerHTML = scored
      .map(
        (item) => `
        <div class="ref-item">
          <div class="ref-q">${escapeHtml(item.q)}</div>
          <div class="ref-a">${escapeHtml(item.a)}</div>
        </div>`
      )
      .join("");
  }

  function escapeHtml(s) {
    return s.replace(/[&<>"']/g, (c) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    }[c]));
  }

  fileInput.addEventListener("change", async (e) => {
    const files = Array.from(e.target.files || []);
    if (!files.length || !parser.parseQaFile) return;

    let current = [...qaList];
    let totalAdded = 0;

    for (const file of files) {
      try {
        const parsed = await parser.parseQaFile(file);
        const { merged, addedCount } = mergeQaLists(current, parsed);
        current = merged;
        totalAdded += addedCount;
      } catch (err) {
        console.error("[RefLookup] Ошибка чтения файла:", file.name, err);
      }
    }

    setQaList(current);
    saveQaList(current);
    fileInput.value = "";
    console.log(`[RefLookup] Добавлено новых вопросов: ${totalAdded}, всего в базе: ${current.length}`);
  });

  searchInput.addEventListener("input", (e) => runSearch(e.target.value));
})();