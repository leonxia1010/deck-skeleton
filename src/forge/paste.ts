import { isAbsolute } from "node:path";
import { DeckError } from "../deck/error.ts";
import { audiences, seenByNone, type Version } from "./audience.ts";
import { DECK_FILE, isRaw, type Json, loadDeck, type Raw } from "./deck.ts";
import { type Frame, frameOf, isFrame, reframe } from "./frame.ts";
import { still } from "./motion.ts";
import { leaf, maybe, number, object, raw, rule, type Shaped, text } from "./shape.ts";
import { cantDraw } from "./stands.ts";
import { faultsIn, filesUsed } from "./uses.ts";
import { onDisk } from "./webfile.ts";

type Lists<T> = Record<string, (T | null)[]>;
type Dest = {
  root: string;
  deck: Raw;
  page: Raw | null;
  langs: readonly string[];
  versions: readonly Version[];
};

const TRIAL = "粘贴的内容";

function listsOf<T extends Json>(fits: (v: Json) => v is T) {
  return (v: unknown): v is Lists<T> =>
    isRaw(v as Json) &&
    Object.values(v as Raw).every(
      list => Array.isArray(list) && list.every(x => x === null || fits(x)),
    );
}
export const PIECES = leaf(
  ' {"zh": [{…}, …], "en": [{…}, …]}，某种语言没有的那一块写 null',
  listsOf(isRaw),
);
const FRAMES = leaf(
  ' {"zh": [[左, 上, 宽, 高], …]}，和 blocks 对得上，单位 pt，宽高不能是负数',
  listsOf(isFrame as (v: Json) => v is Frame),
);
const ORIGIN = object({
  at: number,
  file: text,
  n: maybe(number),
  layout: maybe(text),
  id: text,
  was: maybe(raw),
});
export type Origin = Shaped<typeof ORIGIN>;
const ORIGINS = leaf(
  ' [{"at": 复制的时刻, "file": …, "id": …}, …]，和 blocks 的每一块对得上，不是从这份稿子里复制的写 null',
  (v): v is (Origin | null)[] => Array.isArray(v) && v.every(x => x === null || ORIGIN.fits(x)),
);

export const PASTED = rule(
  object({ blocks: PIECES, frames: maybe(FRAMES), of: maybe(ORIGINS) }),
  ({ blocks, of }) => {
    const lists = Object.values(blocks),
      count = lists[0]?.length ?? 0;
    if (!count) return { at: "的 blocks ", says: "是空的，至少要有一块" };
    if (lists.some(list => list.length !== count))
      return { at: "的 blocks ", says: "每种语言的块数要一样，没有的那一块写 null" };
    if (of && of.length !== count)
      return { at: "的 of ", says: "要和块数一样多，不是从这份稿子里复制的写 null" };
    return lists[0]!.every((_, k) => lists.some(list => list[k]))
      ? null
      : { at: "的 blocks ", says: "有一块哪种语言都没写" };
  },
);
export type Pasted = Shaped<typeof PASTED>;

const idIn = (block: Raw): string | undefined =>
  typeof block.id === "string" && block.id ? block.id : undefined;
const slot = (block: Raw, at: readonly number[]) =>
  JSON.stringify(at.length > 1 && idIn(block) !== undefined ? [at[0], block.id] : at);

function slotsIn(block: Raw, at: readonly number[]): [string, string | undefined][] {
  const members = Array.isArray(block.group) ? block.group : [];
  return [
    [slot(block, at), idIn(block)],
    ...members.flatMap((b, n) => (isRaw(b) ? slotsIn(b, [...at, n]) : [])),
  ];
}

export function slotsOf({ blocks }: Pick<Pasted, "blocks">): Map<string, string | undefined> {
  const lists = Object.values(blocks),
    slots = new Map<string, string | undefined>(
      lists[0]!.map((_, k) => [JSON.stringify([k]), undefined]),
    );
  for (const [at, id] of lists.flatMap(list =>
    list.flatMap((block, k) => (block ? slotsIn(block, [k]) : [])),
  ))
    slots.set(at, slots.get(at) ?? id);
  return slots;
}

