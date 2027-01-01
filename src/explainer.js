// Explicação simples, token a token, em português.

const ESCAPES = {
  d: "Um dígito (0–9)",
  D: "Qualquer caractere que não seja dígito",
  w: "Uma letra, dígito ou sublinhado (_)",
  W: "Qualquer caractere que não seja letra, dígito ou _",
  s: "Um espaço em branco (espaço, tabulação, quebra de linha…)",
  S: "Qualquer caractere que não seja espaço em branco",
  b: "Limite de palavra (entre um caractere de palavra e um que não é)",
  B: "Posição que não é limite de palavra",
  n: "Uma quebra de linha",
  r: "Um retorno de carro",
  t: "Uma tabulação",
  f: "Um avanço de página",
  v: "Uma tabulação vertical",
  "0": "O caractere nulo",
};

function isQuantStart(p, i) {
  const c = p[i];
  if (c === "*" || c === "+" || c === "?") return true;
  if (c === "{") return /^\{\d+(,\d*)?\}/.test(p.slice(i));
  return false;
}

function readQuantifier(p, i) {
  const c = p[i];
  let raw = "";
  let desc = "";
  if (c === "*") { raw = "*"; desc = "Zero ou mais vezes"; }
  else if (c === "+") { raw = "+"; desc = "Uma ou mais vezes"; }
  else if (c === "?") { raw = "?"; desc = "Zero ou uma vez (opcional)"; }
  else {
    const m = /^\{(\d+)(,(\d*))?\}/.exec(p.slice(i));
    raw = m[0];
    if (!m[2]) desc = "Exatamente " + m[1] + " vez(es)";
    else if (m[3] === "" || m[3] === undefined) desc = m[1] + " ou mais vezes";
    else desc = "Entre " + m[1] + " e " + m[3] + " vezes";
  }
  let j = i + raw.length;
  let lazy = false;
  if (p[j] === "?") { lazy = true; j++; raw += "?"; }
  desc += lazy
    ? ", o mínimo possível (preguiçoso)"
    : (c === "?" ? "" : ", o máximo possível (guloso)");
  desc += " o item anterior";
  return { raw, desc, end: j };
}

function readClass(p, i) {
  // i aponta para "["
  let j = i + 1;
  let negated = false;
  if (p[j] === "^") { negated = true; j++; }
  while (j < p.length) {
    if (p[j] === "\\") { j += 2; continue; }
    if (p[j] === "]") break;
    j++;
  }
  const closed = j < p.length;
  const end = closed ? j + 1 : p.length;
  const raw = p.slice(i, end);
  const inner = p.slice(i + 1 + (negated ? 1 : 0), closed ? j : p.length);
  let desc = negated
    ? "Qualquer caractere que NÃO esteja no conjunto: " + inner
    : "Qualquer caractere do conjunto: " + inner;
  if (!closed) desc += " (classe não fechada)";
  return { raw, desc, end };
}

function readEscape(p, i) {
  const c = p[i + 1];
  if (c === undefined) return { raw: "\\", desc: "Barra invertida no final", end: i + 1, kind: "escape" };
  if (ESCAPES[c]) return { raw: "\\" + c, desc: ESCAPES[c], end: i + 2, kind: "escape" };
  if (/[1-9]/.test(c)) {
    let j = i + 1;
    while (j < p.length && /\d/.test(p[j])) j++;
    const num = p.slice(i + 1, j);
    return { raw: "\\" + num, desc: "Repete o texto capturado pelo grupo " + num, end: j, kind: "referência" };
  }
  if (c === "k" && p[i + 2] === "<") {
    const close = p.indexOf(">", i + 3);
    if (close !== -1) {
      const name = p.slice(i + 3, close);
      return { raw: p.slice(i, close + 1), desc: 'Repete o texto capturado pelo grupo "' + name + '"', end: close + 1, kind: "referência" };
    }
  }
  if (c === "x") return { raw: p.slice(i, i + 4), desc: "Caractere pelo código hexadecimal", end: Math.min(i + 4, p.length), kind: "escape" };
  if (c === "u") {
    if (p[i + 2] === "{") {
      const close = p.indexOf("}", i + 3);
      const end = close === -1 ? p.length : close + 1;
      return { raw: p.slice(i, end), desc: "Caractere Unicode pelo ponto de código", end, kind: "escape" };
    }
    return { raw: p.slice(i, i + 6), desc: "Caractere Unicode pelo código hexadecimal", end: Math.min(i + 6, p.length), kind: "escape" };
  }
  if (c === "p" || c === "P") {
    const close = p[i + 2] === "{" ? p.indexOf("}", i + 3) : -1;
    if (close !== -1) {
      return { raw: p.slice(i, close + 1), desc: c === "p" ? "Caractere com a propriedade Unicode indicada" : "Caractere sem a propriedade Unicode indicada", end: close + 1, kind: "escape" };
    }
  }
  if (c === "c" && p[i + 2]) return { raw: p.slice(i, i + 3), desc: "Um caractere de controle", end: i + 3, kind: "escape" };
  return { raw: "\\" + c, desc: 'O caractere literal "' + c + '"', end: i + 2, kind: "literal" };
}

