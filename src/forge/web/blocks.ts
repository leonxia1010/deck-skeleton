import { readFileSync } from "node:fs";
import { readBuild, readEnter, readStep } from "../../pptx/animation.ts";
import { PRESETS } from "../../pptx/blocks/presets.ts";
import { parseSvgPath, type Point, type Segment } from "../../pptx/blocks/geometry.ts";
import { leadsOut, recolor, resolve } from "../../pptx/blocks/image.ts";
import { opacityOf } from "../../pptx/blocks/shapes.ts";
import { type Gradient, isGradient, type Paint, parseColor, rgbOf } from "../../pptx/color.ts";
import {
  type BBox,
  type Context,
  child,
  get,
  paint,
  resolveBbox,
  warn,
} from "../../pptx/context.ts";
import {
  decodeUtf8,
  KeyError,
  mod,
  OSError,
  PythonTypeError,
  repr,
  splitWhitespace,
  str,
  toFloat,
  truthy,
  ValueError,
} from "../../python.ts";
import {
  type Block,
  blockType,
  isObject,
  type Json,
  type JsonObject,
  SOURCE_KEY,
} from "../../pptx/schema.ts";
import { turnOf } from "../offpage.ts";
import {
  ARROW_DIRECTIONS,
  outlineSvg,
  presetName,
  segmentsPath,
  shapeOutline,
} from "./geometry.ts";
import { colorCss, escapeHtml, fileMark, gradientStops, num, px } from "./paint.ts";
import { renderChart } from "./chart.ts";
import { renderTable } from "./table.ts";
import { type Look, rectCss, textBoxHtml } from "./text.ts";

export type Web = Readonly<{
  look: Look;
  assetUrl: (path: string) => string;
  ids: { next: number };
  prefix: string;
  mirror: readonly [x: number, y: number];
  spare: Readonly<Record<string, string>>;
}>;
export type Part = Readonly<{ rect: BBox | null; inner: string; transform?: string }>;

const MIME: Readonly<Record<string, string>> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  bmp: "image/bmp",
  webp: "image/webp",
  svg: "image/svg+xml",
  tif: "image/tiff",
  tiff: "image/tiff",
};
const DASHES: Readonly<Record<string, readonly number[]>> = { dashed: [4, 3], dotted: [1, 1] };
const ENDS = new Set(["triangle", "arrow", "stealth", "diamond", "oval"]);
const SEEN = 1;
const DEFAULT_LINE_WIDTH = 0.75;
const MARKER = 3;
const MARKER_FLOOR = 2;
const TUCK: Readonly<Record<string, number>> = { triangle: 0.3, stealth: 0.3, arrow: 0.3 };
const SHAPES = new Set([
  "tbox",
  "rect",
  "circle",
  "ellipse",
  "trapezoid",
  "chevron",
  "home_plate",
  "arrow",
  "arc",
  "barc",
  "pie",
  "preset",
]);

export function nextId(web: Web, kind: string): string {
  web.ids.next += 1;
  return `${web.prefix}${kind}${web.ids.next}`;
}

export function dataUri(path: string): string {
  const extension = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
  return `data:${MIME[extension] ?? "application/octet-stream"};base64,${Buffer.from(readFileSync(path)).toString("base64")}`;
}

export function renderBlocks(blocks: readonly Block[], ctx: Context, web: Web): string {
  return blocks
    .map((block, index) => {
      const source = block[SOURCE_KEY];
      return renderBlock(
        block,
        ctx,
        web,
        source !== undefined && truthy(source) ? str(source) : `${ctx.path}/${index}`,
      );
    })
    .join("");
}

function renderBlock(block: Block, ctx: Context, web: Web, path: string): string {
  const kind = blockType(block);
  const here = child(ctx, {}, path);
  const inner = child(ctx, block, path);
  try {
    const part = draw(kind, block, inner, web);
    return part === null ? "" : wrap(block, kind ?? "unknown", part);
  } catch (error) {
    if (
      !(
        error instanceof ValueError ||
        error instanceof PythonTypeError ||
        error instanceof KeyError ||
        error instanceof OSError
      )
    )
      throw error;
    warn(
      here,
      `${kind} could not be drawn on the web page (${error.name}: ${error.message}); a placeholder was drawn instead`,
    );
    const bbox = resolveBbox(block);
    return bbox === null ? "" : wrap(block, kind ?? "unknown", placeholder(bbox, str(kind)));
  }
}

