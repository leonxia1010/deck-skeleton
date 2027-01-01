import { meets, union } from "./box.ts";
import type { Act, Acting, Count } from "./carry.ts";
import {
  type Entry,
  type Herd,
  isHerd,
  type Item,
  leavesIn,
  nameOf,
  type Seat as Fixed,
  stepIn,
} from "./lay.ts";
import { IDENTITY } from "./matrix.ts";
import { holding, keyOf, LIVE, unseen } from "./native.ts";
import { type Part, regionOf, stepOf } from "./parts.ts";
import type { Node, Pseudo, Rect, Seen, Style } from "./seen.ts";
import { inside } from "./text.ts";

type Seat = Omit<Fixed, "inner"> & { inner: Seat[] };
export type Cast = {
  who: readonly string[];
  items: readonly Item[];
  seen: Seen;
  acting: Acting;
};
type Pair = { mine: Part[]; theirs: Part[] };
export type Same = Pair & { moved: number };
export type Followed = { own: ReadonlySet<Part>; same: Same[]; moved: number };
export type Joined = {
  seats: Seat[];
  acting: Acting;
  stands: ReadonlyMap<Item, Item>;
  followed: ReadonlyMap<Cast, Followed>;
};
export type Apart = { cast: Cast; why: string };

type Content = { ids: ReadonlySet<string>; says: ReadonlySet<string>; nodes: readonly Node[] };
type Layer = { cast: Cast; parts: readonly Part[]; keys: ReadonlyMap<string, Node> };

export const NOISE = 1;
export const isNumber = (node: Node): boolean => node.cls.includes("pgno");

function sourceKey(node: Node): string {
  if (node.e !== null || isNumber(node) || !node.parent) return keyOf(node);
  const unmarked = node.parent.kids.filter(kid => kid.e === null && !isNumber(kid));
  return `${sourceKey(node.parent)}>${node.tag}${unmarked.indexOf(node)}`;
}

const squeezed = (text: string): string => text.replace(/\s+/g, "");

function wordsOf(node: Node, pseudo: Pseudo | null): string[] {
  const key = `${sourceKey(node)}${pseudo?.kind ?? ""}|words`;
  if (isNumber(node)) return [key];
  if ((pseudo ?? node.laid)?.style.visibility === "hidden") return [];
  const bits = (pseudo ?? node).bits.filter(bit => !unseen(node, bit)),
    said = squeezed(bits.map(bit => bit.text).join(""));
  return said ? [`${key}|${said}`] : [];
}

const groundsOf = (key: string, style: Style | undefined): string[] =>
  [...(style?.["background-image"] ?? "").matchAll(/url\("?([^")]+)/g)].map(
    m => `${key}|ground|${m[1]!}`,
  );

const heldWhole = ({ role, web, drawn }: Part): boolean =>
  web ? !web.shell : role === "table" || (role === "drawing" && !drawn);

function nodesIn(part: Part): Node[] {
  const all = (node: Node): Node[] =>
    !part.node.parent && isNumber(node) ? [] : [node, ...node.kids.flatMap(all)];
  return all(part.node).filter(node => node.laid && holding(part, node));
}

type Said = { paints: string[]; says: string[] };
const joinedSaid = (all: readonly Said[]): Said => ({
  paints: all.flatMap(one => one.paints),
  says: all.flatMap(one => one.says),
});

function boxOf(node: Node, pseudo: Pseudo | null): Said {
  const key = `${sourceKey(node)}${pseudo?.kind ?? ""}`;
  return { paints: [`${key}|box`], says: groundsOf(key, (pseudo ?? node.laid)?.style) };
}
const shellOf = (node: Node): Said =>
  joinedSaid([
    boxOf(node, null),
    ...node.pseudos
      .filter(p => p.kind !== "marker")
      .flatMap(p => [boxOf(node, p), { paints: [], says: wordsOf(node, p) }]),
  ]);
