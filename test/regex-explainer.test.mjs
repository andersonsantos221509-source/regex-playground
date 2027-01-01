// Verificação do motor de explicação: node test/regex-explainer.test.mjs
import assert from "node:assert/strict";
import { explainRegex } from "../src/regex-explainer.js";

let passed = 0;
function check(name, fn) {
  try { fn(); passed++; } catch (e) { console.error("FALHOU:", name, "\n ", e.message); process.exitCode = 1; }
}
const text = (p, f = "") => { const r = explainRegex(p, f); assert.equal(r.ok, true, r.ok ? "" : r.text); return r.summary; };

const expected = [
  ["\\d", "", "um dígito"],
  ["\\d{2,4}", "", "de 2 a 4 dígitos"],
  ["\\d+", "", "um ou mais dígitos"],
  ["\\d*", "", "zero ou mais dígitos"],
  ["\\d?", "", "um dígito (de 0 a 9), opcional"],
  ["\\w+?", "", "um ou mais caracteres de palavra (letra de A a Z, dígito ou _), preferindo o mínimo possível (preguiçoso)"],
  ["[abc]", "", "um caractere entre \"a\", \"b\" ou \"c\""],
  ["[^0-9]", "", "um caractere diferente de dígito de \"0\" a \"9\""],
  ["^abc$", "", "Corresponde ao texto inteiro, do início ao fim: o início do texto, seguido do texto \"abc\", seguido do fim do texto."],
  ["a|b", "", "uma destas alternativas: a letra \"a\"; ou a letra \"b\""],
  ["(ab)+", "", "o grupo de captura 1 (o texto \"ab\"), repetido uma ou mais vezes"],
  ["(?:ab){3}", "", "o grupo sem captura (o texto \"ab\"), repetido exatamente 3 vezes"],
  ["(?<ano>\\d{4})", "", "o grupo de captura 1 nomeado \"ano\": exatamente 4 dígitos (de 0 a 9)"],
  ["(\\w)\\1", "", "o grupo de captura 1: um caractere de palavra (letra de A a Z, dígito ou _), seguido do mesmo texto capturado pelo grupo 1"],
  ["foo(?=bar)", "", "o texto \"foo\", seguido de verificação à frente (lookahead positivo): exige que o que vem a seguir seja o texto \"bar\""],
  ["(?<!x)\\d", "", "verificação atrás negativa (lookbehind negativo): exige que o que vem antes não seja a letra \"x\", seguido de um dígito (de 0 a 9)"],
  ["\\p{L}+", "u", "uma ou mais letras (\\p{L})"],
];
for (const [p, f, want] of expected) {
  check(p + "/" + f, () => { const t = text(p, f); assert.ok(t.includes(want), "esperava conter: " + want + "\n  obteve: " + t); });
}

check("flags explicadas", () => { const r = explainRegex("a", "gi"); assert.equal(r.flagsExplained.length, 2); assert.match(r.text, /Flags: g/); });

const errors = [
  ["(a", "", "unterminated_group", 1],
  ["a)", "", "unmatched_paren", 2],
  ["[a", "", "unterminated_class", 1],
  ["[z-a]", "", "range_order", 2],
  ["a**", "", "nothing_to_repeat", 3],
  ["^*", "", "nothing_to_repeat", 2],
  ["a{3,2}", "", "quantifier_order", 2],
  ["a\\", "", "trailing_backslash", 2],
  ["(?<a>x)(?<a>y)", "", "duplicate_group_name", 8],
  ["\\1", "u", "invalid_escape", 1],
  ["abc", "q", "invalid_flag", 0],
  ["abc", "gg", "duplicate_flag", 0],
  ["abc", "uv", "incompatible_flags", 0],
];
for (const [p, f, code, pos] of errors) {
  check("erro " + p + "/" + f, () => {
    const r = explainRegex(p, f);
    assert.equal(r.ok, false, "deveria falhar");
    assert.equal(r.error.code, code);
    assert.equal(r.error.position, pos);
    assert.match(r.error.message, /[ãáéíóúçêõ]|inválid|posição|falta|fechad|repetir|maior|duplicad|Flag|flags/i);
  });
}

// Concordância com o motor nativo: aceita/rejeita os mesmos padrões.
check("paridade com RegExp nativo", () => {
  const pats = ["abc", "\\d+", "[a-z]", "(?<n>a)\\k<n>", "a{2,4}?", "(?=a)+", "(?<=a)*", "a{", "{", "]", "\\1", "(a)\\1", "[a-\\d]", "\\p{L}", "[]", "[]]", "\\c", "a{,3}", "(?i:a)", "\\u{41}", "\\k<a>", "(a)\\12", "\\8", "[\\b]", "(?i)a", "a)", "(?<1a>x)"];
  for (const p of pats) for (const f of ["", "u", "v"]) {
    let native = true; try { new RegExp(p, f); } catch { native = false; }
    const ours = explainRegex(p, f).ok;
    assert.equal(ours, native, JSON.stringify(p) + "/" + f + " nativo=" + native + " nosso=" + ours);
  }
});

check("intervalos de origem na árvore", () => {
  const r = explainRegex("a(\\d+)", "");
  const g = r.tree.children[1];
  assert.equal(r.tree.source, "a(\\d+)");
  assert.equal(g.start, 1); assert.equal(g.end, 6); assert.equal(g.source, "(\\d+)");
});

console.log(passed + " verificações passaram" + (process.exitCode ? " (com falhas)" : ""));