function draw(kind: string | null, block: Block, ctx: Context, web: Web): Part | null {
  if (kind === "rect" && typeof block._web === "string") return webHost(block, stillMissing(block));
  if (kind !== null && SHAPES.has(kind)) return shape(kind, block, ctx, web);
  if (kind === "image") return webHost(block, image(block, ctx, web));
  if (kind === "line") return line(block, ctx, web);
  if (kind === "lines") return lines(block, ctx, web);
  if (kind === "path")
    return freeform(block, "path", parseSvgPath(str(block.path!)), ctx, web, true);
  if (kind === "group") return group(block, ctx, web);
  if (kind === "table") return renderTable(block, ctx, web);
  if (kind === "chart") return renderChart(block, ctx, web);
  if (kind === "keep") return keep(block);
  const bbox = resolveBbox(block);
  const keys = Object.keys(block)
    .filter(key => key !== SOURCE_KEY)
    .sort();
  const reason = kind
    ? `block type ${repr(kind)} is not supported yet`
    : `no known block type among ${repr(keys)}`;
  if (bbox === null) {
    warn(ctx, `${reason}; skipped`);
    return null;
  }
  warn(ctx, `${reason}; a placeholder was drawn instead`);
  return placeholder(bbox, kind ?? "?");
}

function stillMissing(block: Block): Part | null {
  const bbox = resolveBbox(block);
  return bbox === null ? null : placeholder(bbox, str(block.rect!));
}

function webHost(block: Block, still: Part | null): Part | null {
  if (still === null || typeof block._web !== "string") return still;
  return {
    ...still,
    inner: `<div class="fz-web" ${fileMark("web", block._web)} style="position:absolute;inset:0">${still.inner}</div>`,
  };
}

function wrap(block: Block, kind: string, part: Part): string {
  const id = block.id;
  const attributes = [
    `class="b"`,
    `data-kind="${typeof block._web === "string" ? "html" : escapeHtml(kind)}"`,
  ];
  if (typeof id === "string" && id) attributes.push(`data-id="${escapeHtml(id)}"`);
  if (block._off === true) attributes.push(`data-off=""`);
  if (block._master === true) attributes.push("data-master");
  if (typeof block._layout === "string")
    attributes.push(`data-layout="${escapeHtml(block._layout)}"`);
  const step = readStep(block.step),
    enter = readEnter(block.enter);
  if (step !== null) {
    attributes.push(`data-step="${step}"`, `data-enter="${enter?.kind ?? "fade"}"`);
    if (enter?.from) attributes.push(`data-from="${enter.from}"`);
    if (readBuild(block)) attributes.push(`data-build="paragraph"`);
  }
  const audience = block.for;
  if (Array.isArray(audience) && audience.length)
    attributes.push(`data-for="${escapeHtml(audience.join(" "))}"`);
  const css = [part.rect === null ? "left:0;top:0" : rectCss(part.rect)];
  const rotation = turnOf(block);
  const turns: string[] = [];
  if (part.rect !== null && rotation) turns.push(`rotate(${num(mod(rotation, 360))}deg)`);
  if (part.transform) turns.push(part.transform);
  if (turns.length) css.push(`transform:${turns.join(" ")}`);
  return `<div ${attributes.join(" ")} style="${css.join(";")}">${part.inner}</div>`;
}

export const PLACEHOLDER_LABEL = /<div class="ph"[^>]*>[^<]*<\/div>/g;

function keep(block: Block): Part | null {
  const bbox = resolveBbox(block);
  return bbox === null
    ? null
    : placeholder(
        bbox,
        typeof block.name === "string" && block.name ? block.name : `原件 ${str(block.keep!)}`,
      );
}

export function placeholder(bbox: BBox, label: string): Part {
  const css =
    "position:absolute;inset:0;background:#F2F2F2;border:1.5px dashed #999999;display:flex;align-items:center;justify-content:center;text-align:center;padding:4px;font:20px Arial;color:#666666;overflow:hidden";
  return { rect: bbox, inner: `<div class="ph" style="${css}">${escapeHtml(label)}</div>` };
}

