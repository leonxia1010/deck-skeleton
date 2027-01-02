import { randomInt } from "node:crypto";
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { byCodePoint } from "../deck/chars.ts";
import { DEFAULT_VERSIONS, readConfig, readRaw, type Config } from "../deck/config.ts";
import { keepIn, readIn } from "../deck/assets.ts";
import { BrokenFile, DeckError } from "../deck/error.ts";
import { pageName } from "../deck/names.ts";
import { textAt } from "../deck/read.ts";
import { type ColorMap, SCHEME_COLORS, type SchemeColor } from "../pptx/theme.ts";
import { truthy } from "../python.ts";
import { formatForge } from "./format.ts";
import { sectionName } from "./sections.ts";
import { isRaw } from "./shape.ts";
import { variantFiles, variantIn } from "./variants.ts";
import { walk } from "./walk.ts";

export { isRaw };

export type Json = null | boolean | number | string | Json[] | Raw;
export type Raw = { [key: string]: Json };
export type Block = Raw & { id: string };
export type Audience = string[] | null;
export type Note = { text: string; for: Audience };
export type Side = { title: string | null; blocks: Block[]; notes: Note[] };
export type Page = {
  file: string;
  name: string;
  for: Audience;
  hidden: boolean;
  master: boolean;
  layout: string | null;
  bg: string | null;
  section: string | null;
  sides: Map<string, Side>;
  raw: Raw;
};
export type From = string | { name: string; nth: number };
export type Layer = {
  from: From | null;
  colorMap: ColorMap | null;
  bg: string | null;
  bgImage: string | null;
  master: boolean;
  blocks: Map<string, Block[]>;
};
export type Deck = {
  root: string;
  home: string;
  config: Config;
  width: number;
  height: number;
  langs: string[];
  theme: Raw | null;
  st: string | null;
  styles: Map<string, string>;
  guides: Json[] | null;
  master: Layer;
  layouts: Map<string, Layer>;
  imported: string | null;
  converted: string[];
  pages: Page[];
  raw: Raw;
  stamped: string[];
};

export const DECK_FILE = "deck.forge";
export const CONFIG_FILE = "deck.json";
const SCHEMA = "deck.v1";
const VERSIONS = { internal: DEFAULT_VERSIONS.internal, external: DEFAULT_VERSIONS.external };
const ID_CHARS = "abcdefghijklmnopqrstuvwxyz0123456789",
  ID_LENGTH = 6;

const fail = (msg: string): never => {
  throw new DeckError(msg);
};

function readJson(root: string, label: string): Raw {
  let data: Json;
  readIn(root, label);
  try {
    data = JSON.parse(textAt(join(root, label)));
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
    return fail(`${label} 写坏了，不是合法的 JSON（${e.message}）`);
  }
  return isRaw(data) ? data : fail(`${label} 最外层要是 {…}`);
}

export function parseRaw(text: string, file: string): Raw {
  let data: Json;
  try {
    data = JSON.parse(text);
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
    throw new BrokenFile(`${file} 写坏了，不是合法的 JSON（${e.message}）。改好以后再试`);
  }
  if (!isRaw(data)) throw new BrokenFile(`${file} 最外层要是 {…}`);
  return data;
}

