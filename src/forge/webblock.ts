import { DeckError } from "../deck/error.ts";
import type { Deck, Page, Raw } from "./deck.ts";
import { GUEST_SCRIPT, OPEN_SHADOWS_SCRIPT } from "./web/live.ts";
import { fileMark } from "./web/paint.ts";
import { effectFaults, effectFiles, effectsOf } from "./effects.ts";
import { onDisk, type Shelf, withPage } from "./shelf.ts";
import { EFFECTS_SCRIPT } from "./web/effects.ts";
import { faultsIn, webBlocks } from "./uses.ts";
import { readyStills, stillLost, stillOf } from "./stills.ts";
import { pack } from "./webfile.ts";

const GAP: Raw = {
  fill: "#F2F2F2",
  stroke: "#999999",
  line_width: 0.75,
  dash: "dashed",
  st: "Arial, 10pt, #666666",
  margin: [2, 2, 2, 2],
  alignment: "center",
  v_alignment: "center",
};
const BEFORE_ANY_TAG = /^\uFEFF?(?:\s|<!--[\s\S]*?-->|<\?[^>]*>)*(?:<!doctype[^>]*>)?/i;
const CARRIED = [
  "id",
  "bbox",
  "left",
  "top",
  "width",
  "height",
  "rot",
  "for",
  "step",
  "enter",
  "desc",
  "_off",
];

const isWeb = (block: Raw) => block.html !== undefined;
const fileName = (path: Raw[string] | undefined) =>
  String(path).slice(String(path).lastIndexOf("/") + 1);
const shownStill = (deck: Deck, block: Raw, editing: boolean): Raw => {
  const image = typeof block.poster === "string" ? block.poster : stillOf(deck, block, editing);
  if (image !== null) return { image };
  return !stillLost(deck, block)
    ? { rect: "" }
    : { ...GAP, rect: `缺静止图：${block.desc || fileName(block.html)}` };
};

export function asPicture(deck: Deck, block: Raw, editing: boolean): Raw {
  if (Array.isArray(block.group))
    return { ...block, group: (block.group as Raw[]).map(kid => asPicture(deck, kid, editing)) };
  if (!isWeb(block)) return block;
  return {
    ...Object.fromEntries(
      CARRIED.flatMap(key => (block[key] === undefined ? [] : [[key, block[key]]])),
    ),
    ...shownStill(deck, block, editing),
    _web: block.html!,
  };
}

export function checkWeb(deck: Deck): string[] {
  const shelf = onDisk(deck.root),
    wrong = faultsIn(shelf, deck);
  if (wrong.length)
    throw new DeckError(wrong.map(({ where, why }) => `${where}：${why}`).join("\n"));
  const pages = new Set([
    ...webBlocks(deck).map(({ block }) => block.html as string),
    ...effectFiles(deck).map(([, path]) => path),
  ]);
  return [
    ...new Set(
      [...pages].flatMap(page => {
        const { remote, links } = pack(shelf, page);
        return [
          ...remote.map(url => `${page} 引了网上的 ${url}，断网放映时出不来。存进 assets/ 再引`),
          ...links.map(
            ([from, to]) =>
              `${from} 里有链接指到本机的文件 ${to}，发出去以后点不开。那个文件不会装进网页。改成网址，或者去掉这个链接`,
          ),
        ];
      }),
    ),
  ];
}

export async function readyWeb(deck: Deck, most = Infinity): Promise<string[]> {
  return [...checkWeb(deck), ...(await readyStills(deck, most))];
}

const shadowsOpen = (html: string) =>
  new HTMLRewriter()
    .on("template[shadowrootmode]", {
      element: el => void el.setAttribute("shadowrootmode", "open"),
    })
    .transform(html)
    .replace(BEFORE_ANY_TAG, start => start + OPEN_SHADOWS_SCRIPT);

const drawnFrom = (shelf: Shelf, html: string) =>
  shadowsOpen(pack(shelf, html).text) + GUEST_SCRIPT;
export const webSource = (root: string, html: string) => drawnFrom(onDisk(root), html);
export const webSourceOf = (root: string, path: string, html: string) =>
  drawnFrom(withPage(onDisk(root), path, html), path);

export function webSources(deck: Deck, drawn: string): Record<string, string> {
  const files = new Map(
    [
      ...webBlocks(deck).map(({ block }) => ["web", block.html as string] as const),
      ...effectFiles(deck),
    ].map(file => [file[1], file]),
  );
  return Object.fromEntries(
    [...files.values()]
      .filter(([key, path]) => drawn.includes(fileMark(key, path)))
      .map(([key, path]) => [
        path,
        key === "web" ? webSource(deck.root, path) : pack(onDisk(deck.root), path).text,
      ]),
  );
}

export type Effects = { files: Record<string, string>; run: string };
export function effectsBeside(root: string, page: Page): { effects?: Effects } {
  const shelf = onDisk(root),
    named = effectsOf(page);
  return !named.length || effectFaults(shelf, page).length
    ? {}
    : {
        effects: {
          files: Object.fromEntries(named.map(([, path]) => [path, pack(shelf, path).text])),
          run: EFFECTS_SCRIPT,
        },
      };
}
