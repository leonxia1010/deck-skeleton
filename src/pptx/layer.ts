import type { Element } from "@xmldom/xmldom";
import { createHash } from "node:crypto";
import {
  type Drawing,
  drawing,
  type PathDef,
  presetDrawing,
  type ShapeDef,
} from "../forge/web/preset-geometry.ts";
import { PRESETS } from "./blocks/presets.ts";
import { bulletNode, indentOf, listOf } from "./bullet.ts";
import type { MetafileKind } from "./image-file.ts";
import { elements, EMU_PER_PT, find, findAll, type Tag, walk } from "./oxml.ts";
import { NS, type PartName, REL } from "./package.ts";
import { core, firstMaster, hiddenShapes, shapeId } from "./masters.ts";
import { tidyProps, tidyText } from "./tidy.ts";
import { timingTargets } from "./timing.ts";
import type { Presentation } from "./presentation.ts";
import type { Block, Json, JsonObject } from "./schema.ts";
import {
  colorsIn,
  SCHEME_COLORS,
  type SchemeColor,
  slotOf,
  swapIn,
  type Theme,
  type Typefaces,
} from "./theme.ts";
import {
  BODY,
  type ColorChange,
  FILL_NAMES,
  isSolid,
  PARAGRAPH,
  RUN,
  SHEET,
  STROKE,
  TEXT,
  unread,
  unreadEffects,
  unreadFill,
  unreadShape,
} from "./unread.ts";

export type LayerImage = Readonly<{
  type: string;
  bytes: Uint8Array;
  original?: Readonly<{ kind: MetafileKind; bytes: Uint8Array }>;
}>;
export type Convert = (type: string, bytes: Uint8Array, name: string) => LayerImage | string | null;
export type Kept = Readonly<{ id: number; name: string; why: string }>;
export type Slot = Readonly<{ bbox: readonly number[] | null; size: number | null }>;
export type Layer = Readonly<{
  bg: string | null;
  bgImage: string | null;
  blocks: readonly Block[];
  images: ReadonlyMap<string, LayerImage>;
  kept: readonly Kept[];
  pageNumber: Slot | null;
  warnings: readonly string[];
}>;

type Rgb = readonly [r: number, g: number, b: number];
type Tone = Readonly<{ name: SchemeColor | null; rgb: Rgb; alpha: number }>;
type Frame = Readonly<{ sx: number; sy: number; dx: number; dy: number }>;
type Box = readonly [x: number, y: number, w: number, h: number];
type Placed = Readonly<{ box: Box; rot: number; flipH: boolean; flipV: boolean }>;
export type Fill =
  | Readonly<{ kind: "paint"; paint: string }>
  | Readonly<{ kind: "none" }>
  | Readonly<{ kind: "group" }>
  | Readonly<{ kind: "image"; blip: Element }>
  | Readonly<{ kind: "unsupported"; what: string }>;
type Geometry =
  | Readonly<{ kind: "preset"; name: string; adjust: Readonly<Record<string, string>> }>
  | Readonly<{ kind: "custom"; definition: ShapeDef }>;
type Text = Readonly<{ content: Json; props: JsonObject }>;
type Insets = readonly [left: number, right: number, top: number, bottom: number];
export type Draft = { [key: string]: Json };
export type PageMode = Readonly<{
  read: ShapeReader;
  imageDir: string;
  minor: Typefaces | undefined;
}>;
export type Reader = Readonly<{
  presentation: Presentation;
  theme: Theme;
  format: Element | undefined;
  slots: Element | undefined;
  clrMap: Element | undefined;
  unnamed: readonly SchemeColor[];
  local: boolean;
  textStyles: readonly (Element | undefined)[];
  images: Map<string, LayerImage>;
  kept: Kept[];
  numbers: Slot[];
  warnings: string[];
  lost: Map<string, Set<string>>;
  page: PageMode | null;
}>;
export type Scope = Readonly<{
  part: PartName;
  where: string;
  frame: Frame;
  groupFill: Fill | undefined;
}>;
export type ShapeReader = (element: Element, scope: Scope, reader: Reader) => Block[];

export const ROOT: Frame = { sx: 1 / EMU_PER_PT, sy: 1 / EMU_PER_PT, dx: 0, dy: 0 };
const SVG_NS = "http://schemas.microsoft.com/office/drawing/2016/SVG/main";
const FLUSH: Insets = [0, 0, 0, 0];
const DEFAULT_LINE_EMU = 9525;
const DEFAULT_SIZE = 18;
const LINE_FACTOR = 1.2;
const RESAMPLE_LIMIT = 20;
const DEFAULT_TAB = "914400";
const COMPLEX_SCRIPT = /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Thai}\p{Script=Devanagari}]/u;
export const WEB_IMAGES: Readonly<Record<string, string>> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/gif": "gif",
  "image/bmp": "bmp",
  "image/webp": "webp",
  "image/svg+xml": "svg",
};
export const IMAGE_DIR = "assets/master";
const PRESET_SHADES: Readonly<Record<string, string>> = { dk: "dark", lt: "light", med: "medium" };
const CLEAR: Tone = { name: null, rgb: [1, 1, 1], alpha: 0 };
const ALIGN: Readonly<Record<string, string>> = {
  l: "left",
  ctr: "center",
  r: "right",
  just: "justify",
  dist: "distributed",
  justLow: "justify",
  thaiDist: "distributed",
};
const ANCHOR: Readonly<Record<string, string>> = {
  t: "top",
  ctr: "center",
  b: "bottom",
  just: "top",
  dist: "top",
};
const VERTICAL: Readonly<Record<string, string>> = {
  eaVert: "vert",
  vert: "cw",
  vert270: "ccw",
  wordArtVert: "stacked",
  mongolianVert: "vert",
};
const DASH: Readonly<Record<string, string>> = {
  dot: "dotted",
  sysDot: "dotted",
  dash: "dashed",
  sysDash: "dashed",
  lgDash: "dashed",
  dashDot: "dashed",
  lgDashDot: "dashed",
  lgDashDotDot: "dashed",
  sysDashDot: "dashed",
  sysDashDotDot: "dashed",
};
const ENDS: Readonly<Record<string, string>> = {
  triangle: "triangle",
  arrow: "arrow",
  stealth: "stealth",
  diamond: "diamond",
  oval: "oval",
};
export const LINES = new Set(["line", "straightConnector1"]);
const PATH_KIND: Readonly<Record<string, string>> = { circle: "c", rect: "r", shape: "s" };
const FRAMES: Readonly<Record<string, string>> = {
  "http://schemas.openxmlformats.org/drawingml/2006/table": "表格",
  "http://schemas.openxmlformats.org/drawingml/2006/chart": "图表",
  "http://schemas.microsoft.com/office/drawing/2014/chartex": "图表",
  "http://schemas.openxmlformats.org/drawingml/2006/diagram": "SmartArt",
};
const REPLACED: Readonly<Record<string, string>> = {
  am3d: "能转动的 3D 模型（搬的是它的一张图）",
  p14: "墨迹的笔画（搬的是它的一张图）",
  aink: "墨迹的笔画（搬的是它的一张图）",
  a14: "公式（搬的是它的一张图）",
};

const clamp = (value: number) => Math.min(1, Math.max(0, value));
export const number = (element: Element | undefined, name: string, fallback = 0) => {
  const value = element?.getAttribute(name);
  return value ? Number(value) : fallback;
};
const yes = (element: Element | undefined, name: string) =>
  ["1", "true"].includes(element?.getAttribute(name) ?? "");
