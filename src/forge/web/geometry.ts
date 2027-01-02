import { roundedCorners, roundedRectSegments, type Segment } from "../../pptx/blocks/geometry.ts";
import { mod, str } from "../../python.ts";
import { geometry } from "../../pptx/blocks/shapes.ts";
import type { Block } from "../../pptx/schema.ts";
import { num } from "../../num.ts";
import { type Layer, presetDrawing } from "../../pptx/preset-geometry.ts";

export type Insets = readonly [left: number, top: number, right: number, bottom: number];
export type Outline = Readonly<{ layers: readonly Layer[]; insets: Insets; wrap?: false }>;

type Point = readonly [number, number];

const ARC_PIECES = 4;
const NONE: Insets = [0, 0, 0, 0];
const ARC_DEFAULTS: Readonly<Record<string, readonly [number, number]>> = {
  arc: [270, 0],
  pie: [0, 270],
  barc: [180, 0],
};

export function segmentsPath(segments: readonly Segment[]): string {
  return segments
    .map(([command, points]) =>
      command === "Z" ? "Z" : command + points.map(([x, y]) => `${num(x)},${num(y)}`).join(" "),
    )
    .join(" ");
}

function polygon(points: readonly Point[]): string {
  return `M${points.map(([x, y]) => `${num(x)},${num(y)}`).join(" L")} Z`;
}

function closed(d: string, insets: Insets = NONE): Outline {
  return { layers: [{ d, fill: "norm", stroke: true }], insets };
}

const SHADES: Readonly<Record<string, readonly [string, number]>> = {
  darken: ["#000000", 0.4],
  darkenLess: ["#000000", 0.2],
  lighten: ["#FFFFFF", 0.4],
  lightenLess: ["#FFFFFF", 0.2],
};

export function outlineSvg(
  outline: Outline,
  fill: string,
  stroke: string,
  opacity: number,
): string {
  const strokes = !stroke.includes(`stroke="none"`);
  const filled = fill !== "none";
  const [only, ...rest] = outline.layers;
  if (only && !rest.length && only.fill === "norm" && only.stroke)
    return `<path d="${only.d}" fill="${fill}"${stroke}/>`;
  const fills = outline.layers.map(({ d, fill: shade }) => {
    if (shade === null || !filled) return "";
    const tint = SHADES[shade];
    const base = `<path d="${d}" fill="${fill}" stroke="none"/>`;
    return tint
      ? `${base}<path d="${d}" fill="${tint[0]}" fill-opacity="${num(tint[1] * opacity)}" stroke="none"/>`
      : base;
  });
  const edges = outline.layers.map(({ d, stroke: edged }) =>
    edged && strokes ? `<path d="${d}" fill="none"${stroke}/>` : "",
  );
  return [...fills, ...edges].join("");
}

function numberOf(block: Block, key: string): number | null {
  const value = block[key];
  return typeof value === "number" ? value : null;
}

function rectangle(w: number, h: number): string {
  return polygon([
    [0, 0],
    [w, 0],
    [w, h],
    [0, h],
  ]);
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
  return Array.from({ length: ARC_PIECES }, (_, index) => {
    const [x, y] = onEllipse(w, h, from + (sweep * (index + 1)) / ARC_PIECES, rx, ry);
    return `A${num(rx)},${num(ry)} 0 0 ${sweep > 0 ? 1 : 0} ${num(x)},${num(y)}`;
  }).join(" ");
}

function presetRoom(kind: string, block: Block, w: number, h: number): Insets {
  const [name, adjustments] = geometry(kind, block, w, h);
  const adjust = adjustments.map(([guide, value]) => [guide, `${guide} val ${value}`]);
  return presetDrawing(name, w, h, Object.fromEntries(adjust))!.insets;
}

