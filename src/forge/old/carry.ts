import type { Raw } from "../deck.ts";
import { grown, union } from "./box.ts";
import {
  carriable,
  carried,
  type Decls,
  FAMILIES,
  idle,
  type Mover,
  type Put,
  spotsOf,
} from "./carriers.ts";
import { windowOf } from "./ground.ts";
import type { Hover, Motion, Rest, Shift, Tally, Timing } from "./inpage.ts";
import { type Entry, type Herd, isHerd, type Item, stepIn } from "./lay.ts";
import { moveOf } from "./moves.ts";
import { IDENTITY } from "./matrix.ts";
import { clips, type Fate, holding, outOf, type Read, sharedTop } from "./native.ts";
import { inMaster, type Part, poseIn, regionOf, stepOf, three } from "./parts.ts";
import type { Node, Pseudo, Rect, Seen } from "./seen.ts";
import { inside } from "./text.ts";

type Frame = { at: number; easing: string; props: Decls };
type Run = { timing: Timing; easing: string; frames: Frame[]; gate: Gate | null };
export type Gate = { step: number; top: Item | null };
export type Act = {
  item: Item;
  sub: string;
  still: Decls;
  base: Decls;
  runs: Run[];
  hovers: { trigger: Item; own: boolean; props: Decls }[];
  shifts: Shift[];
  looks: { step: number; props: Decls }[];
  over: boolean;
};
export type Figures = { before: string; after: string; digits: number; comma: string };
export type Count = {
  item: Item;
  run: number;
  from: number;
  to: number;
  easing: string;
  timing: Timing;
  figures: Figures | null;
};
export type Miss = { node: Node; step: number; middle: boolean; why: string };
export const lookKey = (q: number, step: number): string => `look ${q} ${step}`;
export function entryKey({ middles }: Pick<Seen, "middles">, { q, step, frames }: Motion): string {
  const lights =
    frames.every(f => Object.keys(f.props).every(name => name === "box-shadow")) &&
    middles.some(m => m.q === q && m.step === step && "box-shadow" in m.props);
  return lights ? lookKey(q, step) : `entry ${q} ${step}`;
}
export type Acting = { acts: Act[]; counts: Count[]; entries: ReadonlyMap<Item, Entry> };
export type Carried = Acting & {
  items: Item[];
  asks: { node: Node; fate: Fate }[];
  misses: Miss[];
};

type Who = { node: Node; pseudo: Pseudo | null };
type Wall = { node: Node; region: Rect; radii: string };
type Flock = Who & {
  step: number | null;
  parts: Part[];
  depth: number;
  framed: boolean;
  wall: Wall | null;
};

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

const placing = ({ position }: Readonly<Record<string, string>>): boolean =>
  position === "absolute" || position === "fixed";

function wallsAround(node: Node, props: Decls): Wall[] {
  if (!node.laid || !node.m || !props["box-shadow"]) return [];
  const [left, top, wide, tall] = regionOf(node.m, grown(node.laid.rect, outOf(props))),
    out: Wall[] = [];
  let free = placing(node.laid.style);
  for (let up = node.parent; up?.parent; up = up.parent) {
    if (!up.laid) continue;
    const { style } = up.laid,
      anchors = style.position !== "static" || style.filter !== "none" || up.m !== up.parent.m,
      pose = poseIn(up.m);
    if (clips(style) && (!free || anchors) && pose && !pose.turn) {
      const { rect, radii } = windowOf(up.laid),
        region = regionOf(up.m ?? IDENTITY, rect),
        [x, y, w, h] = region;
      if (left < x || top < y || left + wide > x + w || top + tall > y + h)
        out.push({
          node: up,
          region,
          radii: radii.map(r => `${three(r * pose.scale)}px`).join(" "),
        });
    }
    if (anchors) free = placing(style);
  }
  return out;
}

const deep = (node: Node): number => (node.parent ? deep(node.parent) + 1 : 0);

function has(part: Part, { node, pseudo }: Who): boolean {
  if (pseudo) return part.node === node && part.pseudo === pseudo;
  return inside(part.node, node) || (part.drawn !== null && inside(part.drawn.node, node));
}

class Flocks {
  private readonly all: Flock[] = [];
  private readonly found = new Map<Flock, Item>();

