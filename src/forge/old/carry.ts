import type { Raw } from "../deck.ts";
import { union } from "./box.ts";
import { carried, type Decls, type Mover, type Put, spotsOf } from "./carriers.ts";
import type { Hover, Motion, Rest, Shift, Timing } from "./inpage.ts";
import { type Herd, isHerd, type Item } from "./lay.ts";
import { type Fate, type Read, sharedTop } from "./native.ts";
import { inMaster, type Part, regionOf } from "./parts.ts";
import type { Node, Pseudo, Rect, Seen } from "./seen.ts";
import { inside } from "./text.ts";

type Frame = { at: number; easing: string; props: Decls };
type Run = { timing: Timing; easing: string; frames: Frame[] };
export type Act = {
  item: Item;
  sub: string;
  still: Decls;
  base: Decls;
  runs: Run[];
  hovers: { trigger: Item; own: boolean; props: Decls }[];
  shifts: Shift[];
  over: boolean;
};
export type Count = {
  item: Item;
  run: number;
  from: number;
  to: number;
  easing: string;
  timing: Timing;
};
export type Acting = { acts: Act[]; counts: Count[] };
export type Carried = Acting & { items: Item[]; asks: { node: Node; fate: Fate }[] };

type Who = { node: Node; pseudo: Pseudo | null };
type Flock = Who & { parts: Part[]; depth: number };

const LIST = /^[uo]l$/,
  BLENDS = /^(transform|translate|rotate|scale|opacity|color|filter|box-shadow|background-color)$/,
  HERDS = new Set(["group", "arrow"]),
  SAME: Decls = {
    translate: "0px 0px",
    rotate: "0deg",
    scale: "1 1",
    opacity: "1",
  },
  FAMILY = ["translate", "rotate", "scale"];

const deep = (node: Node): number => (node.parent ? deep(node.parent) + 1 : 0);

function has(seen: Seen, part: Part, { node, pseudo }: Who): boolean {
  if (pseudo) return part.node === node && part.pseudo === pseudo;
  return (
    inside(part.node, node) || (part.drawn !== null && inside(seen.nodes[part.drawn.q]!, node))
  );
}

class Flocks {
  private readonly all: Flock[] = [];
  private readonly found = new Map<Flock, Item>();

  constructor(
    private readonly seen: Seen,
    private readonly parts: readonly Part[],
  ) {}

  want(who: Who): Flock | null {
    const had = this.all.find(f => f.node === who.node && f.pseudo === who.pseudo);
    if (had) return had;
    const parts = this.parts.filter(p => has(this.seen, p, who));
    if (!parts.length) return null;
    const made = { ...who, parts, depth: deep(who.node) + (who.pseudo ? 0.5 : 0) };
    this.all.push(made);
    return made;
  }

  drop(flock: Flock): void {
    this.all.splice(this.all.indexOf(flock), 1);
  }

  private alone(flock: Flock): boolean {
    const [only, ...more] = flock.parts;
    return (
      !more.length &&
      !only!.turn &&
      !this.all.some(f => f.depth > flock.depth && f.parts.length === 1 && f.parts[0] === only)
    );
  }

  private boxOf({ node, pseudo, parts }: Flock): Rect {
    const laid = pseudo ?? node.laid,
      m = pseudo?.m ?? node.m,
      own = laid && m ? regionOf(m, laid.rect) : null;
    return own && own[2] > 0 && own[3] > 0
      ? own
      : union(parts.map(p => (p.turn ? p.region : p.box)));
  }

  build(): Item[] {
    const flocks = this.all.toSorted((a, b) => a.depth - b.depth);
    const nest = (parts: readonly Part[], left: readonly Flock[]): Item[] => {
      const out: (Item | Flock)[] = [],
        held = new Map<Flock, Part[]>();
      for (const part of parts) {
        const flock = left.find(f => f.parts.includes(part) && !this.alone(f));
        if (!flock) {
          out.push(part);
          continue;
        }
        if (!held.has(flock)) {
          held.set(flock, []);
          out.push(flock);
        }
        held.get(flock)!.push(part);
      }
      return out.map((one): Item => {
        if (!("depth" in one)) return one;
        const herd: Herd = {
          node: one.node,
          box: this.boxOf(one),
          items: nest(held.get(one)!, left.slice(left.indexOf(one) + 1)),
        };
        this.found.set(one, herd);
        return herd;
      });
    };
    const items = nest(this.parts, flocks);
    for (const flock of flocks) if (this.alone(flock)) this.found.set(flock, flock.parts[0]!);
    return items;
  }