const round = (value: number) => Math.round(value * 10000) / 10000;
const level = (index: number) => `a:lvl${index + 1}pPr` as Tag;

export class Unreadable extends Error {}

export function readPart(
  presentation: Presentation,
  part: PartName,
  where: string,
  theme: Theme,
  on: PartName = part,
): Layer {
  const pkg = presentation.pkg;
  const root = pkg.xml(part).documentElement!;
  const master = root.localName === "sldMaster" ? part : pkg.related(part, REL.slideMaster)[0]!;
  const reader = seenOn(readerOf(presentation, master, theme, null), pkg.xml(on).documentElement!);
  const scope: Scope = { part, where, frame: ROOT, groupFill: undefined };
  const own = background(root, scope, reader);
  const blocks = tree(root, scope, reader);
  animations(root, blocks, scope, reader);
  lose(reader, where, [...unread([find(root, "p:cSld")], SHEET), ...unseen(root)]);
  return {
    bg: own !== null && "paint" in own ? own.paint : null,
    bgImage: own !== null && "image" in own ? own.image : null,
    blocks,
    images: reader.images,
    kept: reader.kept,
    pageNumber: reader.numbers[0] ?? null,
    warnings: notes(reader),
  };
}

export function readerOf(
  presentation: Presentation,
  master: PartName,
  theme: Theme,
  page: PageMode | null,
): Reader {
  const pkg = presentation.pkg;
  const masterRoot = pkg.xml(master).documentElement!;
  const themePart = pkg.related(master, REL.theme)[0];
  const themeElements = themePart && find(pkg.xml(themePart).documentElement!, "a:themeElements");
  const styles = find(masterRoot, "p:txStyles");
  return {
    presentation,
    theme,
    format: themeElements && find(themeElements, "a:fmtScheme"),
    slots: themeElements && find(themeElements, "a:clrScheme"),
    clrMap: find(masterRoot, "p:clrMap"),
    unnamed: [],
    local: master !== firstMaster(presentation),
    textStyles: [
      styles && find(styles, "p:otherStyle"),
      find(presentation.root, "p:defaultTextStyle"),
    ],
    images: new Map(),
    kept: [],
    numbers: [],
    warnings: [],
    lost: new Map(),
    page,
  };
}

export function seenOn(reader: Reader, root: Element): Reader {
  const swap = swapIn(root, reader.clrMap);
  return swap
    ? {
        ...reader,
        clrMap: swap.slots,
        unnamed: swap.lost,
        theme: { ...reader.theme, colors: colorsIn(reader.slots, swap.slots) },
      }
    : reader;
}

function tree(root: Element, scope: Scope, reader: Reader): Block[] {
  const data = find(root, "p:cSld");
  const shapes = data && find(data, "p:spTree");
  return shapes ? elements(shapes).flatMap(element => top(element, scope, reader)) : [];
}

function animations(root: Element, blocks: readonly Block[], scope: Scope, reader: Reader): void {
  const shapes = find(find(root, "p:cSld")!, "p:spTree")!;
  const named = new Map(
    [...walk(shapes)]
      .filter(node => node.localName === "cNvPr")
      .map(node => [Number(node.getAttribute("id")), node.getAttribute("name") ?? ""] as const),
  );
  const tops = new Map(
    elements(shapes)
      .filter(shape => READERS[shape.localName ?? ""])
      .map(shape => [shapeId(shape), nonVisual(core(shape))] as const),
  );
  const ids = new Set(timingTargets(root).map(target => Number(target.getAttribute("spid"))));
  for (const id of ids) {
    const at = tops.get(id);
    if (at?.placeholder) continue;
    const count = blocks.filter(block => block.from === id || block.keep === id).length;
    if (count === 1) continue;
    const why = !named.has(id)
      ? "模板里没有这个形状"
      : !at
        ? "它在组里"
        : at.hidden
          ? "它是藏起来的"
          : count
            ? `它搬过来是 ${count} 块`
            : "它没搬过来";
    reader.warnings.push(`${scope.where}上「${named.get(id) || id}」的动画转 PPTX 时去掉：${why}`);
  }
}

function top(element: Element, scope: Scope, reader: Reader): Block[] {
  const shape = core(element);
  const { name, hidden, placeholder } = nonVisual(shape);
  const id = shapeId(element);
  if (placeholder) {
    slot(shape, scope, reader);
    return [];
  }
  if (hidden) return [];
  try {
    return readShape(element, scope, reader).map(block => ({ from: id, ...block }));
  } catch (error) {
    if (!(error instanceof Unreadable)) throw error;
    reader.kept.push({ id, name: name || error.message, why: error.message });
    return [{ keep: id, name: name || error.message, bbox: boxOf(shape, scope) }];
  }
}

export function boxOf(shape: Element, scope: Scope): number[] {
  const xfrm = [...walk(shape)].find(node => node.localName === "xfrm");
  return placed(xfrm, scope.frame)?.box.map(round) ?? [0, 0, 0, 0];
}

function slot(shape: Element, scope: Scope, reader: Reader): void {
  const visual = find(elements(shape)[0]!, "p:nvPr")!;
  if (find(visual, "p:ph")!.getAttribute("type") !== "sldNum") return;
  const properties = find(shape, "p:spPr");
  const box = placed(properties && find(properties, "a:xfrm"), scope.frame)?.box.map(round) ?? null;
  const sized = [...walk(shape)].find(
    node =>
      ["defRPr", "rPr", "endParaRPr"].includes(node.localName ?? "") && node.getAttribute("sz"),
  );
  reader.numbers.push({ bbox: box, size: sized ? Number(sized.getAttribute("sz")) / 100 : null });
}

function children(parent: Element, scope: Scope, reader: Reader): Block[] {
  const read = reader.page?.read ?? readShape;
  return elements(parent).flatMap(element => read(element, scope, reader));
}

export function readShape(element: Element, scope: Scope, reader: Reader): Block[] {
  const read = READERS[element.localName ?? ""];
  if (!read) return [];
  const blocks = read(element, scope, reader),
    shape = core(element),
    { hidden, placeholder } = nonVisual(shape);
  if (!hidden && !placeholder)
    lose(reader, label(shape, scope), element === shape ? unreadShape(element) : replaced(element));
  return blocks;
}

function replaced(element: Element): string[] {
  const [choice, fallback] = ["Choice", "Fallback"].map(name =>
    elements(element).find(option => option.localName === name),
  );
  return choice && fallback
    ? [
        REPLACED[choice.getAttribute("Requires") ?? ""] ??
          "新版 PowerPoint 才有的画法（搬的是它自带的替代画面）",
      ]
    : [];
}

export function lose(reader: Reader, where: string, items: readonly string[]): void {
  if (items.length) reader.lost.set(where, new Set([...(reader.lost.get(where) ?? []), ...items]));
}

export function unseen(root: Element): string[] {
  const hidden = new Map(
    hiddenShapes(root).map(
      shape =>
        [`${shapeId(shape)} ${nonVisual(core(shape)).name}`, nonVisual(core(shape)).name] as const,
    ),
  );
  const names = [...hidden.values()]
    .filter(Boolean)
    .map(name => `「${name}」`)
    .join("、");
  return hidden.size ? [`藏起来的形状 ${hidden.size} 个${names && `（${names}）`}`] : [];
}

export function notes({ warnings, lost }: Reader): string[] {
  return [
    ...warnings,
    ...[...lost].map(([where, items]) => `${where}的${[...items].join("、")}没搬`),
  ];
}

