import { inAssets } from "../deck/assets.ts";
import { blockWhere, type Deck, isRaw, type Json, layersOf, type Raw } from "./deck.ts";
import { effectFaults } from "./effects.ts";
import { frameOf } from "./frame.ts";
import { SCALE } from "./web/paint.ts";
import { folded, HTML, pack, type Shelf, wrongFile } from "./webfile.ts";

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

export function filesUsed(shelf: Shelf, node: Json | undefined): string[] {
  const all = named(node).flatMap(([key, path]) =>
    key === ORIGINAL && !(inAssets(path) && shelf.has(path))
      ? []
      : [path, ...(HOLDS.has(key) && inAssets(path) ? pack(shelf, path).files : [])],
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
    list.flatMap(block => [
      ...(block[key] === undefined
        ? []
        : [{ page, lang, where: where(typeof block.id === "string" ? block.id : null), block }]),
      ...(Array.isArray(block.group) ? within(page, lang, block.group as Raw[], where) : []),
    ]);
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

export function blockFaults(shelf: Shelf, block: Raw): string[] {
  const html = wrongFile(shelf, block.html, "html", "assets/web/demo.html", HTML, " HTML 文件");
  const said = [
    html,
    posterFault(shelf, block.poster),
    sizeOf(block) ? null : "要写 bbox，宽和高都大于 0",
  ];
  if (!html) {
    const { text, wrong } = pack(shelf, block.html as string);
    said.push(...(/<[a-z!]/i.test(text) ? wrong : [`html 写的 ${block.html} 不是 HTML 文件`]));
  }
  return said.filter(why => why !== null);
}

export function faultsIn(shelf: Shelf, deck: Deck): Fault[] {
  return [
    ...webBlocks(deck).flatMap(({ page, where, block }) =>
      blockFaults(shelf, block).map(why => ({ page, where, why })),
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