const shapeOf = (node: Node): string => `${sourceKey(node)}|shape`;
const pictureOf = (node: Node): string =>
  `${sourceKey(node)}|picture|${node.written ?? node.attrs.src ?? ""}`;
const chartOf = (node: Node): string => `${sourceKey(node)}|chart|${node.attrs["data-chart"]!}`;

function wholeSaid(nodes: readonly Node[]): Said {
  const charts = nodes.filter(node => node.chart);
  return joinedSaid(
    nodes.flatMap((node): Said[] => {
      if (node.chart) return [{ paints: [], says: [chartOf(node)] }];
      if (charts.some(chart => inside(node, chart))) return [];
      return [
        shellOf(node),
        {
          paints: [shapeOf(node)],
          says: [
            ...wordsOf(node, null),
            ...(node.tag === "img" || LIVE[node.tag] ? [pictureOf(node)] : []),
          ],
        },
      ];
    }),
  );
}

function saidBy({ node, pseudo, role, notes, drawn, web }: Part): Said {
  if (web) return shellOf(node);
  if (role === "chart") return { paints: [], says: [chartOf(node)] };
  if (role === "picture") return { paints: [], says: [pictureOf(node)] };
  if (role === "text")
    return {
      paints: [],
      says: notes.flatMap(n => n.from.flatMap(one => wordsOf(one.node, one.pseudo))),
    };
  return drawn ? { paints: [shapeOf(drawn.node)], says: [] } : boxOf(node, pseudo);
}

function contentOf(part: Part): Content {
  const nodes = heldWhole(part) ? nodesIn(part) : [],
    { paints, says } = heldWhole(part) ? wholeSaid(nodes) : saidBy(part);
  return { ids: new Set([...paints, ...says]), says: new Set(says), nodes };
}

const contents = new WeakMap<Part, Content>();
const shownBy = (part: Part): Content =>
  contents.get(part) ?? contents.set(part, contentOf(part)).get(part)!;

const unite = (parts: readonly Part[], pick: (one: Content) => ReadonlySet<string>) =>
  new Set(parts.flatMap(part => [...pick(shownBy(part))]));
const equal = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean =>
  a.size === b.size && [...a].every(one => b.has(one));

function linked(mine: readonly Part[], theirs: readonly Part[]): Pair[] {
  const left = new Set(mine),
    free = new Set(theirs),
    out: Pair[] = [];
  for (const first of mine) {
    if (!left.delete(first)) continue;
    const same: Pair = { mine: [first], theirs: [] },
      known = new Set(shownBy(first).ids);
    for (let grew = true; grew;) {
      grew = false;
      for (const [from, to] of [
        [free, same.theirs],
        [left, same.mine],
      ] as const)
        for (const part of from) {
          const { ids } = shownBy(part);
          if (![...ids].some(id => known.has(id))) continue;
          from.delete(part);
          to.push(part);
          ids.forEach(id => known.add(id));
          grew = true;
        }
    }
    if (same.theirs.length) out.push(same);
  }
  return out;
}

function alike({ mine, theirs }: Pair, my: Layer, their: Layer): boolean {
  const extra = (parts: readonly Part[], keys: ReadonlyMap<string, Node>) =>
    parts.some(part =>
      shownBy(part).nodes.some(
        node => node.laid!.rect[2] * node.laid!.rect[3] > 0 && !keys.has(sourceKey(node)),
      ),
    );
  return (
    equal(
      unite(mine, one => one.says),
      unite(theirs, one => one.says),
    ) &&
    !extra(mine, their.keys) &&
    !extra(theirs, my.keys)
  );
}

function shiftOf({ mine, theirs }: Pair, my: Layer, their: Layer): number {
  const spot = (node: Node | undefined) =>
    node?.laid && regionOf(node.m ?? IDENTITY, node.laid.rect);
  return Math.max(
    0,
    ...[...mine, ...theirs].map(({ node }) => {
      const [was, now] = [my, their].map(({ keys }) => spot(keys.get(sourceKey(node))));
      return was && now && !isNumber(node)
        ? Math.max(Math.abs(was[0] - now[0]), Math.abs(was[1] - now[1]))
        : 0;
    }),
  );
}

