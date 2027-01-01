import { examples } from "./examples.js";
import { escapeHtml, parseLiteral, findMatches, renderHighlight, MAX_MATCHES } from "./highlight.js";
import { explain, summarize } from "./explainer.js";

const $ = (id) => document.getElementById(id);
const regexEl = $("regex");
const textEl = $("text");
const resultEl = $("result");
const countEl = $("match-count");
const listEl = $("match-list");
const noticeEl = $("result-notice");
const statusEl = $("regex-status");
const errorBox = $("regex-error");
const errorMsg = $("regex-error-msg");
const errorDetail = $("regex-error-detail");
const flagsPreview = $("flags-preview");
const explainList = $("explain-list");
const explainSummary = $("explain-summary");
const examplesEl = $("examples");
const toastEl = $("toast");
const undoBtn = $("undo-clear");
const themeBtn = $("theme-toggle");
const chips = Array.from(document.querySelectorAll(".chip[data-flag]"));

const FLAG_ORDER = ["d", "g", "i", "m", "s", "u", "v", "y"];
let flags = new Set();
let lastCleared = null;
let toastTimer = null;

const FLAG_HELP = {
  g: "g — Global: encontra todas as correspondências, não só a primeira.",
  i: "i — Ignorar maiúsculas e minúsculas.",
  m: "m — Multilinha: ^ e $ correspondem ao início e ao fim de cada linha.",
  s: "s — O ponto (.) também corresponde a quebras de linha.",
  u: "u — Unicode: trata o padrão como pontos de código Unicode.",
  y: "y — Fixa (sticky): corresponde apenas a partir da posição lastIndex.",
};

function flagsString() {
  return FLAG_ORDER.filter((f) => flags.has(f)).join("");
}

function setFlags(str) {
  flags = new Set(String(str || "").split("").filter((f) => FLAG_ORDER.includes(f)));
  renderChips();
}

function renderChips() {
  chips.forEach((chip) => {
    const on = flags.has(chip.dataset.flag);
    chip.setAttribute("aria-pressed", on ? "true" : "false");
    chip.querySelector(".chip-check").textContent = on ? "✓" : "";
  });
  flagsPreview.textContent = flagsString();
}

function toast(msg) {
  toastEl.textContent = msg;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastEl.textContent = ""; }, 2000);
}

async function copyText(str, okMsg) {
  try {
    await navigator.clipboard.writeText(str);
    toast(okMsg);
  } catch (e) {
    const ta = document.createElement("textarea");
    ta.value = str;
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand("copy"); toast(okMsg); } catch (e2) { toast("Não foi possível copiar"); }
    ta.remove();
  }
}

function friendlyError(err) {
  const m = String(err && err.message || err);
  if (/Unterminated group|missing \)/i.test(m)) return "Grupo não fechado: falta um \")\".";
  if (/Unterminated character class|missing \]/i.test(m)) return "Classe de caracteres não fechada: falta um \"]\".";
  if (/Nothing to repeat/i.test(m)) return "Há um quantificador (*, +, ?, {n}) sem nada antes dele para repetir.";
  if (/Invalid group/i.test(m)) return "Grupo inválido: verifique a sintaxe depois de \"(?\".";
  if (/Invalid escape|Invalid Unicode escape/i.test(m)) return "Escape inválido na expressão.";
  if (/Invalid regular expression flags|Invalid flags/i.test(m)) return "Flags inválidas ou repetidas.";
  if (/Lone quantifier brackets/i.test(m)) return "Chaves \"{\" soltas; escape com \"\\{\" se quiser o caractere literal.";
  if (/numbers out of order in \{\}|out of order/i.test(m)) return "Intervalo inválido em {n,m}: o mínimo é maior que o máximo.";
  if (/Invalid capture group name|Invalid named capture/i.test(m)) return "Nome de grupo inválido em (?<nome>...).";
  if (/Duplicate capture group name/i.test(m)) return "Nome de grupo repetido.";
  return "Expressão inválida. Revise a sintaxe.";
}

function stateMessage(msg) {
  resultEl.innerHTML = '<span class="state-msg">' + escapeHtml(msg) + "</span>";
  listEl.innerHTML = "";
  noticeEl.hidden = true;
}

