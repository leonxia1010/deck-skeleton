import { roundedCorners, roundedRectSegments, type Segment } from "../../pptx/blocks/geometry.ts";
import { mod, str } from "../../python.ts";
import type { Block } from "../../pptx/schema.ts";
import { num } from "./paint.ts";

export type Insets = readonly [left: number, top: number, right: number, bottom: number];
export type Outline = Readonly<{ fill: string; stroke: string; insets: Insets }>;

type Point = readonly [number, number];

const NONE: Insets = [0, 0, 0, 0];
const ARC_DEFAULTS: Readonly<Record<string, readonly [number, number]>> = { arc: [270, 0], pie: [0, 270], barc: [180, 0] };

export function segmentsPath(segments: readonly Segment[]): string {
  return segments
    .map(([command, points]) => (command === "Z" ? "Z" : command + points.map(([x, y]) => `${num(x)},${num(y)}`).join(" ")))
    .join(" ");
}

function polygon(points: readonly Point[]): string {
  return `M${points.map(([x, y]) => `${num(x)},${num(y)}`).join(" L")} Z`;
}

function closed(d: string, insets: Insets = NONE): Outline {
  return { fill: d, stroke: d, insets };
}

function numberOf(block: Block, key: string): number | null {
  const value = block[key];
  return typeof value === "number" ? value : null;
}

function rectangle(w: number, h: number): string {
  return polygon([[0, 0], [w, 0], [w, h], [0, h]]);
}

function roundRect(w: number, h: number, radius: number): string {
  const r = Math.max(0, Math.min(radius, w / 2, h / 2));
  return `M${num(r)},0 H${num(w - r)} A${num(r)},${num(r)} 0 0 1 ${num(w)},${num(r)} V${num(h - r)} A${num(r)},${num(r)} 0 0 1 ${num(w - r)},${num(h)} H${num(r)} A${num(r)},${num(r)} 0 0 1 0,${num(h - r)} V${num(r)} A${num(r)},${num(r)} 0 0 1 ${num(r)},0 Z`;
}

function ellipse(w: number, h: number): string {
  const [rx, ry] = [w / 2, h / 2];
  return `M0,${num(ry)} A${num(rx)},${num(ry)} 0 1 1 ${num(w)},${num(ry)} A${num(rx)},${num(ry)} 0 1 1 0,${num(ry)} Z`;
}

function onEllipse(w: number, h: number, degrees: number, rx = w / 2, ry = h / 2): Point {
  const angle = (degrees * Math.PI) / 180;
  const t = Math.atan2(rx * Math.sin(angle), ry * Math.cos(angle));
  return [w / 2 + rx * Math.cos(t), h / 2 + ry * Math.sin(t)];
}

function arcTo(w: number, h: number, from: number, sweep: number, rx = w / 2, ry = h / 2): string {
  const [x, y] = onEllipse(w, h, from + sweep, rx, ry);
  const large = Math.abs(sweep) > 180 ? 1 : 0;
  return `A${num(rx)},${num(ry)} 0 ${large} ${sweep > 0 ? 1 : 0} ${num(x)},${num(y)}`;
}

function arcs(kind: string, block: Block, w: number, h: number): Outline {
  const start = numberOf(block, "start_angle");
  const sweepGiven = numberOf(block, "sweep_angle");
  const [from, to] = start !== null || sweepGiven !== null ? [mod(start ?? 270, 360), mod((start ?? 270) + (sweepGiven ?? 90), 360)] : ARC_DEFAULTS[kind]!;
  const sweep = mod(to - from, 360) || 360;
  const [sx, sy] = onEllipse(w, h, from);
  const head = `M${num(sx)},${num(sy)} ${arcTo(w, h, from, sweep)}`;
  if (kind === "arc") return { fill: `${head} L${num(w / 2)},${num(h / 2)} Z`, stroke: head, insets: NONE };
  if (kind === "pie") return closed(`${head} L${num(w / 2)},${num(h / 2)} Z`);
  const thickness = Math.max(0, Math.min(1, numberOf(block, "thickness") ?? 0.5)) * 0.5 * Math.min(w, h);
  const [irx, iry] = [Math.max(w / 2 - thickness, 0), Math.max(h / 2 - thickness, 0)];
  const [ex, ey] = onEllipse(w, h, from + sweep, irx, iry);
  return closed(`${head} L${num(ex)},${num(ey)} ${arcTo(w, h, from + sweep, -sweep, irx, iry)} Z`);
}

export const ARROW_DIRECTIONS = ["right", "left", "up", "down"];

function arrow(block: Block, w: number, h: number): Outline {
  const given = str(block.direction ?? "right");
  const direction = ARROW_DIRECTIONS.includes(given) ? given : "right";
  const horizontal = direction === "right" || direction === "left";
  const [length, across] = horizontal ? [w, h] : [h, w];
  const shorter = Math.min(w, h);
  const shaft = (numberOf(block, "shaft_width") ?? 0.5) * across;
  const head = Math.min(numberOf(block, "head_length") !== null ? numberOf(block, "head_length")! * length : 0.5 * shorter, length);
  const [top, bottom] = [(across - shaft) / 2, (across + shaft) / 2];
  const neck = length - head;
  const local: Point[] = [[0, top], [neck, top], [neck, 0], [length, across / 2], [neck, across], [neck, bottom], [0, bottom]];
  const place = ([a, b]: Point): Point =>
    direction === "right" ? [a, b] : direction === "left" ? [w - a, b] : direction === "down" ? [b, a] : [b, h - a];
  const into = head - (top * head) / (across / 2);
  const sides: Readonly<Record<string, Insets>> = { right: [0, top, into, h - bottom], left: [into, top, 0, h - bottom], up: [top, into, w - bottom, 0], down: [top, 0, w - bottom, into] };
  const insets = sides[direction]!;
  return closed(polygon(local.map(place)), insets);
}

