# Bibliotecas JS essenciais

## 1. Parsing: [@eslint-community/regexpp](https://github.com/eslint-community/regexpp)
Gera a AST da regex, base da explicação em português.

```bash
npm i @eslint-community/regexpp
```
```js
import { RegExpParser } from "@eslint-community/regexpp";
const ast = new RegExpParser().parseLiteral("/a+b/g");
console.log(ast.pattern.alternatives[0].elements);
```

## 2. Highlight: [Prism.js](https://prismjs.com/) (componente `regex`)
Coloração de sintaxe leve para a regex digitada.

```bash
npm i prismjs
```
```js
import Prism from "prismjs";
import "prismjs/components/prism-regex";
const html = Prism.highlight("a+b", Prism.languages.regex, "regex");
```

## 3. Diagrama: [railroad-diagrams](https://github.com/tabatkins/railroad-diagrams)
Desenha a regex como diagrama SVG a partir da AST.

```bash
npm i railroad-diagrams
```
```js
import rr from "railroad-diagrams";
const { Diagram, OneOrMore, Terminal } = rr;
const svg = Diagram(OneOrMore(Terminal("a")), Terminal("b")).toString();
```
