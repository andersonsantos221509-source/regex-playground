// Motor de explicação de regex em português (pt-BR). Sem dependências.
// Funciona no navegador (módulo ES) e no Node.
//
//   import { explainRegex } from "./regex-explainer.js";
//   const r = explainRegex("\\d{2,4}", "gi");
//
// Sucesso: { ok: true, pattern, flags, summary, text, tree, flagsExplained, ast }
//   tree: { kind, label, text, start, end, source, children } — start/end são índices
//   UTF-16 no padrão (end exclusivo), prontos para destacar o trecho na interface.
// Erro:   { ok: false, pattern, flags, error: { code, message, start, end, position }, text }
//   position é 1-based (0 quando o erro é nas flags).

const VALID_FLAGS = "dgimsuvy";

const FLAG_TEXT = {
  d: "d (índices): disponibiliza as posições de início e fim de cada grupo capturado",
  g: "g (global): encontra todas as correspondências, não apenas a primeira",
  i: "i (ignorar maiúsculas/minúsculas): não diferencia letras maiúsculas de minúsculas",
  m: "m (multilinha): ^ e $ também valem no início e no fim de cada linha",
  s: "s (dotAll): o ponto . também corresponde a quebras de linha",
  u: "u (Unicode): trata o padrão com regras Unicode (pares substitutos contam como um caractere)",
  v: "v (conjuntos Unicode): modo Unicode com operações de conjunto dentro de classes",
  y: "y (aderente): a correspondência precisa começar exatamente na posição atual da busca",
};

class RegexSyntaxError extends Error {
  constructor(code, message, start, end) {
    super(message);
    this.code = code;
    this.start = start;
    this.end = end;
  }
}

const isDigit = (c) => c !== undefined && c >= "0" && c <= "9";
const isOctal = (c) => c !== undefined && c >= "0" && c <= "7";
const isHex = (c) => c !== undefined && /^[0-9a-fA-F]$/.test(c);
const isAsciiLetter = (c) => c !== undefined && /^[A-Za-z]$/.test(c);

// ===========================================================================
// Parser — descida recursiva
//   Disjunction := Alternative ('|' Alternative)*
//   Alternative := Term*
//   Term        := Atom Quantifier?
// O "tokenizer" é o leitor sensível ao contexto (fora/dentro de classe,
// modo Unicode) usado pelo parser: cada átomo lido guarda start/end.
// ===========================================================================

class Parser {
  constructor(source, flags) {
    this.src = source;
    this.flags = flags;
    this.pos = 0;
    this.unicode = flags.includes("u") || flags.includes("v");
    this.v = flags.includes("v");
    this.capturingCount = 0;
    this.namedGroups = [];
    this.refs = [];
  }

  peek(o = 0) { return this.src[this.pos + o]; }
  eof() { return this.pos >= this.src.length; }
  fail(code, message, start = this.pos, end = Math.min(this.src.length, Math.max(start + 1, this.pos))) {
    throw new RegexSyntaxError(code, message, start, end);
  }
  at(str) { return this.src.startsWith(str, this.pos); }

  parse() {
    const body = this.parseDisjunction();
    if (!this.eof()) {
      this.fail("unmatched_paren", '")" sem um grupo correspondente na posição ' + (this.pos + 1) + ".", this.pos, this.pos + 1);
    }
    this.rootBody = body;
    this.checkDuplicateNames(body);
    this.resolveReferences();
    return { type: "Pattern", body, flags: this.flags, start: 0, end: this.src.length, capturingCount: this.capturingCount };
  }

  parseDisjunction() {
    const start = this.pos;
    const alternatives = [this.parseAlternative()];
    while (this.peek() === "|") {
      this.pos++;
      alternatives.push(this.parseAlternative());
    }
    if (alternatives.length === 1) return alternatives[0];
    return { type: "Disjunction", alternatives, start, end: this.pos };
  }

  parseAlternative() {
    const start = this.pos;
    const elements = [];
    while (!this.eof() && this.peek() !== "|" && this.peek() !== ")") {
      elements.push(this.parseTerm());
    }
    return { type: "Alternative", elements, start, end: this.pos };
  }

  parseTerm() {
    const atom = this.parseAtom();
    const q = this.readQuantifier();
    if (!q) return atom;
    if (atom.type === "Assertion") {
      const lookahead = atom.kind === "lookahead" || atom.kind === "negativeLookahead";
      if (!(lookahead && !this.unicode)) {
        if (/look/i.test(atom.kind)) this.fail("invalid_quantifier", "Quantificador inválido na posição " + (q.start + 1) + ": uma verificação (lookaround) não pode ser repetida.", q.start, q.end);
        this.fail("nothing_to_repeat", "Não há nada para repetir na posição " + (q.start + 1) + ": uma âncora não pode receber quantificador.", q.start, q.end);
      }
    }
    const again = this.readQuantifier();
    if (again) this.fail("nothing_to_repeat", "Não há nada para repetir na posição " + (again.start + 1) + ": o item anterior já tem um quantificador.", again.start, again.end);
    return { type: "Quantifier", atom, min: q.min, max: q.max, greedy: q.greedy, start: atom.start, end: q.end, quantStart: q.start };
  }

