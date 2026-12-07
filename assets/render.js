// DOM helpers. Everything coming from the API or the model is inserted as text,
// never as HTML, so a hostile headline or answer cannot inject markup.

export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === "class") node.className = value;
    else if (key === "text") node.textContent = value;
    else node.setAttribute(key, value === true ? "" : value);
  }
  for (const child of children) if (child !== null && child !== undefined) node.append(child);
  return node;
}

export function safeUrl(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.href : null;
  } catch {
    return null;
  }
}

export function sourceLink(source) {
  const href = safeUrl(source.url);
  if (!href) return null;
  return el("a", { href, target: "_blank", rel: "noopener noreferrer", text: source.title || new URL(href).hostname });
}

// Minimal Markdown for analyst answers: headings, bullet and numbered lists,
// paragraphs and **bold**. Built from DOM nodes, not innerHTML.
export function renderMarkdown(text) {
  const root = document.createDocumentFragment();
  let list = null;

  const inline = (line) => {
    const p = document.createDocumentFragment();
    line.split(/(\*\*[^*]+\*\*)/g).forEach((part) => {
      if (/^\*\*[^*]+\*\*$/.test(part)) p.append(el("strong", { text: part.slice(2, -2) }));
      else if (part) p.append(part.replace(/\*/g, ""));
    });
    return p;
  };

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const bullet = /^[-*•]\s+(.*)$/.exec(line);
    const numbered = /^\d+[.)]\s+(.*)$/.exec(line);
    if (bullet || numbered) {
      const tag = bullet ? "ul" : "ol";
      if (!list || list.tagName.toLowerCase() !== tag) {
        list = el(tag);
        root.append(list);
      }
      list.append(el("li", {}, inline((bullet ?? numbered)[1])));
      continue;
    }
    list = null;
    if (!line) continue;
    const heading = /^#{1,6}\s+(.*)$/.exec(line);
    root.append(heading ? el("h3", {}, inline(heading[1])) : el("p", {}, inline(line)));
  }
  return root;
}