export function idsFor(value: Pasted, here: ReadonlySet<string>, fresh: () => string): string[] {
  const used = new Set(here);
  return [...slotsOf(value).values()].map(id => {
    const own = id === undefined || used.has(id) ? fresh() : id;
    used.add(own);
    return own;
  });
}

function renamed(block: Raw, at: readonly number[], names: ReadonlyMap<string, string>): Raw {
  const { id: _, ...rest } = block;
  return {
    id: names.get(slot(block, at))!,
    ...rest,
    ...(Array.isArray(rest.group)
      ? { group: rest.group.map((b, n) => (isRaw(b) ? renamed(b, [...at, n], names) : b)) }
      : {}),
  };
}

function seated(block: Raw, to: Frame | null | undefined): Raw {
  const from = frameOf(block);
  return !from || !to || from.every((n, axis) => Math.abs(n - to[axis]!) < 0.01)
    ? block
    : { ...block, ...reframe(block, from, to) };
}

export function piecesFor(
  { blocks, frames = {} }: Pasted,
  ids: readonly string[],
  langs: readonly string[],
  here: string,
  onPage: boolean,
): Record<string, Raw[]> {
  const sources = Object.keys(blocks),
    names = new Map([...slotsOf({ blocks }).keys()].map((at, n) => [at, ids[n]!]));
  const count = blocks[sources[0]!]!.length;
  return Object.fromEntries(
    langs.map(lang => [
      lang,
      Array.from({ length: count }, (_, k): Raw[] => {
        const from = blocks[lang]?.[k]
          ? lang
          : lang in blocks && lang !== here
            ? undefined
            : sources.find(l => blocks[l]![k]);
        if (from === undefined) return [];
        const block = renamed(seated(blocks[from]![k]!, frames[from]?.[k]), [k], names);
        return [structuredClone(onPage ? block : still(block))];
      }).flat(),
    ]),
  );
}

export function whyNotPaste(
  { root, deck, page, langs, versions }: Dest,
  pieces: Readonly<Record<string, Raw[]>>,
): string | null {
  const shelf = onDisk(root),
    file = `pages/${TRIAL}.forge`,
    sides = Object.fromEntries(Object.entries(pieces).map(([lang, blocks]) => [lang, { blocks }]));
  const lost = filesUsed(shelf, sides).find(
    path => isAbsolute(path) || path.split(/[/\\]/).includes("..") || !shelf.has(path),
  );
  try {
    const trial = loadDeck(
      root,
      false,
      new Map([
        [DECK_FILE, structuredClone(deck)],
        [
          file,
          structuredClone({
            master: false,
            ...Object.fromEntries(langs.map(lang => [lang, { blocks: [] }])),
            ...sides,
          }),
        ],
      ]),
      [`${TRIAL}.forge`],
    );
    const fault = faultsIn(shelf, trial).find(f => f.page === TRIAL)?.why;
    if (fault ?? lost) return `没粘贴：${fault ?? `稿子目录里找不到 ${lost}`}`;
    const torn = cantDraw(trial);
    if (torn !== null) return `没粘贴，这样的块画不出来：${torn.replaceAll(file, TRIAL)}`;
  } catch (e) {
    if (!(e instanceof DeckError)) throw e;
    return `没粘贴：${e.message.replaceAll(file, TRIAL)}`;
  }
  if (!page)
    return Object.values(pieces).flat().some(marked)
      ? "没粘贴：母版里的东西不分版本，每一版都一样，这里面有只给一部分人看的"
      : null;
  return seenByNone({ ...sides, for: page.for ?? null }, langs, audiences(versions)).length
    ? "没粘贴：里面有只给一部分人看的，这一页不给他们看，粘上哪个版本都看不到"
    : null;
}

const marked = (block: Raw): boolean =>
  (Array.isArray(block.for) && block.for.length > 0) ||
  (Array.isArray(block.group) && block.group.filter(isRaw).some(marked));
