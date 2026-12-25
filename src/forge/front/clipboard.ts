import { meet, readersOf } from "../audience.ts";
import type { Raw } from "../deck.ts";
import { addr, DECK_FILE, MASTER, nodeAt, refOf, whereKey, whereOf } from "./address.js";
import { frame, isKeep, KEEP_WHY, lockedOne, picked, remove, round, SCALE, select } from "./canvas.js";
import { act, applied, deckNow, keepStored, listNow, onArrival, preview, shownBlock, whenDrawn } from "./doc.js";
import { post } from "./dom.js";
import * as host from "./host.ts";
import { addPicture, boxFor, lendWeb, STEP } from "./insert.ts";
import { say } from "./notice.ts";

type Lists<T> = Record<string, (T | null)[]>;
type Frame = readonly number[];
type Point = [x: number, y: number];
type Ref = { file: string; layout?: string; lang: string; id: string };
type Copied = { deck: string; from: string; size: readonly [number, number]; file: string; styles: Raw; blocks: Lists<Raw>; frames: Lists<Frame> };

const KIND = "application/x-deck-forge";
const WORDS: Point = [300, 30];
const PLACED = new Set(["id", "bbox", "left", "top", "width", "height", "line", "lines", "path"]);

const sizeOf = (page: HTMLElement): [number, number] => [page.offsetWidth / SCALE, page.offsetHeight / SCALE];
const chosen = (): Element[] => {
  const locked: Element | null = lockedOne(), nodes = picked() as unknown[] as Element[];
  return locked ? [locked] : nodes.sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
};
const lookOf = (block: Raw) => JSON.stringify(block, (key, value) => (PLACED.has(key) ? undefined : value));

function refIn(node: Element, lang?: string): Ref {
  const master = node.closest(MASTER), layout = master?.getAttribute("data-layout"), ref = refOf(node) as Ref;
  return { ...(master ? { file: DECK_FILE, ...(layout ? { layout } : {}), id: ref.id } : ref), lang: lang ?? ref.lang };
}
function blockAt(node: Element): Raw {
  const block: Raw = shownBlock(refIn(node));
  for (let group = node.parentElement?.closest(".b[data-for]"); group; group = group.parentElement?.closest(".b[data-for]")) block.for = [...meet(readersOf(block.for), group.getAttribute("data-for")!.split(" "))!];
  return block;
}

function taken(): Copied | null {
  const nodes = chosen(), { el: page, lang } = host.current();
  if (!nodes.length) return null;
  if (nodes.some(isKeep)) return say(KEEP_WHY), null;
  const langs = [lang, ...host.deck.langs.filter(l => l !== lang)].filter(l => listNow(refIn(nodes[0]!, l), l));
  const each = <T>(read: (node: Element) => T): Lists<T> => Object.fromEntries(langs.map(l => [l, nodes.map(node => nodeAt(refIn(node, l))).map(twin => twin && read(twin))]));
  return { deck: host.deck.id, from: location.origin, size: sizeOf(page), file: whereKey(whereOf(page)), styles: (deckNow() as Raw).styles as Raw ?? {}, blocks: each(blockAt), frames: each(node => frame(node) && round(frame(node))) };
}