function local(bbox: BBox): BBox {
  return [0, 0, bbox[2], bbox[3]];
}

function flipCss(block: Block): string {
  return block.flip === "h"
    ? "transform:scaleX(-1);"
    : block.flip === "v"
      ? "transform:scaleY(-1);"
      : "";
}

function textTurn(block: Block, web: Web): string {
  const upright = web.mirror[1] * (block.flip === "v" ? -1 : 1);
  const [x, y] = [web.mirror[0] * upright, web.mirror[1] * upright];
  return x === 1 && y === 1 ? "" : `scale(${x},${y})`;
}

function shadowCss(block: Block): string {
  const shadow = block.shadow;
  if (!isObject(shadow)) return "";
  const at = (key: string, fallback: number) =>
    Object.hasOwn(shadow, key) ? toFloat(shadow[key]!) : fallback;
  const mirrored = block.flip === "h" || block.flip === "v";
  const [blur, distance] = [at("blur", 4), at("dist", 3)];
  const angle = ((at("angle", 90) + turnOf(block) * (mirrored ? 1 : -1)) * Math.PI) / 180;
  const color = parseColor(str(Object.hasOwn(shadow, "color") ? shadow.color! : "#40000000"));
  if (color === null) return "";
  return `filter:drop-shadow(${px(distance * Math.cos(angle))} ${px(distance * Math.sin(angle))} ${px(blur / 2)} ${colorCss(color)});`;
}

function gradientDef(
  gradient: Gradient,
  width: number,
  height: number,
  ctx: Context,
  web: Web,
  opacity: number,
): readonly [string, string] {
  const id = nextId(web, "g");
  const stops = gradientStops(gradient, ctx.env.scheme, opacity)
    .map(
      ([offset, color, alpha]) =>
        `<stop offset="${num(offset)}" stop-color="${color}"${alpha < 1 ? ` stop-opacity="${num(alpha)}"` : ""}/>`,
    )
    .join("");
  if (gradient.kind === "linear") {
    const angle = (gradient.angle * Math.PI) / 180;
    const [dx, dy] = [Math.cos(angle), Math.sin(angle)];
    const half = (Math.abs(width * dx) + Math.abs(height * dy)) / 2;
    const [cx, cy] = [width / 2, height / 2];
    return [
      `url(#${id})`,
      `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${num(cx - dx * half)}" y1="${num(cy - dy * half)}" x2="${num(cx + dx * half)}" y2="${num(cy + dy * half)}">${stops}</linearGradient>`,
    ];
  }
  const [cx, cy] = [(gradient.center[0] / 100) * width, (gradient.center[1] / 100) * height];
  const radius = Math.max(
    Math.hypot(cx, cy),
    Math.hypot(width - cx, cy),
    Math.hypot(cx, height - cy),
    Math.hypot(width - cx, height - cy),
  );
  return [
    `url(#${id})`,
    `<radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="${num(cx)}" cy="${num(cy)}" r="${num(radius)}">${stops}</radialGradient>`,
  ];
}

function paintAttribute(
  given: Paint | null,
  width: number,
  height: number,
  ctx: Context,
  web: Web,
  opacity: number,
  defs: string[],
): string {
  if (given === null) return "none";
  if (!isGradient(given)) return colorCss(given, opacity);
  const [reference, def] = gradientDef(given, width, height, ctx, web, opacity);
  defs.push(def);
  return reference;
}

function strokeAttributes(
  ctx: Context,
  width: number,
  height: number,
  web: Web,
  opacity: number,
  defs: string[],
): string {
  const stroke = paint(ctx, "stroke");
  if (stroke === null) return ` stroke="none"`;
  const lineWidth = widthOf(ctx);
  const dash = DASHES[str(get(ctx, "dash") ?? "")];
  const dashText = dash
    ? ` stroke-dasharray="${dash.map(step => num(step * lineWidth)).join(" ")}"`
    : "";
  return ` stroke="${escapeHtml(paintAttribute(stroke, width, height, ctx, web, opacity, defs))}" stroke-width="${num(lineWidth)}"${dashText}`;
}

