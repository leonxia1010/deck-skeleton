import type { Element } from "@xmldom/xmldom";
import { addNext, elements, find, findAll, is, make, sub, type Tag, walk } from "./oxml.ts";
import { repr } from "../python.ts";
import type { Block, Json } from "./schema.ts";

export const ENTERS = { appear: 1, fade: 10, fly: 2, wipe: 22, zoom: 53 } as const;
export const SIDES = { top: 1, right: 2, bottom: 4, left: 8 } as const;
export const BUILDS = ["paragraph"] as const;
export const EFFECT_MS = 500;

export type EnterKind = keyof typeof ENTERS;
export type Side = keyof typeof SIDES;
export type Enter = Readonly<{ kind: EnterKind; from: Side | null }>;
export type Target = Readonly<{ spid: string; paragraph: number | null; bg: boolean }>;
export type Effect = Readonly<{ target: Target; enter: Enter }>;
export type Build = Readonly<{
  spid: string;
  kind: "whole" | "paragraph" | "graphic";
  bg: boolean;
}>;

const DIRECTED: ReadonlySet<EnterKind> = new Set(["fly", "wipe"]);
const WIPE_FILTER: Readonly<Record<Side, string>> = {
  top: "wipe(up)",
  bottom: "wipe(down)",
  left: "wipe(left)",
  right: "wipe(right)",
};
const FLY_FROM: Readonly<Record<Side, readonly [x: string, y: string]>> = {
  top: ["#ppt_x", "0-#ppt_h/2"],
  bottom: ["#ppt_x", "1+#ppt_h/2"],
  left: ["0-#ppt_w/2", "#ppt_y"],
  right: ["1+#ppt_w/2", "#ppt_y"],
};
const ZOOM_SUBTYPE = 16;
const AFTER_TIMING: readonly Tag[] = [
  "mc:AlternateContent",
  "p:transition",
  "p:clrMapOvr",
  "p:cSld",
];

export const ENTER_NAMES: readonly string[] = (Object.keys(ENTERS) as EnterKind[]).flatMap(kind =>
  DIRECTED.has(kind) ? [kind, ...Object.keys(SIDES).map(side => `${kind}-${side}`)] : [kind],
);

export type Motion = Readonly<{ step: number; enter: Enter; paragraphs: boolean }>;

export function readMotion(block: Block, warn: (message: string) => void): Motion | null {
  if (block.step === undefined) return null;
  const step = readStep(block.step);
  if (step === null) {
    warn(
      `step ${repr(block.step)} is not a positive whole number; the block is shown from the start`,
    );
    return null;
  }
  let enter = readEnter(block.enter);
  if (enter === null) {
    warn(`enter ${repr(block.enter!)} is not supported; faded in instead`);
    enter = { kind: "fade", from: null };
  }
  const build = block.build;
  if (build !== undefined && build !== "paragraph")
    warn(`build ${repr(build)} is not supported; the block comes in as one piece`);
  return { step, enter, paragraphs: readBuild(block) };
}

export const readBuild = (block: Block): boolean =>
  block.build === "paragraph" && block.group === undefined;