function shiftOnto(page: HTMLElement, { deck, from, size, file, blocks, frames }: Copied): Point {
  const room = sizeOf(page), pieces = Object.values(blocks)[0]!.flatMap((_, k) => {
    const lang = Object.keys(blocks).find(l => blocks[l]![k] && frames[l]![k]);
    return lang === undefined ? [] : [{ at: frames[lang]![k]!, look: lookOf(blocks[lang]![k]!) }];
  });
  const edge = (axis: number) => {
    const near = Math.min(...pieces.map(({ at }) => at[axis]!)), far = Math.max(...pieces.map(({ at }) => at[axis]! + at[axis + 2]!));
    return size[axis]! > room[axis]! ? Math.max(0, Math.min(near, room[axis]! - (far - near))) - near : 0;
  };
  const by: Point = pieces.length ? [edge(0), edge(1)] : [0, 0], home = from === location.origin && deck === host.deck.id && file === whereKey(whereOf(page));
  const there = [...page.querySelectorAll(".b[data-id]")].map(node => ({ node, at: frame(node) as Frame | null }));
  const covers = ({ at, look }: (typeof pieces)[number]) => there.some(other => other.at?.every((n, k) => Math.abs(n - at[k]! - (by[k] ?? 0)) < 1) && (home || lookOf(blockAt(other.node)) === look));
  while (pieces.some(covers)) by.forEach((n, axis) => (by[axis] = n + STEP));
  return by;
}
function place(copied: Copied): void {
  whenDrawn(() => {
    const { el: page, lang } = host.current(), [dx, dy] = shiftOnto(page, copied);
    const frames = Object.fromEntries(Object.entries(copied.frames).map(([l, list]) => [l, list.map(at => at && round([at[0]! + dx, at[1]! + dy, at[2]!, at[3]!]))]));
    const op = { ...addr(whereOf(page)), lang, op: "paste", value: { blocks: copied.blocks, frames } };
    onArrival(op, select);
    act([op]);
  });
}

export function copyTo(clip: ClipboardEvent): boolean {
  const copied = taken();
  if (!copied) return false;
  clip.clipboardData!.setData(KIND, JSON.stringify(copied));
  clip.clipboardData!.setData("text/plain", chosen().map(node => (node as HTMLElement).innerText.replace(/\u200b/g, "").trim()).filter(Boolean).join("\n"));
  clip.preventDefault();
  return true;
}
export function cutTo(clip: ClipboardEvent): void {
  if (lockedOne() || copyTo(clip)) remove();
}
export function duplicate(): void {
  const copied = taken();
  if (copied) place(copied);
}
export function pasteFrom(clip: ClipboardEvent): void {
  const data = clip.clipboardData!, copied = copiedIn(data), files = [...data.files], text = data.getData("text/plain").replace(/\r\n?/g, "\n").trimEnd();
  if (!copied && !files.length && !text) return;
  clip.preventDefault();
  if (copied) return void (copied.from === location.origin && copied.deck === host.deck.id ? place(copied) : bring(copied));
  if (files.length) return addPicture(files.find(file => file.type.startsWith("image/")) ?? files[0]!);
  write(text);
}
async function bring(copied: Copied): Promise<void> {
  const { from, blocks, styles } = copied, got = await post("api/bring", { from, blocks, styles }).catch(() => null);
  if (got?.code !== 200) return say(got?.body.error ?? "没粘贴：没连上本地服务");
  if (got.body.token) (applied as Record<string, number>)[got.body.token] = 1;
  got.body.files.forEach(keepStored);
  place({ ...copied, blocks: got.body.blocks });
  for (const html of new Set(websIn(got.body.blocks))) await lendWeb(html);
}
const websIn = (node: unknown): string[] =>
  typeof node !== "object" || node === null ? [] : Object.entries(node).flatMap(([key, v]) => (key === "html" && typeof v === "string" ? [v] : websIn(v)));
function write(text: string): void {
  whenDrawn(() => {
    const { el: page, lang } = host.current(), box = boxFor(WORDS), block = { tbox: text, bbox: box }, op = { ...addr(whereOf(page)), lang, op: "paste", value: { blocks: { [lang]: [block] } } };
    onArrival(op, ([node]: [Element]) => {
      select([node]);
      const height = Math.ceil(node.querySelector(".tb")!.scrollHeight / SCALE);
      if (height <= box[3]!) return;
      block.bbox = boxFor([WORDS[0], height]);
      preview(op.file);
    });
    act([op]);
  });
}
function copiedIn(data: DataTransfer): Copied | null {
  try {
    return JSON.parse(data.getData(KIND) || "null");
  } catch {
    return null;
  }
}
