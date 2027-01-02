import { posix } from "node:path";
import { inAssets } from "../deck/assets.ts";
import { byCodePoint } from "../deck/chars.ts";
import { FILE_NAME, FONT_LOOKS, FONT_WORDS } from "../deck/config.ts";
import { DeckError } from "../deck/error.ts";
import { asText } from "../deck/json.ts";
import { pageName } from "../deck/names.ts";
import { CONFIG_FILE, DECK_FILE, isPageFile, isRaw, type Json, type Raw } from "./deck.ts";
import { MOST_ORIGINS, tooDeep } from "./limits.ts";
import type { Numbers } from "./numbers.ts";
import { type Texts, underPages } from "./paths.ts";
import { shown } from "./shown.ts";
import { type Fault, linksIn, named } from "./uses.ts";
import { inUse, isRecord, pageOf, recordOf, variantIn } from "./variants.ts";
import { walk } from "./walk.ts";
import { LINK } from "./web/link.ts";

type Part = { place: string; node: Json; lists: Json[] };

const PICTURES = new Set(["image", "bg_image", "poster"]),
  OUTSIDE = /^([/~]|\.\.(\/|$))/;

export const broken = () => new DeckError("这个文件坏了或没下完，让对方再发一次");

export function parsed(words: string): Raw | null {
  if (tooDeep(words)) return null;
  try {
    const data = JSON.parse(words) as Json;
    return isRaw(data) ? data : null;
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
    return null;
  }
}

function unnamed(list: Json): boolean {
  const ids = walk(Array.isArray(list) ? (list as Raw[]) : []).map(block => block.id);
  return !ids.every(name => typeof name === "string" && name) || new Set(ids).size < ids.length;
}

export const pagesIn = (texts: Texts): Map<string, number> =>
  new Map(
    Object.keys(texts)
      .filter(file => underPages(file) && isPageFile(file))
      .sort(byCodePoint)
      .map((file, k) => [pageName(file), k + 1]),
  );

export function placeIn(file: string, pages: ReadonlyMap<string, number>): string {
  const at = pages.get(pageOf(file)),
    variant = variantIn(file);
  return at ? `第 ${at} 页${variant ? `的方案 ${variant.n} ` : ""}` : `${file} `;
}

function partsOf(
  file: string,
  raw: Raw,
  langs: readonly string[],
  pages: ReadonlyMap<string, number>,
): Part[] {
  if (file === DECK_FILE) {
    const { master = null, layouts = null, styles: _, ...rest } = raw,
      listsOf = (layer: Json) => (isRaw(layer) ? langs.map(lang => layer[lang] ?? null) : []);
    const layers = [
      ["母版", master] as const,
      ...Object.entries(isRaw(layouts) ? layouts : {}).map(
        ([name, layer]) => [`版式「${shown(name)}」`, layer] as const,
      ),
    ];
    return [
      ...layers.map(([place, node]) => ({ place, node, lists: listsOf(node) })),
      { place: `${DECK_FILE} `, node: rest, lists: [] },
    ];
  }
  return [
    {
      place: placeIn(file, pages),
      node: raw,
      lists: langs.map(lang => (isRaw(raw[lang]) ? (raw[lang].blocks ?? null) : null)),
    },
  ];
}

const isOutside = (path: string) => OUTSIDE.test(posix.normalize(path));

const leftBehind = (what: string, path: string, fix: string) =>
  `${what} ${shown(path)} ${isOutside(path) ? "在稿子目录外面" : "不在 assets/ 里"}，带不过去。${fix}再打包`;

const fontFaults = (font: Raw): [value: string, why: string][] =>
  Object.entries(FONT_LOOKS).flatMap(([key, { like }]) => {
    const said = key in font ? asText(font[key]) : "";
    return FONT_WORDS.test(said)
      ? []
      : [
          [
            said,
            `${CONFIG_FILE} 里字体的 ${key} 写的 ${shown(said)} 不对，只用字母、数字、空格和 . _ % + -，如 ${like}。改好再打包`,
          ],
        ];
  });

