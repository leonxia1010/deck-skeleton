import type { Element } from "@xmldom/xmldom";
import {
  type Drawing,
  drawing,
  type PathDef,
  presetDrawing,
  type ShapeDef,
} from "./preset-geometry.ts";
import { PRESETS } from "./blocks/presets.ts";
import { elements, find, findAll, type Tag, walk } from "./oxml.ts";
import type { Block, Json, JsonObject } from "./schema.ts";
import { type Draft, type Frame, number, round, type Scope, yes } from "./reader.ts";

export type Box = readonly [x: number, y: number, w: number, h: number];
export type Placed = Readonly<{ box: Box; rot: number; flipH: boolean; flipV: boolean }>;
export type Geometry =
  | Readonly<{ kind: "preset"; name: string; adjust: Readonly<Record<string, string>> }>
  | Readonly<{ kind: "custom"; definition: ShapeDef }>;
export type Insets = readonly [left: number, right: number, top: number, bottom: number];

const FLUSH: Insets = [0, 0, 0, 0];
export const LINES = new Set(["line", "straightConnector1"]);

export function boxOf(shape: Element, scope: Scope): number[] {
  const xfrm = [...walk(shape)].find(node => node.localName === "xfrm");
  return placed(xfrm, scope.frame)?.box.map(round) ?? [0, 0, 0, 0];
}

export function placed(xfrm: Element | undefined, frame: Frame): Placed | null {
  if (!xfrm) return null;
  const [offset, extent] = [find(xfrm, "a:off"), find(xfrm, "a:ext")];
  const box: Box = [
    number(offset, "x") * frame.sx + frame.dx,
    number(offset, "y") * frame.sy + frame.dy,
    number(extent, "cx") * frame.sx,
    number(extent, "cy") * frame.sy,
  ];
  return {
    box,
    rot: number(xfrm, "rot") / 60000,
    flipH: yes(xfrm, "flipH"),
    flipV: yes(xfrm, "flipV"),
  };
}

export function turn({ rot, flipH, flipV }: Placed): JsonObject {
  const angle = (((flipH && flipV ? rot + 180 : rot) % 360) + 360) % 360;
  const out: Draft = {};
  if (round(angle)) out.rot = round(angle);
  if (flipH !== flipV) out.flip = flipH ? "h" : "v";
  return out;
}

export function drawnByName(geometry: Geometry): boolean {
  return (
    geometry.kind === "preset" &&
    !Object.keys(geometry.adjust).length &&
    (["rect", "ellipse"].includes(geometry.name) ||
      (PRESETS.has(geometry.name) && geometry.name !== "roundRect"))
  );
}

export function insetsOf(geometry: Geometry, at: Placed): Insets {
  if (drawnByName(geometry) || (geometry.kind === "preset" && geometry.name === "roundRect"))
    return FLUSH;
  const outline = outlineOf(geometry, at.box[2], at.box[3]);
  if (!outline || outline.wrap === false) return FLUSH;
  const [l, t, r, b] = outline.insets,
    mirrored = at.flipH !== at.flipV;
  return [
    ...(mirrored && at.flipH ? [r, l] : [l, r]),
    ...(mirrored && at.flipV ? [b, t] : [t, b]),
  ] as unknown as Insets;
}

export function outlineOf(geometry: Geometry, w: number, h: number): Drawing | null {
  return geometry.kind === "preset"
    ? presetDrawing(geometry.name, w, h, geometry.adjust)
    : drawing(geometry.definition, w, h);
}

export function adjustment(
  adjust: Readonly<Record<string, string>>,
  name: string,
  fallback: number,
): number {
  const match = /^\S+ val (-?[\d.]+)$/.exec(adjust[name] ?? "");
  return (match ? Number(match[1]) : fallback) / 100000;
}

export function paths(outline: Drawing, base: JsonObject, content: Json): Block[] {
  const { fill: _, stroke: __, ...rest } = base;
  return outline.layers.map((layer, index) => {
    const block: Draft = { path: layer.d, ...rest };
    if (layer.fill !== null && base.fill !== undefined) block.fill = base.fill;
    if (layer.stroke && base.stroke !== undefined) block.stroke = base.stroke;
    if (index === outline.layers.length - 1 && content !== "") block.text = content;
    return block;
  });
}

