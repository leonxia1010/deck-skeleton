import { DeckError } from "../deck/error.ts";
import type { Deck, Raw } from "./deck.ts";
import { GUEST_SCRIPT } from "./web/live.ts";
import { fileMark } from "./web/paint.ts";
import { effectFiles } from "./effects.ts";
import { faultsIn, webBlocks } from "./uses.ts";
import { onDisk, pack } from "./webfile.ts";

const CARRIED = ["id", "bbox", "left", "top", "width", "height", "rot", "for", "step", "enter", "desc"];

const isWeb = (block: Raw) => block.html !== undefined;
const stillOf = (block: Raw) => (typeof block.poster === "string" ? block.poster : `${block.html} 的静止图`);

export function asPicture(block: Raw): Raw {
  if (Array.isArray(block.group)) return { ...block, group: (block.group as Raw[]).map(asPicture) };
  if (!isWeb(block)) return block;
  return { ...Object.fromEntries(CARRIED.flatMap(key => (block[key] === undefined ? [] : [[key, block[key]]]))), image: stillOf(block), _web: block.html! };
}

export function readyWeb(deck: Deck): string[] {
  const shelf = onDisk(deck.root), blocks = webBlocks(deck), wrong = faultsIn(shelf, deck);
  if (wrong.length) throw new DeckError(wrong.map(({ where, why }) => `${where}：${why}`).join("\n"));
  const pages = [...new Set(blocks.map(({ block }) => block.html as string))];
  const remote = [...pages, ...new Set(effectFiles(deck).map(([, path]) => path))].flatMap(page => pack(shelf, page).remote.map(url => `${page} 引了网上的 ${url}，断网放映时出不来。存进 assets/ 再引`));
  const bare = [...new Set(blocks.filter(({ block }) => block.poster === undefined).map(({ block }) => block.html as string))];
  return [...remote, ...(bare.length ? [`${bare.join("、")} 没有静止图。不放映时和 PPTX、PDF 里只有一个虚线框。给这一块写 poster`] : [])];
}

export function webSources(deck: Deck, drawn: string): Record<string, string> {
  const files = [...webBlocks(deck).map(({ block }) => ["web", block.html as string] as const), ...effectFiles(deck)];
  return Object.fromEntries(files.filter(([key, path]) => drawn.includes(fileMark(key, path))).map(([key, path]) => [path, pack(onDisk(deck.root), path).text + (key === "web" ? GUEST_SCRIPT : "")]));
}
