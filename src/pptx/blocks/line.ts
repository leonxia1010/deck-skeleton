import { type BBox, type Context, child, get, resolveBbox, warn } from "../context.ts";
import { emu, find } from "../oxml.ts";
import { addConnector, addRectangle } from "../presentation.ts";
import { repr, splitWhitespace, str, strip, toFloat, ValueError } from "../../python.ts";
import type { Block, Json } from "../schema.ts";
import { plainText } from "../text.ts";
import { customGeometry, parseSvgPath, type Point, type Segment } from "./geometry.ts";
import type { ShapeTree } from "./index.ts";
import {
  applyAppearance,
  applyRotation,
  applyText,
  applyTransform,
  finish,
  stripThemeStyle,
} from "./shapes.ts";

const DEFAULT_STROKE = "#000000";

function least(a: number, b: number): number {
  return b < a ? b : a;
}

export function renderLine(shapes: ShapeTree, block: Block, ctx: Context): void {
  const [start, end] = linePoints(block.line!);
  const bbox = resolveBbox(block);
  const [originX, originY] = bbox ? [bbox[0], bbox[1]] : [0, 0];
  const [beginX, beginY] = [originX + start[0], originY + start[1]];
  const [endX, endY] = [originX + end[0], originY + end[1]];
  const connector = addConnector(shapes.tree, emu(beginX), emu(beginY), emu(endX), emu(endY));
  stripThemeStyle(connector);
  const spPr = find(connector, "p:spPr")!;
  applyAppearance(spPr, block, stroked(ctx), false);
  applyRotation(spPr, block);
  const drawn: BBox = [
    least(beginX, endX),
    least(beginY, endY),
    Math.abs(endX - beginX),
    Math.abs(endY - beginY),
  ];
  finish(connector, block, "line", drawn, ctx);
}

export function renderLines(shapes: ShapeTree, block: Block, ctx: Context): void {
  const points = splitWhitespace(str(block.lines!)).map(point);
  if (points.length < 2) {
    warn(ctx, "lines needs at least two points; skipped");
    return;
  }
  const segments: Segment[] = [
    ["M", [points[0]!]],
    ...points.slice(1).map((item): Segment => ["L", [item]]),
  ];
  renderFreeform(shapes, block, "lines", segments, stroked(ctx), Object.hasOwn(block, "fill"));
}

export function renderPath(shapes: ShapeTree, block: Block, ctx: Context): void {
  const segments = parseSvgPath(str(block.path!));
  if (!segments.length) {
    warn(ctx, "path has no drawable commands; skipped");
    return;
  }
  renderFreeform(shapes, block, "path", segments, ctx, true);
}

function renderFreeform(
  shapes: ShapeTree,
  block: Block,
  kind: string,
  segments: readonly Segment[],
  ctx: Context,
  filled: boolean,
): void {
  const bbox = resolveBbox(block) ?? extent(segments);
  const [left, top, width, height] = bbox;
  const element = addRectangle(shapes.tree, [emu(left), emu(top), emu(width), emu(height)]);
  stripThemeStyle(element);
  const spPr = find(element, "p:spPr")!;
  spPr.replaceChild(
    customGeometry(spPr.ownerDocument!, segments, width, height, filled),
    find(spPr, "a:prstGeom")!,
  );
  applyAppearance(spPr, block, ctx);
  applyTransform(spPr, block);
  const content: Json = Object.hasOwn(block, "text") ? block.text! : "";
  applyText(find(element, "p:txBody")!, content, block, ctx);
  finish(element, block, kind, bbox, ctx, strip(plainText(content)) !== "");
}

function stroked(ctx: Context): Context {
  return get(ctx, "stroke") !== null ? ctx : child(ctx, { stroke: DEFAULT_STROKE });
}

function most(values: readonly number[]): number {
  return values.length ? values.reduce((a, b) => (b > a ? b : a)) : 0;
}

function extent(segments: readonly Segment[]): BBox {
  const points = segments.flatMap(([, group]) => group);
  return [0, 0, most(points.map(([x]) => x)), most(points.map(([, y]) => y))];
}

function point(text: string): Point {
  const parts = text.split(",");
  if (parts.length > 2) throw new ValueError("too many values to unpack (expected 2)");
  if (parts.length < 2)
    throw new ValueError(`not enough values to unpack (expected 2, got ${parts.length})`);
  return [toFloat(parts[0]!), toFloat(parts[1]!)];
}

function linePoints(value: Json): [Point, Point] {
  const text = str(value);
  const at = text.indexOf("->");
  if (at < 0) throw new ValueError(`invalid line ${repr(value)}; expected 'x1,y1->x2,y2'`);
  return [point(text.slice(0, at)), point(text.slice(at + 2))];
}