const READERS: Readonly<Record<string, ShapeReader>> = {
  sp: shape,
  cxnSp: shape,
  pic: picture,
  grpSp: group,
  graphicFrame: graphicFrame,
  contentPart: () => {
    throw new Unreadable("墨迹");
  },
  AlternateContent: (element, scope, reader) => {
    const options = elements(element);
    const pick =
      options.find(option => option.localName === "Fallback") ??
      options.find(option => option.localName === "Choice");
    return pick ? children(pick, scope, reader) : [];
  },
};

export function nonVisual(
  element: Element,
): Readonly<{ name: string; hidden: boolean; placeholder: boolean }> {
  const info = elements(element)[0];
  const properties = info && find(info, "p:cNvPr");
  const visual = info && find(info, "p:nvPr");
  return {
    name: properties?.getAttribute("name") ?? "",
    hidden: yes(properties, "hidden"),
    placeholder: !!(visual && find(visual, "p:ph")),
  };
}

export function label(element: Element, scope: Scope): string {
  const { name } = nonVisual(element);
  return name ? `${scope.where}里的「${name}」` : `${scope.where}里的一个形状`;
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

function turn({ rot, flipH, flipV }: Placed): JsonObject {
  const angle = (((flipH && flipV ? rot + 180 : rot) % 360) + 360) % 360;
  const out: Draft = {};
  if (round(angle)) out.rot = round(angle);
  if (flipH !== flipV) out.flip = flipH ? "h" : "v";
  return out;
}

function shape(element: Element, scope: Scope, reader: Reader): Block[] {
  const { hidden, placeholder } = nonVisual(element);
  if (hidden || placeholder) return [];
  const properties = find(element, "p:spPr");
  const at = placed(properties && find(properties, "a:xfrm"), scope.frame);
  const where = label(element, scope);
  if (!at) {
    warnOnce(reader, `${where}没有写位置，没搬`);
    return [];
  }
  const style = find(element, "p:style");
  const geometry = geometryOf(properties),
    straight = geometry.kind === "preset" && LINES.has(geometry.name);
  const look: JsonObject = {
    ...(straight ? {} : fillOf(properties, style, scope, reader, where)),
    ...lineOf(properties, style, reader, where),
    ...effectOf(properties, style, reader, where, !straight),
  };
  const text = textOf(element, style, scope, reader, where, insetsOf(geometry, at));
  if (straight)
    return [
      ...lineBlock(at, look),
      ...(text.content === ""
        ? []
        : [{ tbox: text.content, bbox: [...at.box], ...turn(at), ...text.props }]),
    ];
  const behind = reader.page
    ? photoBehind(properties && find(properties, "a:blipFill"), geometry, at, scope, reader, where)
    : [];
  if (behind.length && text.content === "" && !Object.keys(look).length) return behind;
  return [...behind, ...outlined(element, geometry, at, look, text, reader, where)];
}

function outlined(
  element: Element,
  geometry: Geometry,
  at: Placed,
  look: JsonObject,
  text: Text,
  reader: Reader,
  where: string,
): Block[] {
  const [, , w, h] = at.box;
  const base: JsonObject = { bbox: [...at.box], ...turn(at), ...look, ...text.props };
  if (geometry.kind === "preset" && drawnByName(geometry)) {
    if (geometry.name === "rect")
      return [{ [reader.page && isTextBox(element) ? "tbox" : "rect"]: text.content, ...base }];
    if (geometry.name === "ellipse") return [{ ellipse: text.content, ...base }];
    return [{ preset: geometry.name, text: text.content, ...base }];
  }
  if (geometry.kind === "preset" && geometry.name === "roundRect")
    return [
      {
        rect: text.content,
        corner_radius: round(Math.min(w, h) * adjustment(geometry.adjust, "adj", 16667)),
        ...base,
      },
    ];
  const outline = outlineOf(geometry, w, h);
  if (!outline) {
    reader.warnings.push(
      `${where}是 PowerPoint 的「${geometry.kind === "preset" ? geometry.name : ""}」形状，搬成了矩形`,
    );
    return [{ rect: text.content, ...base }];
  }
  if (look.fill !== undefined && outline.layers.some(layer => !["norm", null].includes(layer.fill)))
    lose(reader, where, ["侧面的明暗"]);
  return paths(outline, base, text.content);
}

function drawnByName(geometry: Geometry): boolean {
  return (
    geometry.kind === "preset" &&
    !Object.keys(geometry.adjust).length &&
    (["rect", "ellipse"].includes(geometry.name) ||
      (PRESETS.has(geometry.name) && geometry.name !== "roundRect"))
  );
}

function insetsOf(geometry: Geometry, at: Placed): Insets {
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

function outlineOf(geometry: Geometry, w: number, h: number): Drawing | null {
  return geometry.kind === "preset"
    ? presetDrawing(geometry.name, w, h, geometry.adjust)
    : drawing(geometry.definition, w, h);
}

function isTextBox(element: Element): boolean {
  const own = find(elements(element)[0]!, "p:cNvSpPr");
  return yes(own, "txBox");
}

function adjustment(
  adjust: Readonly<Record<string, string>>,
  name: string,
  fallback: number,
): number {
  const match = /^\S+ val (-?[\d.]+)$/.exec(adjust[name] ?? "");
  return (match ? Number(match[1]) : fallback) / 100000;
}

function paths(outline: Drawing, base: JsonObject, content: Json): Block[] {
  const { fill: _, stroke: __, ...rest } = base;
  return outline.layers.map((layer, index) => {
    const block: Draft = { path: layer.d, ...rest };
    if (layer.fill !== null && base.fill !== undefined) block.fill = base.fill;
    if (layer.stroke && base.stroke !== undefined) block.stroke = base.stroke;
    if (index === outline.layers.length - 1 && content !== "") block.text = content;
    return block;
  });
}

function lineBlock(at: Placed, look: JsonObject): Block[] {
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

function geometryOf(properties: Element | undefined): Geometry {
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

function picture(element: Element, scope: Scope, reader: Reader): Block[] {
  const { hidden, placeholder } = nonVisual(element);
  if (hidden || placeholder) return [];
  const properties = find(element, "p:spPr");
  const at = placed(properties && find(properties, "a:xfrm"), scope.frame);
  const fill = find(element, "p:blipFill");
  const blip = fill && find(fill, "a:blip");
  if (!at || !blip) return [];
  const where = label(element, scope),
    style = find(element, "p:style");
  const block = photo(fill, blip, geometryOf(properties), at, scope, reader);
  const border = lineOf(properties, style, reader, where),
    behind = elements(properties!).find(child => FILL_NAMES.has(child.localName ?? ""));
  effectOf(properties, style, reader, where, false);
  if (behind && behind.localName !== "noFill") lose(reader, where, ["图片背后的底色"]);
  return border.stroke === undefined
    ? [block]
    : [block, { rect: "", bbox: [...at.box], ...turn(at), ...border }];
}

function photo(
  fill: Element,
  blip: Element,
  geometry: Geometry,
  at: Placed,
  scope: Scope,
  reader: Reader,
): Block {
  const key = imageOf(blip, scope, reader);
  const stretch = find(fill, "a:stretch");
  const sides = (node: Element | undefined) =>
    ["l", "t", "r", "b"].map(side => number(node, side) / 100000) as [
      number,
      number,
      number,
      number,
    ];
  const [l, t, r, b] = sides(find(fill, "a:srcRect"));
  const [left, top, right, bottom] = sides(stretch && find(stretch, "a:fillRect"));
  const [x, y, w, h] = [
    at.box[0] + left * at.box[2],
    at.box[1] + top * at.box[3],
    at.box[2] * (1 - left - right),
    at.box[3] * (1 - top - bottom),
  ];
  const [fullW, fullH] = [w / (1 - l - r || 1), h / (1 - t - b || 1)];
  const block: Draft = {
    image: key,
    ...vectorOf(key, reader),
    bbox: [x - l * fullW, y - t * fullH, fullW, fullH],
    ...turn(at),
  };
  const clip = clipOf(geometry, at.box, [l, t, r, b, left, top, right, bottom].some(Boolean));
  if (clip) block.clip = clip;
  const transparency = find(blip, "a:alphaModFix");
  if (transparency) block.opacity = round(number(transparency, "amt", 100000) / 100000);
  return block;
}

function clipOf(geometry: Geometry, box: Box, cropped: boolean): JsonObject | null {
  const [, , w, h] = box;
  if (geometry.kind === "preset" && geometry.name === "ellipse")
    return { ellipse: "", bbox: [...box] };
  if (geometry.kind === "preset" && geometry.name === "roundRect")
    return {
      rect: "",
      corner_radius: round(Math.min(w, h) * adjustment(geometry.adjust, "adj", 16667)),
      bbox: [...box],
    };
  const outline = !(geometry.kind === "preset" && geometry.name === "rect")
    ? outlineOf(geometry, w, h)?.layers.find(layer => layer.fill !== null)
    : undefined;
  if (outline) return { path: outline.d, bbox: [...box] };
  return cropped ? { rect: "", bbox: [...box] } : null;
}

function photoBehind(
  fill: Element | undefined,
  geometry: Geometry,
  at: Placed,
  scope: Scope,
  reader: Reader,
  where: string,
): Block[] {
  const blip = fill && find(fill, "a:blip");
  if (!blip) return [];
  try {
    if (!find(fill, "a:tile")) return [photo(fill, blip, geometry, at, scope, reader)];
  } catch (error) {
    if (!(error instanceof Unreadable)) throw error;
  }
  warnOnce(reader, `${where}用图片填充，填充没搬`);
  return [];
}

export const markOf = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex").slice(0, 12);

function vectorOf(key: string, { images }: Reader): JsonObject {
  const { bytes, original } = images.get(key)!;
  if (!original) return {};
  const file = `${key.slice(0, key.lastIndexOf("."))}.${original.kind}`;
  images.set(file, { type: `image/x-${original.kind}`, bytes: original.bytes });
  return { vector: { file, of: markOf(bytes) } };
}

function imageOf(blip: Element, scope: Scope, reader: Reader): string {
  const pkg = reader.presentation.pkg;
  const svg = blip.getElementsByTagNameNS(SVG_NS, "svgBlip")[0];
  const id = (svg ?? blip).getAttributeNS(NS.r, "embed") || blip.getAttributeNS(NS.r, "embed");
  if (!id) throw new Unreadable(reader.page ? "链到文件外面的图片" : "链到模板外面的图片");
  const rel = pkg.rels(scope.part).find(item => item.id === id);
  if (!rel || rel.external) throw new Unreadable("找不到的图片");
  const target = rel.target as PartName;
  const name = `${reader.page?.imageDir ?? IMAGE_DIR}/${markOf(pkg.data(target))}`;
  const image = webImage(reader.presentation, target, name),
    key = `${name}.${WEB_IMAGES[image.type]}`;
  reader.images.set(key, image);
  return key;
}

function webImage({ pkg, convert }: Presentation, part: PartName, name: string): LayerImage {
  const type = pkg.contentType(part),
    bytes = pkg.data(part);
  if (WEB_IMAGES[type]) return { type, bytes };
  const image = convert(type, bytes, name) ?? `${part.slice(part.lastIndexOf(".") + 1)} 图片`;
  if (typeof image === "string") throw new Unreadable(image);
  return image;
}

function group(element: Element, scope: Scope, reader: Reader): Block[] {
  if (nonVisual(element).hidden) return [];
  const properties = find(element, "p:grpSpPr");
  const xfrm = properties && find(properties, "a:xfrm");
  const at = placed(xfrm, scope.frame);
  effectOf(properties, undefined, reader, label(element, scope), false);
  const own =
    properties && elements(properties).find(child => FILL_NAMES.has(child.localName ?? ""));
  const groupFill = own ? readFill(own, reader, undefined) : scope.groupFill;
  const fill = groupFill?.kind === "group" ? scope.groupFill : groupFill;
  if (!at) return children(element, { ...scope, groupFill: fill }, reader);
  const [offset, extent] = [find(xfrm!, "a:chOff"), find(xfrm!, "a:chExt")];
  const [x, y, w, h] = at.box;
  const sx = number(extent, "cx") ? w / number(extent, "cx") : scope.frame.sx;
  const sy = number(extent, "cy") ? h / number(extent, "cy") : scope.frame.sy;
  const local = !!reader.page || !!round(at.rot) || at.flipH || at.flipV;
  const frame: Frame = {
    sx,
    sy,
    dx: (local ? 0 : x) - number(offset, "x") * sx,
    dy: (local ? 0 : y) - number(offset, "y") * sy,
  };
  const members = children(element, { ...scope, frame, groupFill: fill }, reader);
  if (!members.length) return [];
  return [
    local
      ? { group: members, local_coord: true, bbox: [...at.box], ...turn(at) }
      : { group: members },
  ];
}

function graphicFrame(element: Element): Block[] {
  const { hidden } = nonVisual(element);
  if (hidden) return [];
  const data = element.getElementsByTagNameNS(NS.a, "graphicData")[0];
  throw new Unreadable(FRAMES[data?.getAttribute("uri") ?? ""] ?? "嵌入的对象");
}

type Background = Readonly<{ paint: string } | { image: string }>;

export function background(root: Element, scope: Scope, reader: Reader): Background | null {
  const data = find(root, "p:cSld");
  const bg = data && find(data, "p:bg");
  if (!bg) return null;
  const properties = find(bg, "p:bgPr");
  const reference = find(bg, "p:bgRef");
  const fill = properties
    ? elements(properties).find(child => FILL_NAMES.has(child.localName ?? ""))
    : reference &&
      styleEntry(
        reader,
        number(reference, "idx") >= 1001 ? "a:bgFillStyleLst" : "a:fillStyleLst",
        number(reference, "idx") >= 1001
          ? number(reference, "idx") - 1000
          : number(reference, "idx"),
      );
  if (!fill) return reference ? { paint: "#FFFFFF" } : null;
  lose(reader, `${scope.where}底色`, [
    ...unreadFill(fill),
    ...(properties ? unreadEffects(properties, false) : []),
  ]);
  const read = readFill(fill, reader, reference && toneIn(reference, reader, undefined));
  if (read.kind === "paint") return { paint: read.paint };
  if (read.kind === "none") return { paint: "#FFFFFF" };
  if (read.kind === "image") {
    const blip = find(read.blip, "a:blip");
    try {
      if (!blip) return null;
      const key = imageOf(blip, scope, reader);
      if (find(read.blip, "a:tile"))
        reader.warnings.push(`${scope.where}的底色图片是平铺的，搬成了拉伸铺满`);
      return { image: key };
    } catch (error) {
      if (!(error instanceof Unreadable)) throw error;
      reader.warnings.push(`${scope.where}的底色是${error.message}，没搬`);
      return null;
    }
  }
  reader.warnings.push(
    `${scope.where}的底色是${read.kind === "unsupported" ? read.what : "组合的填充"}，没搬`,
  );
  return null;
}

export function styleEntry(reader: Reader, list: Tag, index: number): Element | undefined {
  if (index < 1) return undefined;
  const found = reader.format && find(reader.format, list);
  return found && elements(found)[index - 1];
}

const FILLS: Readonly<
  Record<string, (element: Element, reader: Reader, placeholder: Tone | null | undefined) => Fill>
> = {
  noFill: () => ({ kind: "none" }),
  solidFill: (element, reader, placeholder) => {
    const tone = toneIn(element, reader, placeholder);
    return tone ? { kind: "paint", paint: colorText(tone) } : { kind: "none" };
  },
  gradFill: (element, reader, placeholder) => {
    const paint = gradient(element, reader, placeholder);
    return paint === null ? { kind: "none" } : { kind: "paint", paint };
  },
  blipFill: element => ({ kind: "image", blip: element }),
  pattFill: () => ({ kind: "unsupported", what: "图案填充" }),
  grpFill: () => ({ kind: "group" }),
};

export function readFill(
  element: Element,
  reader: Reader,
  placeholder: Tone | null | undefined,
): Fill {
  return (FILLS[element.localName ?? ""] ?? (() => ({ kind: "none" }) as Fill))(
    element,
    reader,
    placeholder,
  );
}

function fillOf(
  properties: Element | undefined,
  style: Element | undefined,
  scope: Scope,
  reader: Reader,
  where: string,
): JsonObject {
  const own =
    properties && elements(properties).find(child => FILL_NAMES.has(child.localName ?? ""));
  const reference = style && find(style, "a:fillRef");
  const index = number(reference, "idx");
  const entry =
    own ??
    (reference &&
      styleEntry(
        reader,
        index >= 1001 ? "a:bgFillStyleLst" : "a:fillStyleLst",
        index >= 1001 ? index - 1000 : index,
      ));
  if (!entry) return {};
  lose(reader, where, unreadFill(entry));
  const fill = readFill(
    entry,
    reader,
    own ? undefined : reference && toneIn(reference, reader, undefined),
  );
  const resolved = fill.kind === "group" ? (scope.groupFill ?? { kind: "none" }) : fill;
  if (resolved.kind === "paint") return { fill: resolved.paint };
  if (resolved.kind === "image" && !(reader.page && own?.localName === "blipFill"))
    reader.warnings.push(`${where}用图片填充，填充没搬`);
  if (resolved.kind === "unsupported") reader.warnings.push(`${where}用${resolved.what}，填充没搬`);
  return {};
}

function lineOf(
  properties: Element | undefined,
  style: Element | undefined,
  reader: Reader,
  where: string,
): JsonObject {
  const own = properties && find(properties, "a:ln"),
    reference = style && find(style, "a:lnRef");
  lose(reader, where, unreadStroke(own, reference, reader));
  return strokeOf(own, reference, reader);
}

export function unreadStroke(
  own: Element | undefined,
  reference: Element | undefined,
  reader: Reader,
  known = STROKE,
): string[] {
  const nodes = [own, reference && styleEntry(reader, "a:lnStyleLst", number(reference, "idx"))];
  const fill = nodes.flatMap(node =>
    node ? elements(node).filter(child => FILL_NAMES.has(child.localName ?? "")) : [],
  )[0];
  if (!fill || fill.localName === "noFill") return [];
  return fill.localName === "pattFill"
    ? ["用图案画的边线"]
    : [...unreadFill(fill), ...unread(nodes, known)];
}

export function strokeOf(
  own: Element | undefined,
  reference: Element | undefined,
  reader: Reader,
): JsonObject {
  const base = reference && styleEntry(reader, "a:lnStyleLst", number(reference, "idx"));
  const ownFill = own && elements(own).find(child => FILL_NAMES.has(child.localName ?? ""));
  const fill =
    ownFill ?? (base && elements(base).find(child => FILL_NAMES.has(child.localName ?? "")));
  if (!fill) return {};
  const read = readFill(
    fill,
    reader,
    ownFill ? undefined : reference && toneIn(reference, reader, undefined),
  );
  if (read.kind !== "paint") return {};
  const pick = (tag: Tag) => (own && find(own, tag)) ?? (base && find(base, tag));
  const attribute = (name: string) => own?.getAttribute(name) || base?.getAttribute(name) || "";
  const out: Draft = {
    stroke: read.paint,
    line_width: round(Number(attribute("w") || DEFAULT_LINE_EMU) / EMU_PER_PT),
  };
  const dash =
    DASH[pick("a:prstDash")?.getAttribute("val") ?? ""] ??
    (pick("a:custDash") ? "dashed" : undefined);
  if (dash) out.dash = dash;
  const ends = [pick("a:headEnd"), pick("a:tailEnd")].map(
    end => ENDS[end?.getAttribute("type") ?? ""] ?? "none",
  );
  const rounded = attribute("cap") === "rnd";
  if (ends.some(end => end !== "none") || rounded)
    out.line_ends = [...ends, ...(rounded ? ["round"] : [])];
  return out;
}

function effectOf(
  properties: Element | undefined,
  style: Element | undefined,
  reader: Reader,
  where: string,
  shadowed: boolean,
): JsonObject {
  const reference = style && find(style, "a:effectRef");
  const entry = reference && styleEntry(reader, "a:effectStyleLst", number(reference, "idx"));
  const pick = (...tags: Tag[]) =>
    properties && tags.some(tag => find(properties, tag)) ? properties : entry;
  const holder = pick("a:effectLst", "a:effectDag"),
    own = holder === properties,
    list = holder && find(holder, "a:effectLst");
  lose(reader, where, [
    ...unreadEffects(holder, shadowed),
    ...(isSolid(pick("a:scene3d", "a:sp3d")) ? ["立体效果"] : []),
  ]);
  if (!list || !shadowed) return {};
  const shadow = find(list, "a:outerShdw");
  const tone =
    shadow &&
    toneIn(shadow, reader, own ? undefined : reference && toneIn(reference, reader, undefined));
  if (!shadow || !tone) return {};
  return {
    shadow: {
      blur: round(number(shadow, "blurRad") / EMU_PER_PT),
      dist: round(number(shadow, "dist") / EMU_PER_PT),
      angle: round(number(shadow, "dir") / 60000),
      color: colorText(tone),
    },
  };
}

function textOf(
  element: Element,
  style: Element | undefined,
  scope: Scope,
  reader: Reader,
  where: string,
  insets: Insets,
): Text {
  const body = find(element, "p:txBody");
  if (!body) return { content: "", props: {} };
  const reference = style && find(style, "a:fontRef");
  const fontRef = reference
    ? { slot: reference.getAttribute("idx") ?? "none", tone: toneIn(reference, reader, undefined) }
    : null;
  return bodyText(body, fontRef, scope, reader, where, insets);
}

export function paragraphsIn(
  body: Element,
  fontRef: FontRef,
  scope: Scope,
  reader: Reader,
  where: string,
): Draft[] {
  const properties = find(body, "a:bodyPr");
  const autofit = properties && find(properties, "a:normAutofit");
  const voice: Voice = {
    list: find(body, "a:lstStyle"),
    fontRef,
    scale: number(autofit, "fontScale", 100000) / 100000,
    tighter: number(autofit, "lnSpcReduction") / 100000,
    scope,
    where,
  };
  return findAll(body, "a:p").map(paragraph => paragraphOf(paragraph, voice, reader));
}

export function isBlank(paragraphs: readonly JsonObject[]): boolean {
  return !paragraphs.some(paragraph =>
    (paragraph.runs as JsonObject[]).some(
      run => run.field !== undefined || String(run.text ?? "").trim(),
    ),
  );
}

function bodyText(
  body: Element,
  fontRef: FontRef,
  scope: Scope,
  reader: Reader,
  where: string,
  insets: Insets,
): Text {
  const properties = find(body, "a:bodyPr");
  const paragraphs = paragraphsIn(body, fontRef, scope, reader, where);
  if (isBlank(paragraphs)) return { content: "", props: {} };
  const inset = reader.page ? sharedIndent(paragraphs, reader, where) : 0;
  const centered =
    yes(properties, "anchorCtr") && paragraphs.some(({ alignment }) => alignment !== "center");
  lose(reader, where, [
    ...unread([properties], BODY),
    ...(centered ? ["整段字在框里左右居中的排法"] : []),
    ...(!reader.page && number(properties, "numCol", 1) > 1 ? ["分栏"] : []),
  ]);
  const props: Draft = {
    v_alignment: ANCHOR[properties?.getAttribute("anchor") ?? "t"] ?? "top",
    margin: [
      number(properties, "lIns", 91440) + inset,
      number(properties, "rIns", 91440),
      number(properties, "tIns", 45720),
      number(properties, "bIns", 45720),
    ].map((value, side) => round(value / EMU_PER_PT + insets[side]!)),
  };
  if (properties?.getAttribute("wrap") === "none") props.word_wrap = false;
  const vertical = VERTICAL[properties?.getAttribute("vert") ?? ""];
  if (vertical) props.text_dir = vertical;
  if (!reader.page) return { content: paragraphs, props };
  if (properties && find(properties, "a:normAutofit")) props.autofit = "text";
  else if (properties && find(properties, "a:spAutoFit")) props.autofit = "shape";
  if (number(properties, "numCol", 1) > 1) {
    props.columns = number(properties, "numCol");
    if (number(properties, "spcCol"))
      props.column_gap = round(number(properties, "spcCol") / EMU_PER_PT);
  }
  const tidied = tidyText(paragraphs, yes(properties, "spcFirstLastPara"));
  return { content: tidied.content, props: { ...tidied.props, ...tidyProps(props) } };
}

export type FontRef = Readonly<{ slot: string; tone: Tone | null }> | null;
type Voice = Readonly<{
  list: Element | undefined;
  fontRef: FontRef;
  scale: number;
  tighter: number;
  scope: Scope;
  where: string;
}>;

export function warnOnce(reader: Reader, message: string): void {
  if (!reader.warnings.includes(message)) reader.warnings.push(message);
}

export function sharedIndent(paragraphs: Draft[], reader: Reader, where: string): number {
  const indents = paragraphs.map(
    ({ indent }) => indent as readonly [left: number, first: number] | undefined,
  );
  for (const paragraph of paragraphs) delete paragraph.indent;
  const told = indents.filter((_, index) => (paragraphs[index]!.runs as JsonObject[]).length);
  const [first] = told;
  if (first && told.every(indent => indent?.[0] === first[0] && !indent[1])) return first[0];
  if (told.some(indent => indent && (indent[0] || indent[1])))
    warnOnce(reader, `${where}有几段没有项目符号却有缩进，缩进没搬`);
  return 0;
}

function paragraphOf(paragraph: Element, voice: Voice, reader: Reader): Draft {
  const { list, fontRef, scale, scope, where } = voice;
  const properties = find(paragraph, "a:pPr");
  const depth = number(properties, "lvl");
  const levels = [list, ...reader.textStyles].map(styles => styles && find(styles, level(depth)));
  const nodes = [properties, ...levels];
  const chain = (tag: Tag) => nodes.map(node => node && find(node, tag));
  const attribute = (name: string) =>
    nodes.find(node => node?.getAttribute(name))?.getAttribute(name) ?? "";
  const defaults = chain("a:defRPr");
  const written = elements(paragraph).filter(
    part => ["r", "fld"].includes(part.localName ?? "") && find(part, "a:t")?.textContent,
  );
  const words = written.map(part => find(part, "a:t")!.textContent).join("");
  const tabbed =
    words.includes("\t") &&
    (chain("a:tabLst").some(list => list && elements(list).length) ||
      !["", DEFAULT_TAB].includes(attribute("defTabSz")));
  const foreign =
    COMPLEX_SCRIPT.test(words) &&
    [...written.map(part => find(part, "a:rPr")), ...defaults].some(
      node => node && !["", "+mn-cs"].includes(find(node, "a:cs")?.getAttribute("typeface") ?? ""),
    );
  lose(reader, where, [
    ...unread([paragraph], TEXT),
    ...(written.length ? unread(nodes, PARAGRAPH) : []),
    ...written.flatMap(part => unread([find(part, "a:rPr"), ...defaults], RUN)),
    ...(tabbed ? ["制表位"] : []),
    ...(foreign ? ["阿拉伯文、泰文这类文字的字体"] : []),
    ...(written.some(part => part.getAttribute("type")?.startsWith("datetime"))
      ? ["会自己更新的日期（写成了现在存着的那个日期）"]
      : []),
    ...(!reader.page && written.length && bulletNode(nodes) ? ["项目符号"] : []),
    ...(!reader.page && written.some(part => part.getElementsByTagNameNS(NS.a, "hlinkClick").length)
      ? ["链接"]
      : []),
  ]);
  const runStyle = (own: Element | undefined) => runSt(own, defaults, fontRef, scale, reader);
  const runs: JsonObject[] = elements(paragraph).flatMap((part): JsonObject[] => {
    const own = find(part, "a:rPr");
    const st = runStyle(own);
    const extra: Draft = {};
    const [baseline, spacing] = ["baseline", "spc"].map(name =>
      number(
        [own, ...defaults].find(node => node?.hasAttribute(name)),
        name,
      ),
    );
    if (baseline) extra.baseline = baseline / 1000;
    if (spacing) extra.char_spacing = spacing / 100;
    const href = reader.page && linkOf(own, scope, reader, where);
    if (href) extra.href = href;
    const text = () =>
      st.caps
        ? (find(part, "a:t")?.textContent ?? "").toUpperCase()
        : (find(part, "a:t")?.textContent ?? "");
    if (part.localName === "r") return [{ text: text(), st: st.text, ...extra }];
    if (part.localName === "br") return [{ text: "\n", st: st.text }];
    if (part.localName === "fld")
      return [
        part.getAttribute("type") === "slidenum"
          ? { field: "page", st: st.text, ...extra }
          : { text: text(), st: st.text, ...extra },
      ];
    return [];
  });
  const end = runStyle(find(paragraph, "a:endParaRPr"));
  const out: Draft = { runs, st: end.text };
  const align = ALIGN[attribute("algn")];
  if (align) out.alignment = align;
  const first = elements(paragraph).find(part => part.localName === "r");
  const size = first ? runStyle(find(first, "a:rPr")).size : end.size;
  const spacing = chain("a:lnSpc").find(Boolean);
  const percent = spacing && find(spacing, "a:spcPct");
  const fixed = spacing && find(spacing, "a:spcPts");
  if (percent || (voice.tighter && reader.page && !fixed))
    out.line_spacing = round(
      number(percent, "val", 100000) / 100000 - (reader.page ? voice.tighter : 0),
    );
  else if (fixed) out.line_spacing = `${round(number(fixed, "val") / 100)}pt`;
  for (const [tag, key] of [
    ["a:spcBef", "space_before"],
    ["a:spcAft", "space_after"],
  ] as const) {
    const space = chain(tag).find(Boolean);
    const points = space && find(space, "a:spcPts");
    const share = space && find(space, "a:spcPct");
    if (points) out[key] = round(number(points, "val") / 100);
    else if (share) out[key] = round((number(share, "val") / 100000) * size * LINE_FACTOR);
  }
  if (!reader.page) return out;
  const indent = indentOf(attribute),
    bullet = bulletNode(nodes);
  const paint = (holder: Element) => {
    const tone = toneIn(holder, reader, undefined);
    return tone && colorText(tone);
  };
  if (bullet && runs.length)
    Object.assign(
      out,
      listOf(bullet, nodes, indent, depth, size, paint, what =>
        warnOnce(reader, `${where}的${what}`),
      ),
    );
  else out.indent = [indent.left * EMU_PER_PT, indent.first * EMU_PER_PT];
  return out;
}

function linkOf(
  own: Element | undefined,
  scope: Scope,
  reader: Reader,
  where: string,
): string | null {
  const link = own && find(own, "a:hlinkClick");
  if (!link) return null;
  const rel = reader.presentation.pkg
    .rels(scope.part)
    .find(item => item.id === link.getAttributeNS(NS.r, "id"));
  if (rel?.external) return rel.target;
  warnOnce(reader, `${where}有链接指到稿子里别的页，链接没搬`);
  return null;
}

function linkTone(own: Element | undefined, reader: Reader): Tone | null {
  const link = own && find(own, "a:hlinkClick");
  if (
    !reader.page ||
    !link ||
    [...walk(link)].some(node => node.localName === "hlinkClr" && node.getAttribute("val") === "tx")
  )
    return null;
  return scheme("hlink", reader, undefined);
}

export function runSt(
  own: Element | undefined,
  defaults: readonly (Element | undefined)[],
  fontRef: FontRef,
  scale: number,
  reader: Reader,
): Readonly<{ text: string; size: number; caps: boolean }> {
  const [paragraphDefault, shapeList, ...shared] = defaults;
  const chain = [own, paragraphDefault, shapeList];
  const later = shared;
  const attribute = (name: string) =>
    [...chain, ...later].find(node => node?.hasAttribute(name))?.getAttribute(name) ?? null;
  const size = round((Number(attribute("sz") ?? DEFAULT_SIZE * 100) / 100) * scale);
  const flag = (name: string, off: string) => {
    const value = attribute(name);
    return value !== null && value !== off && value !== "0" && value !== "false";
  };
  const fillOfNode = (node: Element | undefined) =>
    node &&
    elements(node).find(child =>
      ["noFill", "solidFill", "gradFill"].includes(child.localName ?? ""),
    );
  const colorNode = chain.map(fillOfNode).find(Boolean);
  const laterNode = later.map(fillOfNode).find(Boolean);
  const tone =
    linkTone(own, reader) ??
    (colorNode
      ? colorNode.localName === "noFill"
        ? hollow(colorNode, reader)
        : firstTone(colorNode, reader)
      : (fontRef?.tone ?? (laterNode ? firstTone(laterNode, reader) : null)));
  const face = (tag: Tag, kind: "lt" | "ea") => {
    const early = chain
      .map(node => node && find(node, tag)?.getAttribute("typeface"))
      .find(Boolean);
    const fromRef =
      fontRef && fontRef.slot !== "none"
        ? `+${fontRef.slot === "major" ? "mj" : "mn"}-${kind}`
        : null;
    const typeface =
      early ??
      fromRef ??
      later.map(node => node && find(node, tag)?.getAttribute("typeface")).find(Boolean) ??
      null;
    const name = typeface && themeFont(typeface, reader);
    return reader.page &&
      typeface?.startsWith("+mn-") &&
      name === (reader.page.minor?.[kind === "lt" ? "latin" : "ea"] ?? null)
      ? null
      : name;
  };
  const parts = [`${size}pt`];
  if (flag("b", "0")) parts.push("bold");
  if (flag("i", "0")) parts.push("italic");
  if (flag("u", "none")) parts.push("underline");
  if (flag("strike", "noStrike")) parts.push("strike");
  const shown = tone ?? scheme("tx1", reader, undefined);
  parts.push(shown ? colorText(shown) : "#tx1");
  const latin = face("a:latin", "lt");
  const ea = face("a:ea", "ea");
  if (latin) parts.push(`lt:${latin}`);
  if (ea) parts.push(`ea:${ea}`);
  return { text: parts.join(", "), size, caps: !!reader.page && attribute("cap") === "all" };
}

function themeFont(typeface: string, reader: Reader): string | null {
  const match = /^\+(mj|mn)-(lt|ea|cs)$/.exec(typeface);
  if (!match) return typeface;
  const fonts = reader.theme.fonts[match[1] === "mj" ? "major" : "minor"];
  return (match[2] === "ea" ? fonts?.ea : match[2] === "lt" ? fonts?.latin : null) || null;
}

function hollow(fill: Element, reader: Reader): Tone {
  const outline = find(fill.parentNode as Element, "a:ln"),
    drawn =
      outline &&
      elements(outline).find(
        child => child.localName === "solidFill" || child.localName === "gradFill",
      );
  return (drawn && firstTone(drawn, reader)) ?? CLEAR;
}

function firstTone(fill: Element, reader: Reader): Tone | null {
  if (fill.localName === "solidFill") return toneIn(fill, reader, undefined);
  const list = find(fill, "a:gsLst");
  const first = list && findAll(list, "a:gs")[0];
  return first ? toneIn(first, reader, undefined) : null;
}

function gradient(
  element: Element,
  reader: Reader,
  placeholder: Tone | null | undefined,
): string | null {
  const list = find(element, "a:gsLst");
  const stops = (list ? findAll(list, "a:gs") : [])
    .flatMap(stop => {
      const tone = toneIn(stop, reader, placeholder);
      return tone ? [{ at: number(stop, "pos") / 100000, tone }] : [];
    })
    .sort((a, b) => a.at - b.at);
  if (!stops.length) return null;
  if (stops.length === 1) return colorText(stops[0]!.tone);
  const path = find(element, "a:path");
  const linear = find(element, "a:lin");
  const focus = path && find(path, "a:fillToRect");
  const spec = path
    ? `${PATH_KIND[path.getAttribute("path") ?? ""] ?? "c"}${focus ? round(number(focus, "l") / 1000) : 50},${focus ? round(number(focus, "t") / 1000) : 50}`
    : `${round(number(linear, "ang") / 60000)}`;
  return `${evenly(stops, reader).map(colorText).join(",")}@${spec}`;
}

function evenly(stops: readonly Readonly<{ at: number; tone: Tone }>[], reader: Reader): Tone[] {
  const last = stops.length - 1;
  if (stops.every((stop, index) => Math.abs(stop.at - index / last) < 0.005))
    return stops.map(stop => stop.tone);
  const steps = Math.min(
    RESAMPLE_LIMIT,
    1000 / stops.reduce((divisor, stop) => gcd(divisor, Math.round(stop.at * 1000)), 1000),
  );
  return Array.from({ length: steps + 1 }, (_, index) => {
    const at = index / steps;
    const after = stops.findIndex(stop => stop.at >= at - 1e-9);
    if (after <= 0) return stops[after < 0 ? last : 0]!.tone;
    const [a, b] = [stops[after - 1]!, stops[after]!];
    if (Math.abs(b.at - at) < 1e-9) return b.tone;
    const t = (at - a.at) / (b.at - a.at);
    const [from, to] = [resolved(a.tone, reader), resolved(b.tone, reader)];
    const mix = (start: number, end: number) => start + (end - start) * t;
    return {
      name: null,
      rgb: [mix(from[0], to[0]), mix(from[1], to[1]), mix(from[2], to[2])],
      alpha: mix(a.tone.alpha, b.tone.alpha),
    };
  });
}

function gcd(a: number, b: number): number {
  return b ? gcd(b, a % b) : a;
}

function resolved(tone: Tone, reader: Reader): Rgb {
  return tone.name ? rgbOf(reader.theme.colors[tone.name] ?? hex(tone.rgb)) : tone.rgb;
}

function rgbOf(text: string): Rgb {
  const channel = (at: number) => parseInt(text.slice(at, at + 2), 16) / 255;
  return [channel(0), channel(2), channel(4)];
}

function eachChannel([r, g, b]: Rgb, change: (channel: number) => number): Rgb {
  return [change(r), change(g), change(b)];
}

function hex(rgb: Rgb): string {
  return rgb
    .map(channel =>
      Math.round(clamp(channel) * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")
    .toUpperCase();
}

function colorText(tone: Tone): string {
  const alpha = Math.round(clamp(tone.alpha) * 255);
  return `#${alpha < 255 ? alpha.toString(16).padStart(2, "0").toUpperCase() : ""}${tone.name ?? hex(tone.rgb)}`;
}

const BASES: Readonly<
  Record<
    string,
    (element: Element, reader: Reader, placeholder: Tone | null | undefined) => Tone | null
  >
> = {
  srgbClr: element => plain(element.getAttribute("val") ?? "000000"),
  sysClr: element =>
    plain(
      element.getAttribute("lastClr") ??
        (element.getAttribute("val") === "window" ? "FFFFFF" : "000000"),
    ),
  prstClr: element => {
    const value = Bun.color(
      (element.getAttribute("val") ?? "")
        .replace(/^(dk|lt|med)(?=[A-Z])/, short => PRESET_SHADES[short]!)
        .toLowerCase(),
      "HEX",
    );
    return value ? plain(value.slice(1)) : null;
  },
  scrgbClr: element => ({
    name: null,
    rgb: eachChannel([number(element, "r"), number(element, "g"), number(element, "b")], channel =>
      fromLinear(channel / 100000),
    ),
    alpha: 1,
  }),
  hslClr: element => ({
    name: null,
    rgb: fromHsl([
      number(element, "hue") / 60000 / 360,
      number(element, "sat") / 100000,
      number(element, "lum") / 100000,
    ]),
    alpha: 1,
  }),
  schemeClr: (element, reader, placeholder) =>
    scheme(element.getAttribute("val") ?? "", reader, placeholder),
};

function plain(text: string): Tone {
  return { name: null, rgb: rgbOf(/^[0-9A-Fa-f]{6}$/.test(text) ? text : "000000"), alpha: 1 };
}

function scheme(value: string, reader: Reader, placeholder: Tone | null | undefined): Tone | null {
  if (value === "phClr") return placeholder ?? null;
  const named = (SCHEME_COLORS as readonly string[]).includes(value)
    ? (value as SchemeColor)
    : (["bg1", "tx1", "bg2", "tx2"] as const).find(name => slotOf(reader.clrMap, name) === value);
  if (named && !reader.local && !reader.unnamed.includes(named))
    return { name: named, rgb: rgbOf(reader.theme.colors[named] ?? "000000"), alpha: 1 };
  const slot =
    reader.slots && find(reader.slots, `a:${named ? slotOf(reader.clrMap, named) : value}` as Tag);
  const tone = slot && toneIn(slot, reader, undefined);
  return tone ? { ...tone, name: null } : null;
}

export function toneIn(
  parent: Element,
  reader: Reader,
  placeholder: Tone | null | undefined,
): Tone | null {
  const color = elements(parent).find(child => BASES[child.localName ?? ""]);
  if (!color) return null;
  const base = BASES[color.localName ?? ""]!(color, reader, placeholder);
  return base && elements(color).reduce((tone, change) => transform(tone, change, reader), base);
}

type Hsl = readonly [h: number, s: number, l: number];

const TRANSFORMS: Readonly<Record<ColorChange, (tone: Tone, value: number) => Tone>> = {
  alpha: (tone, value) => ({ ...tone, alpha: clamp(value) }),
  alphaMod: (tone, value) => ({ ...tone, alpha: clamp(tone.alpha * value) }),
  alphaOff: (tone, value) => ({ ...tone, alpha: clamp(tone.alpha + value) }),
  lumMod: (tone, value) => hsl(tone, ([h, s, l]) => [h, s, l * value]),
  lumOff: (tone, value) => hsl(tone, ([h, s, l]) => [h, s, l + value]),
  satMod: (tone, value) => hsl(tone, ([h, s, l]) => [h, s * value, l]),
  satOff: (tone, value) => hsl(tone, ([h, s, l]) => [h, s + value, l]),
  hueMod: (tone, value) => hsl(tone, ([h, s, l]) => [h * value, s, l]),
  hueOff: (tone, value) => hsl(tone, ([h, s, l]) => [h + (value * 100000) / 60000 / 360, s, l]),
  shade: (tone, value) => ({
    name: null,
    alpha: tone.alpha,
    rgb: eachChannel(tone.rgb, channel => fromLinear(toLinear(channel) * value)),
  }),
  tint: (tone, value) => ({
    name: null,
    alpha: tone.alpha,
    rgb: eachChannel(tone.rgb, channel => fromLinear(1 - (1 - toLinear(channel)) * value)),
  }),
  inv: tone => ({
    name: null,
    alpha: tone.alpha,
    rgb: eachChannel(tone.rgb, channel => 1 - channel),
  }),
  gray: tone => {
    const luma = 0.299 * tone.rgb[0] + 0.587 * tone.rgb[1] + 0.114 * tone.rgb[2];
    return { name: null, alpha: tone.alpha, rgb: [luma, luma, luma] };
  },
  comp: tone => hsl(tone, ([h, s, l]) => [h + 0.5, s, l]),
};

function transform(tone: Tone, change: Element, reader: Reader): Tone {
  const apply = TRANSFORMS[change.localName as ColorChange];
  if (!apply) return tone;
  const base =
    tone.name &&
    change.localName !== "alpha" &&
    change.localName !== "alphaMod" &&
    change.localName !== "alphaOff"
      ? { ...tone, rgb: resolved(tone, reader) }
      : tone;
  return apply(base, number(change, "val") / 100000);
}

function hsl(tone: Tone, change: (value: Hsl) => readonly [number, number, number]): Tone {
  const [h, s, l] = change(toHsl(tone.rgb));
  return { name: null, alpha: tone.alpha, rgb: fromHsl([((h % 1) + 1) % 1, clamp(s), clamp(l)]) };
}

function toHsl([r, g, b]: Rgb): Hsl {
  const [high, low] = [Math.max(r, g, b), Math.min(r, g, b)];
  const l = (high + low) / 2;
  if (high === low) return [0, 0, l];
  const d = high - low;
  const s = l > 0.5 ? d / (2 - high - low) : d / (high + low);
  const h =
    high === r ? (g - b) / d + (g < b ? 6 : 0) : high === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h / 6, s, l];
}

function fromHsl([h, s, l]: Hsl): Rgb {
  if (!s) return [l, l, l];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const channel = (t: number) => {
    const u = ((t % 1) + 1) % 1;
    return u < 1 / 6
      ? p + (q - p) * 6 * u
      : u < 1 / 2
        ? q
        : u < 2 / 3
          ? p + (q - p) * (2 / 3 - u) * 6
          : p;
  };
  return [channel(h + 1 / 3), channel(h), channel(h - 1 / 3)];
}

function toLinear(channel: number): number {
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
}

function fromLinear(channel: number): number {
  const value = clamp(channel);
  return value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055;
}