function plural(n, one, many) { return n + " " + (n === 1 ? one : many); }

function renderMatches(matches) {
  listEl.innerHTML = matches.map((m, i) => {
    const cls = "b" + (i % 3);
    const shown = m.text.length === 0 ? '<em>(vazia)</em>' : "<code>" + escapeHtml(m.text) + "</code>";
    let groups = "";
    const items = [];
    m.groups.forEach((g, gi) => {
      items.push("<li>grupo " + (gi + 1) + ": " + (g === undefined ? "<em>não participou</em>" : "<code>" + escapeHtml(g) + "</code>") + "</li>");
    });
    if (m.named) {
      Object.keys(m.named).forEach((name) => {
        const v = m.named[name];
        items.push("<li>grupo " + escapeHtml(name) + ": " + (v === undefined ? "<em>não participou</em>" : "<code>" + escapeHtml(v) + "</code>") + "</li>");
      });
    }
    if (items.length) groups = '<ul class="groups">' + items.join("") + "</ul>";
    return '<li class="match-item ' + cls + '"><div class="match-head"><span class="match-num">#' + (i + 1) + "</span>" +
      '<span class="match-text">' + shown + "</span>" +
      '<span class="match-pos">posição ' + m.index + "–" + m.end + " · índice " + m.index + "</span></div>" + groups + "</li>";
  }).join("");
}

function renderExplanation(pattern) {
  const tokens = explain(pattern);
  explainSummary.textContent = summarize(pattern, flagsString(), tokens);
  if (!pattern) {
    explainList.innerHTML = '<li class="explain-item"><span class="tok">—</span><span>Digite uma expressão ou escolha um exemplo.</span></li>';
    return;
  }
  explainList.innerHTML = tokens.map((t) =>
    '<li class="explain-item" style="margin-left:' + (t.depth * 16) + 'px"><span class="tok">' + escapeHtml(t.raw) +
    '</span><span>' + escapeHtml(t.desc) + '<span class="kind">' + escapeHtml(t.kind) + "</span></span></li>"
  ).join("");
}

function update() {
  const pattern = regexEl.value;
  const text = textEl.value;
  const fl = flagsString();
  renderExplanation(pattern);

  errorBox.hidden = true;
  regexEl.removeAttribute("aria-invalid");

  if (!pattern) {
    statusEl.textContent = "";
    statusEl.className = "status muted";
    countEl.textContent = "";
    stateMessage("Digite uma expressão ou escolha um exemplo");
    writeHash();
    return;
  }

  let res;
  try {
    res = findMatches(pattern, fl, text);
  } catch (err) {
    regexEl.setAttribute("aria-invalid", "true");
    statusEl.textContent = "Inválida";
    statusEl.className = "status err";
    errorMsg.textContent = friendlyError(err);
    errorDetail.textContent = String(err && err.message || err);
    errorBox.hidden = false;
    countEl.textContent = "";
    stateMessage("Corrija a expressão para ver os resultados.");
    writeHash();
    return;
  }

  statusEl.textContent = "Válida";
  statusEl.className = "status ok";

  if (!text) {
    countEl.textContent = "";
    stateMessage("Cole um texto para testar");
    writeHash();
    return;
  }

  const { matches, truncated, timedOut } = res;
  if (matches.length === 0) {
    countEl.textContent = "0 correspondências";
    resultEl.innerHTML = escapeHtml(text);
    listEl.innerHTML = '<li class="state-msg">Nenhuma correspondência. Tente ativar a flag i ou revise a expressão</li>';
    noticeEl.hidden = true;
    writeHash();
    return;
  }

  resultEl.innerHTML = renderHighlight(text, matches);
  renderMatches(matches);
  countEl.textContent = plural(matches.length, "correspondência", "correspondências") + (truncated ? " ou mais" : "");
  const notes = [];
  if (truncated) notes.push("Mostrando as primeiras " + MAX_MATCHES + " correspondências.");
  if (timedOut) notes.push("A busca demorou demais e foi interrompida; os resultados podem estar incompletos.");
  noticeEl.textContent = notes.join(" ");
  noticeEl.hidden = notes.length === 0;
  writeHash();
}