function svg(
  width: number,
  height: number,
  defs: readonly string[],
  body: string,
  extra = "",
): string {
  const defsText = defs.length ? `<defs>${defs.join("")}</defs>` : "";
  const [w, h] = [Math.max(width, SEEN), Math.max(height, SEEN)];
  return `<svg class="g" style="${extra}width:${px(w)};height:${px(h)}" viewBox="0 0 ${num(w)} ${num(h)}" preserveAspectRatio="none">${defsText}${body}</svg>`;
}

function shape(kind: string, block: Block, ctx: Context, web: Web): Part | null {
  const bbox = resolveBbox(block);
  if (bbox === null) {
    warn(ctx, `${kind} has no usable bbox; skipped`);
    return null;
  }
  const [, , width, height] = bbox;
  if (kind === "preset" && !PRESETS.has(presetName(block)))
    warn(ctx, `unknown preset shape ${repr(block.preset ?? null)}; drawn as a rectangle`);
  if (kind === "arrow" && !ARROW_DIRECTIONS.includes(str(block.direction ?? "right")))
    warn(ctx, `unknown arrow direction ${repr(block.direction!)}; drawn pointing right`);
  const outline = (
    kind === "preset" && !PRESETS.has(presetName(block))
      ? shapeOutline("rect", {}, width, height)
      : shapeOutline(kind, block, width, height)
  )!;
  const opacity = opacityOf(block);
  const defs: string[] = [];
  const fill = paintAttribute(paint(ctx, "fill"), width, height, ctx, web, opacity, defs);
  const stroke = strokeAttributes(ctx, width, height, web, opacity, defs);
  const drawn = fill !== "none" || !stroke.includes(`stroke="none"`);
  const body = drawn ? outlineSvg(outline, escapeHtml(fill), stroke, opacity) : "";
  const geometry = body ? svg(width, height, defs, body, flipCss(block) + shadowCss(block)) : "";
  const content = kind === "preset" ? (block.text ?? null) : block[kind]!;
  const [l, t, r, b] = flipped(outline.insets, block);
  const text = textBoxHtml(
    [l, t, width - l - r, height - t - b],
    content,
    block,
    outline.wrap === false ? child(ctx, { word_wrap: false }) : ctx,
    web.look,
    textTurn(block, web),
  );
  return { rect: bbox, inner: geometry + text };
}

function flipped(
  [l, t, r, b]: readonly [number, number, number, number],
  block: Block,
): readonly [number, number, number, number] {
  if (block.flip === "h") return [r, t, l, b];
  if (block.flip === "v") return [l, b, r, t];
  return [l, t, r, b];
}

export function warnTiff(ctx: Context, path: string, named: string): void {
  if (/\.tiff?$/i.test(path))
    warn(ctx, `${named} is a TIFF, which browsers cannot draw; save it as PNG or JPEG`);
}

function image(block: Block, ctx: Context, web: Web): Part | null {
  const bbox = resolveBbox(block);
  if (bbox === null) {
    warn(ctx, "image has no usable bbox; skipped");
    return null;
  }
  const source = block.image!;
  const path = typeof source === "string" && source ? resolve(source, ctx) : null;
  const label = truthy(block.desc ?? null)
    ? str(block.desc!)
    : str(source).slice(str(source).lastIndexOf("/") + 1);
  const drawing =
    path === null
      ? web.spare[str(source)]
      : path.toLowerCase().endsWith(".svg")
        ? decodeUtf8(readFileSync(path))
        : undefined;
  if (path === null && drawing === undefined) {
    warn(
      ctx,
      `image not found: ${repr(source)}${leadsOut(source, ctx)}; a placeholder was drawn instead`,
    );
    return placeholder(bbox, label);
  }
  let src: string;
  if (drawing !== undefined) {
    const solid = (key: "stroke" | "fill") => {
      const given = paint(ctx, key);
      return given !== null && !isGradient(given) ? `#${rgbOf(given, ctx.env.scheme)}` : null;
    };
    const markup = recolor(drawing.replace(/\r\n?/g, "\n"), solid("stroke"), solid("fill"));
    src = `data:image/svg+xml;base64,${Buffer.from(markup).toString("base64")}`;
  } else {
    warnTiff(ctx, path!, `image ${repr(source)}`);
    src = web.assetUrl(path!);
  }
  const clip: JsonObject = isObject(block.clip) ? block.clip : {};
  const frame = resolveBbox(clip) ?? bbox;
  const [width, height] = [frame[2], frame[3]];
  let shapeCss = "";
  if (Object.hasOwn(clip, "circle") || Object.hasOwn(clip, "ellipse"))
    shapeCss = "border-radius:50%;";
  else if (Object.hasOwn(clip, "path"))
    shapeCss = `clip-path:path('${scaledPath(parseSvgPath(str(clip.path!)))}');`;
  else if (Object.hasOwn(clip, "rect")) {
    const radius = clip.corner_radius;
    if ((typeof radius === "number" || typeof radius === "boolean") && Number(radius) > 0)
      shapeCss = `clip-path:path('${scaledPath(roundedClip(clip, width, height, Number(radius)))}');`;
  }
  const opacity = opacityOf(block);
  const offset = [bbox[0] - frame[0], bbox[1] - frame[1]] as const;
  const img = `<img alt="" src="${escapeHtml(src)}" style="position:absolute;left:${px(offset[0])};top:${px(offset[1])};width:${px(bbox[2])};height:${px(bbox[3])};max-width:none;${flipCss(block)}">`;
  const style = `position:absolute;inset:0;overflow:hidden;${shapeCss}${opacity < 1 ? `opacity:${num(opacity)};` : ""}`;
  return { rect: frame, inner: `<div style="${style}">${img}</div>` };
}

