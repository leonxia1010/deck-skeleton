import { inAssets } from "../deck/assets.ts";
import { blockWhere, type Deck, isRaw, type Json, layersOf, type Raw } from "./deck.ts";
import { effectFaults } from "./effects.ts";
import { frameOf } from "./frame.ts";
import { folded, HTML, type Shelf, wrongFile } from "./shelf.ts";
import { walk } from "./walk.ts";
import { SCALE } from "./web/paint.ts";
import { filesFrom, MOST_PACKED, pack, type Packed } from "./webfile.ts";

export type Fault = { page: string; where: string; why: string };
type Placed = { page: string; lang: string; where: string; block: Raw };

const HOLDS = new Set(["html", "css", "js"]);
export const FILE_KEYS = new Set([...HOLDS, "image", "bg_image", "poster", "file"]);
export const ORIGINAL = "vector";

export function named(node: Json | undefined): [key: string, path: string][] {
  if (Array.isArray(node)) return node.flatMap(named);
  if (!isRaw(node)) return [];
  return Object.entries(node).flatMap(([key, v]): [string, string][] =>
    FILE_KEYS.has(key) && typeof v === "string" && v
      ? [[key, v]]
      : key === ORIGINAL && isRaw(v) && typeof v.file === "string" && v.file
        ? [[ORIGINAL, v.file]]
        : named(v),
  );
}

export function linksIn(node: Json): string[] {
  if (Array.isArray(node)) return node.flatMap(linksIn);
  if (!isRaw(node)) return [];
  return Object.entries(node).flatMap(([key, v]) =>
    key === "href" && typeof v === "string" && v ? [v] : linksIn(v),
  );
}

export function filesUsed(shelf: Shelf, node: Json | undefined): string[] {
  const all = named(node).flatMap(([key, path]) =>
    key === ORIGINAL && !(inAssets(path) && shelf.has(path))
      ? []
      : [path, ...(HOLDS.has(key) && inAssets(path) ? filesFrom(shelf, path) : [])],
  );
  return [...new Map(all.map(path => [folded(path), path] as const).reverse()).values()].reverse();
}

function blocksWith(deck: Deck, key: "html" | "chart"): Placed[] {
  const within = (
    page: string,
    lang: string,
    list: readonly Raw[],
    where: (id: string | null) => string,
  ): Placed[] =>
    walk(list).flatMap(block =>
      block[key] === undefined
        ? []
        : [{ page, lang, where: where(typeof block.id === "string" ? block.id : null), block }],
    );
  return [
    ...layersOf(deck).flatMap(([name, layer]) =>
      [...layer.blocks].flatMap(([lang, list]) => within("", lang, list, blockWhere(name, lang))),
    ),
    ...deck.pages.flatMap(page =>
      [...page.sides].flatMap(([lang, side]) =>
        within(page.name, lang, side.blocks, blockWhere(`pages/${page.file}`, lang)),
      ),
    ),
  ];
}

export const webBlocks = (deck: Deck): Placed[] => blocksWith(deck, "html");
export const chartBlocks = (deck: Deck): Placed[] => blocksWith(deck, "chart");

export function sizeOf(block: Raw): [width: number, height: number] | null {
  const frame = frameOf(block);
  return frame && frame[2] > 0 && frame[3] > 0
    ? [Math.round(frame[2] * SCALE), Math.round(frame[3] * SCALE)]
    : null;
}

export function posterFault(shelf: Shelf, poster: Json | undefined): string | null {
  return poster === undefined
    ? null
    : wrongFile(
        shelf,
        poster,
        "poster",
        "assets/web/demo.png",
        /\.(png|jpe?g|gif|webp|svg)$/i,
        "图片",
      );
}

function webFaults({ text, wrong }: Packed, page: string): string[] {
  return /<[a-z!]/i.test(text) ? wrong : [`html 写的 ${page} 不是 HTML 文件`];
}

export function blockFaults(
  shelf: Shelf,
  block: Raw,
  within = (page: string) => webFaults(pack(shelf, page), page),
): string[] {
  const html = wrongFile(shelf, block.html, "html", "assets/web/demo.html", HTML, " HTML 文件");
  return [
    html,
    posterFault(shelf, block.poster),
    sizeOf(block) ? null : "要写 bbox，宽和高都大于 0",
    ...(html ? [] : within(block.html as string)),
  ].filter(why => why !== null);
}

const HEAVY = `稿子里的网页加起来超过 ${MOST_PACKED / 2 ** 20} MB，浏览器放不出来。把大的图或视频压小，或者少放几个网页`;

export function faultsIn(shelf: Shelf, deck: Deck): Fault[] {
  const seen = new Map<string, string[]>();
  let room = MOST_PACKED;
  const within = (page: string): string[] => {
    if (room < 0) return [];
    let faults = seen.get(page);
    if (!faults) {
      const packed = pack(shelf, page);
      room -= packed.text.length;
      faults = [...webFaults(packed, page), ...(room < 0 ? [HEAVY] : [])];
      seen.set(page, faults);
    }
    return faults;
  };
  return [
    ...webBlocks(deck).flatMap(({ page, where, block }) =>
      blockFaults(shelf, block, within).map(why => ({ page, where, why })),
    ),
    ...deck.pages.flatMap(page =>
      effectFaults(shelf, page).map(why => ({
        page: page.name,
        where: `pages/${page.file} 的 web`,
        why,
      })),
    ),
  ];
}