export function animate(
  slide: Element,
  blocks: readonly Block[],
  drawn: readonly (readonly Element[])[],
  warn: (index: number, message: string) => void,
): void {
  const timed = new Map<number, Effect[]>();
  const builds: Build[] = [];
  const at = (step: number, effect: Effect) =>
    timed.set(step, [...(timed.get(step) ?? []), effect]);
  blocks.forEach((block, index) => {
    const motion = readMotion(block, message => warn(index, message));
    if (!motion) return;
    const { step, enter } = motion;
    const shapes = drawn[index]!.filter(shape => shapeId(shape) !== null);
    const text = motion.paragraphs
      ? shapes.find(shape => is(shape, "p:sp") && filledParagraphs(shape).length)
      : undefined;
    for (const shape of shapes) {
      const spid = shapeId(shape)!;
      if (shape === text) {
        const bg = hasBackground(shape);
        if (bg) at(step, { target: { spid, paragraph: null, bg }, enter });
        filledParagraphs(shape).forEach((paragraph, k) =>
          at(step + k, { target: { spid, paragraph, bg: false }, enter }),
        );
        builds.push({ spid, kind: "paragraph", bg });
        continue;
      }
      at(step, { target: { spid, paragraph: null, bg: false }, enter });
      if (is(shape, "p:sp")) builds.push({ spid, kind: "whole", bg: true });
      if (
        is(shape, "p:graphicFrame") &&
        [...walk(shape)].some(
          node => is(node, "a:graphicData") && node.getAttribute("uri")?.endsWith("/chart"),
        )
      )
        builds.push({ spid, kind: "graphic", bg: false });
    }
  });
  if (!timed.size) return;
  writeTiming(
    slide,
    [...timed.keys()].sort((a, b) => a - b).map(step => timed.get(step)!),
    builds,
  );
}

export function readStep(value: Json | undefined): number | null {
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : null;
}

export function readEnter(value: Json | undefined): Enter | null {
  if (value === undefined) return { kind: "fade", from: null };
  if (typeof value !== "string" || !ENTER_NAMES.includes(value)) return null;
  const [kind, from] = value.split("-") as [EnterKind, Side | undefined];
  return { kind, from: from ?? (DIRECTED.has(kind) ? "bottom" : null) };
}

export function shapeId(shape: Element): string | null {
  const properties = elements(shape)[0];
  const named = properties && elements(properties)[0];
  return named?.getAttribute("id") ?? null;
}

export function hasBackground(shape: Element): boolean {
  const properties = find(shape, "p:spPr");
  if (!properties) return false;
  const fill = elements(properties).find(node =>
    ["a:solidFill", "a:gradFill", "a:blipFill", "a:pattFill"].some(tag => is(node, tag as Tag)),
  );
  const line = find(properties, "a:ln");
  return fill !== undefined || (line !== undefined && !find(line, "a:noFill"));
}

export function filledParagraphs(shape: Element): number[] {
  const body = find(shape, "p:txBody");
  if (!body) return [];
  return findAll(body, "a:p").flatMap((paragraph, index) =>
    [...findAll(paragraph, "a:r"), ...findAll(paragraph, "a:fld")].some(
      run => (find(run, "a:t")?.textContent ?? "") !== "",
    )
      ? [index]
      : [],
  );
}

export function writeTiming(
  slide: Element,
  clicks: readonly (readonly Effect[])[],
  builds: readonly Build[],
): void {
  const doc = slide.ownerDocument!;
  let next = 0;
  const node = (parent: Element, attrs: Record<string, string | number> = {}) =>
    sub(parent, "p:cTn", { id: ++next, ...attrs });
  const start = (parent: Element, delay: string | number) =>
    sub(sub(parent, "p:stCondLst"), "p:cond", { delay });
  const timing = make(doc, "p:timing");
  const root = node(sub(sub(timing, "p:tnLst"), "p:par"), {
    dur: "indefinite",
    restart: "never",
    nodeType: "tmRoot",
  });
  const sequence = sub(sub(root, "p:childTnLst"), "p:seq", { concurrent: 1, nextAc: "seek" });
  const steps = sub(node(sequence, { dur: "indefinite", nodeType: "mainSeq" }), "p:childTnLst");
  for (const effects of clicks) {
    const click = node(sub(steps, "p:par"), { fill: "hold" });
    start(click, "indefinite");
    const together = node(sub(sub(click, "p:childTnLst"), "p:par"), { fill: "hold" });
    start(together, 0);
    const list = sub(together, "p:childTnLst");
    effects.forEach((effect, index) => {
      const { kind, from } = effect.enter;
      const subtype = kind === "zoom" ? ZOOM_SUBTYPE : from ? SIDES[from] : 0;
      const one = node(sub(list, "p:par"), {
        presetID: ENTERS[kind],
        presetClass: "entr",
        presetSubtype: subtype,
        fill: "hold",
        grpId: 0,
        nodeType: index ? "withEffect" : "clickEffect",
      });
      start(one, 0);
      behaviors(sub(one, "p:childTnLst"), effect, node);
    });
  }
  for (const [list, event] of [
    ["p:prevCondLst", "onPrev"],
    ["p:nextCondLst", "onNext"],
  ] as const) {
    sub(sub(sub(sequence, list), "p:cond", { evt: event, delay: 0 }), "p:tgtEl").appendChild(
      make(doc, "p:sldTgt"),
    );
  }
  const listed = sub(timing, "p:bldLst");
  for (const build of builds) {
    if (build.kind === "graphic")
      sub(sub(listed, "p:bldGraphic", { spid: build.spid, grpId: 0 }), "p:bldAsOne");
    else
      sub(listed, "p:bldP", {
        spid: build.spid,
        grpId: 0,
        ...(build.kind === "paragraph" ? { build: "p" } : {}),
        ...(build.bg ? { animBg: 1 } : {}),
      });
  }
  const anchor = AFTER_TIMING.map(tag => find(slide, tag)).find(found => found !== undefined)!;
  addNext(anchor, timing);
}