function roundedClip(clip: JsonObject, width: number, height: number, radius: number): Segment[] {
  const outline = shapeOutline(
    "rect",
    {
      rect: "",
      corner_radius: radius,
      ...(Array.isArray(clip.rcorners) ? { rcorners: clip.rcorners } : {}),
    },
    width,
    height,
  )!;
  return parseSvgPath(outline.layers[0]!.d);
}

function scaledPath(segments: readonly Segment[]): string {
  const scaled = segments.map(([command, points]): Segment => [
    command,
    points.map(([x, y]) => [x * 2, y * 2] as const),
  ]);
  return segmentsPath(scaled);
}

function markerSize(width: number): number {
  return MARKER * Math.max(width, MARKER_FLOOR);
}

function marker(end: string, id: string, color: string, width: number, back: number): string {
  const size = markerSize(width);
  const shapes: Readonly<Record<string, string>> = {
    triangle: `<path d="M0,0 L10,5 L0,10 z" fill="${color}"/>`,
    stealth: `<path d="M0,0 L10,5 L0,10 L3,5 z" fill="${color}"/>`,
    arrow: `<path d="M-2.3,-0.6 L6.9,5 L-2.3,10.6" fill="none" stroke="${color}" stroke-width="${num((width * 10) / size)}" stroke-linecap="round" stroke-linejoin="miter"/>`,
    diamond: `<path d="M0,5 L5,0 L10,5 L5,10 z" fill="${color}"/>`,
    oval: `<circle cx="5" cy="5" r="5" fill="${color}"/>`,
  };
  const reference = end === "diamond" || end === "oval" ? 5 : 10 - (back * 10) / size;
  return `<marker id="${id}" viewBox="0 0 10 10" refX="${num(reference)}" refY="5" markerWidth="${num(size)}" markerHeight="${num(size)}" orient="auto-start-reverse" markerUnits="userSpaceOnUse" overflow="visible">${shapes[end]!}</marker>`;
}

function tuck(end: string, width: number, length: number): number {
  return Math.min((TUCK[end] ?? 0) * markerSize(width), length / 2);
}

function stroked(ctx: Context): Context {
  return get(ctx, "stroke") !== null ? ctx : child(ctx, { stroke: "#000000" });
}

function widthOf(ctx: Context): number {
  const given = get(ctx, "line_width");
  return given === null ? DEFAULT_LINE_WIDTH : toFloat(given);
}

const lineEnds = (block: Block): readonly Json[] =>
  Array.isArray(block.line_ends) ? block.line_ends : [];

const capOf = (block: Block): string =>
  lineEnds(block).includes("round") ? ` stroke-linecap="round"` : "";

function headsOf(block: Block): readonly [start: string | null, end: string | null] {
  const [start, end] = [0, 1].map(index => {
    const kind = str(lineEnds(block)[index] ?? "none");
    return ENDS.has(kind) ? kind : null;
  });
  return [start!, end!];
}

