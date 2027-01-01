import type { Json, Raw } from "../deck.ts";
import { HALF, type Part, stepOf, three } from "./parts.ts";
import type { Node, Rect } from "./seen.ts";

export type Herd = { node: Node; box: Rect; items: Item[] };
export type Item = Part | Herd;
export type Seat = { item: Item; who: readonly string[]; inner: readonly Seat[] };
export type Where = { id: string; item: Item; part: Part | null; node: Node };
export type Laid = Where & { who: readonly string[] };

export type Entry = { step: number; enter: string };

export const isHerd = (item: Item): item is Herd => "items" in item;
export const stepIn = (item: Item): number | null =>
  isHerd(item) ? stepIn(item.items[0]!) : stepOf(item);
export const leavesIn = (item: Item): Part[] =>
  isHerd(item) ? item.items.flatMap(leavesIn) : [item];

const KEPT_LETTERS = 40,
  SUFFIX: Readonly<Record<string, string>> = { ground: "-box", edge: "-edge", text: "-text" };

const plain = (text: string): string =>
  text
    .replace(/[^A-Za-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, KEPT_LETTERS);

export const nameOf = (node: Node): string => (node.parent ? calledBy(node) : "page");

export function calledBy(node: Pick<Node, "tag" | "cls" | "attrs">): string {
  const classes = node.cls.map(plain).filter(Boolean).slice(0, 2).join("-");
  return plain(node.attrs.id ?? "") || plain(node.attrs["data-m"] ?? "") || classes || node.tag;
}

export class Ids {
  private readonly claimed = new Map<string, string>();

  constructor(private readonly entered: Map<string, string> = new Map()) {}

  claim(base: string, said: string, taken: Set<string>, entry: string): string {
    for (let n = 1; ; n++) {
      const id = n > 1 ? `${base}-${n}` : base,
        had = this.claimed.get(id);
      if (taken.has(id) || (had !== undefined && had !== said)) continue;
      if ((this.entered.get(id) ?? entry) !== entry) continue;
      this.claimed.set(id, said);
      this.entered.set(id, entry);
      taken.add(id);
      return id;
    }
  }
}

export type Dress = {
  seal: (item: Item) => string;
  entries: ReadonlyMap<Item, Entry>;
  readers: (who: readonly string[]) => string[];
};

const boxed = ([x, y, w, h]: Rect, [ox, oy]: readonly number[]): number[] =>
  [x - ox!, y - oy!, w, h].map(v => three(v * HALF));

function shifted(block: Raw, box: number[]): Raw {
  const { _inner: inner, ...rest } = block;
  if (!Array.isArray(inner)) return { ...rest, bbox: box };
  const [x, y, w, h] = inner as number[],
    [bx, by] = box as [number, number, number, number];
  return {
    ...rest,
    bbox: [bx + x!, by + y!, w!, h!].map(three),
    clip: { ...(block.clip as Raw), bbox: box },
  };
}

type Draft = { seat: Seat; name: string; body: Raw; inner: Draft[] };

export function blocksOf(
  seats: readonly Seat[],
  who: readonly string[],
  ids: Ids,
  taken: Set<string>,
  { seal, entries, readers }: Dress,
  found: Laid[],
): Raw[] {
  const crowd = crowdIn(seats);
  const draft = (seat: Seat, origin: readonly number[]): Draft => {
    const { item } = seat,
      base = nameOf(item.node),
      bbox = boxed(item.box, origin);
    if (isHerd(item)) {
      const inner = seat.inner.map(one => draft(one, item.box)),
        group: Json[] = inner.map(one => one.body);
      return { seat, name: base, body: { group, bbox, local_coord: true }, inner };
    }
    const many = (crowd.get(item.pseudo ?? item.node) ?? 0) > 1;
    return {
      seat,
      name: `${base}${item.pseudo ? `-${item.pseudo.kind}` : ""}${many ? (SUFFIX[item.role] ?? "") : ""}`,
      body: { ...shifted(item.block, bbox), ...(item.turn ? { rot: three(item.turn) } : {}) },
      inner: [],
    };
  };
  const sealed = ({ seat, body, inner }: Draft): string =>
    [JSON.stringify(body) + seal(seat.item), ...inner.map(sealed)].join("\n");
  const named = (
    one: Draft,
    outer: readonly string[],
    within: string,
    entry: Entry | undefined,
  ): Raw => {
    const { item, who: own } = one.seat,
      group: Json[] = one.inner.map(kid => named(kid, own, within, undefined)),
      id = ids.claim(
        one.name,
        `${sealed(one)}\n${within}`,
        taken,
        entry ? `${entry.step} ${entry.enter}` : "",
      );
    found.push({ id, item, part: isHerd(item) ? null : item, node: item.node, who: own });
    return {
      id,
      ...one.body,
      ...(isHerd(item) ? { group } : {}),
      ...entry,
      ...(own.length < outer.length ? { for: readers(own) } : {}),
    };
  };
  return seats.map(seat => {
    const top = draft(seat, [0, 0]);
    return named(top, who, sealed(top), entries.get(seat.item));
  });
}

function crowdIn(seats: readonly Seat[]): Map<object, number> {
  const out = new Map<object, number>();
  const go = ({ item, inner }: Seat): void => {
    const own = isHerd(item) ? item.node : (item.pseudo ?? item.node);
    out.set(own, (out.get(own) ?? 0) + 1);
    inner.forEach(go);
  };
  seats.forEach(go);
  return out;
}