function arcs(kind: string, block: Block, w: number, h: number): Outline {
  const start = numberOf(block, "start_angle");
  const sweepGiven = numberOf(block, "sweep_angle");
  const [from, to] =
    start !== null || sweepGiven !== null
      ? [mod(start ?? 270, 360), mod((start ?? 270) + (sweepGiven ?? 90), 360)]
      : ARC_DEFAULTS[kind]!;
  const sweep = mod(to - from, 360) || 360;
  const [sx, sy] = onEllipse(w, h, from);
  const head = `M${num(sx)},${num(sy)} ${arcTo(w, h, from, sweep)}`;
  const insets = presetRoom(kind, block, w, h);
  if (kind === "arc")
    return {
      layers: [
        { d: `${head} L${num(w / 2)},${num(h / 2)} Z`, fill: "norm", stroke: false },
        { d: head, fill: null, stroke: true },
      ],
      insets,
    };
  if (kind === "pie") return closed(`${head} L${num(w / 2)},${num(h / 2)} Z`, insets);
  const thickness =
    Math.max(0, Math.min(1, numberOf(block, "thickness") ?? 0.5)) * 0.5 * Math.min(w, h);
  const [irx, iry] = [Math.max(w / 2 - thickness, 0), Math.max(h / 2 - thickness, 0)];
  const [ex, ey] = onEllipse(w, h, from + sweep, irx, iry);
  return closed(
    `${head} L${num(ex)},${num(ey)} ${arcTo(w, h, from + sweep, -sweep, irx, iry)} Z`,
    insets,
  );
}

export const ARROW_DIRECTIONS = ["right", "left", "up", "down"];

function arrow(block: Block, w: number, h: number): Outline {
  const given = str(block.direction ?? "right");
  const direction = ARROW_DIRECTIONS.includes(given) ? given : "right";
  const horizontal = direction === "right" || direction === "left";
  const [length, across] = horizontal ? [w, h] : [h, w];
  const shorter = Math.min(w, h);
  const shaft = (numberOf(block, "shaft_width") ?? 0.5) * across;
  const head = Math.min(
    numberOf(block, "head_length") !== null
      ? numberOf(block, "head_length")! * length
      : 0.5 * shorter,
    length,
  );
  const [top, bottom] = [(across - shaft) / 2, (across + shaft) / 2];
  const neck = length - head;
  const local: Point[] = [
    [0, top],
    [neck, top],
    [neck, 0],
    [length, across / 2],
    [neck, across],
    [neck, bottom],
    [0, bottom],
  ];
  const place = ([a, b]: Point): Point =>
    direction === "right"
      ? [a, b]
      : direction === "left"
        ? [w - a, b]
        : direction === "down"
          ? [b, a]
          : [b, h - a];
  const into = head - (top * head) / (across / 2);
  const sides: Readonly<Record<string, Insets>> = {
    right: [0, top, into, h - bottom],
    left: [into, top, 0, h - bottom],
    up: [top, into, w - bottom, 0],
    down: [top, 0, w - bottom, into],
  };
  const insets = sides[direction]!;
  return closed(polygon(local.map(place)), insets);
}

function insetsAll(value: number): Insets {
  return [value, value, value, value];
}

function ellipseOutline(w: number, h: number): Outline {
  const [dx, dy] = [(w / 2) * (1 - Math.SQRT1_2), (h / 2) * (1 - Math.SQRT1_2)];
  return closed(ellipse(w, h), [dx, dy, dx, dy]);
}

function homePlate(w: number, h: number, tip: number): Outline {
  return closed(
    polygon([
      [0, 0],
      [w - tip, 0],
      [w, h / 2],
      [w - tip, h],
      [0, h],
    ]),
    [0, 0, tip / 2, 0],
  );
}

function chevron(w: number, h: number, tip: number, insets: Insets): Outline {
  return closed(
    polygon([
      [0, 0],
      [w - tip, 0],
      [w, h / 2],
      [w - tip, h],
      [0, h],
      [tip, h / 2],
    ]),
    insets,
  );
}

function trapezoid(w: number, h: number, inset: number): Outline {
  return closed(
    polygon([
      [0, h],
      [inset, 0],
      [w - inset, 0],
      [w, h],
    ]),
    [inset * (2 / 3), inset * (2 / 3) * (h / w), inset * (2 / 3), 0],
  );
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
    return kind === "home_plate"
      ? homePlate(w, h, tip)
      : chevron(w, h, tip, presetRoom(kind, block, w, h));
  }
  if (kind === "arrow") return arrow(block, w, h);
  if (kind === "arc" || kind === "pie" || kind === "barc") return arcs(kind, block, w, h);
  if (kind === "preset") return presetDrawing(presetName(block), w, h);
  return null;
}
