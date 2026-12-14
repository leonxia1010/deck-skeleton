import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { byCodePoint } from "../deck/chars.ts";
import { readConfig, readRaw, type Config } from "../deck/config.ts";
import { DeckError } from "../deck/error.ts";
import { pageName } from "../deck/names.ts";
import { formatForge } from "./format.ts";

export type Json = null | boolean | number | string | Json[] | Raw;
export type Raw = { [key: string]: Json };
export type Block = Raw & { id: string };
export type Audience = string[] | null;
export type Note = { text: string; for: Audience };
export type Side = { title: string | null; blocks: Block[]; notes: Note[] };
export type Page = { file: string; name: string; for: Audience; hidden: boolean; master: boolean; bg: string | null; sides: Map<string, Side>; raw: Raw };
export type Deck = {
  root: string; config: Config; width: number; height: number; langs: string[]; theme: Raw | null; st: string | null;
  styles: Map<string, string>; guides: Json[] | null; master: Map<string, Block[]>; pages: Page[]; raw: Raw; stamped: string[];
};

export const DECK_FILE = "deck.forge";
const SCHEMA = "deck.v1";

const fail = (msg: string): never => {
  throw new DeckError(msg);
};

function isRaw(v: Json | undefined): v is Raw {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function readJson(path: string, label: string): Raw {
  let data: Json;
  try {
    data = JSON.parse(readFileSync(path, "utf8"));
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
    return fail(`${label} 写坏了，不是合法的 JSON（${e.message}）`);
  }
  return isRaw(data) ? data : fail(`${label} 最外层要是 {…}`);
}

function audience(v: Json | undefined, where: string): Audience {
  if (v === undefined || v === null) return null;
  if (!Array.isArray(v) || !v.every(a => typeof a === "string")) return fail(`${where} 的 for 要写成给谁看的列表，如 ["internal"]`);
  return v as string[];
}

function flag(v: Json | undefined, fallback: boolean, where: string): boolean {
  if (v === undefined || v === null) return fallback;
  return typeof v === "boolean" ? v : fail(`${where} 要写 true 或 false`);
}

function blockList(v: Json | undefined, where: string): Raw[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) return fail(`${where} 要写成块的列表 […]`);
  v.forEach((b, k) => {
    if (!isRaw(b)) fail(`${where} 第 ${k + 1} 块要是 {…}`);
    const block = b as Raw;
    audience(block.for, `${where} 第 ${k + 1} 块`);
    if (block.group !== undefined) blockList(block.group, `${where} 第 ${k + 1} 块的 group`);
  });
  return v as Raw[];
}

function stamp(lists: Raw[][]): number {
  const taken = new Set<string>();
  const visit = (list: Raw[], f: (list: Raw[], k: number) => void) =>
    list.forEach((_, k) => {
      f(list, k);
      const kids = list[k]!.group;
      if (Array.isArray(kids)) visit(kids as Raw[], f);
    });
  lists.forEach(list => visit(list, (l, k) => {
    const id = l[k]!.id;
    if (typeof id === "string" && id) taken.add(id);
  }));
  let next = 0, count = 0;
  const fresh = () => {
    do next += 1;
    while (taken.has(`b${next}`));
    taken.add(`b${next}`);
    return `b${next}`;
  };
  for (const list of lists) {
    const seen = new Set<string>();
    visit(list, (l, k) => {
      const { id, ...rest } = l[k]!;
      if (typeof id === "string" && id && !seen.has(id)) {
        seen.add(id);
        return;
      }
      const made = fresh();
      seen.add(made);
      l[k] = { id: made, ...rest };
      count += 1;
    });
  }
  return count;
}

export function expandSt(st: string, styles: ReadonlyMap<string, string>, where: string): string {
  if (!st.includes("@")) return st;
  return st.split(",").map(t => t.trim()).filter(Boolean).map(t => {
    if (!t.startsWith("@")) return t;
    const name = t.slice(1).trim();
    const known = styles.get(name);
    if (known === undefined) return fail(`${where}：没有叫 @${name} 的样式。deck.forge 的 styles 里有：${[...styles.keys()].join("、") || "（空）"}`);
    return known;
  }).join(", ");
}

