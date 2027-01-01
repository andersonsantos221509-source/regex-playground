// Destaque das correspondências e utilidades de busca.

export const MAX_MATCHES = 500;

export function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// Separa "/abc/gi" em padrão e flags. Retorna null se não for um literal.
export function parseLiteral(input) {
  const s = String(input).trim();
  if (s.length < 2 || s[0] !== "/") return null;
  let inClass = false;
  for (let i = 1; i < s.length; i++) {
    const c = s[i];
    if (c === "\\") { i++; continue; }
    if (c === "[") inClass = true;
    else if (c === "]") inClass = false;
    else if (c === "/" && !inClass) {
      const flags = s.slice(i + 1);
      if (/^[dgimsuvy]*$/.test(flags)) return { pattern: s.slice(1, i), flags };
      return null;
    }
  }
  return null;
}

function advanceIndex(str, index, unicode) {
  if (unicode && index + 1 < str.length) {
    const c = str.charCodeAt(index);
    if (c >= 0xd800 && c <= 0xdbff) {
      const d = str.charCodeAt(index + 1);
      if (d >= 0xdc00 && d <= 0xdfff) return index + 2;
    }
  }
  return index + 1;
}

// Executa a regex. Lança erro se a regex for inválida.
// Retorna { matches, truncated, timedOut }.
export function findMatches(pattern, flags, text, limit = MAX_MATCHES) {
  const re = new RegExp(pattern, flags);
  const matches = [];
  const global = re.global || re.sticky;
  const unicode = re.unicode || re.unicodeSets;
  const start = performance.now();
  let truncated = false;
  let timedOut = false;
  let guard = 0;

  const push = (m) => {
    const groups = [];
    for (let i = 1; i < m.length; i++) groups.push(m[i]);
    matches.push({
      index: m.index,
      text: m[0],
      end: m.index + m[0].length,
      groups,
      named: m.groups ? { ...m.groups } : null,
    });
  };

  if (!global) {
    const m = re.exec(text);
    if (m) push(m);
    return { matches, truncated, timedOut };
  }

  re.lastIndex = 0;
  while (guard++ < 200000) {
    const m = re.exec(text);
    if (!m) break;
    if (matches.length >= limit) { truncated = true; break; }
    push(m);
    if (m[0].length === 0) {
      re.lastIndex = advanceIndex(text, re.lastIndex, unicode);
      if (re.lastIndex > text.length) break;
    }
    if (guard % 200 === 0 && performance.now() - start > 1500) { timedOut = true; break; }
  }
  return { matches, truncated, timedOut };
}

// Gera o HTML do resultado destacado, alternando 3 cores.
export function renderHighlight(text, matches) {
  let html = "";
  let pos = 0;
  matches.forEach((m, i) => {
    const cls = "m" + (i % 3);
    if (m.index > pos) html += escapeHtml(text.slice(pos, m.index));
    if (m.text.length === 0) {
      html += '<span class="zm ' + cls + '" title="Correspondência vazia" aria-label="correspondência vazia">▏</span>';
      pos = Math.max(pos, m.index);
    } else {
      if (m.index < pos) return; // segurança contra sobreposição
      html += '<mark class="' + cls + '" data-match="' + i + '">' + escapeHtml(m.text) + "</mark>";
      pos = m.end;
    }
  });
  html += escapeHtml(text.slice(pos));
  return html;
}