  constructor(private readonly parts: readonly Part[]) {}

  stepsIn(who: Who): (number | null)[] {
    return [...new Set(this.parts.filter(p => has(p, who)).map(stepOf))];
  }

  own(who: Who, step: number | null): Part[] {
    return this.parts.filter(p => has(p, who) && stepOf(p) === step);
  }

  want(who: Who, step: number | null = who.node.step): Flock | null {
    const had = this.all.find(
      f => f.node === who.node && f.pseudo === who.pseudo && f.step === step && !f.wall,
    );
    if (had) return had;
    const parts = this.own(who, step);
    if (!parts.length) return null;
    const depth = deep(who.node) + (who.pseudo ? 0.5 : 0),
      made = { ...who, step, parts, depth, framed: false, wall: null };
    this.all.push(made);
    return made;
  }

  enclose(wall: Wall, step: number | null): void {
    const { node } = wall;
    if (this.all.some(f => f.wall?.node === node && f.step === step)) return;
    const parts = this.own({ node, pseudo: null }, step).filter(
      p => p.node !== node || p.pseudo || !["ground", "edge"].includes(p.role),
    );
    this.all.push({
      node,
      pseudo: null,
      step,
      parts,
      depth: deep(node) + 0.7,
      framed: true,
      wall,
    });
  }

  walls(): { item: Item; wall: Wall }[] {
    return this.all.flatMap(f => (f.wall ? [{ item: this.found.get(f)!, wall: f.wall }] : []));
  }

  drop(flock: Flock): void {
    this.all.splice(this.all.indexOf(flock), 1);
  }

  private alone(flock: Flock): boolean {
    const [only, ...more] = flock.parts;
    return (
      !flock.wall &&
      !(flock.framed && this.boxOf(flock).some((v, k) => Math.abs(v - only!.box[k]!) > 1)) &&
      !more.length &&
      !only!.turn &&
      !this.all.some(f => f.depth > flock.depth && f.parts.length === 1 && f.parts[0] === only)
    );
  }

