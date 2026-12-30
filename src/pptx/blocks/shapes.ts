import type { Element } from "@xmldom/xmldom";
import { colorElement, fillElement, parseColor } from "../color.ts";
import {
  type BBox,
  type Context,
  child,
  get,
  margin,
  OOXML_DEFAULT_MARGIN,
  paint,
  record,
  resolveBbox,
  textDefaults,
  warn,
} from "../context.ts";
import {
  elements,
  emu,
  FILL_TAGS,
  find,
  insert,
  make,
  removeChildren,
  sub,
  type Tag,
} from "../oxml.ts";
import { addRectangle, addTextbox, setShapeName } from "../presentation.ts";
import { lookup, mod, repr, roundInt, str, strip, toFloat, truthy } from "../../python.ts";
import { type Block, isObject, type Json } from "../schema.ts";
import { configureBody, plainText, writeText } from "../text.ts";
import {
  cornerAdjustment,
  customGeometry,
  roundedCorners,
  roundedRectSegments,
} from "./geometry.ts";
import type { ShapeTree } from "./index.ts";
import { PRESETS } from "./presets.ts";

type Adjustments = readonly (readonly [string, number])[];

const GEOMETRY_TAGS: readonly Tag[] = ["a:prstGeom", "a:custGeom"];
const DASHES: Readonly<Record<string, string>> = { dashed: "dash", dotted: "sysDot" };
const LINE_ENDS: Readonly<Record<string, true>> = {
  triangle: true,
  stealth: true,
  diamond: true,
  oval: true,
  arrow: true,
};
const ARROWS: Readonly<Record<string, string>> = {
  right: "rightArrow",
  left: "leftArrow",
  up: "upArrow",
  down: "downArrow",
};
const PLACEHOLDER = {
  fill: "#F2F2F2",
  stroke: "#999999",
  line_width: 0.75,
  dash: "dashed",
  st: "Arial, 10pt, #666666",
} as const;
const PLACEHOLDER_TEXT = {
  alignment: "center",
  lineSpacing: null,
  spaceBefore: null,
  spaceAfter: null,
  charSpacing: null,
  pageNumber: 1,
  link: null,
} as const;
const UNSUPPORTED = ["reflection", "3d", "image_fill", "transform"];

export function renderShape(shapes: ShapeTree, block: Block, kind: string, ctx: Context): void {
  const bbox = resolveBbox(block);
  if (bbox === null) {
    warn(ctx, `${kind} has no usable bbox; skipped`);
    return;
  }
  const [left, top, width, height] = bbox;
  const box = [emu(left), emu(top), emu(width), emu(height)] as const;
  const element = kind === "tbox" ? addTextbox(shapes.tree, box) : addRectangle(shapes.tree, box);
  stripThemeStyle(element);
  const spPr = find(element, "p:spPr")!;
  const radius = number(block, "corner_radius") || 0;
  const partial = kind === "rect" && radius > 0 ? roundedCorners(block) : null;
  if (partial !== null) {
    const outline = roundedRectSegments(width, height, radius, partial);
    spPr.replaceChild(
      customGeometry(spPr.ownerDocument!, outline, width, height),
      find(spPr, "a:prstGeom")!,
    );
  } else {
    const [preset, adjustments] =
      kind === "tbox"
        ? (["rect", []] as const)
        : geometry(kind, block, width, height, message => warn(ctx, message));
    setPresetGeometry(spPr, preset, adjustments);
  }
  applyAppearance(spPr, block, ctx);
  applyTransform(spPr, block);
  const content = kind === "preset" ? (block.text ?? null) : block[kind]!;
  applyText(find(element, "p:txBody")!, content, block, ctx);
  finish(element, block, kind, bbox, ctx, strip(plainText(content)) !== "");
}

export function drawPlaceholder(
  shapes: ShapeTree,
  block: Block,
  kind: string,
  bbox: BBox,
  label: string,
  ctx: Context,
): void {
  const [left, top, width, height] = bbox;
  const element = addRectangle(shapes.tree, [emu(left), emu(top), emu(width), emu(height)]);
  stripThemeStyle(element);
  const plain = child(ctx, PLACEHOLDER);
  applyAppearance(find(element, "p:spPr")!, {}, plain);
  const txBody = find(element, "p:txBody")!;
  configureBody(txBody, { margin: [2, 2, 2, 2], vAlignment: "center" });
  writeText(txBody, label, { ...PLACEHOLDER_TEXT, style: plain.style });
  finish(element, block, kind, bbox, ctx);
}

