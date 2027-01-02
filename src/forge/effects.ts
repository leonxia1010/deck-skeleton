import { tokenizer, TokenType } from "@csstools/css-tokenizer";
import { type Deck, isRaw, type Json, type Page } from "./deck.ts";
import { type Shelf, textOf, wrongFile } from "./shelf.ts";
import { pack } from "./webfile.ts";
import { EFFECT_GIVEN } from "./web/effects.ts";

const KINDS = {
  css: { example: "assets/web/sales.css", name: /\.css$/i, what: " CSS 文件", wrong: cssFault },
  js: { example: "assets/web/sales.js", name: /\.js$/i, what: " JS 文件", wrong: jsFault },
} as const;
type Kind = keyof typeof KINDS;
const PAIRS = [
  ["花括号", [TokenType.OpenCurly], TokenType.CloseCurly],
  ["方括号", [TokenType.OpenSquare], TokenType.CloseSquare],
  ["圆括号", [TokenType.OpenParen, TokenType.Function], TokenType.CloseParen],
] as const;

const isKind = (key: string): key is Kind => Object.hasOwn(KINDS, key);

export function effectsOf({ raw: { web } }: Page): [key: Kind, path: string][] {
  return isRaw(web)
    ? Object.entries(web).flatMap(([key, path]) =>
        isKind(key) && typeof path === "string" ? [[key, path] as [Kind, string]] : [],
      )
    : [];
}

export const effectFiles = (deck: Deck) => deck.pages.flatMap(effectsOf);

function cssFault(text: string): string | null {
  const torn = new Set<number>(),
    open: { what: string; line: number }[] = [];
  const tokens = tokenizer(
    { css: text },
    { onParseError: ({ sourceStart }) => void torn.add(sourceStart) },
  );
  let line = 1;
  while (!tokens.endOfFile()) {
    const token = tokens.nextToken(),
      [type, said, start] = token;
    if (type === TokenType.AtKeyword && token[4].value.toLowerCase() === "import")
      return "里不能写 @import，把那份样式直接写进来";
    if (torn.has(start) && type !== TokenType.EOF)
      return `写坏了：第 ${line} 行，引号、注释或 url(…) 没写完`;
    const opens = PAIRS.find(([, types]) => (types as readonly TokenType[]).includes(type)),
      closes = PAIRS.find(([, , end]) => end === type);
    if (opens) open.push({ what: opens[0], line });
    const met = closes && open.at(-1);
    if (closes && !met) return `里的${closes[0]}没配对：第 ${line} 行多了一个`;
    if (met && met.what !== closes[0]) break;
    if (met) open.pop();
    line += said.split("\n").length - 1;
  }
  const last = open.at(-1);
  return last ? `里的${last.what}没配对：第 ${last.line} 行那个没关上` : null;
}

function jsFault(text: string): string | null {
  try {
    const js = new Bun.Transpiler({ loader: "js" });
    if (js.scanImports(text).length || js.scan(text).exports.length)
      return "里不能写 import、export，整个文件就是翻到这一页时跑的那一段";
    new Function(...EFFECT_GIVEN, text);
    return null;
  } catch (e) {
    const { message, position } =
      (e as { errors?: BuildMessage[] }).errors?.[0] ?? (e as BuildMessage);
    return `写坏了：${position ? `第 ${position.line} 行，` : ""}${message}`;
  }
}

function faultsOf(shelf: Shelf, key: Kind, value: Json): string[] {
  const { example, name, what, wrong } = KINDS[key],
    bad = wrongFile(shelf, value, key, example, name, what);
  if (bad) return [bad];
  const path = value as string,
    why = wrong(textOf(shelf.read(path)));
  return why ? [`${path} ${why}`] : pack(shelf, path).wrong;
}

export function effectFaults(shelf: Shelf, { raw: { web } }: Page): string[] {
  if (web === undefined || web === null) return [];
  if (!isRaw(web))
    return [`要写成 {"css": "${KINDS.css.example}", "js": "${KINDS.js.example}"}，两样都可以不写`];
  return Object.entries(web).flatMap(([key, value]) =>
    isKind(key) ? faultsOf(shelf, key, value) : [`里没有 ${key} 这一项，只能写 css 和 js`],
  );
}