function preset(name: string, w: number, h: number): Outline | null {
  const ss = Math.min(w, h);
  if (name === "rect" || name === "flowChartProcess") return closed(rectangle(w, h));
  if (name === "roundRect") return closed(roundRect(w, h, ss / 6), insetsAll(ss / 6 * 0.29289));
  if (name === "flowChartAlternateProcess") return closed(roundRect(w, h, ss / 6), insetsAll(ss / 6 * 0.29289));
  if (name === "ellipse" || name === "flowChartConnector") return ellipseOutline(w, h);
  if (name === "diamond" || name === "flowChartDecision") return closed(polygon([[w / 2, 0], [w, h / 2], [w / 2, h], [0, h / 2]]), [w / 4, h / 4, w / 4, h / 4]);
  if (name === "triangle") return closed(polygon([[w / 2, 0], [w, h], [0, h]]), [w / 4, h / 2, w / 4, 0]);
  if (name === "rtTriangle") return closed(polygon([[0, 0], [w, h], [0, h]]), [w / 12, (h * 7) / 12, (w * 7) / 12, h / 12]);
  if (name === "parallelogram" || name === "flowChartInputOutput") {
    const x = ss * 0.25;
    return closed(polygon([[x, 0], [w, 0], [w - x, h], [0, h]]), [x / 2, 0, x / 2, 0]);
  }
  if (name === "hexagon") {
    const x = ss * 0.25;
    return closed(polygon([[x, 0], [w - x, 0], [w, h / 2], [w - x, h], [x, h], [0, h / 2]]), [x / 2, 0, x / 2, 0]);
  }
  if (name === "octagon") {
    const x = ss * 0.29289;
    return closed(polygon([[x, 0], [w - x, 0], [w, x], [w, h - x], [w - x, h], [x, h], [0, h - x], [0, x]]), insetsAll(x / 2));
  }
  if (name === "pentagon") return closed(polygon([[w / 2, 0], [w, h * 0.382], [w * 0.809, h], [w * 0.191, h], [0, h * 0.382]]), [w * 0.191, h * 0.382, w * 0.191, 0]);
  if (name === "plus") {
    const x = ss * 0.25;
    return closed(polygon([[x, 0], [w - x, 0], [w - x, x], [w, x], [w, h - x], [w - x, h - x], [w - x, h], [x, h], [x, h - x], [0, h - x], [0, x], [x, x]]), [0, x, 0, x]);
  }
  if (name === "flowChartTerminator") return closed(roundRect(w, h, Math.min(w, h) / 2));
  if (name === "homePlate") return homePlate(w, h, ss * 0.5);
  if (name === "chevron") return chevron(w, h, ss * 0.5);
  if (name === "trapezoid") return trapezoid(w, h, ss * 0.25);
  return null;
}

function insetsAll(value: number): Insets {
  return [value, value, value, value];
}

function ellipseOutline(w: number, h: number): Outline {
  const [dx, dy] = [(w / 2) * (1 - Math.SQRT1_2), (h / 2) * (1 - Math.SQRT1_2)];
  return closed(ellipse(w, h), [dx, dy, dx, dy]);
}

function homePlate(w: number, h: number, tip: number): Outline {
  return closed(polygon([[0, 0], [w - tip, 0], [w, h / 2], [w - tip, h], [0, h]]), [0, 0, tip / 2, 0]);
}

function chevron(w: number, h: number, tip: number): Outline {
  return closed(polygon([[0, 0], [w - tip, 0], [w, h / 2], [w - tip, h], [0, h], [tip, h / 2]]), [tip, 0, tip, 0]);
}

function trapezoid(w: number, h: number, inset: number): Outline {
  return closed(polygon([[0, h], [inset, 0], [w - inset, 0], [w, h]]), [inset * (2 / 3), inset * (2 / 3) * (h / w), inset * (2 / 3), 0]);
}

export function presetName(block: Block): string {
  const text = str(block.preset ?? "");
  return text.startsWith("ppt.") ? text.slice(4) : text;
}

export function shapeOutline(kind: string, block: Block, w: number, h: number): Outline | null {
  const ss = Math.min(w, h);
  if (kind === "tbox") return closed(rectangle(w, h));
  if (kind === "rect") {
    const radius = numberOf(block, "corner_radius") ?? 0;
    if (radius <= 0) return closed(rectangle(w, h));
    const partial = roundedCorners(block);
    if (partial !== null) return closed(segmentsPath(roundedRectSegments(w, h, radius, partial)));
    const r = Math.min(radius, ss / 2);
    return closed(roundRect(w, h, r), insetsAll(r * 0.29289));
  }
  if (kind === "circle" || kind === "ellipse") return ellipseOutline(w, h);
  if (kind === "trapezoid") {
    const ratio = numberOf(block, "top_ratio");
    return trapezoid(w, h, ratio === null ? ss * 0.25 : ((1 - ratio) * w) / 2);
  }
  if (kind === "home_plate" || kind === "chevron") {
    const depth = numberOf(block, "tip_depth");
    const tip = depth === null ? ss * 0.5 : depth * w;
    return kind === "home_plate" ? homePlate(w, h, tip) : chevron(w, h, tip);
  }
  if (kind === "arrow") return arrow(block, w, h);
  if (kind === "arc" || kind === "pie" || kind === "barc") return arcs(kind, block, w, h);
  if (kind === "preset") return preset(presetName(block), w, h);
  return null;
}