function audience(v: Json | undefined, where: string): Audience {
  if (v === undefined || v === null) return null;
  if (!Array.isArray(v) || !v.every(a => typeof a === "string"))
    return fail(`${where} 的 for 要写成给谁看的列表，如 ["internal"]`);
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

function keeps(list: Raw[], where: string, allowed: boolean): void {
  list.forEach((b, k) => {
    const here = `${where} 第 ${k + 1} 块`;
    if (b.keep === undefined) return;
    if (!allowed) fail(`${here} 是原件（keep），原件只能在母版和版式里`);
    if (typeof b.keep !== "number") fail(`${here} 的 keep 要写模板里形状的编号`);
    const box = b.bbox;
    if (!Array.isArray(box) || box.length !== 4 || !box.every(n => typeof n === "number"))
      fail(`${here} 是原件，要写 bbox`);
  });
  list.forEach((b, k) => {
    if (Array.isArray(b.group)) keeps(b.group as Raw[], `${where} 第 ${k + 1} 块的 group`, false);
  });
}

export function idMaker(root: string, staged: () => Iterable<Json>): () => string {
  let texts: string[] | null = null;
  const made = new Set<string>();
  return () => {
    texts ??= [
      ...[...staged()].map(raw => JSON.stringify(raw)),
      ...[
        DECK_FILE,
        "review/changes.json",
        "review/comments.json",
        ...pageFiles(root).map(f => `pages/${f}`),
        ...variantFiles(root),
      ]
        .map(f => join(root, f))
        .filter(existsSync)
        .map(textAt),
    ];
    let id: string;
    do
      id =
        "b" +
        Array.from({ length: ID_LENGTH }, () => ID_CHARS[randomInt(ID_CHARS.length)]).join("");
    while (made.has(id) || texts.some(text => text.includes(`"${id}"`)));
    made.add(id);
    return id;
  };
}

function stamp(lists: Raw[][], fresh: () => string): boolean {
  const visit = (list: Raw[], f: (list: Raw[], k: number) => void) =>
    list.forEach((_, k) => {
      f(list, k);
      const kids = list[k]!.group;
      if (Array.isArray(kids)) visit(kids as Raw[], f);
    });
  let stamped = false;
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
      stamped = true;
    });
  }
  return stamped;
}

export function expandSt(st: string, styles: ReadonlyMap<string, string>, where: string): string {
  if (!st.includes("@")) return st;
  return st
    .split(",")
    .map(t => t.trim())
    .filter(Boolean)
    .map(t => {
      if (!t.startsWith("@")) return t;
      const name = t.slice(1).trim();
      const known = styles.get(name);
      if (known === undefined)
        return fail(
          `${where}：没有叫 @${name} 的样式。deck.forge 的 styles 里有：${[...styles.keys()].join("、") || "（空）"}`,
        );
      return known;
    })
    .join(", ");
}

export function expandTree(
  node: Json,
  styles: ReadonlyMap<string, string>,
  where: (id: string | null) => string,
  id: string | null = null,
): Json {
  if (Array.isArray(node)) return node.map(x => expandTree(x, styles, where, id));
  if (!isRaw(node)) return node;
  const own = typeof node.id === "string" ? node.id : id;
  return Object.fromEntries(
    Object.entries(node).map(([k, v]) => [
      k,
      k === "st" && typeof v === "string"
        ? expandSt(v, styles, where(own))
        : expandTree(v, styles, where, own),
    ]),
  );
}

function stylesIn(v: Json | undefined): Map<string, string> {
  if (v === undefined || v === null) return new Map();
  if (!isRaw(v)) return fail(`${DECK_FILE} 的 styles 要写成 {"样式名": "22pt, bold, #tx1"}`);
  return new Map(
    Object.entries(v).map(([name, st]) => {
      if (typeof st !== "string")
        fail(`${DECK_FILE} 的 styles.${name} 要写成文字，如 "22pt, bold, #tx1"`);
      if ((st as string).includes("@")) fail(`${DECK_FILE} 的 styles.${name} 里不能再写 @样式名`);
      return [name, st as string];
    }),
  );
}