  private boxOf({ node, pseudo, parts, wall }: Flock): Rect {
    if (wall) return wall.region;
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

  itemOf(who: Who, step: number | null = who.node.step): Item {
    const flock = this.want(who, step);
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

const UNLIKE = "搬过来和老稿子对不上";

export function carry(
  seen: Seen,
  { parts }: Read,
  dropped: ReadonlySet<string> = new Set(),
): Carried {
  const asks: Carried["asks"] = [],
    misses: Miss[] = [],
    live = (node: Node) => parts.some(p => p.web && !p.web.shell && holding(p, node)),
    within = (node: Node) =>
      parts.some(p => p.web && !p.web.shell && (p.web.only ?? p.node) !== node && holding(p, node)),
    lower = (node: Node, why: string) => asks.push({ node, fate: { way: "whole", why } }),
    miss = (node: Node, step: number, middle: boolean, why: string) =>
      misses.push({ node, step, middle, why }),
    restOf = (q: number, pseudo: string | null): Rest => seen.rests[`${q}${pseudo ?? ""}`]!;
  const flocks = new Flocks(parts);
  for (const node of seen.nodes)
    if (HERDS.has(node.attrs["data-ppt"] ?? "") && node.parent && !live(node))
      for (const step of flocks.stepsIn({ node, pseudo: null })) {
        const flock = flocks.want({ node, pseudo: null }, step);
        if (flock && flock.parts.length < 2) flocks.drop(flock);
      }
  const motions = seen.motions.filter(
      ({ q, step, shift }) => !step || (!shift && seen.nodes[q]!.parent),
    ),
    entering = seen.motions.filter(({ step, shift }) => step && shift),
    hovers = seen.hovers.filter(
      ({ trigger, subject }) => !live(seen.nodes[trigger]!) && !live(seen.nodes[subject]!),
    );
  for (const { trigger, subject } of seen.hovers) {
    const [on, off] = [seen.nodes[trigger]!, seen.nodes[subject]!];
    if (live(on) !== live(off)) lower(sharedTop(seen, [trigger, subject]), "鼠标放上去会变");
  }
  const stands = (who: Who, step: number | null = who.node.step): boolean => {
    if (flocks.want(who, step)) return true;
    const words = flocks.wordsOf(who);
    if (!words) return false;
    if (who.node.tag !== "li" || !LIST.test(words.part.node.tag)) return true;
    asks.push({ node: words.part.node, fate: { way: "spread", why: "一条一条动的列表" } });
    return false;
  };
  const one = (who: Who) => flocks.wordsOf(who)?.spots.length === 1;
  const moving: { motion: Motion; who: Who; step: number | null }[] = [],
    rising: { hover: Hover; who: Who; props: Decls }[] = [],
    dimming: { who: Who; step: number | null; middle: Seen["middles"][number] }[] = [];
  for (const motion of motions) {
    const node = seen.nodes[motion.q]!;
    if (!node.parent) {
      lower(node, "整页一起动");
      continue;
    }
    if (live(node) || (!motion.step && node.step && motion.timing.iterations !== null)) continue;
    const who = whoIs(seen, motion.q, motion.pseudo);
    if (motion.odd || inMaster(node)) {
      lower(node, motion.odd || "母版里的动效");
      continue;
    }
    const all = who ? flocks.stepsIn(who) : [],
      steps =
        motion.timing.iterations === null
          ? all
          : all.filter(step =>
              motion.step && node.step !== motion.step
                ? (step ?? 0) <= motion.step
                : step === node.step,
            );
    if (who && steps.length) {
      for (const step of steps) {
        stands(who, step);
        moving.push({ motion, who, step });
      }
    } else if (who && stands(who)) moving.push({ motion, who, step: node.step });
    else if (spread(asks, node)) continue;
    else if (node.laid && shows(motion)) lower(node, "闪一下就没的东西");
  }
  for (const motion of entering) {
    const node = seen.nodes[motion.q]!,
      who = whoIs(seen, motion.q, motion.pseudo);
    if (node.step !== motion.step || !node.parent) continue;
    const key = entryKey(seen, motion);
    if (dropped.has(key)) {
      if (key !== lookKey(motion.q, motion.step)) miss(node, motion.step, false, UNLIKE);
    } else if (within(node)) miss(node, motion.step, false, "它在网页块里面");
    else if (who && stands(who)) moving.push({ motion, who, step: node.step });
  }
  for (const middle of seen.middles) {
    const node = seen.nodes[middle.q]!,
      who = { node, pseudo: null };
    if (dropped.has(lookKey(middle.q, middle.step))) {
      miss(node, middle.step, true, UNLIKE);
      continue;
    }
    if (!node.parent || inMaster(node) || within(node)) {
      miss(
        node,
        middle.step,
        true,
        !node.parent ? "整页的底" : within(node) ? "它在网页块里面" : "它在母版里",
      );
      continue;
    }
    const steps = flocks.stepsIn(who).filter(step => (step ?? 0) <= middle.step);
    for (const step of steps.length ? steps : [node.step]) {
      if (!stands(who, step)) continue;
      const flock = flocks.want(who, step);
      if (flock && "box-shadow" in middle.props) flock.framed = true;
      for (const wall of wallsAround(node, middle.props)) flocks.enclose(wall, step);
      dimming.push({ who, step, middle });
    }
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
  const topOf = (item: Item): Item => items.find(top => holds(top, item)) ?? item;
  const actOn = (item: Item, { sub, still = {}, over }: Put): Act => {
    let act = acts.find(a => a.item === item && a.sub === sub);
    if (!act) {
      act = {
        item,
        sub,
        still: {},
        base: {},
        runs: [],
        hovers: [],
        shifts: [],
        looks: [],
        over: false,
      };
      acts.push(act);
    }
    act.still = { ...act.still, ...still };
    act.over ||= over ?? false;
    return act;
  };
  const moverOf = (
    who: Who,
    step: number | null,
    q: number,
    pseudo: string | null,
    below = false,
  ): Mover => {
    const item = flocks.itemOf(who, step),
      own = flocks.own(who, step),
      words = own.length ? null : flocks.wordsOf(who)!;
    return {
      seen,
      ...who,
      parts: words ? [words.part] : own,
      within: words?.spots ?? null,
      box: boxOf(item),
      rest: restOf(q, pseudo),
      below,
    };
  };
  const shifting = (act: Act, shifts: readonly Shift[], put: Decls, props: Decls): void => {
    act.shifts = [...act.shifts, ...shifts.flatMap(shift => shiftedTo(shift, put, props))].filter(
      (s, k, all) => all.findIndex(o => o.property === s.property) === k,
    );
  };
  for (const { item, wall } of flocks.walls())
    actOn(item, {
      part: null,
      sub: "",
      props: {},
      still: { overflow: "hidden", "border-radius": wall.radii },
    });
  for (const { motion, who, step } of moving) {
    const mover = moverOf(who, step, motion.q, motion.pseudo, motion.shift),
      item = flocks.itemOf(who, step),
      node = seen.nodes[motion.q]!,
      gate: Gate | null = !motion.step
        ? null
        : { step: motion.step, top: step === motion.step ? topOf(item) : null },
      give = (why: string) =>
        motion.shift ? void miss(node, motion.step, false, why) : void lower(node, why);
    if (motion.shift) {
      const names = [...new Set(motion.frames.flatMap(f => Object.keys(f.props)))],
        strange = names.filter(name => !carriable(name) && !idle(name));
      if (motion.odd || strange.length) {
        give(motion.odd || strange.join("、"));
        continue;
      }
      if (names.every(name => idle(name) || name === "visibility")) continue;
    }
    const tally = countIn(mover, motion);
    if (typeof tally === "string") {
      give(tally);
      continue;
    }
    if (tally) counts.push(tally);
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
      give(`动效搬不成块：${wrong as string}`);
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
      act.runs.push({ timing: motion.timing, easing: motion.frames[0]!.easing, frames, gate });
    if (waits)
      for (const put of base as Put[]) {
        const act = actOn(put.part ?? item, put);
        act.base = { ...act.base, ...put.props };
      }
  }
  for (const { hover, who, props } of rising) {
    const mover = moverOf(who, who.node.step, hover.subject, hover.pseudo),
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
      shifting(act, hover.shifts, put.props, props);
    }
  }
  for (const { who, step, middle } of dimming) {
    const mover = moverOf(who, step, middle.q, null, true),
      item = flocks.itemOf(who, step);
    for (const family of FAMILIES) {
      const props = Object.fromEntries(
        Object.entries(middle.props).filter(([name]) => family.includes(name)),
      );
      if (!Object.keys(props).length) continue;
      const puts = carried(mover, props);
      if (typeof puts === "string") {
        miss(who.node, middle.step, true, puts);
        continue;
      }
      for (const put of puts) {
        const act = actOn(put.part ?? item, put),
          had = act.looks.find(look => look.step === middle.step);
        if (had) had.props = { ...had.props, ...put.props };
        else act.looks.push({ step: middle.step, props: put.props });
        shifting(act, middle.shifts, put.props, props);
      }
    }
  }
  for (const tally of seen.tallies) {
    const node = seen.nodes[tally.q]!,
      made = within(node) || node.step === null ? null : tallied(parts, node, tally);
    if (made) counts.push(made);
    else miss(node, tally.step, false, "脚本一下一下改的字");
  }
  acts.forEach(tidied);
  const entries = new Map(
    items.flatMap(item => {
      const step = stepIn(item);
      if (step === null) return [];
      const own = entering
          .concat(motions.filter(m => m.step === step))
          .filter(m => m.step === step && inside(item.node, seen.nodes[m.q]!)),
        inner = seen.motions.filter(m => m.step === step && inside(seen.nodes[m.q]!, item.node)),
        enter = enterOf(item, own.length ? own : inner);
      if (acts.some(a => holds(item, a.item) && a.runs.some(r => r.gate?.top === item)))
        actOn(item, { part: null, sub: "", props: {}, still: { "--enter": "none" } });
      return [[item, { step, enter }] as const];
    }),
  );
  return {
    items,
    asks,
    misses,
    entries,
    acts: acts.filter(
      a =>
        Object.keys(a.still).some(name => name !== "transform-origin") ||
        a.runs.length ||
        a.looks.length ||
        a.hovers.length,
    ),
    counts,
  };
}

const ZOOMED = 0.75,
  FAR = [960, 540] as const;

function enterOf(item: Item, motions: readonly Motion[]): string {
  const from: Decls = Object.assign({}, ...motions.map(m => m.frames[0]?.props ?? {}));
  if (!motions.length) return "appear";
  const cut = /^inset\(([^()]*)\)$/.exec(from["clip-path"] ?? "")?.[1]?.split(" ");
  if (cut) {
    const [t, r = t, b = t, l = r] = cut,
      deepest = Math.max(...[t, r, b, l].map(v => parseFloat(v!)));
    if (deepest > 0)
      return `wipe-${
        (
          [
            ["left", r],
            ["right", l],
            ["top", b],
            ["bottom", t],
          ] as const
        ).find(([, v]) => parseFloat(v!) === deepest)![0]
      }`;
  }
  const move = moveOf(from, item.box);
  if (move && Math.max(Math.abs(move.sx), Math.abs(move.sy)) <= ZOOMED) return "zoom";
  if (move && Math.abs(move.x) >= FAR[0]) return move.x < 0 ? "fly-left" : "fly-right";
  if (move && Math.abs(move.y) >= FAR[1]) return move.y < 0 ? "fly-top" : "fly-bottom";
  return "fade";
}

const FIGURE = /^(\D*?)(-?[\d,]*\.?\d+)(\D*)$/,
  LEAST_COUNTED = 3,
  MOST_COUNTED = 24;

function tallied(parts: readonly Part[], node: Node, { said, took }: Tally): Count | null {
  const read = said.map(([at, text]) => ({ at, figure: FIGURE.exec(text) })),
    [, before = "", shown = "", after = ""] = read.at(-1)!.figure ?? [],
    value = (figure: RegExpExecArray | null) => Number(figure?.[2]?.replaceAll(",", "")),
    from = value(read[0]!.figure),
    to = value(read.at(-1)!.figure);
  if (
    from === to ||
    new Set(said.map(([, text]) => text)).size < LEAST_COUNTED ||
    read.some(({ figure }) => figure?.[1] !== before || figure[3] !== after)
  )
    return null;
  for (const part of parts) {
    if (part.role !== "text") continue;
    const run = part.notes.findIndex(
      (note, k) => inside(note.node, node) && textOf(part, k).trim() === before + shown + after,
    );
    if (run < 0) continue;
    const every = Math.ceil(read.length / MOST_COUNTED),
      kept = read.filter((_, k) => k % every === 0 || k === read.length - 1),
      points = kept.map(
        ({ at, figure }) =>
          `${three((value(figure) - from) / (to - from))} ${three((at / took) * 100)}%`,
      );
    return {
      item: part,
      run,
      from,
      to,
      easing: `linear(0 0%,${points.join(",")})`,
      timing: {
        delay: 0,
        duration: took,
        iterations: 1,
        direction: "normal",
        fill: "both",
        easing: "linear",
      },
      figures: {
        before,
        after,
        digits: shown.split(".")[1]?.length ?? 0,
        comma: shown.includes(",") ? "," : "",
      },
    };
  }
  return null;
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
      ...act.looks.map(l => l.props),
    ],
    same = FAMILY.filter(name =>
      states.every(s => s[name] === undefined || s[name] === SAME[name]),
    ),
    kept = (props: Decls): Decls =>
      Object.fromEntries(Object.entries(props).filter(([name]) => !same.includes(name)));
  act.base = kept(act.base);
  act.runs = act.runs
    .map(r => ({ ...r, frames: r.frames.map(f => ({ ...f, props: kept(f.props) })) }))
    .filter(r => r.frames.some(f => Object.keys(f.props).length));
  act.hovers = act.hovers
    .map(h => ({ ...h, props: kept(h.props) }))
    .filter(h => Object.keys(h.props).length);
  act.looks = act.looks
    .map(l => ({ ...l, props: kept(l.props) }))
    .filter(l => Object.keys(l.props).length);
  act.shifts = act.shifts.filter(s => !same.includes(s.property));
  if (same.length === FAMILY.length) {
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
      return {
        item: part,
        run,
        from,
        to,
        easing: first!.easing,
        timing: motion.timing,
        figures: null,
      };
  }
  return "自己定的变量在动";
}

function textOf(part: Part, k: number): string {
  const [para, run] = spotsOf(part)[k]!.split(":").map(Number);
  return ((part.block.tbox as Raw[])[para!]!.runs as Raw[])[run!]!.text as string;
}
