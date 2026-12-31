import type { Json, Raw } from "../deck.ts";
import { HALF, type Part, stepOf, three } from "./parts.ts";
import type { Node, Rect } from "./seen.ts";

export type Herd = { node: Node; box: Rect; items: Item[] };
export type Item = Part | Herd;
export type Where = { id: string; item: Item; part: Part | null; node: Node };

export type Entry = { step: number; enter: string };

export const isHerd = (item: Item): item is Herd => "items" in item;
export const stepIn = (item: Item): number | null =>
  isHerd(item) ? stepIn(item.items[0]!) : stepOf(item);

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

export function blocksOf(
  items: readonly Item[],
  ids: Ids,
  taken: Set<string>,
  seal: (item: Item) => string,
  found: Where[],
  entries: ReadonlyMap<Item, Entry> = new Map(),
  origin: readonly number[] = [0, 0],
  crowd: ReadonlyMap<string, number> = crowdIn(items),
): Raw[] {
  return items.map((item): Raw => {
    const base = nameOf(item.node);
    let body: Raw, name: string;
    if (isHerd(item)) {
      const group = blocksOf(item.items, ids, taken, seal, found, new Map(), item.box, crowd);
      body = { group: group as Json[], bbox: boxed(item.box, origin), local_coord: true };
      name = base;
    } else {
      const many = (crowd.get(spotOf(item)) ?? 0) > 1;
      body = {
        ...shifted(item.block, boxed(item.box, origin)),
        ...(item.turn ? { rot: three(item.turn) } : {}),
      };
      name = `${base}${item.pseudo ? `-${item.pseudo.kind}` : ""}${many ? (SUFFIX[item.role] ?? "") : ""}`;
    }
    const entry = entries.get(item);
    const id = ids.claim(
      name,
      JSON.stringify(body) + seal(item),
      taken,
      entry ? `${entry.step} ${entry.enter}` : "",
    );
    found.push({ id, item, part: isHerd(item) ? null : item, node: item.node });
    return { id, ...body, ...entry };
  });
}

const spotOf = ({ node, pseudo }: Part): string => `${node.q}${pseudo?.kind ?? ""}`;

function crowdIn(items: readonly Item[]): Map<string, number> {
  const out = new Map<string, number>();
  const go = (item: Item): void => {
    if (isHerd(item)) {
      const own = `${item.node.q}`;
      out.set(own, (out.get(own) ?? 0) + 1);
      return item.items.forEach(go);
    }
    out.set(spotOf(item), (out.get(spotOf(item)) ?? 0) + 1);
  };
  items.forEach(go);
  return out;
}