function readGroupOpen(p, i) {
  if (p.startsWith("(?:", i)) return { raw: "(?:", desc: "Início de grupo sem captura", end: i + 3, close: "Fim do grupo sem captura" };
  if (p.startsWith("(?=", i)) return { raw: "(?=", desc: "Início de lookahead positivo: o que vem a seguir deve corresponder, sem consumir texto", end: i + 3, close: "Fim do lookahead positivo" };
  if (p.startsWith("(?!", i)) return { raw: "(?!", desc: "Início de lookahead negativo: o que vem a seguir NÃO deve corresponder", end: i + 3, close: "Fim do lookahead negativo" };
  if (p.startsWith("(?<=", i)) return { raw: "(?<=", desc: "Início de lookbehind positivo: o que vem antes deve corresponder", end: i + 4, close: "Fim do lookbehind positivo" };
  if (p.startsWith("(?<!", i)) return { raw: "(?<!", desc: "Início de lookbehind negativo: o que vem antes NÃO deve corresponder", end: i + 4, close: "Fim do lookbehind negativo" };
  if (p.startsWith("(?<", i)) {
    const close = p.indexOf(">", i + 3);
    if (close !== -1) {
      const name = p.slice(i + 3, close);
      return { raw: p.slice(i, close + 1), desc: 'Início do grupo de captura chamado "' + name + '"', end: close + 1, close: 'Fim do grupo "' + name + '"' };
    }
  }
  return { raw: "(", desc: "Início de grupo de captura", end: i + 1, close: "Fim do grupo de captura" };
}

// Retorna [{ raw, kind, desc, depth }]
export function explain(pattern) {
  const p = String(pattern);
  const out = [];
  const stack = [];
  let depth = 0;
  let i = 0;
  let literal = "";
  let literalStart = 0;

  const flush = () => {
    if (literal) {
      out.push({ raw: literal, kind: "literal", desc: literal.length === 1 ? 'O caractere literal "' + literal + '"' : 'O texto literal "' + literal + '"', depth });
      literal = "";
    }
  };
  const add = (raw, kind, desc) => { flush(); out.push({ raw, kind, desc, depth }); };
  const quant = () => {
    if (i < p.length && isQuantStart(p, i)) {
      const q = readQuantifier(p, i);
      out.push({ raw: q.raw, kind: "quantificador", desc: q.desc, depth });
      i = q.end;
    }
  };

  while (i < p.length) {
    const c = p[i];
    if (c === "\\") {
      const e = readEscape(p, i);
      add(e.raw, e.kind, e.desc);
      i = e.end;
      quant();
    } else if (c === "[") {
      const cl = readClass(p, i);
      add(cl.raw, "classe", cl.desc);
      i = cl.end;
      quant();
    } else if (c === "(") {
      const g = readGroupOpen(p, i);
      add(g.raw, "grupo", g.desc);
      stack.push(g.close);
      depth++;
      i = g.end;
    } else if (c === ")") {
      const close = stack.pop() || "Fim de grupo";
      flush();
      depth = Math.max(0, depth - 1);
      out.push({ raw: ")", kind: "grupo", desc: close, depth });
      i++;
      quant();
    } else if (c === "|") {
      add("|", "alternância", "Ou: corresponde à alternativa da esquerda ou à da direita");
      i++;
    } else if (c === "^") {
      add("^", "âncora", "Início do texto (ou da linha, com a flag m)");
      i++;
    } else if (c === "$") {
      add("$", "âncora", "Fim do texto (ou da linha, com a flag m)");
      i++;
    } else if (c === ".") {
      add(".", "curinga", "Qualquer caractere, exceto quebra de linha (qualquer um, com a flag s)");
      i++;
      quant();
    } else if ((c === "*" || c === "+" || c === "?") ) {
      // quantificador sem item anterior: trata como literal
      if (!literal) literalStart = i;
      literal += c;
      i++;
    } else {
      if (!literal) literalStart = i;
      literal += c;
      i++;
      // se o próximo for quantificador, separa o último caractere
      if (i < p.length && isQuantStart(p, i) && literal.length >= 1) {
        const last = literal.slice(-1);
        literal = literal.slice(0, -1);
        flush();
        out.push({ raw: last, kind: "literal", desc: 'O caractere literal "' + last + '"', depth });
        quant();
      }
    }
  }
  flush();
  return out;
}

export function summarize(pattern, flags, tokens) {
  if (!pattern) return "Digite uma expressão para ver a explicação.";
  const parts = [];
  if (pattern.startsWith("^")) parts.push("ancorada no início");
  if (pattern.endsWith("$") && !pattern.endsWith("\\$")) parts.push("ancorada no fim");
  const f = [];
  if (flags.includes("g")) f.push("todas as ocorrências");
  if (flags.includes("i")) f.push("ignorando maiúsculas e minúsculas");
  let s = "A expressão tem " + tokens.length + " parte(s)";
  if (parts.length) s += ", " + parts.join(" e ");
  s += f.length ? "; busca " + f.join(", ") + "." : ".";
  return s;
}