const stepsOf = (parts: readonly Part[]): string =>
  [...new Set(parts.map(part => stepOf(part) ?? 0))].toSorted((a, b) => a - b).join();

function solidOf({ node, web, turn, region, box }: Part): Rect {
  const held = web?.only ?? node;
  if (web && held.laid) return regionOf(held.m ?? IDENTITY, held.laid.rect);
  return turn ? region : box;
}
const rectsOf = (part: Part): Rect[] =>
  part.lines.length
    ? part.lines.map(({ x, y, w, h }): Rect => [x, y, w, h])
    : [part.role === "text" ? part.region : solidOf(part)];
const touching = (a: Part, b: Part): boolean =>
  rectsOf(a).some(one => rectsOf(b).some(other => meets(one, other, NOISE)));
const isGround = ({ role }: Part): boolean => role !== "text";
function holdsIn(ground: Part, part: Part): boolean {
  const [x, y, w, h] = solidOf(ground),
    [a, b, c, d] = union(rectsOf(part));
  return a >= x - NOISE && b >= y - NOISE && a + c <= x + w + NOISE && b + d <= y + h + NOISE;
}

function misplaced(own: readonly Part[], same: readonly Same[]): string | null {
  for (const part of own)
    for (const { mine, theirs } of same) {
      if (theirs.some(one => touching(part, one)) && !mine.some(one => touching(part, one)))
        return `多出来的 ${nameOf(part.node)} 会盖住两版都有的内容`;
      const under = (all: readonly Part[]) => all.some(one => isGround(one) && holdsIn(one, part));
      if (under(mine) && !under(theirs)) return `多出来的 ${nameOf(part.node)} 会露到它的底外面`;
    }
  return null;
}

const tangled = ({ mine, theirs }: Pair): string | null => {
  const [whole] = [...mine, ...theirs].filter(part => heldWhole(part) && !part.node.parent);
  if (whole) return "整页只能留成一块，里面多出来的内容分不开";
  return mine.length + theirs.length > 2
    ? `的 ${nameOf(mine[0]!.node)} 和多出来的内容连在一起，分不开`
    : null;
};

const seated = (item: Item, who: readonly string[]): Seat => ({
  item,
  who,
  inner: isHerd(item) ? item.items.map(one => seated(one, who)) : [],
});
const everySeat = (seats: readonly Seat[]): Seat[] =>
  seats.flatMap(seat => [seat, ...everySeat(seat.inner)]);
const twinOf = (herd: Herd, seats: readonly Seat[]): Seat | undefined =>
  seats.find(
    ({ item }) =>
      isHerd(item) &&
      sourceKey(item.node) === sourceKey(herd.node) &&
      stepIn(item) === stepIn(herd),
  );
const everyItem = (items: readonly Item[]): Item[] =>
  items.flatMap(item => [item, ...(isHerd(item) ? everyItem(item.items) : [])]);

function standIn(part: Part, theirs: readonly Part[]): Part {
  const { ids } = shownBy(part),
    shared = (other: Part) => [...shownBy(other).ids].filter(id => ids.has(id)).length;
  return theirs.reduce((best, other) => (shared(other) > shared(best) ? other : best));
}

function place(
  items: readonly Item[],
  into: Seat[],
  own: ReadonlySet<Part>,
  stands: ReadonlyMap<Item, Item>,
  who: readonly string[],
  from = -1,
): number {
  let at = from;
  for (const item of items) {
    const leaves = leavesIn(item),
      mine = leaves.filter(part => own.has(part));
    if (mine.length === leaves.length) {
      into.splice(++at, 0, seated(item, who));
      continue;
    }
    const twin = mine.length && isHerd(item) ? twinOf(item, into) : undefined;
    if (twin) {
      place((item as Herd).items, twin.inner, own, stands, who);
      at = Math.max(at, into.indexOf(twin));
    } else if (mine.length) {
      at = place((item as Herd).items, into, own, stands, who, at);
      continue;
    }
    const shown = new Set(leaves.map(part => stands.get(part)));
    at = Math.max(
      at,
      into.findLastIndex(seat => everySeat([seat]).some(one => shown.has(one.item))),
    );
  }
  return at;
}