type Timed = (parent: Element, attrs?: Record<string, string | number>) => Element;

function behaviors(list: Element, effect: Effect, node: Timed): void {
  const { kind, from } = effect.enter;
  const behavior = (
    parent: Element,
    attrs: Record<string, string | number>,
    attribute: string | null,
    additive = false,
  ) => {
    const box = sub(parent, "p:cBhvr", additive ? { additive: "base" } : {});
    const timed = node(box, attrs);
    if (attrs.dur === 1) sub(sub(timed, "p:stCondLst"), "p:cond", { delay: 0 });
    target(sub(box, "p:tgtEl"), effect.target);
    if (attribute) sub(sub(box, "p:attrNameLst"), "p:attrName").textContent = attribute;
  };
  const set = sub(list, "p:set");
  behavior(set, { dur: 1, fill: "hold" }, "style.visibility");
  sub(sub(set, "p:to"), "p:strVal", { val: "visible" });
  const move = (attribute: string, values: readonly [Json, string], additive: boolean) => {
    const anim = sub(list, "p:anim", { calcmode: "lin", valueType: "num" });
    behavior(anim, { dur: EFFECT_MS, fill: "hold" }, attribute, additive);
    const frames = sub(anim, "p:tavLst");
    values.forEach((value, index) => {
      const val = sub(sub(frames, "p:tav", { tm: index ? 100000 : 0 }), "p:val");
      if (typeof value === "number") sub(val, "p:fltVal", { val: value });
      else sub(val, "p:strVal", { val: String(value) });
    });
  };
  const filter = (name: string) =>
    behavior(
      sub(list, "p:animEffect", { transition: "in", filter: name }),
      { dur: EFFECT_MS },
      null,
    );
  if (kind === "fade") filter("fade");
  if (kind === "wipe") filter(WIPE_FILTER[from!]);
  if (kind === "fly") {
    const [x, y] = FLY_FROM[from!];
    move("ppt_x", [x, "#ppt_x"], true);
    move("ppt_y", [y, "#ppt_y"], true);
  }
  if (kind === "zoom") {
    move("ppt_w", [0, "#ppt_w"], false);
    move("ppt_h", [0, "#ppt_h"], false);
    filter("fade");
  }
}

function target(parent: Element, { spid, paragraph, bg }: Target): void {
  const shape = sub(parent, "p:spTgt", { spid });
  if (bg) sub(shape, "p:bg");
  else if (paragraph !== null)
    sub(sub(shape, "p:txEl"), "p:pRg", { st: paragraph, end: paragraph });
}