function langsIn(v: Json | undefined): string[] {
  if (!Array.isArray(v) || !v.length || !v.every(l => typeof l === "string" && l))
    return fail(`${DECK_FILE} 要写 langs：这份稿子有哪几种语言，第一种是默认语言，如 ["zh", "en"]`);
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

function readPage(
  root: string,
  file: string,
  langs: string[],
  given: Raw | undefined,
): { page: Page; lists: Raw[][] } {
  const label = `pages/${file}`;
  const raw = given ?? readJson(root, label);
  const hidden = flag(raw.hidden, false, `${label} 的 hidden`);
  const present: [string, Raw][] = [];
  for (const l of langs) {
    const side = raw[l];
    if (side === undefined || side === null) {
      if (!hidden)
        fail(`${label} 缺 ${l}：每种语言都要有 {"blocks": […]}，不想放的页写 "hidden": true`);
      continue;
    }
    if (!isRaw(side)) fail(`${label} 的 ${l} 要写成 {"blocks": […], "notes": […]}`);
    present.push([l, side as Raw]);
  }
  const lists = present.map(([l, side]) => {
    side.blocks = blockList(side.blocks, `${label} 的 ${l}.blocks`);
    keeps(side.blocks as Raw[], `${label} 的 ${l}.blocks`, false);
    return side.blocks as Raw[];
  });
  const layout = raw.layout;
  if (layout !== undefined && layout !== null && typeof layout !== "string")
    fail(`${label} 的 layout 要写版式的名字，如 "内页"`);
  const bg = raw.bg_color;
  if (bg !== undefined && bg !== null && typeof bg !== "string")
    fail(`${label} 的 bg_color 要写颜色，如 "#FFFFFF"`);
  const section = sectionName(raw.section);
  if (section === null && (raw.section ?? null) !== null)
    fail(`${label} 的 section 要写节的名字，如 "市场"；这一页不是一节的头一页就不写`);
  const page: Page = {
    file,
    name: pageName(file),
    for: audience(raw.for, label),
    hidden,
    master: flag(raw.master, true, `${label} 的 master`),
    layout: (layout as string | undefined) ?? null,
    bg: (bg as string | undefined) ?? null,
    section,
    raw,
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
    if (title !== undefined && title !== null && typeof title !== "string")
      fail(`${label} 的 ${l}.title 要写成文字`);
    page.sides.set(l, {
      title: (title as string | undefined) ?? null,
      blocks: side.blocks as Block[],
      notes: notesIn(side.notes, `${label} 的 ${l}`),
    });
  }
}

export const isPageFile = (name: string): boolean =>
  name.endsWith(".forge") && variantIn(name) === null;

export function pageFiles(root: string): string[] {
  const dir = join(root, "pages");
  return existsSync(dir) ? readdirSync(dir).filter(isPageFile).sort(byCodePoint) : [];
}

function ownConfig(root: string): Raw {
  readIn(root, CONFIG_FILE);
  return readRaw(root) as Raw;
}

export function configOf(root: string, langs: string[], raw: Raw = ownConfig(root)): Config {
  if (raw.langs !== undefined && JSON.stringify(raw.langs) !== JSON.stringify(langs))
    fail(
      `deck.json 和 ${DECK_FILE} 的 langs 不一样。forge 版只看 ${DECK_FILE} 的，删掉 deck.json 里的 langs`,
    );
  return readConfig(root, {
    ...raw,
    langs,
    versions: truthy(raw.versions) ? raw.versions! : VERSIONS,
  });
}

export function mustBeDeck(root: string): void {
  if (!existsSync(join(root, DECK_FILE)))
    fail(`${root} 里没有 ${DECK_FILE}，这里不是 forge 版的稿子目录`);
}

type Loading = {
  lenient?: boolean;
  given?: ReadonlyMap<string, Raw>;
  files?: readonly string[];
  fresh?: () => string;
};

export function loadDeck(
  root: string,
  {
    lenient = false,
    given = new Map(),
    files = pageFiles(root),
    fresh = idMaker(root, () => given.values()),
  }: Loading = {},
): Deck {
  mustBeDeck(root);
  const raw = given.get(DECK_FILE) ?? readJson(root, DECK_FILE);
  if (raw.schema !== SCHEMA) fail(`${DECK_FILE} 的 schema 要写 "${SCHEMA}"`);
  const langs = langsIn(raw.langs);
  const theme = raw.theme ?? null;
  if (theme !== null && !isRaw(theme))
    fail(`${DECK_FILE} 的 theme 要写成 {"colors": {…}, "fonts": {…}}`);
  const st = raw.st ?? null;
  if (st !== null && typeof st !== "string") fail(`${DECK_FILE} 的 st 要写成文字`);
  const guides = raw.guides ?? null;
  if (guides !== null && !Array.isArray(guides))
    fail(`${DECK_FILE} 的 guides 要写成 [{"orient": "v", "pos": 56}]`);
  const masterRaw = isRaw(raw.master)
    ? raw.master
    : (raw.master ?? null) === null
      ? null
      : fail(`${DECK_FILE} 的 master 要按语言写，如 {"zh": […], "en": […]}`);
  const layoutsRaw = isRaw(raw.layouts)
    ? raw.layouts
    : (raw.layouts ?? null) === null
      ? {}
      : fail(`${DECK_FILE} 的 layouts 要写成 {"版式名": {"zh": […], "en": […]}}`);
  const master = layerOf(masterRaw, `${DECK_FILE} 的 master`, langs, null);
  const layouts = new Map(
    Object.entries(layoutsRaw).map(([name, value]) => {
      if (!isRaw(value))
        fail(`${DECK_FILE} 的 layouts.${name} 要按语言写，如 {"zh": […], "en": […]}`);
      return [name, layerOf(value as Raw, `${DECK_FILE} 的 layouts.${name}`, langs, name)];
    }),
  );
  const stamped: string[] = [];
  if (
    stamp(
      [...master.blocks.values(), ...[...layouts.values()].flatMap(l => [...l.blocks.values()])],
      fresh,
    )
  )
    stamped.push(DECK_FILE);
  apartIds(master, layouts, langs);
  const imported = raw.imported ?? null;
  if (imported !== null && typeof imported !== "string")
    fail(`${DECK_FILE} 的 imported 是导入模板时记下的，别手改`);
  const converted = raw.converted ?? [];
  if (!Array.isArray(converted) || !converted.every(kind => typeof kind === "string"))
    fail(`${DECK_FILE} 的 converted 是导入模板时记下的，别手改`);
  const styles = stylesIn(raw.styles);
  if (!files.length && !lenient) fail("pages/ 里没有 .forge 页面");
  const pages = files.map(file => {
    const { page, lists } = readPage(root, file, langs, given.get(`pages/${file}`));
    if (!lenient && page.layout !== null && !layouts.has(page.layout))
      fail(
        `pages/${file} 的 layout 写了「${page.layout}」，${DECK_FILE} 的 layouts 里没有。有的是：${[...layouts.keys()].join("、") || "（空）"}`,
      );
    if (stamp(lists, fresh)) stamped.push(`pages/${file}`);
    fillSides(page);
    return page;
  });
  for (const [k, p] of pages.entries()) {
    const twin = pages.findIndex(q => q.name === p.name);
    if (twin < k && !(p.hidden || pages[twin]!.hidden))
      fail(`页面名字重复：${p.name}（文件名去掉开头的数字后要各不相同）`);
  }
  const deck: Deck = {
    root,
    home: root,
    config: configOf(root, langs, given.get(CONFIG_FILE)),
    width: size(raw.width, "width"),
    height: size(raw.height, "height"),
    langs,
    theme: theme as Raw | null,
    st: st as string | null,
    styles,
    guides: guides as Json[] | null,
    master,
    layouts,
    imported: imported as string | null,
    converted: converted as string[],
    pages,
    raw,
    stamped,
  };
  checkStyles(deck);
  return deck;
}

export const deckWithoutPages = (root: string): Deck =>
  loadDeck(root, { lenient: true, files: [] });

export function readableVariants<T>(
  root: string,
  take: (variant: Deck, file: string) => readonly T[],
): T[] {
  return variantFiles(root).flatMap(file => {
    try {
      return take(loadDeck(root, { lenient: true, files: [basename(file)] }), file);
    } catch (e) {
      if (!(e instanceof DeckError)) throw e;
      return [];
    }
  });
}

function layerOf(raw: Raw | null, where: string, langs: string[], layout: string | null): Layer {
  const blocks = new Map(
    langs.map(l => {
      if (raw === null) return [l, []];
      if (!(l in raw)) fail(`${where} 缺 ${l}，没有块就写 "${l}": []`);
      const list = (raw[l] = blockList(raw[l], `${where}.${l}`));
      keeps(list, `${where}.${l}`, true);
      return [l, list as Block[]];
    }),
  );
  const bg = raw?.bg_color ?? null;
  if (bg !== null && typeof bg !== "string") fail(`${where} 的 bg_color 要写颜色，如 "#FFFFFF"`);
  const image = raw?.bg_image ?? null;
  if (image !== null && typeof image !== "string")
    fail(`${where} 的 bg_image 要写图片文件的路径，如 "assets/master/底图.png"`);
  if (layout === null && raw?.master !== undefined) fail(`${where} 里不能写 master`);
  if (layout === null && raw?.color_map !== undefined)
    fail(`${where} 里不能写 color_map，它写在版式里`);
  return {
    from: layout === null || raw?.from === undefined ? layout : fromOf(raw.from, where),
    colorMap: colorMapIn(raw?.color_map, where),
    bg: bg as string | null,
    bgImage: image as string | null,
    master: flag(raw?.master, true, `${where} 的 master`),
    blocks,
  };
}

function colorMapIn(v: Json | undefined, where: string): ColorMap | null {
  if (v === undefined || v === null) return null;
  const known = (name: Json) => SCHEME_COLORS.includes(name as SchemeColor);
  if (!isRaw(v) || !Object.entries(v).every(pair => pair.every(known)))
    return fail(
      `${where} 的 color_map 要写哪个主题色显示成哪个，如 {"bg1": "tx1", "tx1": "bg1"}。能写的名字：${SCHEME_COLORS.join("、")}`,
    );
  return v as ColorMap;
}

function fromOf(v: Json, where: string): From | null {
  if (v === null) return null;
  if (typeof v === "string" && v) return v;
  if (
    isRaw(v) &&
    typeof v.name === "string" &&
    v.name &&
    Number.isInteger(v.nth) &&
    (v.nth as number) >= 1 &&
    Object.keys(v).length === 2
  )
    return { name: v.name, nth: v.nth as number };
  return fail(
    `${where} 的 from 是导入时记下的模板版式，写成模板里的版式名，如 "Title Slide"；同名的第 2 个写成 {"name": "Title Slide", "nth": 2}`,
  );
}

function apartIds(
  master: Layer,
  layouts: ReadonlyMap<string, Layer>,
  langs: readonly string[],
): void {
  const named: [string, Layer][] = [
    ["母版", master],
    ...[...layouts].map(([name, l]): [string, Layer] => [`版式「${name}」`, l]),
  ];
  for (const lang of langs) {
    const owner = new Map<string, string>();
    for (const [name, layer] of named)
      for (const id of new Set(walk(layer.blocks.get(lang)!).map(b => b.id as string))) {
        const was = owner.get(id);
        if (was !== undefined)
          fail(
            `${DECK_FILE} 的 ${lang} 里，${was}和${name}都有 id 是 ${id} 的块。母版和各版式的块 id 不能重名，改掉一个`,
          );
        owner.set(id, name);
      }
  }
}

export function layersOf(deck: Deck): [where: string, layer: Layer][] {
  return [
    [`${DECK_FILE} 的 master`, deck.master],
    ...[...deck.layouts].map(([name, l]): [string, Layer] => [
      `${DECK_FILE} 的 layouts.${name}`,
      l,
    ]),
  ];
}

export function blockWhere(file: string, lang: string): (id: string | null) => string {
  return id => `${file} 的 ${lang} 里${id ? `的块 ${id}` : ""}`;
}

function checkStyles(deck: Deck): void {
  if (deck.st !== null) expandSt(deck.st, deck.styles, `${DECK_FILE} 的 st`);
  for (const [where, layer] of layersOf(deck))
    for (const [l, blocks] of layer.blocks) expandTree(blocks, deck.styles, blockWhere(where, l));
  for (const p of deck.pages)
    for (const [l, side] of p.sides)
      expandTree(side.blocks, deck.styles, blockWhere(`pages/${p.file}`, l));
}

export function deckFiles(deck: Deck): string[] {
  return [DECK_FILE, ...deck.pages.map(p => `pages/${p.file}`)];
}

export function save(deck: Deck, files: readonly string[]): string[] {
  keepIn(deck.root, files);
  return files.filter(file => {
    const path = join(deck.root, file);
    const text = formatForge(
      file === DECK_FILE ? deck.raw : deck.pages.find(p => `pages/${p.file}` === file)!.raw,
    );
    if (textAt(path) === text) return false;
    writeFileSync(path, text);
    return true;
  });
}

export function saveIds(deck: Deck): string[] {
  return save(deck, deck.stamped);
}