  itemOf(who: Who): Item {
    const flock = this.want(who);
    return flock ? this.found.get(flock)! : this.wordsOf(who)!.part;
  }

  wordsOf({ node, pseudo }: Who): { part: Part; spots: string[] } | null {
    for (const part of this.parts) {
      if (part.role !== "text" || !inside(node, part.node) || !part.notes.length) continue;
      const all = spotsOf(part),
        spots = part.notes.flatMap((note, k) =>
          (pseudo ? note.pseudo === pseudo : inside(note.node, node)) && all[k] ? [all[k]] : [],
        );
      if (spots.length) return { part, spots };
    }
    return null;
  }
}

const spread = (asks: Carried["asks"], node: Node): boolean =>
  asks.some(({ node: list, fate }) => fate.way === "spread" && inside(node, list));

const boxOf = (item: Item): Rect => item.box;
export const holds = (outer: Item, inner: Item): boolean =>
  outer === inner || (isHerd(outer) && outer.items.some(one => holds(one, inner)));

const whoIs = (seen: Seen, q: number, pseudo: string | null): Who | null => {
  const node = seen.nodes[q]!,
    own = pseudo ? node.pseudos.find(p => `::${p.kind}` === pseudo) : null;
  return pseudo && !own ? null : { node, pseudo: own ?? null };
};

