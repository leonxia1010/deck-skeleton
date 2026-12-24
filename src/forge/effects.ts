import { DeckError } from "../deck/error.ts";
import { type Deck, isRaw, type Page } from "./deck.ts";
import { pack, wrongFile } from "./webfile.ts";
import { EFFECT_GIVEN } from "./web/effects.ts";

const KINDS = { css: { example: "assets/web/sales.css", name: /\.css$/i, what: " CSS 文件", wrong: cssFault }, js: { example: "assets/web/sales.js", name: /\.js$/i, what: " JS 文件", wrong: jsFault } } as const;
type Kind = keyof typeof KINDS;
const QUOTED = /\/\*[\s\S]*?\*\/|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|url\([^)"']*\)/g;

const isKind = (key: string): key is Kind => Object.hasOwn(KINDS, key);

export function effectsOf({ raw: { web } }: Page): [key: Kind, path: string][] {
  return isRaw(web) ? Object.entries(web).flatMap(([key, path]) => (isKind(key) && typeof path === "string" ? [[key, path] as [Kind, string]] : [])) : [];
}

export const effectFiles = (deck: Deck) => deck.pages.flatMap(effectsOf);

function cssFault(text: string): string | null {
  const bare = text.replace(QUOTED, "");
  if (/@import\b/i.test(bare)) return "里不能写 @import，把那份样式直接写进来";
  let depth = 0;
  for (const mark of bare.replace(/[^{}]/g, "")) if ((depth += mark === "{" ? 1 : -1) < 0) break;
  return depth ? "里的花括号没配对" : null;
}

function jsFault(text: string): string | null {
  try {
    const { imports, exports } = new Bun.Transpiler({ loader: "js" }).scan(text);
    if (imports.length || exports.length) return "里不能写 import、export，整个文件就是翻到这一页时跑的那一段";
    new Function(...EFFECT_GIVEN, text);
    return null;
  } catch (e) {
    const { message, position } = (e as { errors?: BuildMessage[] }).errors?.[0] ?? (e as BuildMessage);
    return `写坏了：${position ? `第 ${position.line} 行，` : ""}${message}`;
  }
}

function faultOf(root: string, key: Kind, value: unknown): string | null {
  const { example, name, what, wrong } = KINDS[key], bad = wrongFile(root, value, key, example, name, what);
  if (bad) return bad;
  try {
    const why = wrong(pack(root, value as string).text);
    return why && `${value} ${why}`;
  } catch (e) {
    if (!(e instanceof DeckError)) throw e;
    return e.message;
  }
}

export function effectFaults(deck: Deck): string[] {
  return deck.pages.flatMap(({ file, raw: { web } }) => {
    const where = `pages/${file} 的 web`;
    if (web === undefined || web === null) return [];
    if (!isRaw(web)) return [`${where} 要写成 {"css": "${KINDS.css.example}", "js": "${KINDS.js.example}"}，两样都可以不写`];
    return Object.entries(web).flatMap(([key, value]) => {
      const why = isKind(key) ? faultOf(deck.root, key, value) : `里没有 ${key} 这一项，只能写 css 和 js`;
      return why ? [`${where}：${why}`] : [];
    });
  });
}