// ---- Compartilhamento por link (hash) ----
let writingHash = false;
function writeHash() {
  const params = new URLSearchParams();
  params.set("r", regexEl.value);
  params.set("f", flagsString());
  params.set("t", textEl.value);
  const hash = "#" + params.toString();
  if (location.hash !== hash) {
    writingHash = true;
    history.replaceState(null, "", hash);
    setTimeout(() => { writingHash = false; }, 0);
  }
}

function readHash() {
  if (!location.hash || location.hash.length < 2) return false;
  const params = new URLSearchParams(location.hash.slice(1));
  if (!params.has("r") && !params.has("t")) return false;
  regexEl.value = params.get("r") || "";
  setFlags(params.get("f") || "");
  textEl.value = params.get("t") || "";
  return true;
}

function loadExample(ex) {
  regexEl.value = ex.pattern;
  setFlags(ex.flags);
  textEl.value = ex.text;
  undoBtn.hidden = true;
  update();
}

// ---- Tema ----
function applyTheme(theme, save) {
  document.documentElement.setAttribute("data-theme", theme);
  const dark = theme === "dark";
  themeBtn.textContent = dark ? "Tema claro" : "Tema escuro";
  themeBtn.setAttribute("aria-pressed", dark ? "false" : "true");
  themeBtn.setAttribute("aria-label", dark ? "Mudar para tema claro" : "Mudar para tema escuro");
  if (save) { try { localStorage.setItem("rp-theme", theme); } catch (e) {} }
}

// ---- Eventos ----
regexEl.addEventListener("input", update);
textEl.addEventListener("input", () => { undoBtn.hidden = true; update(); });

regexEl.addEventListener("paste", (e) => {
  const pasted = (e.clipboardData || window.clipboardData).getData("text");
  const lit = parseLiteral(pasted);
  if (!lit) return;
  e.preventDefault();
  regexEl.value = lit.pattern;
  setFlags(lit.flags);
  update();
});

chips.forEach((chip) => {
  chip.addEventListener("click", () => {
    const f = chip.dataset.flag;
    if (flags.has(f)) flags.delete(f); else flags.add(f);
    renderChips();
    update();
  });
  const showHelp = () => { $("flag-help").textContent = FLAG_HELP[chip.dataset.flag]; };
  chip.addEventListener("mouseenter", showHelp);
  chip.addEventListener("focus", showHelp);
});

examples.forEach((ex) => {
  const opt = document.createElement("option");
  opt.value = ex.id;
  opt.textContent = ex.label;
  examplesEl.appendChild(opt);
});
examplesEl.addEventListener("change", () => {
  const ex = examples.find((x) => x.id === examplesEl.value);
  if (ex) loadExample(ex);
});

$("clear-text").addEventListener("click", () => {
  if (!textEl.value) return;
  lastCleared = textEl.value;
  textEl.value = "";
  undoBtn.hidden = false;
  update();
  textEl.focus();
});
undoBtn.addEventListener("click", () => {
  if (lastCleared === null) return;
  textEl.value = lastCleared;
  lastCleared = null;
  undoBtn.hidden = true;
  update();
});

$("copy-regex").addEventListener("click", () => {
  copyText("/" + regexEl.value + "/" + flagsString(), "Regex copiada");
});
$("copy-link").addEventListener("click", () => {
  writeHash();
  copyText(location.href, "Link copiado");
});

themeBtn.addEventListener("click", () => {
  const cur = document.documentElement.getAttribute("data-theme");
  applyTheme(cur === "dark" ? "light" : "dark", true);
});
if (window.matchMedia) {
  window.matchMedia("(prefers-color-scheme: light)").addEventListener("change", (e) => {
    let stored = null;
    try { stored = localStorage.getItem("rp-theme"); } catch (err) {}
    if (stored !== "light" && stored !== "dark") applyTheme(e.matches ? "light" : "dark", false);
  });
}

window.addEventListener("hashchange", () => {
  if (writingHash) return;
  if (readHash()) update();
});

// ---- Início ----
applyTheme(document.documentElement.getAttribute("data-theme") || "dark", false);
renderChips();
if (!readHash()) {
  const ex = examples[0];
  regexEl.value = ex.pattern;
  setFlags(ex.flags);
  textEl.value = ex.text;
}
update();