export function carry(seen: Seen, { parts }: Read): Carried {
  const asks: Carried["asks"] = [],
    live = (node: Node) => parts.some(p => p.web && !p.web.shell && inside(node, p.node)),
    lower = (node: Node, why: string) => asks.push({ node, fate: { way: "whole", why } }),
    restOf = (q: number, pseudo: string | null): Rest => seen.rests[`${q}${pseudo ?? ""}`]!;
  const flocks = new Flocks(seen, parts);
  for (const node of seen.nodes)
    if (HERDS.has(node.attrs["data-ppt"] ?? "") && node.parent && !live(node)) {
      const flock = flocks.want({ node, pseudo: null });
      if (flock && flock.parts.length < 2) flocks.drop(flock);
    }
  const motions = seen.motions.filter(({ q }) => seen.nodes[q]!.parent && !live(seen.nodes[q]!)),
    hovers = seen.hovers.filter(
      ({ trigger, subject }) => !live(seen.nodes[trigger]!) && !live(seen.nodes[subject]!),
    );
  for (const { q } of seen.motions) if (!seen.nodes[q]!.parent) lower(seen.nodes[q]!, "整页一起动");
  for (const { trigger, subject } of seen.hovers) {
    const [on, off] = [seen.nodes[trigger]!, seen.nodes[subject]!];
    if (live(on) !== live(off)) lower(sharedTop(seen, [trigger, subject]), "鼠标放上去会变");
  }
  const stands = (who: Who): boolean => {
    if (flocks.want(who)) return true;
    const words = flocks.wordsOf(who);
    if (!words) return false;
    if (who.node.tag !== "li" || !LIST.test(words.part.node.tag)) return true;
    asks.push({ node: words.part.node, fate: { way: "spread", why: "一条一条动的列表" } });
    return false;
  };
  const one = (who: Who) => flocks.wordsOf(who)?.spots.length === 1;
  const moving: { motion: Motion; who: Who }[] = [],
    rising: { hover: Hover; who: Who; props: Decls }[] = [];
  for (const motion of motions) {
    const who = whoIs(seen, motion.q, motion.pseudo);
    if (motion.odd || inMaster(seen.nodes[motion.q]!))
      lower(seen.nodes[motion.q]!, motion.odd || "母版里的动效");
    else if (who && stands(who)) moving.push({ motion, who });
    else if (spread(asks, seen.nodes[motion.q]!)) continue;
    else if (seen.nodes[motion.q]!.laid && shows(motion))
      lower(seen.nodes[motion.q]!, "闪一下就没的东西");
  }
  for (const hover of hovers) {
    const { trigger, subject, pseudo } = hover,
      who = whoIs(seen, subject, pseudo),
      { style } = restOf(subject, pseudo),
      props = Object.fromEntries(
        Object.entries(hover.props).filter(([name, value]) => style[name] !== value),
      );
    if (!Object.keys(props).length) continue;
    const [on, off] = [seen.nodes[trigger]!, seen.nodes[subject]!];
    if (inMaster(on)) lower(on, "母版里的动效");
    else if (
      !inside(off, on) ||
      !who ||
      !stands(who) ||
      !(flocks.want({ node: on, pseudo: null }) || (on === off && one(who)))
    ) {
      if (!spread(asks, off)) lower(sharedTop(seen, [trigger, subject]), "鼠标放上去才出来的东西");
    } else rising.push({ hover, who, props });
  }
  const items = flocks.build(),
    acts: Act[] = [],
    counts: Count[] = [];
  const actOn = (item: Item, { sub, still = {}, over }: Put): Act => {
    let act = acts.find(a => a.item === item && a.sub === sub);
    if (!act) {
      act = { item, sub, still: {}, base: {}, runs: [], hovers: [], shifts: [], over: false };
      acts.push(act);
    }
    act.still = { ...act.still, ...still };
    act.over ||= over ?? false;
    return act;
  };
  const moverOf = (who: Who, q: number, pseudo: string | null): Mover => {
    const item = flocks.itemOf(who),
      own = parts.filter(p => has(seen, p, who)),
      words = own.length ? null : flocks.wordsOf(who)!;
    return {
      seen,
      ...who,
      parts: words ? [words.part] : own,
      within: words?.spots ?? null,
      box: boxOf(item),
      rest: restOf(q, pseudo),
    };
  };
  for (const { motion, who } of moving) {
    const mover = moverOf(who, motion.q, motion.pseudo),
      item = flocks.itemOf(who),
      node = seen.nodes[motion.q]!;
    const tally = countIn(mover, motion);
    if (typeof tally === "string") {
      lower(node, tally);
      continue;
    }
    if (tally) counts.push({ ...tally, item: tally.item });
    const plain = (props: Decls): Decls =>
      Object.fromEntries(Object.entries(props).filter(([name]) => !name.startsWith("--")));
    const said = ({ props, implied }: Motion["frames"][number]): Decls =>
      Object.fromEntries(
        Object.entries(plain(props)).filter(
          ([name, value]) =>
            !implied.includes(name) ||
            !BLENDS.test(name) ||
            calm(mover.rest.style[name] ?? "") !== calm(value),
        ),
      );
    const states = motion.frames.map(f => ({ ...f, puts: carried(mover, said(f)) })),
      base = carried(mover, plain(motion.base)),
      wrong = [...states.map(s => s.puts), base].find(p => typeof p === "string");
    if (wrong !== undefined) {
      lower(node, `动效搬不成块：${wrong as string}`);
      continue;
    }
    const waits = motion.timing.delay > 0 && !["both", "backwards"].includes(motion.timing.fill);
    const rows = new Map<Act, Frame[]>();
    for (const { at, easing, puts } of states)
      for (const put of puts as Put[]) {
        const act = actOn(put.part ?? item, put);
        if (!Object.keys(put.props).length) continue;
        const list = rows.get(act) ?? rows.set(act, []).get(act)!,
          had = list.find(f => f.at === at && f.easing === easing);
        if (had) had.props = { ...had.props, ...put.props };
        else list.push({ at, easing, props: put.props });
      }
    for (const [act, frames] of rows)
      act.runs.push({ timing: motion.timing, easing: motion.frames[0]!.easing, frames });
    if (waits)
      for (const put of base as Put[]) {
        const act = actOn(put.part ?? item, put);
        act.base = { ...act.base, ...put.props };
      }
  }
  for (const { hover, who, props } of rising) {
    const mover = moverOf(who, hover.subject, hover.pseudo),
      puts = carried(mover, props),
      trigger = flocks.itemOf({ node: seen.nodes[hover.trigger]!, pseudo: null }),
      item = flocks.itemOf(who),
      alone = flocks.want({ node: seen.nodes[hover.trigger]!, pseudo: null }) !== null;
    if (typeof puts === "string") {
      lower(sharedTop(seen, [hover.trigger, hover.subject]), `鼠标放上去的变化搬不成块：${puts}`);
      continue;
    }
    for (const put of puts) {
      const act = actOn(put.part ?? item, put);
      act.hovers.push({ trigger, own: mover.within !== null && !alone, props: put.props });
      act.shifts = [
        ...act.shifts,
        ...hover.shifts.flatMap(shift => shiftedTo(shift, put.props, props)),
      ].filter((s, k, all) => all.findIndex(o => o.property === s.property) === k);
    }
  }
  acts.forEach(tidied);
  return {
    items,
    asks,
    acts: acts.filter(
      a =>
        Object.keys(a.still).some(name => name !== "transform-origin") ||
        a.runs.length ||
        a.hovers.length,
    ),
    counts,
  };
}

