import { meet, readersOf } from "../audience.ts";
import type { Raw } from "../deck.ts";
import { DECK_FILE, MASTER, nodeAt, refOf, slide, whereKey, whereOf } from "./address.js";
import {
  frame,
  isKeep,
  KEEP_WHY,
  lockedOne,
  picked,
  remove,
  round,
  SCALE,
  select,
} from "./canvas.js";
import {
  deckNow,
  keepCopied,
  keepStored,
  listNow,
  originOf,
  preview,
  reserve,
  shownBlock,
} from "./doc.js";
import { post } from "./dom.js";
import * as host from "./host.ts";
import { addPicture, boxFor, lendWeb, pageSize, STEP } from "./insert.ts";
import { say } from "./notice.ts";
import { sayUnseen } from "./readers.ts";
import { laying } from "./text.js";

type Lists<T> = Record<string, (T | null)[]>;
type Frame = readonly number[];
type Point = [x: number, y: number];
type Ref = { file: string; layout?: string; lang: string; id: string };
type Origin = Omit<Ref, "lang"> & { at: number; n?: number; was: Raw };
type Copied = {
  deck: string;
  from: string;
  size: readonly [x: number, y: number];
  file: string;
  styles: Raw;
  blocks: Lists<Raw>;
  frames: Lists<Frame>;
  of?: (Origin | null)[];
};

const KIND = "application/x-deck-forge";
const WORDS: Point = [300, 30];
const PLACED = new Set(["id", "bbox", "left", "top", "width", "height", "line", "lines", "path"]);

const chosen = (): Element[] => {
  const locked: Element | null = lockedOne(),
    nodes = picked() as unknown[] as Element[];
  return locked
    ? [locked]
    : nodes.sort((a, b) =>
        a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
      );
};
const lookOf = (block: Raw) =>
  JSON.stringify(block, (key, value) => (PLACED.has(key) ? undefined : value));

function refIn(node: Element, lang?: string): Ref {
  const master = node.closest(MASTER),
    layout = master?.getAttribute("data-layout"),
    ref = refOf(node) as Ref;
  return {
    ...(master ? { file: DECK_FILE, ...(layout ? { layout } : {}), id: ref.id } : ref),
    lang: lang ?? ref.lang,
  };
}
function blockAt(node: Element): Raw {
  const block: Raw = shownBlock(refIn(node));
  for (
    let group = node.parentElement?.closest(".b[data-for]");
    group;
    group = group.parentElement?.closest(".b[data-for]")
  )
    block.for = [...meet(readersOf(block.for), group.getAttribute("data-for")!.split(" "))!];
  return block;
}

function taken(): Copied | null {
  const nodes = chosen(),
    { el: page, lang } = host.current();
  if (!nodes.length) return null;
  if (nodes.some(isKeep)) return (say(KEEP_WHY), null);
  const langs = [lang, ...host.deck.langs.filter(l => l !== lang)].filter(l =>
    listNow(refIn(nodes[0]!, l), l),
  );
  const each = <T>(read: (node: Element) => T): Lists<T> =>
    Object.fromEntries(
      langs.map(l => [
        l,
        nodes.map(node => nodeAt(refIn(node, l))).map(twin => twin && read(twin)),
      ]),
    );
  return {
    deck: host.deck.id,
    from: location.origin,
    size: pageSize(),
    file: whereKey(whereOf(page)),
    styles: ((deckNow() as Raw).styles as Raw) ?? {},
    blocks: each(blockAt),
    frames: each(node => frame(node) && round(frame(node))),
    of: nodes.map(node => originOf(refIn(node), langs, Date.now())),
  };
}