export function stripThemeStyle(element: Element): void {
  removeChildren(element, ["p:style"]);
}

export function setPresetGeometry(spPr: Element, preset: string, adjustments: Adjustments): void {
  let geometry = find(spPr, "a:prstGeom");
  if (!geometry) {
    geometry = make(spPr.ownerDocument!, "a:prstGeom");
    insert(spPr, geometrySlot(spPr), geometry);
  }
  removeChildren(geometry, ["a:avLst"]);
  geometry.setAttribute("prst", preset);
  const guides = sub(geometry, "a:avLst");
  for (const [name, value] of adjustments)
    sub(guides, "a:gd", { name, fmla: `val ${BigInt(value)}` });
}

export function applyAppearance(spPr: Element, block: Block, ctx: Context, fill = true): void {
  removeChildren(spPr, [...FILL_TAGS, "a:ln", "a:effectLst"]);
  const opacity = opacityOf(block);
  const slot = geometrySlot(spPr);
  const parts = [lineElement(spPr, block, ctx, opacity)];
  if (fill) parts.unshift(fillElement(spPr.ownerDocument!, paint(ctx, "fill"), opacity));
  const shadow = block.shadow;
  if (isObject(shadow)) parts.push(shadowElement(spPr, shadow));
  parts.forEach((part, index) => insert(spPr, slot + index, part));
}

function lineElement(near: Element, block: Block, ctx: Context, opacity: number): Element {
  const line = make(near.ownerDocument!, "a:ln");
  const stroke = paint(ctx, "stroke");
  if (stroke === null) {
    sub(line, "a:noFill");
    return line;
  }
  const width = get(ctx, "line_width");
  if (width !== null) line.setAttribute("w", BigInt(emu(toFloat(width))).toString());
  const given = block.line_ends;
  const ends: readonly Json[] = Array.isArray(given) ? given : [];
  if (ends.includes("round")) line.setAttribute("cap", "rnd");
  line.appendChild(fillElement(near.ownerDocument!, stroke, opacity));
  const dash = get(ctx, "dash");
  const dashValue = lookup(DASHES, truthy(dash) ? dash : "");
  if (dashValue) sub(line, "a:prstDash", { val: dashValue });
  (["a:headEnd", "a:tailEnd"] as const).forEach((tag, index) => {
    if (index < ends.length && lookup(LINE_ENDS, ends[index]!))
      sub(line, tag, { type: ends[index] as string });
  });
  return line;
}

export function applyRotation(properties: Element, block: Block): void {
  const rotation = block.rot;
  if ((typeof rotation === "number" || typeof rotation === "boolean") && rotation)
    find(properties, "a:xfrm")?.setAttribute(
      "rot",
      BigInt(roundInt(mod(Number(rotation), 360) * 60000)).toString(),
    );
}

export function applyTransform(properties: Element, block: Block): void {
  applyRotation(properties, block);
  const flip = block.flip;
  if (flip === "h") find(properties, "a:xfrm")?.setAttribute("flipH", "1");
  else if (flip === "v") find(properties, "a:xfrm")?.setAttribute("flipV", "1");
}

export function applyText(txBody: Element, content: Json, block: Block, ctx: Context): void {
  configureBody(txBody, {
    margin: margin(ctx) ?? (block.text_dir ? OOXML_DEFAULT_MARGIN : null),
    vAlignment: get(ctx, "v_alignment"),
    wordWrap: get(ctx, "word_wrap"),
    autofit: get(ctx, "autofit"),
    columns: block.columns ?? null,
    columnGap: block.column_gap ?? null,
    textDir: block.text_dir ?? null,
  });
  writeText(txBody, content, textDefaults(ctx));
}

export function finish(
  shape: Element,
  block: Block,
  kind: string,
  bbox: BBox,
  ctx: Context,
  hasText = false,
): void {
  const id = typeof block.id === "string" && block.id ? block.id : null;
  if (id !== null) setShapeName(shape, id);
  record(ctx, bbox, hasText, id);
  const ignored = UNSUPPORTED.filter(key => Object.hasOwn(block, key));
  if (ignored.length) warn(ctx, `unsupported properties ignored on ${kind}: ${ignored.join(", ")}`);
}

export function opacityOf(block: Block): number {
  const value = block.opacity;
  if (typeof value !== "number" && typeof value !== "boolean") return 1;
  const raised = 0 > Number(value) ? 0 : Number(value);
  return 1 < raised ? 1 : raised;
}