const calm = (value: string): string => (value === "matrix(1, 0, 0, 1, 0, 0)" ? "none" : value);

const shows = ({ frames }: Motion): boolean =>
  frames.some(f => f.props.opacity !== undefined && Number(f.props.opacity) > 0);

const CAME_FROM: Readonly<Record<string, RegExp>> = {
  translate: /^(transform|translate)$/,
  rotate: /^(transform|rotate)$/,
  scale: /^(transform|scale)$/,
  filter: /^(filter|box-shadow)$/,
  fill: /^(fill|background-color)$/,
  stroke: /^(stroke|border.*color)$/,
};

function shiftedTo(shift: Shift, put: Decls, props: Decls): Shift[] {
  return Object.keys(put).flatMap(name => {
    const from = Object.keys(props).filter(p =>
      (CAME_FROM[name] ?? new RegExp(`^${name}$`)).test(p),
    );
    return shift.property === "all" ||
      from.some(p => p === shift.property || p.startsWith(`${shift.property}-`))
      ? [{ ...shift, property: name }]
      : [];
  });
}

function tidied(act: Act): void {
  const states = [
      act.base,
      ...act.runs.flatMap(r => r.frames.map(f => f.props)),
      ...act.hovers.map(h => h.props),
    ],
    idle = FAMILY.filter(name =>
      states.every(s => s[name] === undefined || s[name] === SAME[name]),
    ),
    kept = (props: Decls): Decls =>
      Object.fromEntries(Object.entries(props).filter(([name]) => !idle.includes(name)));
  act.base = kept(act.base);
  act.runs = act.runs
    .map(r => ({ ...r, frames: r.frames.map(f => ({ ...f, props: kept(f.props) })) }))
    .filter(r => r.frames.some(f => Object.keys(f.props).length));
  act.hovers = act.hovers
    .map(h => ({ ...h, props: kept(h.props) }))
    .filter(h => Object.keys(h.props).length);
  act.shifts = act.shifts.filter(s => !idle.includes(s.property));
  if (idle.length === FAMILY.length) {
    const { "transform-origin": _, ...still } = act.still;
    act.still = still;
  }
}

function countIn(mover: Mover, motion: Motion): Count | string | null {
  const names = [
    ...new Set(motion.frames.flatMap(f => Object.keys(f.props).filter(n => n.startsWith("--")))),
  ];
  if (!names.length) return null;
  const [name, ...more] = names,
    [first, last, ...between] = motion.frames,
    from = Number(first!.props[name!]),
    to = Number(last?.props[name!]);
  if (more.length || between.length || !Number.isFinite(from) || !Number.isFinite(to))
    return "自己定的变量在动";
  if (motion.timing.iterations !== 1 || motion.timing.direction !== "normal") return "来回滚的数字";
  for (const part of mover.parts) {
    if (part.role !== "text") continue;
    const run = part.notes.findIndex(
      (note, k) =>
        note.pseudo?.style.content!.includes("counter(") &&
        textOf(part, k) === String(Math.round(to)),
    );
    if (run >= 0)
      return { item: part, run, from, to, easing: first!.easing, timing: motion.timing };
  }
  return "自己定的变量在动";
}

function textOf(part: Part, k: number): string {
  const [para, run] = spotsOf(part)[k]!.split(":").map(Number);
  return ((part.block.tbox as Raw[])[para!]!.runs as Raw[])[run!]!.text as string;
}