function shiftOnto(
  page: Element,
  view: string,
  { deck, from, size, file, blocks, frames }: Copied,
): Point {
  const room = pageSize(),
    langs = [view, ...host.deck.langs.filter(l => l !== view)];
  const piecesIn = (lang: string) =>
    Object.values(blocks)[0]!.flatMap((_, k) => {
      const shown = [lang, ...Object.keys(blocks)].find(l => blocks[l]?.[k] && frames[l]?.[k]);
      return shown === undefined
        ? []
        : [{ at: frames[shown]![k]!, look: lookOf(blocks[shown]![k]!) }];
    });
  const pieces = piecesIn(view);
  const edge = (axis: number) => {
    const near = Math.min(...pieces.map(({ at }) => at[axis]!)),
      far = Math.max(...pieces.map(({ at }) => at[axis]! + at[axis + 2]!));
    if (near >= size[axis]!) return room[axis]! - size[axis]!;
    return size[axis]! > room[axis]! && far > 0
      ? Math.max(0, Math.min(near, room[axis]! - (far - near))) - near
      : 0;
  };
  const by: Point = pieces.length ? [edge(0), edge(1)] : [0, 0],
    home = from === location.origin && deck === host.deck.id && file === whereKey(whereOf(page));
  const pages = langs.flatMap(lang => {
    const section: Element | null | undefined = slide(whereOf(page), lang);
    return section
      ? [
          {
            pieces: piecesIn(lang),
            there: [...section.querySelectorAll(".b[data-id]")].map(node => ({
              node,
              at: frame(node) as Frame | null,
            })),
          },
        ]
      : [];
  });
  const covered = () =>
    pages.some(({ pieces, there }) =>
      pieces.some(({ at, look }) =>
        there.some(
          other =>
            other.at?.every((n, k) => Math.abs(n - at[k]! - (by[k] ?? 0)) < 1) &&
            (home || lookOf(blockAt(other.node)) === look),
        ),
      ),
    );
  while (covered()) by.forEach((n, axis) => (by[axis] = n + STEP));
  return by;
}
const landing = () =>
  reserve((nodes: Element[], here: boolean) => {
    if (!here) return;
    select(nodes);
    sayUnseen(nodes);
  });
const pasted =
  (copied: Copied) =>
  (page: Element, view: string): object => {
    const [dx, dy] = shiftOnto(page, view, copied);
    const frames = Object.fromEntries(
      Object.entries(copied.frames).map(([l, list]) => [
        l,
        list.map(at => at && round([at[0]! + dx, at[1]! + dy, at[2]!, at[3]!])),
      ]),
    );
    return { op: "paste", value: { blocks: copied.blocks, frames, of: copied.of } };
  };
const place = (copied: Copied): void => landing()(pasted(copied));

export function copyTo(clip: ClipboardEvent): boolean {
  const copied = taken();
  if (!copied) return false;
  const text = JSON.stringify(copied);
  keepCopied(text);
  clip.clipboardData!.setData(KIND, text);
  clip.clipboardData!.setData(
    "text/plain",
    chosen()
      .map(node => (node as HTMLElement).innerText.replace(/\u200b/g, "").trim())
      .filter(Boolean)
      .join("\n"),
  );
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
  const data = clip.clipboardData!,
    copied = copiedIn(data),
    files = [...data.files],
    text = data.getData("text/plain").replace(/\r\n?/g, "\n").trimEnd();
  if (!copied && !files.length && !text) return;
  clip.preventDefault();
  if (copied)
    return void (copied.from === location.origin && copied.deck === host.deck.id
      ? place(copied)
      : bring(copied));
  if (files.length)
    return addPicture(files.find(file => file.type.startsWith("image/")) ?? files[0]!);
  write(text);
}
async function bring(copied: Copied): Promise<void> {
  const { from, blocks, styles } = copied,
    land = landing(),
    got = await post("api/bring", { from, blocks, styles }).catch(() => null);
  if (got?.code !== 200) return (land(null), say(got?.body.error ?? "没粘贴：没连上本地服务"));
  got.body.files.forEach(keepStored);
  land(pasted({ ...copied, blocks: got.body.blocks, of: undefined }));
  for (const html of new Set(websIn(got.body.blocks))) await lendWeb(html);
}
const websIn = (node: unknown): string[] =>
  typeof node !== "object" || node === null
    ? []
    : Object.entries(node).flatMap(([key, v]) =>
        key === "html" && typeof v === "string" ? [v] : websIn(v),
      );
function write(text: string): void {
  const block: Raw = { tbox: text };
  reserve(([node]: [Element], here: boolean) => {
    if (here) select([node]);
    const page = node.closest(".slide")!;
    let height = 0;
    laying(node, () => (height = Math.ceil(node.querySelector(".tb")!.scrollHeight / SCALE)));
    if (height <= WORDS[1]) return;
    block.bbox = boxFor(page, [WORDS[0], height]);
    preview((whereOf(page) as { file: string }).file);
  })((page: Element, view: string) => {
    block.bbox = boxFor(page, WORDS);
    return { op: "paste", value: { blocks: { [view]: [block] } } };
  });
}
function copiedIn(data: DataTransfer): Copied | null {
  try {
    return JSON.parse(data.getData(KIND) || "null");
  } catch {
    return null;
  }
}