function geometrySlot(spPr: Element): number {
  for (const tag of [...GEOMETRY_TAGS, "a:xfrm"] as const) {
    const found = find(spPr, tag);
    if (found) return elements(spPr).indexOf(found) + 1;
  }
  return 0;
}

function shadowValue(shadow: Readonly<Record<string, Json>>, key: string, fallback: Json): Json {
  return Object.hasOwn(shadow, key) ? shadow[key]! : fallback;
}

function shadowElement(near: Element, shadow: Readonly<Record<string, Json>>): Element {
  const effects = make(near.ownerDocument!, "a:effectLst");
  const outer = sub(effects, "a:outerShdw", {
    blurRad: emu(toFloat(shadowValue(shadow, "blur", 4))),
    dist: emu(toFloat(shadowValue(shadow, "dist", 3))),
    dir: roundInt(mod(toFloat(shadowValue(shadow, "angle", 90)), 360) * 60000),
    algn: "ctr",
    rotWithShape: "0",
  });
  const color = parseColor(str(shadowValue(shadow, "color", "#40000000")));
  if (color !== null) outer.appendChild(colorElement(near.ownerDocument!, color));
  return effects;
}

function number(block: Block, key: string): number | null {
  const value = block[key];
  return typeof value === "number" ? value : null;
}

export function geometry(
  kind: string,
  block: Block,
  width: number,
  height: number,
  say: (message: string) => void = () => {},
): readonly [string, Adjustments] {
  const shorter = (height < width ? height : width) || 1;
  if (kind === "rect") {
    const radius = number(block, "corner_radius");
    if (radius && radius > 0)
      return ["roundRect", [["adj", cornerAdjustment(radius, width, height)]]];
    return ["rect", []];
  }
  if (kind === "circle" || kind === "ellipse") return ["ellipse", []];
  if (kind === "trapezoid") {
    const topRatio = number(block, "top_ratio");
    if (topRatio === null) return ["trapezoid", []];
    return ["trapezoid", [["adj", roundInt((((1 - topRatio) * width) / (2 * shorter)) * 100000)]]];
  }
  if (kind === "chevron" || kind === "home_plate") {
    const preset = kind === "chevron" ? "chevron" : "homePlate";
    const depth = number(block, "tip_depth");
    return [
      preset,
      depth === null ? [] : [["adj", roundInt(((depth * width) / shorter) * 100000)]],
    ];
  }
  if (kind === "arrow") {
    const direction = Object.hasOwn(block, "direction") ? block.direction! : "right";
    let preset = lookup(ARROWS, direction) ?? "";
    if (!preset) {
      say(`unknown arrow direction ${repr(direction)}; drawn pointing right`);
      preset = "rightArrow";
    }
    const length = preset === "rightArrow" || preset === "leftArrow" ? width : height;
    const adjustments: [string, number][] = [];
    const shaft = number(block, "shaft_width");
    const head = number(block, "head_length");
    if (shaft !== null) adjustments.push(["adj1", roundInt(shaft * 100000)]);
    if (head !== null) adjustments.push(["adj2", roundInt(((head * length) / shorter) * 100000)]);
    return [preset, adjustments];
  }
  if (kind === "arc" || kind === "pie" || kind === "barc") {
    const angles: [string, number][] = [];
    const start = number(block, "start_angle");
    const sweep = number(block, "sweep_angle");
    if (start !== null || sweep !== null) {
      const from = start ?? 270;
      const end = from + (sweep ?? 90);
      angles.push(
        ["adj1", roundInt(mod(from, 360) * 60000)],
        ["adj2", roundInt(mod(end, 360) * 60000)],
      );
    }
    const thickness = number(block, "thickness");
    if (kind === "barc" && thickness !== null) {
      const raised = 0 > thickness ? 0 : thickness;
      angles.push(["adj3", roundInt((1 < raised ? 1 : raised) * 50000)]);
    }
    return [kind === "barc" ? "blockArc" : kind, angles];
  }
  const given = Object.hasOwn(block, "preset") ? block.preset! : "";
  const text = str(given);
  const name = text.startsWith("ppt.") ? text.slice(4) : text;
  if (!name || !PRESETS.has(name)) {
    say(`unknown preset shape ${repr(block.preset ?? null)}; drawn as a rectangle`);
    return ["rect", []];
  }
  return [name, []];
}
