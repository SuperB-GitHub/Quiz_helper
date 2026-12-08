(() => {
  console.log("[RefLookup] content.js loaded");

  const STORAGE_KEY = "ref_lookup_qa_v1";
  const extApi = typeof browser !== "undefined" ? browser : chrome;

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
      <span>Ref (<span id="count-badge">0</span>)</span>
      <div class="ref-row">
        <button type="button" class="ref-btn" id="pin-btn">Pin</button>
        <button type="button" class="ref-btn" id="delete-history-btn" title="Удалить историю">Удалить историю</button>
        <button type="button" class="ref-btn" id="hover-btn">Hover read</button>
      </div>
    </div>
    <div class="ref-body">
      <input type="file" id="file-input" accept=".txt,.docx" />
      <div class="ref-search-wrap">
        <input type="text" class="ref-input" id="search-input" placeholder="Текст вопроса или слова..." />
        <button type="button" class="ref-btn" id="clear-btn" title="Очистить">✕</button>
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

  function parseQA(rawText) {
    const normalized = rawText.replace(/\r\n/g, "\n");
    const blocks = normalized.split(/(?=Вопрос\s*№?\s*\d*\s*:)/i);
    const parsed = [];

    for (const block of blocks) {
      const qMatch = block.match(/Вопрос[^:]*:\s*([\s\S]*?)(?=\n\s*Ответ\s*:|$)/i);
      const aMatch = block.match(/Ответ\s*:\s*([\s\S]*?)$/i);
      if (qMatch && aMatch) {
        parsed.push({
          q: qMatch[1].trim(),
          a: aMatch[1].trim()
        });
      }
    }
    return parsed;
  }

  function tokenize(str) {
    return str.toLowerCase().match(/[а-яёa-z0-9]{2,}/gi) || [];
  }

  function runSearch(queryText) {
    const qTokens = tokenize(queryText);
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

  async function extractDocxText(arrayBuffer) {
    const bytes = new Uint8Array(arrayBuffer);
    const view = new DataView(arrayBuffer);
    let offset = 0;

    while (offset + 30 <= bytes.length) {
      if (view.getUint32(offset, true) !== 0x04034b50) break;

      const method = view.getUint16(offset + 8, true);
      const compSize = view.getUint32(offset + 18, true);
      const nameLen = view.getUint16(offset + 26, true);
      const extraLen = view.getUint16(offset + 28, true);

      const nameStart = offset + 30;
      const name = new TextDecoder().decode(bytes.slice(nameStart, nameStart + nameLen));
      const dataStart = nameStart + nameLen + extraLen;
      const dataEnd = dataStart + compSize;

      if (name === "word/document.xml") {
        const rawData = bytes.slice(dataStart, dataEnd);
        let xmlText = "";

        if (method === 0) {
          xmlText = new TextDecoder().decode(rawData);
        } else if (method === 8) {
          const ds = new DecompressionStream("deflate-raw");
          const writer = ds.writable.getWriter();
          writer.write(rawData);
          writer.close();
          xmlText = await new Response(ds.readable).text();
        }

        const doc = new DOMParser().parseFromString(xmlText, "application/xml");
        const paragraphs = Array.from(doc.getElementsByTagNameNS("*", "p"));
        return paragraphs
          .map((p) =>
            Array.from(p.getElementsByTagNameNS("*", "t"))
              .map((t) => t.textContent || "")
              .join("")
          )
          .filter(Boolean)
          .join("\n");
      }

      offset = dataEnd;
    }

    throw new Error("word/document.xml не найден в .docx");
  }

  fileInput.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    let text = "";
    if (file.name.toLowerCase().endsWith(".docx")) {
      const buf = await file.arrayBuffer();
      text = await extractDocxText(buf);
    } else {
      text = await file.text();
    }

    const parsed = parseQA(text);
    setQaList(parsed);
    saveQaList(parsed);
  });

  searchInput.addEventListener("input", (e) => runSearch(e.target.value));
})();