function settingFaults({ fonts, favicon, pptx, output }: Raw): [value: string, why: string][] {
  const listed = Array.isArray(fonts) ? fonts : [],
    files = [
      ...listed.map(font => ["字体", isRaw(font) ? font.file : null] as const),
      ["网页图标", favicon] as const,
      ["模板", isRaw(pptx) ? pptx.template : null] as const,
    ];
  const found = files.flatMap(([what, path]): [string, string][] => {
    if (typeof path !== "string" || !path || inAssets(path)) return [];
    return [[path, leftBehind(what, path, `放进 assets/，改掉 ${CONFIG_FILE} 里的路径`)]];
  });
  if (typeof output === "string" && output && !FILE_NAME.test(output))
    found.push([
      output,
      `${CONFIG_FILE} 的 output 写的 ${shown(output)} 不是文件名。写成 "store-plan" 这样，不带文件夹，再打包`,
    ]);
  return [...found, ...listed.filter(isRaw).flatMap(fontFaults)];
}

export function unfit(texts: Texts): Fault[] {
  const pages = pagesIn(texts),
    told = parsed(texts[DECK_FILE] ?? "")?.langs,
    langs = Array.isArray(told) ? told.filter(lang => typeof lang === "string") : [];
  const found = Object.entries(texts).flatMap(([file, words]) => {
    const raw = parsed(words),
      page = underPages(file) ? pageOf(file) : "",
      fault = (where: string, why: string): Fault => ({ page, where: `${file} ${where}`, why });
    if (!raw)
      return [fault("不是一段好的 JSON", `${file} 写坏了，不是一整段 {…} 的 JSON。改好再打包`)];
    if (file === CONFIG_FILE)
      return settingFaults(raw).map(([value, why]) => fault(`里的 ${shown(value)}`, why));
    if (isRecord(file)) return [];
    return partsOf(file, raw, langs, pages).flatMap(({ place, node, lists }) => [
      ...named(node)
        .filter(([, path]) => !inAssets(path))
        .map(([key, path]) =>
          fault(
            `里的 ${shown(path)}`,
            leftBehind(`${place}的${PICTURES.has(key) ? "图" : "文件"}`, path, "放进 assets/ "),
          ),
        ),
      ...linksIn(node)
        .filter(link => !LINK.test(link))
        .map(link =>
          fault(
            `里的 ${shown(link)}`,
            `${place}有个链接不是网址（${shown(link)}）。改成网址或去掉再打包`,
          ),
        ),
      ...(lists.some(unnamed)
        ? [
            fault(
              "里没有 id 的块",
              `${place}有个块没有 id，或者和别的块重了。在 ${file} 里给它写一个，再打包`,
            ),
          ]
        : []),
    ]);
  });
  return [...new Map(found.map(fault => [fault.why, fault])).values()];
}

function numbersIn(tree: Record<string, string>, texts: Texts): Map<string, Set<number | null>> {
  const files = Object.keys(tree),
    known = (record: string) => !Object.hasOwn(tree, record) || Object.hasOwn(texts, record);
  const seats = new Map(
    files
      .filter(file => underPages(file) && isPageFile(file) && !variantIn(file))
      .map(pageName)
      .map((page): [string, Set<number | null>] => [
        page,
        new Set(known(recordOf(page)) ? inUse(texts, page) : [null]),
      ]),
  );
  for (const file of files) {
    const variant = variantIn(file);
    if (variant) seats.get(variant.page)?.add(variant.n);
  }
  return seats;
}

const isTwice = (all: readonly unknown[]) => new Set(all).size < all.length;

export function mustSeat(
  { origins = [], tree }: { origins?: Numbers; tree: Record<string, string> },
  texts: Texts,
): void {
  if (!origins.length) return;
  const seats = numbersIn(tree, texts);
  const fits = ({ page, at }: Numbers[number]) => {
    const here = seats.get(page),
      told = new Map(at.map(({ n, of }) => [n, of])),
      strays = at.filter(({ n }) => !here?.has(n));
    return (
      here !== undefined &&
      strays.length <= (here.has(null) ? 1 : 0) &&
      !isTwice(at.map(({ n }) => n)) &&
      !isTwice([
        ...told.values(),
        ...[...here].flatMap(n => (n === null || told.has(n) ? [] : [String(n)])),
      ])
    );
  };
  if (
    origins.reduce((sum, { at }) => sum + at.length, 0) > MOST_ORIGINS ||
    isTwice(origins.map(({ page }) => page)) ||
    !origins.every(fits)
  )
    throw broken();
}