export function expandTree(node: Json, styles: ReadonlyMap<string, string>, where: (id: string | null) => string, id: string | null = null): Json {
  if (Array.isArray(node)) return node.map(x => expandTree(x, styles, where, id));
  if (!isRaw(node)) return node;
  const own = typeof node.id === "string" ? node.id : id;
  return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, k === "st" && typeof v === "string" ? expandSt(v, styles, where(own)) : expandTree(v, styles, where, own)]));
}

function stylesIn(v: Json | undefined): Map<string, string> {
  if (v === undefined || v === null) return new Map();
  if (!isRaw(v)) return fail(`${DECK_FILE} 的 styles 要写成 {"样式名": "22pt, bold, #tx1"}`);
  return new Map(Object.entries(v).map(([name, st]) => {
    if (typeof st !== "string") fail(`${DECK_FILE} 的 styles.${name} 要写成文字，如 "22pt, bold, #tx1"`);
    if ((st as string).includes("@")) fail(`${DECK_FILE} 的 styles.${name} 里不能再写 @样式名`);
    return [name, st as string];
  }));
}

function langsIn(v: Json | undefined): string[] {
  if (!Array.isArray(v) || !v.length || !v.every(l => typeof l === "string" && l)) return fail(`${DECK_FILE} 要写 langs：这份稿子有哪几种语言，第一种是默认语言，如 ["zh", "en"]`);
  if (new Set(v).size !== v.length) fail(`${DECK_FILE} 的 langs 里有重复的语言`);
  return v as string[];
}

function size(v: Json | undefined, key: string): number {
  return typeof v === "number" && v > 0 ? v : fail(`${DECK_FILE} 的 ${key} 要写正数（pt）`);
}

function notesIn(v: Json | undefined, where: string): Note[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) return fail(`${where} 的 notes 要写成 [{"text": "…"}]`);
  return v.map((n, k) => {
    const here = `${where} 的第 ${k + 1} 条讲稿`;
    if (!isRaw(n) || typeof n.text !== "string") return fail(`${here} 要写成 {"text": "…"}`);
    return { text: n.text, for: audience(n.for, here) };
  });
}

function readPage(root: string, file: string, langs: string[]): { page: Page; lists: Raw[][] } {
  const label = `pages/${file}`;
  const raw = readJson(join(root, "pages", file), label);
  const hidden = flag(raw.hidden, false, `${label} 的 hidden`);
  const present: [string, Raw][] = [];
  for (const l of langs) {
    const side = raw[l];
    if (side === undefined || side === null) {
      if (!hidden) fail(`${label} 缺 ${l}：每种语言都要有 {"blocks": […]}，不想放的页写 "hidden": true`);
      continue;
    }
    if (!isRaw(side)) fail(`${label} 的 ${l} 要写成 {"blocks": […], "notes": […]}`);
    present.push([l, side as Raw]);
  }
  const lists = present.map(([l, side]) => {
    side.blocks = blockList(side.blocks, `${label} 的 ${l}.blocks`);
    return side.blocks as Raw[];
  });
  const bg = raw.bg_color;
  if (bg !== undefined && bg !== null && typeof bg !== "string") fail(`${label} 的 bg_color 要写颜色，如 "#FFFFFF"`);
  const page: Page = {
    file, name: pageName(file), for: audience(raw.for, label), hidden, master: flag(raw.master, true, `${label} 的 master`), bg: (bg as string | undefined) ?? null, raw,
    sides: new Map(langs.map(l => [l, { title: null, blocks: [], notes: [] }])),
  };
  return { page, lists };
}

function fillSides(page: Page): void {
  const label = `pages/${page.file}`;
  for (const l of page.sides.keys()) {
    const side = page.raw[l];
    if (!isRaw(side)) continue;
    const title = side.title;
    if (title !== undefined && title !== null && typeof title !== "string") fail(`${label} 的 ${l}.title 要写成文字`);
    page.sides.set(l, { title: (title as string | undefined) ?? null, blocks: side.blocks as Block[], notes: notesIn(side.notes, `${label} 的 ${l}`) });
  }
}

export function withPage(deck: Deck, file: string, raw: Raw): Deck {
  const page = deck.pages.find(p => `pages/${p.file}` === file);
  if (!page) return deck;
  page.raw = raw;
  fillSides(page);
  return deck;
}

function pageFiles(root: string): string[] {
  const dir = join(root, "pages");
  return existsSync(dir) ? readdirSync(dir).filter(n => n.endsWith(".forge")).sort(byCodePoint) : [];
}