  // Lê *, +, ?, {n}, {n,}, {n,m} e o ? de preguiçoso. Devolve null se não houver.
  readQuantifier() {
    const c = this.peek();
    const start = this.pos;
    let min, max;
    if (c === "*") { min = 0; max = Infinity; this.pos++; }
    else if (c === "+") { min = 1; max = Infinity; this.pos++; }
    else if (c === "?") { min = 0; max = 1; this.pos++; }
    else if (c === "{") {
      const m = /^\{(\d+)(?:,(\d*))?\}/.exec(this.src.slice(this.pos));
      if (!m) {
        if (this.unicode) {
          const rest = this.src.slice(this.pos);
          if (/^\{\d+(,\d*)?$/.test(rest) || /^\{,\d*\}?/.test(rest) || /^\{\}$/.test(rest) || /^\{\}?[^+*?]?$/.test(rest) && rest.startsWith("{}")) {
            this.fail("incomplete_quantifier", 'Quantificador incompleto na posição ' + (start + 1) + ': falta "}" ou um número.', start, this.src.length);
          }
          this.fail("lone_quantifier_bracket", '"{" solto na posição ' + (start + 1) + ': com as flags u ou v, escreva "\\{" para um "{" literal.', start, start + 1);
        }
        return null;
      }
      min = parseInt(m[1], 10);
      max = m[2] === undefined ? min : m[2] === "" ? Infinity : parseInt(m[2], 10);
      this.pos += m[0].length;
      if (max < min) this.fail("quantifier_order", "Quantificador inválido na posição " + (start + 1) + ": o mínimo (" + min + ") é maior que o máximo (" + max + ").", start, this.pos);
    } else return null;
    let greedy = true;
    if (this.peek() === "?") { greedy = false; this.pos++; }
    return { min, max, greedy, start, end: this.pos };
  }

  readChar() {
    const cp = this.src.codePointAt(this.pos);
    const ch = String.fromCodePoint(cp);
    const len = this.unicode ? ch.length : 1;
    const value = this.src.slice(this.pos, this.pos + len);
    this.pos += len;
    return value;
  }

  parseAtom() {
    const c = this.peek();
    const start = this.pos;
    if (c === "^" || c === "$") {
      this.pos++;
      return { type: "Assertion", kind: c === "^" ? "start" : "end", start, end: this.pos };
    }
    if (c === ".") { this.pos++; return { type: "Dot", start, end: this.pos }; }
    if (c === "(") return this.parseGroup();
    if (c === "[") return this.parseClass();
    if (c === "\\") return this.parseEscape(false);
    if (c === "*" || c === "+" || c === "?") {
      this.fail("nothing_to_repeat", 'Não há nada para repetir na posição ' + (start + 1) + ': o quantificador "' + c + '" precisa vir depois de algo.', start, start + 1);
    }
    if (c === "{") {
      const q = this.readQuantifier();
      if (q) this.fail("nothing_to_repeat", "Não há nada para repetir na posição " + (start + 1) + ": o quantificador precisa vir depois de algo.", start, q.end);
      this.pos++;
      return { type: "Literal", value: "{", start, end: this.pos };
    }
    if ((c === "}" || c === "]") && this.unicode) {
      this.fail("lone_quantifier_bracket", '"' + c + '" solto na posição ' + (start + 1) + ': com as flags u ou v, escreva "\\' + c + '" para usá-lo literalmente.', start, start + 1);
    }
    const value = this.readChar();
    return { type: "Literal", value, start, end: this.pos };
  }

  parseGroup() {
    const start = this.pos;
    this.pos++; // (
    let kind = "capturing", name = null, modifiers = null;
    if (this.peek() === "?") {
      if (this.at("?:")) { kind = "nonCapturing"; this.pos += 2; }
      else if (this.at("?=")) { kind = "lookahead"; this.pos += 2; }
      else if (this.at("?!")) { kind = "negativeLookahead"; this.pos += 2; }
      else if (this.at("?<=")) { kind = "lookbehind"; this.pos += 3; }
      else if (this.at("?<!")) { kind = "negativeLookbehind"; this.pos += 3; }
      else if (this.at("?<")) { kind = "named"; this.pos += 2; name = this.parseGroupName(start); }
      else if (this.peek(1) !== undefined && "ims-".includes(this.peek(1))) { kind = "modifier"; modifiers = this.parseModifiers(start); }
      else {
        this.fail("invalid_group", 'Grupo inválido na posição ' + (start + 1) + ': "(?' + (this.peek(1) ?? "") + '" não inicia um tipo de grupo reconhecido.', start, Math.min(this.src.length, start + 3));
      }
    }
    let index = null;
    if (kind === "capturing" || kind === "named") index = ++this.capturingCount;
    if (kind === "named") this.namedGroups.push({ name, start });
    const body = this.parseDisjunction();
    if (this.peek() !== ")") {
      this.fail("unterminated_group", 'Grupo não fechado: falta ")" para o grupo aberto na posição ' + (start + 1) + ".", start, start + 1);
    }
    this.pos++;
    if (/look/i.test(kind)) return { type: "Assertion", kind, body, start, end: this.pos };
    const node = { type: "Group", kind, index, name, body, start, end: this.pos };
    if (modifiers) node.modifiers = modifiers;
    return node;
  }

  parseModifiers(start) {
    this.pos++; // ?
    let add = "", remove = "";
    while (this.peek() !== undefined && "ims".includes(this.peek())) add += this.src[this.pos++];
    if (this.peek() === "-") {
      this.pos++;
      while (this.peek() !== undefined && "ims".includes(this.peek())) remove += this.src[this.pos++];
    }
    if (this.peek() !== ":" || (add === "" && remove === "")) {
      this.fail("invalid_group", "Grupo inválido na posição " + (start + 1) + ".", start, Math.min(this.src.length, this.pos + 1));
    }
    this.pos++;
    const all = [...add, ...remove];
    if (new Set(all).size !== all.length) this.fail("invalid_group", "Modificadores de flags repetidos ou conflitantes no grupo da posição " + (start + 1) + ".", start, this.pos);
    return { add, remove };
  }

  parseGroupName(groupStart) {
    const nameStart = this.pos;
    let name = "";
    while (!this.eof() && this.peek() !== ">") {
      if (this.peek() === "\\") {
        if (this.peek(1) !== "u") this.fail("invalid_group_name", "Nome de grupo inválido na posição " + (groupStart + 1) + ".", this.pos, this.pos + 2);
        const s = this.pos;
        this.pos++;
        name += this.readUnicodeEscape(s, true).value;
      } else {
        const cp = this.src.codePointAt(this.pos);
        const ch = String.fromCodePoint(cp);
        name += ch;
        this.pos += ch.length;
      }
    }
    if (this.eof()) this.fail("invalid_group_name", 'Nome de grupo inválido na posição ' + (groupStart + 1) + ': falta ">".', groupStart, this.src.length);
    this.pos++; // >
    if (!/^[\p{ID_Start}$_][\p{ID_Continue}$\u200C\u200D]*$/u.test(name)) {
      this.fail("invalid_group_name", 'Nome de grupo inválido na posição ' + (groupStart + 1) + ': "' + name + '".', nameStart, this.pos - 1);
    }
    return name;
  }

  parseClass() {
    const start = this.pos;
    this.pos++; // [
    let negated = false;
    if (this.peek() === "^") { negated = true; this.pos++; }
    const expr = this.v ? this.parseClassSetExpression(start) : this.parseClassItems(start);
    if (this.peek() !== "]") {
      this.fail("unterminated_class", 'Classe de caracteres não fechada: falta "]" para o "[" da posição ' + (start + 1) + ".", start, start + 1);
    }
    this.pos++;
    return { type: "CharacterClass", negated, ...expr, start, end: this.pos };
  }

  parseClassItems(classStart) {
    const items = [];
    while (!this.eof() && this.peek() !== "]") items.push(...this.parseClassItemOrRange());
    if (this.eof()) this.fail("unterminated_class", 'Classe de caracteres não fechada: falta "]" para o "[" da posição ' + (classStart + 1) + ".", classStart, classStart + 1);
    return { items };
  }

  parseClassSetExpression(classStart) {
    const operands = [];
    let current = [];
    let op = null;
    const operandsList = [];
    while (!this.eof() && this.peek() !== "]") {
      if (this.at("&&") || this.at("--")) {
        const here = this.src.slice(this.pos, this.pos + 2);
        if (op && op !== here) this.fail("invalid_character_class", "Operadores de conjunto diferentes misturados na classe da posição " + (classStart + 1) + ".", this.pos, this.pos + 2);
        op = here;
        operandsList.push(current);
    if (op && operandsList.some((o) => o.length === 0)) this.fail("invalid_character_class", "Operação de conjunto incompleta na classe da posição " + (classStart + 1) + ".", classStart, classStart + 1);
        current = [];
        this.pos += 2;
        continue;
      }
      if (current.length === 0 && (this.peek() === "[" || this.at("\\q{"))) {
        current.push(...this.parseClassSetOperand());
        continue;
      }
      current.push(...this.parseClassItemOrRange(true));
    }
    if (this.eof()) this.fail("unterminated_class", 'Classe de caracteres não fechada: falta "]" para o "[" da posição ' + (classStart + 1) + ".", classStart, classStart + 1);
    operandsList.push(current);
    if (op) return { items: [], setOp: op === "&&" ? "intersection" : "subtraction", operands: operandsList };
    return { items: current };
  }

  parseClassSetOperand() {
    if (this.peek() === "[") return [this.parseClass()];
    const start = this.pos;
    this.pos += 3; // \q{
    const close = this.src.indexOf("}", this.pos);
    if (close === -1) this.fail("invalid_character_class", "Sequência \\q{...} não fechada na posição " + (start + 1) + ".", start, this.src.length);
    const strings = this.src.slice(this.pos, close).split("|");
    this.pos = close + 1;
    return [{ type: "ClassStrings", strings, start, end: this.pos }];
  }

  parseClassAtom(vMode) {
    const start = this.pos;
    const c = this.peek();
    if (c === "\\") return this.parseEscape(true);
    if (vMode && c === "[") return this.parseClass();
    if (vMode && c !== undefined && "(){}]/".includes(c)) {
      this.fail("invalid_character_class", 'O caractere "' + c + '" precisa ser escapado dentro de uma classe com a flag v (posição ' + (start + 1) + ").", start, start + 1);
    }
    if (vMode && c === "-") {
      // hífen solto em v é inválido, exceto no início/fim — simplificação: aceita nas bordas é difícil; JS rejeita - solto em v
      this.fail("invalid_character_class", 'O caractere "-" precisa ser escapado dentro de uma classe com a flag v (posição ' + (start + 1) + ").", start, start + 1);
    }
    if (vMode && c !== undefined && "|&".includes(c)) {
      this.fail("invalid_character_class", 'O caractere "' + c + '" precisa ser escapado dentro de uma classe com a flag v (posição ' + (start + 1) + ").", start, start + 1);
    }
    const value = this.readChar();
    return { type: "ClassLiteral", value, start, end: this.pos };
  }

  parseClassItemOrRange(vMode = false) {
    const left = this.parseClassAtom(vMode);
    const dashIsRange = this.peek() === "-" && this.peek(1) !== "]" && this.peek(1) !== undefined && !(vMode && this.peek(1) === "-");
    if (!dashIsRange) return [left];
    const dash = this.pos;
    this.pos++;
    const right = this.parseClassAtom(vMode);
    const single = (a) => a.type === "ClassLiteral" || a.type === "Literal";
    if (!single(left) || !single(right)) {
      if (this.unicode) {
        this.fail("invalid_class_range", "Intervalo inválido na classe de caracteres (posição " + (left.start + 1) + "): com as flags u ou v, um atalho como \\d ou \\w não pode ser extremo de intervalo.", left.start, right.end);
      }
      return [left, { type: "ClassLiteral", value: "-", start: dash, end: dash + 1 }, right];
    }
    if (codeOf(left) > codeOf(right)) {
      this.fail("range_order", 'Intervalo invertido na classe de caracteres (posição ' + (left.start + 1) + '): "' + displayChar(left) + '" vem depois de "' + displayChar(right) + '".', left.start, right.end);
    }
    return [{ type: "ClassRange", from: left, to: right, start: left.start, end: right.end }];
  }

  parseEscape(inClass) {
    const start = this.pos;
    this.pos++; // \
    if (this.eof()) this.fail("trailing_backslash", 'A expressão termina com "\\" na posição ' + (start + 1) + ": falta o caractere do escape.", start, this.src.length);
    const c = this.peek();

    if ("dDwWsS".includes(c)) {
      this.pos++;
      return { type: "CharacterClassEscape", kind: c, start, end: this.pos };
    }
    if (!inClass && (c === "b" || c === "B")) {
      this.pos++;
      return { type: "Assertion", kind: c === "b" ? "wordBoundary" : "nonWordBoundary", start, end: this.pos };
    }
    if (inClass && c === "b") {
      this.pos++;
      return { type: "Literal", value: "\b", control: "backspace", escaped: true, start, end: this.pos };
    }
    if (c === "p" || c === "P") {
      if (this.unicode) {
        if (this.peek(1) !== "{") this.fail("invalid_property", "Propriedade Unicode inválida na posição " + (start + 1) + ": use \\p{...} ou \\P{...}.", start, start + 2);
        this.pos += 2;
        const close = this.src.indexOf("}", this.pos);
        if (close === -1) this.fail("invalid_property", 'Propriedade Unicode não fechada na posição ' + (start + 1) + ': falta "}".', start, this.src.length);
        const body = this.src.slice(this.pos, close);
        this.pos = close + 1;
        const eq = body.indexOf("=");
        const property = eq === -1 ? body : body.slice(0, eq);
        const value = eq === -1 ? null : body.slice(eq + 1);
        if (!propertyIsValid(c, body, this.v)) {
          this.fail("invalid_property", 'Propriedade Unicode inválida ou desconhecida na posição ' + (start + 1) + ': "' + body + '".', start, this.pos);
        }
        return { type: "UnicodeProperty", negated: c === "P", property, value, body, start, end: this.pos };
      }
    }
    const controls = { f: "\f", n: "\n", r: "\r", t: "\t", v: "\v" };
    if (c in controls) {
      this.pos++;
      return { type: "Literal", value: controls[c], control: c, escaped: true, start, end: this.pos };
    }
    if (c === "c") {
      const n = this.peek(1);
      if (isAsciiLetter(n) || (inClass && !this.unicode && (isDigit(n) || n === "_"))) {
        this.pos += 2;
        return { type: "Literal", value: String.fromCharCode(n.toUpperCase().charCodeAt(0) % 32), control: "ctrl", label: "\\c" + n, escaped: true, start, end: this.pos };
      }
      if (this.unicode) this.fail("invalid_escape", "Escape de controle inválido na posição " + (start + 1) + ": use \\c seguido de uma letra.", start, start + 2);
      this.pos++;
      return { type: "Literal", value: "\\", escaped: true, start, end: this.pos };
    }
    if (c === "0" && !isDigit(this.peek(1))) {
      this.pos++;
      return { type: "Literal", value: "\0", control: "nul", escaped: true, start, end: this.pos };
    }
    if (c === "x") {
      if (isHex(this.peek(1)) && isHex(this.peek(2))) {
        const value = String.fromCharCode(parseInt(this.src.slice(this.pos + 1, this.pos + 3), 16));
        this.pos += 3;
        return { type: "Literal", value, escaped: true, start, end: this.pos };
      }
      if (this.unicode) this.fail("invalid_escape", "Escape hexadecimal inválido na posição " + (start + 1) + ": use \\xHH com dois dígitos hexadecimais.", start, start + 2);
      this.pos++;
      return { type: "Literal", value: "x", escaped: true, start, end: this.pos };
    }
    if (c === "u") {
      this.pos++;
      return this.readUnicodeEscape(start, false);
    }
    if (!inClass && c === "k" && (this.unicode || (this.peek(1) === "<" && this.hasNamedGroups()))) {
      this.pos++;
      if (this.peek() !== "<") this.fail("invalid_named_reference", "Referência nomeada inválida na posição " + (start + 1) + ": use \\k<nome>.", start, start + 2);
      this.pos++;
      let name = "";
      while (!this.eof() && this.peek() !== ">") {
        if (this.peek() === "\\" && this.peek(1) === "u") {
          const s = this.pos; this.pos++;
          name += this.readUnicodeEscape(s, true).value;
        } else { name += this.src[this.pos++]; }
      }
      if (this.eof()) this.fail("invalid_named_reference", 'Referência nomeada não fechada na posição ' + (start + 1) + ': falta ">".', start, this.src.length);
      this.pos++;
      const node = { type: "Backreference", name, start, end: this.pos };
      this.refs.push(node);
      return node;
    }
    if (!inClass && c >= "1" && c <= "9") {
      let j = this.pos;
      while (isDigit(this.src[j])) j++;
      const digits = this.src.slice(this.pos, j);
      this.pos = j;
      const node = { type: "Backreference", digits, start, end: this.pos };
      this.refs.push(node);
      return node;
    }
    if (isDigit(c)) {
      if (this.unicode) this.fail("invalid_escape", 'Escape inválido "\\' + c + '" na posição ' + (start + 1) + ".", start, start + 2);
      if (c === "8" || c === "9") {
        this.pos++;
        return { type: "Literal", value: c, escaped: true, start, end: this.pos };
      }
      const maxLen = c <= "3" ? 3 : 2;
      let oct = "";
      while (oct.length < maxLen && isOctal(this.peek())) oct += this.src[this.pos++];
      return { type: "Literal", value: String.fromCharCode(parseInt(oct, 8)), control: "octal", escaped: true, start, end: this.pos };
    }
    const syntax = inClass
      ? "^$\\.*+?()[]{}|/" + (this.v ? "-!#%,:;<=>@~~~".slice(0, 0) + "-!#%,:;<=>@" + String.fromCharCode(96) + "~&" : "")
      : "^$\\.*+?()[]{}|/";
    if (syntax.includes(c)) {
      this.pos++;
      return { type: "Literal", value: c, escaped: true, start, end: this.pos };
    }
    if (inClass && c === "-") {
      this.pos++;
      return { type: "Literal", value: "-", escaped: true, start, end: this.pos };
    }
    if (this.unicode) this.fail("invalid_escape", 'Escape inválido "\\' + c + '" na posição ' + (start + 1) + ".", start, start + 2);
    const value = this.readChar();
    return { type: "Literal", value, escaped: true, start, end: this.pos };
  }

  hasNamedGroups() { return /\(\?<(?![=!])/.test(this.src); }

  readUnicodeEscape(start, forceUnicode) {
    const uni = this.unicode || forceUnicode;
    if (this.peek() === "{" && uni) {
      this.pos++;
      const close = this.src.indexOf("}", this.pos);
      const hex = close === -1 ? "" : this.src.slice(this.pos, close);
      if (close === -1 || !/^[0-9a-fA-F]+$/.test(hex) || parseInt(hex, 16) > 0x10ffff) {
        this.fail("invalid_escape", "Escape Unicode inválido na posição " + (start + 1) + ".", start, close === -1 ? this.src.length : close + 1);
      }
      this.pos = close + 1;
      return { type: "Literal", value: String.fromCodePoint(parseInt(hex, 16)), escaped: true, start, end: this.pos };
    }
    const four = this.src.slice(this.pos, this.pos + 4);
    if (/^[0-9a-fA-F]{4}$/.test(four)) {
      let cp = parseInt(four, 16);
      this.pos += 4;
      if (this.unicode && cp >= 0xd800 && cp <= 0xdbff && this.at("\\u")) {
        const lo = this.src.slice(this.pos + 2, this.pos + 6);
        if (/^[0-9a-fA-F]{4}$/.test(lo)) {
          const lv = parseInt(lo, 16);
          if (lv >= 0xdc00 && lv <= 0xdfff) {
            cp = 0x10000 + ((cp - 0xd800) << 10) + (lv - 0xdc00);
            this.pos += 6;
          }
        }
      }
      return { type: "Literal", value: String.fromCodePoint(cp), escaped: true, start, end: this.pos };
    }
    if (uni) this.fail("invalid_escape", "Escape Unicode inválido na posição " + (start + 1) + ": use \\uHHHH ou \\u{...}.", start, start + 2);
    return { type: "Literal", value: "u", escaped: true, start, end: this.pos };
  }

  checkDuplicateNames(root) {
    const visit = (node, seen) => {
      if (!node) return;
      if (node.type === "Disjunction") {
        for (const alt of node.alternatives) visit(alt, new Set(seen));
        return;
      }
      if (node.type === "Group" && node.kind === "named") {
        if (seen.has(node.name)) this.fail("duplicate_group_name", 'Nome de grupo duplicado: "' + node.name + '" (posição ' + (node.start + 1) + ").", node.start, node.end);
        seen.add(node.name);
      }
      if (node.elements) node.elements.forEach((e) => visit(e, seen));
      if (node.atom) visit(node.atom, seen);
      if (node.operands) node.operands.forEach((op) => op.forEach((e) => visit(e, seen)));
      if (node.items) node.items.forEach((e) => visit(e, seen));
      if (node.body) visit(node.body, seen);
    };
    visit(root, new Set());
  }

  resolveReferences() {
    const names = new Set(this.namedGroups.map((g) => g.name));
    for (const ref of this.refs) {
      if (ref.name !== undefined) {
        if (!names.has(ref.name)) this.fail("invalid_named_reference", "A referência \\k<" + ref.name + "> na posição " + (ref.start + 1) + " aponta para um grupo nomeado que não existe.", ref.start, ref.end);
        continue;
      }
      const d = ref.digits;
      const n = parseInt(d, 10);
      if (n <= this.capturingCount) { ref.ref = n; continue; }
      if (this.unicode) this.fail("invalid_escape", "Escape inválido na posição " + (ref.start + 1) + ": \\" + d + " não corresponde a nenhum grupo de captura.", ref.start, ref.end);
      // legado (Annex B): sem grupo correspondente, \NN é octal; o que não couber vira literal
      let oct = "";
      const maxLen = d[0] <= "3" ? 3 : 2;
      for (const ch of d) { if (oct.length < maxLen && ch <= "7") oct += ch; else break; }
      ref.type = "LegacyNumeric";
      if (oct) {
        ref.value = String.fromCharCode(parseInt(oct, 8));
        ref.control = "octal";
        ref.end = ref.start + 1 + oct.length;
        if (oct.length < d.length) ref.trailingLiteral = d.slice(oct.length);
      } else {
        ref.value = d[0];
        ref.end = ref.start + 2;
        if (d.length > 1) ref.trailingLiteral = d.slice(1);
      }
    }
    this.splitTrailingDigits();
  }

  // \12 com só 1 grupo: "\1" é referência e "2" é literal. Só quando a referência não tem quantificador.
  splitTrailingDigits() {
    const walk = (node) => {
      if (!node || typeof node !== "object") return;
      if (node.type === "Alternative") {
        const out = [];
        for (const el of node.elements) {
          const atom = el.type === "Quantifier" ? el.atom : el;
          if (atom.type === "LegacyNumeric" && atom.trailingLiteral) {
            const litStart = atom.end;
            const lit = { type: "Literal", value: atom.trailingLiteral, start: litStart, end: litStart + atom.trailingLiteral.length };
            if (el.type === "Quantifier") {
              // o quantificador vale para o último caractere literal, não para o octal
              out.push(atom);
              out.push({ ...el, atom: lit, start: lit.start, end: el.end, quantStart: el.quantStart });
            } else {
              out.push(el);
              out.push(lit);
            }
            continue;
          }
          out.push(el);
          walk(el);
        }
        node.elements = out;
        return;
      }
      for (const k of ["body", "atom"]) if (node[k]) walk(node[k]);
      if (node.alternatives) node.alternatives.forEach(walk);
    };
    walk(this.rootBody);
  }
}

function codeOf(a) {
  return a.value.codePointAt(0);
}
function displayChar(a) {
  return a.control === "backspace" ? "\\b" : a.value;
}

function propertyIsValid(kind, body, v) {
  if (!/^[\w=]*$/.test(body)) return false;
  try {
    new RegExp("\\" + kind + "{" + body + "}", v ? "v" : "u");
    return true;
  } catch {
    return false;
  }
}

function parseFlags(flags) {
  const seen = new Set();
  for (const f of flags) {
    if (!VALID_FLAGS.includes(f)) throw new RegexSyntaxError("invalid_flag", 'Flag inválida: "' + f + '". As flags aceitas são d, g, i, m, s, u, v e y.', -1, -1);
    if (seen.has(f)) throw new RegexSyntaxError("duplicate_flag", 'Flag repetida: "' + f + '".', -1, -1);
    seen.add(f);
  }
  if (seen.has("u") && seen.has("v")) throw new RegexSyntaxError("incompatible_flags", "As flags u e v não podem ser usadas juntas.", -1, -1);
}

export function parseRegex(pattern, flags = "") {
  parseFlags(flags);
  return new Parser(pattern, flags).parse();
}

// ===========================================================================
// Explicador — AST -> português (pt-BR)
// Cada nó vira { kind, label, text, start, end, source, children }.
// "text" é um fragmento; o resumo junta os fragmentos em frases.
// ===========================================================================

const LABELS = {
  pattern: "Padrão",
  sequence: "Sequência",
  literal: "Texto literal",
  escape: "Caractere escapado",
  dot: "Ponto",
  classEscape: "Atalho",
  class: "Classe de caracteres",
  range: "Intervalo",
  property: "Propriedade Unicode",
  anchor: "Âncora",
  group: "Grupo",
  lookaround: "Verificação",
  backreference: "Referência",
  quantifier: "Quantificador",
  alternation: "Alternância",
  empty: "Vazio",
};

const CONTROL_NAMES = {
  n: "uma quebra de linha (\\n)",
  r: "um retorno de carro (\\r)",
  t: "uma tabulação (\\t)",
  f: "um avanço de página (\\f)",
  v: "uma tabulação vertical (\\v)",
  nul: "o caractere nulo (\\0)",
  backspace: "o caractere backspace (\\b)",
};

const CLASS_ESCAPE = {
  d: { one: "um dígito", many: "dígitos", detail: "de 0 a 9" },
  D: { one: "um caractere que não é dígito", many: "caracteres que não são dígitos" },
  w: { one: "um caractere de palavra", many: "caracteres de palavra", detail: "letra de A a Z, dígito ou _" },
  W: { one: "um caractere que não é de palavra", many: "caracteres que não são de palavra" },
  s: { one: "um espaço em branco", many: "espaços em branco", detail: "espaço, tabulação, quebra de linha etc." },
  S: { one: "um caractere que não é espaço em branco", many: "caracteres que não são espaços em branco" },
};

const PROPERTY_NAMES = {
  L: "letra", Letter: "letra",
  Lu: "letra maiúscula", Ll: "letra minúscula", Lt: "letra em formato de título", Lm: "letra modificadora", Lo: "outra letra",
  N: "número", Number: "número", Nd: "dígito decimal", Nl: "número em letra", No: "outro número",
  P: "pontuação", Punctuation: "pontuação", S: "símbolo", Symbol: "símbolo", Sc: "símbolo de moeda", Sm: "símbolo matemático",
  Z: "separador", Zs: "espaço", M: "marca", Mn: "marca sem espaçamento", C: "outro caractere (controle, formato etc.)", Cc: "caractere de controle",
  Emoji: "emoji", White_Space: "espaço em branco", Alphabetic: "caractere alfabético", ASCII: "caractere ASCII", Hex_Digit: "dígito hexadecimal",
};

function quote(s) { return '"' + s + '"'; }

function literalName(node) {
  if (node.control && CONTROL_NAMES[node.control]) return { one: CONTROL_NAMES[node.control], many: CONTROL_NAMES[node.control].replace(/^uma? /, "") , special: true };
  if (node.control === "ctrl") return { one: "o caractere de controle " + node.label, many: "caracteres de controle " + node.label, special: true };
  const v = node.value;
  if (/^\p{L}$/u.test(v)) return { one: "a letra " + quote(v), many: "letras " + quote(v) };
  if (/^\p{N}$/u.test(v)) return { one: "o dígito " + quote(v), many: "dígitos " + quote(v) };
  if (v === " ") return { one: "um espaço", many: "espaços" };
  return { one: "o caractere " + quote(v), many: "caracteres " + quote(v) };
}

function classLiteralText(node) {
  if (node.control && CONTROL_NAMES[node.control]) return CONTROL_NAMES[node.control].replace(/^uma? /, "");
  return quote(node.value);
}

function joinPt(parts, conj) {
  if (parts.length === 0) return "";
  if (parts.length === 1) return parts[0];
  return parts.slice(0, -1).join(", ") + " " + conj + " " + parts[parts.length - 1];
}

function num(n, feminine = false) {
  if (n === 1) return feminine ? "uma" : "um";
  if (n === 2 && feminine) return "duas";
  return String(n);
}

// Descreve um átomo como algo contável: { one, many } ou null se complexo.
function countable(node, ctx) {
  switch (node.type) {
    case "LegacyNumeric": {
      const code = node.value.charCodeAt(0);
      if (code < 32 || code === 127) { const t = "o caractere de código " + code; return { one: t, many: "caracteres de código " + code }; }
      return literalName(node);
    }
    case "Literal": {
      if (node.merged) return null;
      return literalName(node);
    }
    case "Dot":
      return ctx.dotAll
        ? { one: "qualquer caractere (inclusive quebra de linha)", many: "caracteres quaisquer (inclusive quebras de linha)" }
        : { one: "qualquer caractere (exceto quebra de linha)", many: "caracteres quaisquer (exceto quebras de linha)" };
    case "CharacterClassEscape": {
      const c = CLASS_ESCAPE[node.kind];
      return { one: c.one + (c.detail ? " (" + c.detail + ")" : ""), many: c.many + (c.detail ? " (" + c.detail + ")" : "") };
    }
    case "CharacterClass":
      return classCountable(node, ctx);
    case "UnicodeProperty":
      return propertyCountable(node);
    case "Backreference":
      return null;
    default:
      return null;
  }
}

function pluralizePt(n) {
  return n.split(" ").map((w) => /^(de|em|que|não|é)$/.test(w) ? w : w.endsWith("l") ? w.slice(0, -1) + "is" : w.endsWith("m") ? w.slice(0, -1) + "ns" : w + "s").join(" ").replace(/( de | em )(\S+?)s$/, "$1$2");
}

function propertyCountable(node) {
  let base;
  if (node.value !== null) {
    const p = node.property;
    if (p === "Script" || p === "sc" || p === "Script_Extensions" || p === "scx") base = "um caractere da escrita " + node.value;
    else base = "um caractere com " + node.property + "=" + node.value;
  } else {
    const n = PROPERTY_NAMES[node.property];
    base = n ? (/^(letra|marca|pontuação)/.test(n) ? "uma " + n : "um " + n) : "um caractere com a propriedade Unicode " + node.property;
    node.pluralNoun = n ? pluralizePt(n) : null;
  }
  if (node.negated) {
    base = "um caractere que não é " + base.replace(/^uma? /, "");
  }
  let many, feminine = false;
  if (node.negated) many = "caracteres que não são " + (node.pluralNoun || (PROPERTY_NAMES[node.property] || "") + "s");
  else if (node.pluralNoun) { many = node.pluralNoun; feminine = /^(letra|marca|pontua)/.test(node.pluralNoun); }
  else many = base.replace(/^uma /, "").replace(/^um /, "");
  if (!node.negated && /^uma /.test(base)) feminine = true;
  return { one: base + " (\\p{" + node.body + "})", many: many + " (\\p{" + node.body + "})", feminine };
}

function classItemText(item, ctx, negated) {
  const conj = negated ? "nem" : "ou";
  switch (item.type) {
    case "ClassLiteral":
    case "Literal":
      return classLiteralText(item);
    case "ClassRange": {
      const a = item.from.value, b = item.to.value;
      if (a === "a" && b === "z") return "letra minúscula de " + quote(a) + " a " + quote(b);
      if (a === "A" && b === "Z") return "letra maiúscula de " + quote(a) + " a " + quote(b);
      if (a === "0" && b === "9") return "dígito de " + quote(a) + " a " + quote(b);
      return "caractere de " + classLiteralText(item.from) + " a " + classLiteralText(item.to);
    }
    case "CharacterClassEscape": {
      const c = CLASS_ESCAPE[item.kind];
      return c.one.replace(/^um /, "").replace(/^uma /, "") + (c.detail ? " (" + c.detail + ")" : "");
    }
    case "UnicodeProperty": {
      const p = propertyCountable(item);
      return p.one.replace(/^uma? /, "");
    }
    case "CharacterClass": {
      const inner = classCountable(item, ctx);
      return "classe aninhada [" + (item.negated ? "^" : "") + "...] (" + inner.one + ")";
    }
    case "ClassStrings":
      return "sequência " + joinPt(item.strings.map((s) => (s === "" ? "vazia" : quote(s))), "ou");
    default:
      return "?";
  }
}

function classCountable(node, ctx) {
  if (node.setOp) {
    const parts = node.operands.map((op) => joinPt(op.map((it) => classItemText(it, ctx, false)), "ou"));
    const word = node.setOp === "intersection" ? " e também em " : " exceto ";
    const body = parts.join(word);
    const prefix = node.negated ? "um caractere que não esteja em " : "um caractere que esteja em ";
    return { one: prefix + body, many: prefix.replace("um caractere", "caracteres") + body };
  }
  const items = node.items;
  if (items.length === 0) {
    return node.negated
      ? { one: "qualquer caractere (a classe [^] negada e vazia aceita tudo)", many: "caracteres quaisquer" }
      : { one: "nada (a classe [] vazia não corresponde a nenhum caractere)", many: "nada" };
  }
  // classe com um único item simples
  if (items.length === 1 && !node.negated) {
    const it = items[0];
    if (it.type === "CharacterClassEscape") {
      const c = CLASS_ESCAPE[it.kind];
      return { one: c.one + (c.detail ? " (" + c.detail + ")" : ""), many: c.many + (c.detail ? " (" + c.detail + ")" : "") };
    }
  }
  const texts = items.map((it) => classItemText(it, ctx, node.negated));
  const list = joinPt(texts, node.negated ? "nem" : "ou");
  const plain = items.every((it) => it.type === "ClassLiteral" || it.type === "Literal" || it.type === "ClassRange");
  if (node.negated) {
    return plain
      ? { one: "um caractere diferente de " + list, many: "caracteres diferentes de " + list }
      : { one: "um caractere que não seja " + list, many: "caracteres que não sejam " + list };
  }
  if (plain && items.length === 1 && items[0].type === "ClassRange") {
    const t = texts[0];
    const fem = t.startsWith("letra");
    return { one: (fem ? "uma " : "um ") + t, many: fem ? t.replace("letra", "letras").replace("minúscula", "minúsculas").replace("maiúscula", "maiúsculas") : t.replace("dígito", "dígitos").replace("caractere", "caracteres"), feminine: fem };
  }
  return plain
    ? { one: "um caractere entre " + list, many: "caracteres entre " + list }
    : { one: "um caractere que seja " + list, many: "caracteres que sejam " + list };
}

function quantifyText(q, c) {
  const { min, max } = q;
  let t;
  if (min === 0 && max === Infinity) t = "zero ou mais " + c.many;
  else if (min === 1 && max === Infinity) t = (c.feminine ? "uma" : "um") + " ou mais " + c.many;
  else if (min === 0 && max === 1) t = c.one + ", opcional";
  else if (max === Infinity) t = num(min) + " ou mais " + c.many;
  else if (min === max) t = min === 1 ? "exatamente " + c.one : "exatamente " + min + " " + c.many;
  else if (min === 0) t = "até " + max + " " + c.many;
  else t = "de " + min + " a " + max + " " + c.many;
  if (!q.greedy) t += ", preferindo o mínimo possível (preguiçoso)";
  return t;
}

function quantifyComplex(q, what) {
  const { min, max } = q;
  let t;
  if (min === 0 && max === Infinity) t = what + ", repetido zero ou mais vezes";
  else if (min === 1 && max === Infinity) t = what + ", repetido uma ou mais vezes";
  else if (min === 0 && max === 1) t = what + ", opcional";
  else if (max === Infinity) t = what + ", repetido " + num(min) + " ou mais vezes";
  else if (min === max) t = what + ", repetido " + (min === 1 ? "exatamente uma vez" : "exatamente " + min + " vezes");
  else if (min === 0) t = what + ", repetido até " + max + " vezes";
  else t = what + ", repetido de " + min + " a " + max + " vezes";
  if (!q.greedy) t += ", preferindo o mínimo possível (preguiçoso)";
  return t;
}

function makeNode(pattern, kind, label, text, start, end, children = []) {
  return { kind, label, text, start, end, source: pattern.slice(start, end), children };
}

function explainNode(node, pattern, ctx) {
  switch (node.type) {
    case "Alternative": {
      const els = mergeLiterals(node.elements);
      if (els.length === 0) return makeNode(pattern, "empty", LABELS.empty, "nada (alternativa vazia, corresponde a um texto vazio)", node.start, node.end);
      const children = els.map((e) => explainNode(e, pattern, ctx));
      if (children.length === 1) return children[0];
      const text = joinSequence(children.map((c) => c.text));
      return makeNode(pattern, "sequence", LABELS.sequence, text, node.start, node.end, children);
    }
    case "Disjunction": {
      const children = node.alternatives.map((a) => explainNode(a, pattern, ctx));
      const parts = children.map((c) => c.text);
      return makeNode(pattern, "alternation", LABELS.alternation, "uma destas alternativas: " + parts.join("; ou "), node.start, node.end, children);
    }
    case "Quantifier": {
      const inner = explainNode(node.atom, pattern, ctx);
      const c = node.atom.type === "Literal" && node.atom.merged ? null : countable(node.atom, ctx);
      let text;
      if (c) text = quantifyText(node, c);
      else {
        const what = complexName(node.atom, inner);
        text = quantifyComplex(node, what);
      }
      const qtext = pattern.slice(node.quantStart, node.end);
      const qchild = makeNode(pattern, "quantifier", LABELS.quantifier, "quantificador " + quote(qtext) + ": " + quantifierMeaning(node), node.quantStart, node.end);
      return makeNode(pattern, inner.kind, inner.label, text, node.start, node.end, [inner, qchild]);
    }
    case "Literal": {
      if (node.merged) {
        return makeNode(pattern, "literal", LABELS.literal, "o texto " + quote(node.value), node.start, node.end);
      }
      const n = literalName(node);
      const kind = node.escaped ? "escape" : "literal";
      return makeNode(pattern, kind, node.escaped ? LABELS.escape : LABELS.literal, n.one, node.start, node.end);
    }
    case "LegacyNumeric": {
      // \N sem grupo correspondente, sem u: octal ou literal
      const code = node.value.charCodeAt(0);
      const shown = code < 32 || code === 127 ? "o caractere de código " + code + " (escape octal \\" + node.digits.slice(0, node.end - node.start - 1) + ")" : "o caractere " + quote(node.value);
      return makeNode(pattern, "escape", LABELS.escape, shown, node.start, node.end);
    }
    case "Dot":
      return makeNode(pattern, "dot", LABELS.dot, countable(node, ctx).one, node.start, node.end);
    case "CharacterClassEscape":
      return makeNode(pattern, "classEscape", LABELS.classEscape + " \\" + node.kind, countable(node, ctx).one, node.start, node.end);
    case "UnicodeProperty":
      return makeNode(pattern, "property", LABELS.property, propertyCountable(node).one, node.start, node.end);
    case "CharacterClass": {
      const c = classCountable(node, ctx);
      const children = [];
      const collect = (items) => {
        for (const it of items) {
          if (it.type === "ClassRange") children.push(makeNode(pattern, "range", LABELS.range, "de " + classLiteralText(it.from) + " a " + classLiteralText(it.to), it.start, it.end));
          else if (it.type === "CharacterClass") children.push(explainNode(it, pattern, ctx));
        }
      };
      collect(node.items || []);
      if (node.operands) node.operands.forEach(collect);
      const label = node.negated ? "Classe de caracteres negada" : LABELS.class;
      return makeNode(pattern, "class", label, c.one, node.start, node.end, children);
    }
    case "Assertion": {
      if (node.kind === "start") return makeNode(pattern, "anchor", LABELS.anchor, ctx.multiline ? "o início do texto ou de uma linha" : "o início do texto", node.start, node.end);
      if (node.kind === "end") return makeNode(pattern, "anchor", LABELS.anchor, ctx.multiline ? "o fim do texto ou de uma linha" : "o fim do texto", node.start, node.end);
      if (node.kind === "wordBoundary") return makeNode(pattern, "anchor", "Limite de palavra", "um limite de palavra (a transição entre um caractere de palavra e outro que não é)", node.start, node.end);
      if (node.kind === "nonWordBoundary") return makeNode(pattern, "anchor", "Limite de palavra", "uma posição que não é limite de palavra", node.start, node.end);
      const inner = explainNode(node.body, pattern, ctx);
      const heads = {
        lookahead: "verificação à frente (lookahead positivo): exige que o que vem a seguir seja",
        negativeLookahead: "verificação à frente negativa (lookahead negativo): exige que o que vem a seguir não seja",
        lookbehind: "verificação atrás (lookbehind positivo): exige que o que vem antes seja",
        negativeLookbehind: "verificação atrás negativa (lookbehind negativo): exige que o que vem antes não seja",
      };
      return makeNode(pattern, "lookaround", LABELS.lookaround, heads[node.kind] + " " + inner.text, node.start, node.end, inner.kind === "sequence" || inner.children.length ? (inner.kind === "sequence" ? inner.children : [inner]) : [inner]);
    }
    case "Group": {
      const inner = explainNode(node.body, pattern, ctx);
      let head, label;
      if (node.kind === "capturing") { head = "o grupo de captura " + node.index; label = "Grupo de captura " + node.index; }
      else if (node.kind === "named") { head = 'o grupo de captura ' + node.index + ' nomeado ' + quote(node.name); label = 'Grupo nomeado "' + node.name + '"'; }
      else if (node.kind === "modifier") {
        const mods = [node.modifiers.add ? "ativa " + node.modifiers.add.split("").join(", ") : "", node.modifiers.remove ? "desativa " + node.modifiers.remove.split("").join(", ") : ""].filter(Boolean).join(" e ");
        head = "o grupo sem captura que " + mods;
        label = "Grupo com modificadores";
      } else { head = "o grupo sem captura"; label = "Grupo sem captura"; }
      const kids = inner.kind === "sequence" ? inner.children : [inner];
      return makeNode(pattern, "group", label, head + ": " + inner.text, node.start, node.end, kids);
    }
    case "Backreference": {
      const text = node.name !== undefined
        ? "o mesmo texto capturado pelo grupo nomeado " + quote(node.name)
        : "o mesmo texto capturado pelo grupo " + node.ref;
      const out = makeNode(pattern, "backreference", LABELS.backreference, text, node.start, node.end);
      return out;
    }
    default:
      return makeNode(pattern, "unknown", "Desconhecido", "trecho não reconhecido", node.start, node.end);
  }
}

function complexName(atom, inner) {
  if (atom.type === "Group") {
    const innerText = inner.text.replace(/^o grupo[^:]*: /, "");
    let name;
    if (atom.kind === "capturing") name = "o grupo de captura " + atom.index;
    else if (atom.kind === "named") name = 'o grupo nomeado ' + quote(atom.name);
    else name = "o grupo sem captura";
    return innerText && innerText !== inner.text ? name + " (" + innerText + ")" : name;
  }
  if (atom.type === "Backreference") return inner.text;
  if (atom.type === "Literal" && atom.merged) return "o texto " + quote(atom.value);
  if (atom.type === "Assertion") return inner.text;
  return inner.text;
}

function quantifierMeaning(q) {
  const { min, max } = q;
  let t;
  if (min === 0 && max === Infinity) t = "zero ou mais vezes";
  else if (min === 1 && max === Infinity) t = "uma ou mais vezes";
  else if (min === 0 && max === 1) t = "zero ou uma vez (opcional)";
  else if (max === Infinity) t = min + " ou mais vezes";
  else if (min === max) t = "exatamente " + min + (min === 1 ? " vez" : " vezes");
  else t = "de " + min + " a " + max + " vezes";
  return t + (q.greedy ? ", guloso (o máximo possível)" : ", preguiçoso (o mínimo possível)");
}

// Junta literais vizinhos: a b c -> "abc"
function mergeLiterals(elements) {
  const out = [];
  for (const el of elements) {
    const prev = out[out.length - 1];
    const isLit = el.type === "Literal" && !el.control;
    if (isLit && prev && prev.type === "Literal" && !prev.control && prev.end === el.start) {
      if (!prev.merged) { prev.merged = true; prev.parts = 1; }
      prev.value += el.value;
      prev.end = el.end;
      prev.parts++;
      continue;
    }
    out.push(isLit ? { ...el } : el);
  }
  for (const o of out) if (o.merged && o.parts === 1) o.merged = false;
  return out;
}

function startsWithArticle(t) {
  return /^(um|uma|o|a|os|as)\s/.test(t);
}

function joinSequence(parts) {
  return parts.map((p, i) => {
    if (i === 0) return p;
    if (/^o /.test(p)) return "seguido d" + p;
    if (/^a /.test(p)) return "seguido d" + p;
    return "seguido de " + p;
  }).join(", ");
}

function capitalize(s) { return s.charAt(0).toUpperCase() + s.slice(1); }

function buildSummary(ast, ctx, bodyText) {
  const body = ast.body;
  const alts = body.type === "Disjunction" ? body.alternatives : [body];
  const anchoredStart = alts.every((a) => a.elements[0] && a.elements[0].type === "Assertion" && a.elements[0].kind === "start");
  const anchoredEnd = alts.every((a) => {
    const last = a.elements[a.elements.length - 1];
    const target = last && last.type === "Quantifier" ? null : last;
    return target && target.type === "Assertion" && target.kind === "end";
  });
  if (ast.end === 0) return "O padrão está vazio: corresponde a um texto vazio em qualquer posição.";
  if (anchoredStart && anchoredEnd) return "Corresponde ao texto inteiro, do início ao fim: " + bodyText + ".";
  if (anchoredStart) return "Corresponde a partir do início do texto: " + bodyText + ".";
  if (anchoredEnd) return "Procura, terminando no fim do texto: " + bodyText + ".";
  return "Procura, em qualquer posição do texto: " + bodyText + ".";
}

/**
 * Explica uma regex JavaScript em português.
 * @param {string} pattern padrão sem as barras delimitadoras
 * @param {string} flags flags, ex.: "gi"
 */
export function explainRegex(pattern, flags = "") {
  pattern = String(pattern ?? "");
  flags = String(flags ?? "");
  let ast;
  try {
    ast = parseRegex(pattern, flags);
  } catch (e) {
    if (!(e instanceof RegexSyntaxError)) throw e;
    const position = e.start < 0 ? 0 : e.start + 1;
    const error = { code: e.code, message: e.message, start: e.start, end: e.end, position };
    return { ok: false, pattern, flags, error, text: "Expressão inválida: " + e.message };
  }
  // rede de segurança: se o motor nativo rejeitar algo que aceitamos, não explicamos errado
  try {
    new RegExp(pattern, flags);
  } catch (e) {
    const error = { code: "invalid_pattern", message: "Expressão inválida: " + e.message.replace(/^Invalid regular expression: /, ""), start: 0, end: pattern.length, position: 1 };
    return { ok: false, pattern, flags, error, text: error.message };
  }
  const ctx = {
    multiline: flags.includes("m"),
    dotAll: flags.includes("s"),
    ignoreCase: flags.includes("i"),
    unicode: flags.includes("u") || flags.includes("v"),
  };
  const bodyNode = explainNode(ast.body, pattern, ctx);
  const children = bodyNode.kind === "sequence" ? bodyNode.children : [bodyNode];
  const tree = makeNode(pattern, "pattern", LABELS.pattern, bodyNode.text, 0, pattern.length, pattern.length ? children : []);
  const summary = buildSummary(ast, ctx, bodyNode.text);
  const flagsExplained = [...flags].map((f) => ({ flag: f, text: FLAG_TEXT[f] }));
  let text = summary;
  if (flagsExplained.length) text += "\nFlags: " + flagsExplained.map((f) => f.text).join("; ") + ".";
  return { ok: true, pattern, flags, summary, text, tree, flagsExplained, ast };
}

/** Versão em lista indentada da árvore, útil para depuração ou saída em texto. */
export function formatTree(tree, depth = 0) {
  const line = "  ".repeat(depth) + tree.source.padEnd(Math.max(1, 14 - depth * 2)) + " " + tree.text;
  return [depth === 0 ? tree.source + "  " + tree.text : line, ...tree.children.map((c) => formatTree(c, depth + 1))].join("\n");
}
