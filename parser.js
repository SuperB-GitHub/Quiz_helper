(() => {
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

  async function parseQaFile(file) {
    let text = "";
    if (file.name.toLowerCase().endsWith(".docx")) {
      const buf = await file.arrayBuffer();
      text = await extractDocxText(buf);
    } else {
      text = await file.text();
    }
    return parseQA(text);
  }

  window.RefLookupParser = {
    extractDocxText,
    parseQA,
    tokenize,
    parseQaFile
  };
})();