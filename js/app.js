(() => {
  const patternInput = document.getElementById("pattern");
  const patternHighlight = document.getElementById("pattern-highlight");
  const haystack = document.getElementById("haystack");
  const textHighlight = document.getElementById("text-highlight");
  const explainList = document.getElementById("explain-list");
  const statusEl = document.getElementById("status");
  const matchCountEl = document.getElementById("match-count");
  const flagInputs = [...document.querySelectorAll('input[name="flag"]')];

  const CLASS_HELP = {
    d: "dígito (0-9)",
    D: "não dígito",
    w: "letra, dígito ou _",
    W: "não é letra, dígito ou _",
    s: "espaço em branco",
    S: "não é espaço",
    b: "borda de palavra",
    B: "não é borda de palavra",
    n: "quebra de linha",
    t: "tabulação",
    r: "retorno de carro",
    p: "propriedade Unicode (use com a flag u)",
    P: "negação de propriedade Unicode",
  };

  const FLAG_HELP = {
    g: "global: encontra todos os matches",
    i: "ignora maiúsculas e minúsculas",
    m: "multilinha: ^ e $ valem por linha",
    s: "o ponto também casa quebra de linha",
    u: "unicode: trata o padrão como pontos de código",
    y: "sticky: casa só a partir de lastIndex",
  };

  function escapeHtml(value) {
    return value
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  }

  function currentFlags() {
    return flagInputs
      .filter((input) => input.checked)
      .map((input) => input.value)
      .join("");
  }

  function tokenize(pattern) {
    const tokens = [];
    let i = 0;

    const push = (type, raw, explain) => {
      tokens.push({ type, raw, explain });
    };

    while (i < pattern.length) {
      const char = pattern[i];

      if (char === "\\") {
        const next = pattern[i + 1] ?? "";
        const raw = next ? `\\${next}` : "\\";
        if (!next) {
          push("escape", raw, "Barra invertida incompleta no fim do padrão.");
          i += 1;
          continue;
        }
        if (CLASS_HELP[next]) {
          push("escape", raw, `Escape \\${next}: ${CLASS_HELP[next]}.`);
        } else if (/\d/.test(next)) {
          push("escape", raw, `Referência ao grupo capturado ${next}.`);
        } else {
          push("escape", raw, `Caractere escapado: trata "${next}" como literal.`);
        }
        i += 2;
        continue;
      }

      if (char === "[") {
        let j = i + 1;
        if (pattern[j] === "^") j += 1;
        if (pattern[j] === "]") j += 1;
        while (j < pattern.length && pattern[j] !== "]") {
          if (pattern[j] === "\\") j += 2;
          else j += 1;
        }
        const closed = pattern[j] === "]";
        const raw = pattern.slice(i, closed ? j + 1 : pattern.length);
        const negated = raw[1] === "^";
        push(
          "class",
          raw,
          closed
            ? negated
              ? `Classe negada ${raw}: qualquer caractere fora deste conjunto.`
              : `Classe ${raw}: um caractere deste conjunto.`
            : `Classe ${raw} sem fechamento ].`
        );
        i = closed ? j + 1 : pattern.length;
        continue;
      }

      if (char === "(") {
        let raw = "(";
        let explain = "Início de grupo de captura.";
        if (pattern.startsWith("(?:", i)) {
          raw = "(?:";
          explain = "Grupo sem captura.";
        } else if (pattern.startsWith("(?=", i)) {
          raw = "(?=";
          explain = "Lookahead positivo: exige o trecho seguinte.";
        } else if (pattern.startsWith("(?!", i)) {
          raw = "(?!";
          explain = "Lookahead negativo: proíbe o trecho seguinte.";
        } else if (pattern.startsWith("(?<=", i)) {
          raw = "(?<=";
          explain = "Lookbehind positivo: exige o trecho anterior.";
        } else if (pattern.startsWith("(?<!", i)) {
          raw = "(?<!";
          explain = "Lookbehind negativo: proíbe o trecho anterior.";
        } else if (pattern.startsWith("(?<", i)) {
          const end = pattern.indexOf(">", i + 3);
          if (end !== -1) {
            raw = pattern.slice(i, end + 1);
            explain = `Grupo de captura nomeado ${raw}.`;
          }
        }
        push("group", raw, explain);
        i += raw.length;
        continue;
      }

      if (char === ")") {
        push("group", ")", "Fim de grupo.");
        i += 1;
        continue;
      }

      if (char === "{") {
        const close = pattern.indexOf("}", i + 1);
        const raw = close === -1 ? pattern.slice(i) : pattern.slice(i, close + 1);
        const body = close === -1 ? "" : raw.slice(1, -1);
        let explain = `Quantificador ${raw}.`;
        if (/^\d+$/.test(body)) explain = `Exatamente ${body} ocorrência(s) do item anterior.`;
        else if (/^\d+,$/.test(body)) explain = `Pelo menos ${body.slice(0, -1)} ocorrência(s) do item anterior.`;
        else if (/^\d+,\d+$/.test(body)) {
          const [min, max] = body.split(",");
          explain = `Entre ${min} e ${max} ocorrências do item anterior.`;
        }
        push("quant", raw, explain);
        i += raw.length;
        continue;
      }

      if (char === "*" || char === "+" || char === "?") {
        const lazy = pattern[i + 1] === "?";
        const raw = lazy ? `${char}?` : char;
        const base =
          char === "*"
            ? "Zero ou mais ocorrências do item anterior"
            : char === "+"
              ? "Uma ou mais ocorrências do item anterior"
              : "O item anterior é opcional, ou torna o quantificador preguiçoso";
        push("quant", raw, lazy && char !== "?" ? `${base}, no modo preguiçoso.` : `${base}.`);
        i += raw.length;
        continue;
      }

      if (char === "^" || char === "$") {
        push(
          "anchor",
          char,
          char === "^" ? "Âncora: início do texto ou da linha." : "Âncora: fim do texto ou da linha."
        );
        i += 1;
        continue;
      }

      if (char === "|") {
        push("special", "|", "Alternância: casa a opção da esquerda ou da direita.");
        i += 1;
        continue;
      }

      if (char === ".") {
        push("special", ".", "Qualquer caractere, exceto quebra de linha (salvo com a flag s).");
        i += 1;
        continue;
      }

      push("literal", char, `Literal: o caractere "${char}".`);
      i += 1;
    }

    return tokens;
  }

  function renderPattern(tokens) {
    if (!tokens.length) {
      patternHighlight.innerHTML = "&nbsp;";
      return;
    }
    patternHighlight.innerHTML = tokens
      .map((token) => `<span class="tok-${token.type}">${escapeHtml(token.raw)}</span>`)
      .join("");
  }

  function renderExplain(tokens, flags) {
    const items = tokens.map((token) => {
      return `<li class="explain-item tok-${token.type}"><code>${escapeHtml(token.raw)}</code><span>${escapeHtml(token.explain)}</span></li>`;
    });

    for (const flag of flags) {
      items.push(
        `<li class="explain-item tok-flag"><code>${escapeHtml(flag)}</code><span>Flag ${escapeHtml(FLAG_HELP[flag] || flag)}.</span></li>`
      );
    }

    explainList.innerHTML = items.join("") || `<li class="explain-item tok-literal"><span>Digite um padrão para ver a explicação.</span></li>`;
  }

  function collectMatches(regex, text) {
    const matches = [];
    if (!regex.global && !regex.sticky) {
      const match = regex.exec(text);
      if (match) matches.push(match);
      return matches;
    }

    let guard = 0;
    let match;
    while ((match = regex.exec(text)) && guard < 10000) {
      matches.push(match);
      if (match[0] === "") regex.lastIndex += 1;
      guard += 1;
    }
    return matches;
  }

  function renderHaystack(text, matches) {
    if (!matches.length) {
      textHighlight.innerHTML = `${escapeHtml(text)}\n`;
      return;
    }

    let html = "";
    let cursor = 0;
    matches.forEach((match, index) => {
      const start = match.index;
      const end = start + match[0].length;
      if (start < cursor) return;
      html += escapeHtml(text.slice(cursor, start));
      const groupClass = `g${index % 5}`;
      html += `<mark class="match ${groupClass}">${escapeHtml(match[0] || "∅")}</mark>`;
      cursor = end;
    });
    html += escapeHtml(text.slice(cursor));
    textHighlight.innerHTML = `${html}\n`;
  }

  function setStatus(ok, message) {
    statusEl.textContent = message;
    statusEl.classList.toggle("is-ok", ok);
    statusEl.classList.toggle("is-error", !ok);
  }

  function syncScroll() {
    patternHighlight.scrollLeft = patternInput.scrollLeft;
    patternHighlight.scrollTop = patternInput.scrollTop;
    textHighlight.scrollTop = haystack.scrollTop;
    textHighlight.scrollLeft = haystack.scrollLeft;
  }

  function fitPattern() {
    patternInput.style.height = "auto";
    patternInput.style.height = `${Math.max(patternInput.scrollHeight, 44)}px`;
  }

  function update() {
    const pattern = patternInput.value;
    const flags = currentFlags();
    const text = haystack.value;
    const tokens = tokenize(pattern);

    renderPattern(tokens);
    renderExplain(tokens, flags);

    if (!pattern) {
      renderHaystack(text, []);
      matchCountEl.textContent = "0 matches";
      setStatus(true, "Digite um padrão");
      fitPattern();
      syncScroll();
      return;
    }

    try {
      const regex = new RegExp(pattern, flags);
      const matches = collectMatches(regex, text);
      renderHaystack(text, matches);
      matchCountEl.textContent = matches.length === 1 ? "1 match" : `${matches.length} matches`;
      setStatus(true, "Padrão válido");
    } catch (error) {
      renderHaystack(text, []);
      matchCountEl.textContent = "0 matches";
      setStatus(false, error.message.replace(/^Invalid regular expression: /, "Regex inválida: "));
    }

    fitPattern();
    syncScroll();
  }

  patternInput.addEventListener("input", update);
  patternInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") event.preventDefault();
  });
  haystack.addEventListener("input", update);
  haystack.addEventListener("scroll", syncScroll);
  patternInput.addEventListener("scroll", syncScroll);
  flagInputs.forEach((input) => input.addEventListener("change", update));
  window.addEventListener("resize", fitPattern);

  update();
})();