function actingIn(seats: readonly Seat[], casts: readonly Cast[]): Acting {
  const tops = new Map(seats.flatMap(top => everySeat([top]).map(({ item }) => [item, top.item])));
  const on = <T extends Act | Count>(all: readonly T[]): T[] =>
    all.filter(({ item }) => tops.has(item));
  const entries = new Map<Item, Entry>();
  for (const { items, acting } of casts)
    for (const top of items) {
      const entry = acting.entries.get(top);
      if (entry)
        for (const item of everyItem([top])) if (tops.get(item) === item) entries.set(item, entry);
    }
  return {
    acts: casts.flatMap(({ acting }) =>
      on(acting.acts).map(act => ({
        ...act,
        runs: act.runs.map(run =>
          run.gate?.top ? { ...run, gate: { ...run.gate, top: tops.get(act.item)! } } : run,
        ),
      })),
    ),
    counts: casts.flatMap(({ acting }) => on(acting.counts)),
    entries,
  };
}

export function join(casts: readonly Cast[]): Joined | Apart {
  const layerOf = (cast: Cast): Layer => ({
      cast,
      parts: cast.items.flatMap(leavesIn),
      keys: new Map(cast.seen.nodes.toReversed().map(node => [sourceKey(node), node])),
    }),
    [base, ...others] = casts,
    seats = base!.items.map(item => seated(item, base!.who)),
    layers = [layerOf(base!)],
    stands = new Map<Item, Item>(),
    readers = new Map<Item, readonly string[]>(),
    followed = new Map<Cast, Followed>();
  for (const cast of others) {
    const layer = layerOf(cast),
      own = new Set(layer.parts),
      same: Same[] = [];
    for (const prior of layers)
      for (const one of linked([...own], prior.parts)) {
        if (!alike(one, layer, prior)) {
          const why = tangled(one);
          if (why) return { cast, why };
          continue;
        }
        if (stepsOf(one.mine) !== stepsOf(one.theirs))
          return { cast, why: "东西出来的先后和另一版不一样" };
        same.push({ ...one, moved: shiftOf(one, layer, prior) });
        for (const part of one.mine) {
          own.delete(part);
          stands.set(part, standIn(part, one.theirs));
        }
        for (const part of one.theirs)
          readers.set(part, [...(readers.get(part) ?? prior.cast.who), ...cast.who]);
      }
    const why = misplaced([...own], same);
    if (why) return { cast, why };
    place(cast.items, seats, own, stands, cast.who);
    const placed = new Set(everySeat(seats).map(({ item }) => item));
    for (const item of everyItem(cast.items))
      if (isHerd(item) && !placed.has(item)) {
        const stand =
          twinOf(item, everySeat(seats))?.item ??
          leavesIn(item).map(part => stands.get(part) ?? part)[0]!;
        stands.set(item, stand);
      }
    layers.push({ ...layer, parts: [...own] });
    followed.set(cast, { own, same, moved: Math.max(0, ...same.map(one => one.moved)) });
  }
  const read = (seat: Seat): Seat => {
    const inner = seat.inner.map(read);
    return {
      item: seat.item,
      inner,
      who: inner.length
        ? [...new Set(inner.flatMap(one => one.who))]
        : (readers.get(seat.item) ?? seat.who),
    };
  };
  const all = seats.map(read);
  return { seats: all, acting: actingIn(all, casts), stands, followed };
}

export const apiece = ({ who, items, acting }: Cast): Pick<Joined, "seats" | "acting"> => ({
  seats: items.map(item => seated(item, who)),
  acting,
});