function markers(
  heads: readonly (string | null)[],
  backs: readonly number[],
  ctx: Context,
  opacity: number,
  web: Web,
  defs: string[],
): string {
  const stroke = paint(ctx, "stroke");
  const color =
    stroke === null
      ? "none"
      : colorCss(isGradient(stroke) ? stroke.stops.at(-1)! : stroke, opacity);
  return ["start", "end"]
    .map((side, index) => {
      const kind = heads[index] ?? null;
      if (kind === null) return "";
      const id = nextId(web, "m");
      defs.push(marker(kind, id, color, widthOf(ctx), backs[index]!));
      return ` marker-${side}="url(#${id})"`;
    })
    .join("");
}

function line(block: Block, ctx: Context, web: Web): Part {
  const text = str(block.line!);
  const at = text.indexOf("->");
  if (at < 0) throw new ValueError(`invalid line ${repr(block.line!)}; expected 'x1,y1->x2,y2'`);
  const [start, end] = [text.slice(0, at), text.slice(at + 2)].map(point);
  const bbox = resolveBbox(block);
  const [originX, originY] = bbox ? [bbox[0], bbox[1]] : [0, 0];
  const [x1, y1, x2, y2] = [
    originX + start![0],
    originY + start![1],
    originX + end![0],
    originY + end![1],
  ];
  const rect: BBox = [Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1)];
  const lineCtx = stroked(ctx);
  const width = widthOf(lineCtx);
  const pad = 10 + markerSize(width);
  const defs: string[] = [];
  const opacity = opacityOf(block);
  const strokeText = strokeAttributes(lineCtx, rect[2], rect[3], web, opacity, defs);
  const length = Math.hypot(x2 - x1, y2 - y1);
  const heads = headsOf(block);
  const backs = heads.map(kind => (kind === null ? 0 : tuck(kind, width, length)));
  const markerText = markers(heads, backs, lineCtx, opacity, web, defs);
  const [l, t] = [rect[0] - pad, rect[1] - pad];
  const [ux, uy] = length ? [(x2 - x1) / length, (y2 - y1) / length] : [0, 0];
  const [a, b] = [
    [x1 + ux * backs[0]!, y1 + uy * backs[0]!],
    [x2 - ux * backs[1]!, y2 - uy * backs[1]!],
  ] as const;
  const body = `<line x1="${num(a[0] - l)}" y1="${num(a[1] - t)}" x2="${num(b[0] - l)}" y2="${num(b[1] - t)}"${strokeText}${capOf(block)}${markerText}/>`;
  const box = `<svg class="g" style="${shadowCss(block)}left:${px(-pad)};top:${px(-pad)};width:${px(rect[2] + 2 * pad)};height:${px(rect[3] + 2 * pad)}" viewBox="0 0 ${num(rect[2] + 2 * pad)} ${num(rect[3] + 2 * pad)}">${defs.length ? `<defs>${defs.join("")}</defs>` : ""}${body}</svg>`;
  return { rect, inner: box };
}

function point(text: string): readonly [number, number] {
  const parts = text.split(",");
  if (parts.length !== 2) throw new ValueError(`invalid point ${repr(text)}`);
  return [toFloat(parts[0]!), toFloat(parts[1]!)];
}

function lines(block: Block, ctx: Context, web: Web): Part | null {
  const points = splitWhitespace(str(block.lines!)).map(point);
  if (points.length < 2) {
    warn(ctx, "lines needs at least two points; skipped");
    return null;
  }
  const segments: Segment[] = [
    ["M", [points[0]!]],
    ...points.slice(1).map((item): Segment => ["L", [item]]),
  ];
  return freeform(block, "lines", segments, stroked(ctx), web, Object.hasOwn(block, "fill"));
}

const samePoint = (a: Point, b: Point): boolean => a[0] === b[0] && a[1] === b[1];

function withoutStandstills(segments: readonly Segment[]): Segment[] {
  let at: Point | undefined;
  return segments.filter(([command, points]) => {
    const from = at;
    at = points.at(-1);
    return command === "M" || !from || !at || !points.every(item => samePoint(item, from));
  });
}