export function lineBlock(at: Placed, look: JsonObject): Block[] {
  if (look.stroke === undefined) return [];
  const [x, y, w, h] = at.box;
  const [cx, cy] = [x + w / 2, y + h / 2];
  const angle = (at.rot * Math.PI) / 180;
  const ends = [
    [at.flipH ? x + w : x, at.flipV ? y + h : y],
    [at.flipH ? x : x + w, at.flipV ? y : y + h],
  ].map(
    ([px, py]) =>
      [
        cx + (px! - cx) * Math.cos(angle) - (py! - cy) * Math.sin(angle),
        cy + (px! - cx) * Math.sin(angle) + (py! - cy) * Math.cos(angle),
      ] as const,
  );
  const [[x1, y1], [x2, y2]] = ends as [readonly [number, number], readonly [number, number]];
  const [left, top] = [Math.min(x1, x2), Math.min(y1, y2)];
  const { fill: _, shadow: __, ...rest } = look;
  return [
    {
      line: `${round(x1 - left)},${round(y1 - top)}->${round(x2 - left)},${round(y2 - top)}`,
      bbox: [left, top, Math.abs(x2 - x1), Math.abs(y2 - y1)],
      ...rest,
    },
  ];
}

export function geometryOf(properties: Element | undefined): Geometry {
  const custom = properties && find(properties, "a:custGeom");
  if (custom) return { kind: "custom", definition: customDefinition(custom) };
  const preset = properties && find(properties, "a:prstGeom");
  const list = preset && find(preset, "a:avLst");
  const adjust = Object.fromEntries(
    (list ? findAll(list, "a:gd") : []).map(guide => [
      guide.getAttribute("name") ?? "",
      `${guide.getAttribute("name")} ${guide.getAttribute("fmla")}`,
    ]),
  );
  return { kind: "preset", name: preset?.getAttribute("prst") ?? "rect", adjust };
}

const PATH_STEPS: Readonly<Record<string, (step: Element) => string>> = {
  moveTo: step => `M ${points(step)}`,
  lnTo: step => `L ${points(step)}`,
  quadBezTo: step => `Q ${points(step)}`,
  cubicBezTo: step => `C ${points(step)}`,
  arcTo: step =>
    ["A", ...["wR", "hR", "stAng", "swAng"].map(name => step.getAttribute(name) ?? "0")].join(" "),
  close: () => "Z",
};

function points(step: Element): string {
  return findAll(step, "a:pt")
    .map(point => `${point.getAttribute("x") ?? "0"} ${point.getAttribute("y") ?? "0"}`)
    .join(" ");
}

function customDefinition(custom: Element): ShapeDef {
  const guides = (tag: Tag) => {
    const list = find(custom, tag);
    return (list ? findAll(list, "a:gd") : []).map(
      guide => `${guide.getAttribute("name")} ${guide.getAttribute("fmla")}`,
    );
  };
  const rect = find(custom, "a:rect");
  const list = find(custom, "a:pathLst");
  const paths = (list ? findAll(list, "a:path") : []).map((path): PathDef => {
    const d = elements(path)
      .flatMap(step =>
        PATH_STEPS[step.localName ?? ""] ? [PATH_STEPS[step.localName ?? ""]!(step)] : [],
      )
      .join(" ");
    const out: { -readonly [K in keyof PathDef]: PathDef[K] } = { d };
    if (number(path, "w")) out.w = number(path, "w");
    if (number(path, "h")) out.h = number(path, "h");
    if (path.getAttribute("fill")) out.fill = path.getAttribute("fill")!;
    if (["0", "false"].includes(path.getAttribute("stroke") ?? "")) out.stroke = false;
    return out;
  });
  return {
    av: guides("a:avLst"),
    gd: guides("a:gdLst"),
    ...(rect
      ? { rect: ["l", "t", "r", "b"].map(side => rect.getAttribute(side) ?? "0").join(" ") }
      : {}),
    paths,
  };
}