function configOf(root: string, langs: string[]): Config {
  const raw = readRaw(root);
  if (raw.langs !== undefined && JSON.stringify(raw.langs) !== JSON.stringify(langs)) fail(`deck.json 和 ${DECK_FILE} 的 langs 不一样。forge 版只看 ${DECK_FILE} 的，删掉 deck.json 里的 langs`);
  return readConfig(root, { ...raw, langs });
}

export function loadDeck(root: string): Deck {
  const path = join(root, DECK_FILE);
  if (!existsSync(path)) fail(`${root} 里没有 ${DECK_FILE}，这里不是 forge 版的稿子目录`);
  const raw = readJson(path, DECK_FILE);
  if (raw.schema !== SCHEMA) fail(`${DECK_FILE} 的 schema 要写 "${SCHEMA}"`);
  const langs = langsIn(raw.langs);
  const theme = raw.theme ?? null;
  if (theme !== null && !isRaw(theme)) fail(`${DECK_FILE} 的 theme 要写成 {"colors": {…}, "fonts": {…}}`);
  const st = raw.st ?? null;
  if (st !== null && typeof st !== "string") fail(`${DECK_FILE} 的 st 要写成文字`);
  const guides = raw.guides ?? null;
  if (guides !== null && !Array.isArray(guides)) fail(`${DECK_FILE} 的 guides 要写成 [{"orient": "v", "pos": 56}]`);
  const masterRaw = isRaw(raw.master) ? raw.master : (raw.master ?? null) === null ? null : fail(`${DECK_FILE} 的 master 要按语言写，如 {"zh": […], "en": […]}`);
  const lists = langs.map(l => {
    if (masterRaw === null) return [];
    if (!(l in masterRaw)) fail(`${DECK_FILE} 的 master 缺 ${l}，没有母版就写 "${l}": []`);
    return (masterRaw[l] = blockList(masterRaw[l], `${DECK_FILE} 的 master.${l}`));
  });
  const stamped: string[] = [];
  if (stamp(lists)) stamped.push(DECK_FILE);
  const master = new Map(langs.map(l => [l, (masterRaw?.[l] ?? []) as Block[]]));
  const styles = stylesIn(raw.styles);
  const files = pageFiles(root);
  if (!files.length) fail("pages/ 里没有 .forge 页面");
  const pages = files.map(file => {
    const { page, lists } = readPage(root, file, langs);
    if (stamp(lists)) stamped.push(`pages/${file}`);
    fillSides(page);
    return page;
  });
  for (const [k, p] of pages.entries()) {
    const twin = pages.findIndex(q => q.name === p.name);
    if (twin < k && !(p.hidden || pages[twin]!.hidden)) fail(`页面名字重复：${p.name}（文件名去掉开头的数字后要各不相同）`);
  }
  const deck: Deck = {
    root, config: configOf(root, langs), width: size(raw.width, "width"), height: size(raw.height, "height"), langs,
    theme: theme as Raw | null, st: st as string | null, styles, guides: guides as Json[] | null, master, pages, raw, stamped,
  };
  checkStyles(deck);
  return deck;
}

export function blockWhere(file: string, lang: string): (id: string | null) => string {
  return id => `${file} 的 ${lang} 里${id ? `的块 ${id}` : ""}`;
}

function checkStyles(deck: Deck): void {
  if (deck.st !== null) expandSt(deck.st, deck.styles, `${DECK_FILE} 的 st`);
  for (const [l, blocks] of deck.master) expandTree(blocks, deck.styles, blockWhere(`${DECK_FILE} 的 master`, l));
  for (const p of deck.pages) for (const [l, side] of p.sides) expandTree(side.blocks, deck.styles, blockWhere(`pages/${p.file}`, l));
}

export function deckFiles(deck: Deck): string[] {
  return [DECK_FILE, ...deck.pages.map(p => `pages/${p.file}`)];
}

export function save(deck: Deck, files: readonly string[]): string[] {
  return files.filter(file => {
    const path = join(deck.root, file);
    const text = formatForge(file === DECK_FILE ? deck.raw : deck.pages.find(p => `pages/${p.file}` === file)!.raw);
    if (readFileSync(path, "utf8") === text) return false;
    writeFileSync(path, text);
    return true;
  });
}

export function saveIds(deck: Deck): string[] {
  return save(deck, deck.stamped);
}