function openEnds(segments: readonly Segment[]): readonly [start: boolean, end: boolean] {
  const stop = segments.findIndex(([command], index) => index > 0 && "MZ".includes(command));
  return [segments[stop]?.[0] !== "Z", segments.at(-1)![0] !== "Z"];
}

function pullIn(points: readonly Point[], kind: string | null, width: number) {
  const tip = points[0]!;
  const count = points.findIndex(item => !samePoint(item, tip));
  if (kind === null || count < 0) return { back: 0, count: 0, by: [0, 0] as const };
  const [dx, dy] = [points[count]![0] - tip[0], points[count]![1] - tip[1]];
  const length = Math.hypot(dx, dy);
  const back = tuck(kind, width, length);
  return { back, count, by: [(dx / length) * back, (dy / length) * back] as const };
}

function headed(given: readonly Segment[], block: Block, ctx: Context) {
  const wanted = headsOf(block);
  if (paint(ctx, "stroke") === null || wanted.every(kind => kind === null))
    return { segments: given, heads: [], backs: [] };
  const open = openEnds(given);
  const heads = wanted.map((kind, index) => (open[index] ? kind : null));
  const segments = withoutStandstills(given);
  const points = segments.flatMap(([, group]) => group);
  const width = widthOf(ctx);
  const start = pullIn(points, heads[0]!, width);
  const end = pullIn(points.toReversed(), heads[1]!, width);
  const moved = points.map(([x, y], index): Point => {
    const near = index < start.count ? start : index >= points.length - end.count ? end : null;
    return near ? [x + near.by[0], y + near.by[1]] : [x, y];
  });
  return {
    segments: segments.map(([command, group]): Segment => [command, moved.splice(0, group.length)]),
    heads,
    backs: [start.back, end.back],
  };
}

function freeform(
  block: Block,
  kind: string,
  segments: readonly Segment[],
  ctx: Context,
  web: Web,
  filled: boolean,
): Part | null {
  if (!segments.length) {
    warn(ctx, `${kind} has no drawable commands; skipped`);
    return null;
  }
  const points = segments.flatMap(([, group]) => group);
  const bbox =
    resolveBbox(block) ??
    ([
      0,
      0,
      Math.max(0, ...points.map(([x]) => x)),
      Math.max(0, ...points.map(([, y]) => y)),
    ] as const);
  const [, , width, height] = bbox;
  const opacity = opacityOf(block);
  const defs: string[] = [];
  const fill = filled
    ? paintAttribute(paint(ctx, "fill"), width, height, ctx, web, opacity, defs)
    : "none";
  const stroke = strokeAttributes(ctx, width, height, web, opacity, defs);
  const { segments: drawn, heads, backs } = headed(segments, block, ctx);
  const ends = capOf(block) + markers(heads, backs, ctx, opacity, web, defs);
  const body = `<path d="${segmentsPath(drawn)}" fill="${escapeHtml(fill)}"${stroke}${ends}/>`;
  const content: Json = Object.hasOwn(block, "text") ? block.text! : "";
  const text = textBoxHtml(local(bbox), content, block, ctx, web.look, textTurn(block, web));
  return {
    rect: bbox,
    inner: svg(width, height, defs, body, flipCss(block) + shadowCss(block)) + text,
  };
}

function group(block: Block, ctx: Context, web: Web): Part {
  const members = block.group!;
  if (!Array.isArray(members)) throw new PythonTypeError("group must be a list of blocks");
  const childCtx = { ...ctx, path: `${ctx.path}/group` };
  const bbox = truthy(block.local_coord ?? null) ? resolveBbox(block) : null;
  if (truthy(block.local_coord ?? null) && bbox === null)
    warn(ctx, "a local_coord group needs a bbox; its children were placed as if it had none");
  const [h, v] = bbox === null ? [false, false] : [block.flip === "h", block.flip === "v"];
  const mirror = [web.mirror[0] * (h ? -1 : 1), web.mirror[1] * (v ? -1 : 1)] as const;
  const inner = renderBlocks(members as readonly Block[], childCtx, { ...web, mirror });
  return {
    rect: bbox,
    inner,
    ...(h ? { transform: "scaleX(-1)" } : v ? { transform: "scaleY(-1)" } : {}),
  };
}
