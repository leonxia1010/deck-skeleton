import type { Document, Element } from "@xmldom/xmldom";
import { emu, make, sub } from "../oxml.ts";
import {
  OverflowError,
  repr,
  roundInt,
  toFloat,
  ValueError,
  ZeroDivisionError,
} from "../../python.ts";
import type { Json, JsonObject } from "../schema.ts";

export type Point = readonly [number, number];
export type Segment = readonly ["M" | "L" | "Q" | "C" | "Z", readonly Point[]];

export const CORNERS = ["lt", "rt", "rb", "lb"] as const;
const KAPPA = (4 / 3) * (Math.sqrt(2) - 1);
const PATH_TOKEN = /[MLHVQCAZmlhvqcaz]|[-+]?(?:\p{Nd}+\.?\p{Nd}*|\.\p{Nd}+)(?:[eE][-+]?\p{Nd}+)?/gu;
const ARITY: Readonly<Record<string, number>> = { M: 2, L: 2, H: 1, V: 1, Q: 4, C: 6, A: 7, Z: 0 };
const SEGMENT_TAGS = { M: "a:moveTo", L: "a:lnTo", Q: "a:quadBezTo", C: "a:cubicBezTo" } as const;

export function cornerAdjustment(radius: number, width: number, height: number): number {
  const shorter = height < width ? height : width;
  if (shorter <= 0) return 0;
  const share = radius / shorter;
  return roundInt((0.5 < share ? 0.5 : share) * 100000);
}

export function roundedCorners(node: JsonObject): ReadonlySet<string> | null {
  const listed = node.rcorners;
  if (!Array.isArray(listed)) return null;
  const chosen = new Set(
    listed.filter(
      (corner: Json): corner is string =>
        typeof corner === "string" && (CORNERS as readonly string[]).includes(corner),
    ),
  );
  return chosen.size === CORNERS.length ? null : chosen;
}

function least(...values: number[]): number {
  return values.reduce((a, b) => (b < a ? b : a));
}

export function roundedRectSegments(
  width: number,
  height: number,
  given: number,
  corners: ReadonlySet<string>,
): Segment[] {
  const capped = least(given, width / 2, height / 2);
  const radius = 0 > capped ? 0 : capped;
  const [lt, rt, rb, lb] = CORNERS.map(corner => (corners.has(corner) ? radius : 0)) as [
    number,
    number,
    number,
    number,
  ];
  const handle = radius * KAPPA;
  const segments: Segment[] = [
    ["M", [[lt, 0]]],
    ["L", [[width - rt, 0]]],
  ];
  if (rt)
    segments.push([
      "C",
      [
        [width - rt + handle, 0],
        [width, rt - handle],
        [width, rt],
      ],
    ]);
  segments.push(["L", [[width, height - rb]]]);
  if (rb)
    segments.push([
      "C",
      [
        [width, height - rb + handle],
        [width - rb + handle, height],
        [width - rb, height],
      ],
    ]);
  segments.push(["L", [[lb, height]]]);
  if (lb)
    segments.push([
      "C",
      [
        [lb - handle, height],
        [0, height - lb + handle],
        [0, height - lb],
      ],
    ]);
  segments.push(["L", [[0, lt]]]);
  if (lt)
    segments.push([
      "C",
      [
        [0, lt - handle],
        [lt - handle, 0],
        [lt, 0],
      ],
    ]);
  segments.push(["Z", []]);
  return segments;
}

export function customGeometry(
  doc: Document,
  segments: readonly Segment[],
  width: number,
  height: number,
  filled = true,
): Element {
  const geometry = make(doc, "a:custGeom");
  for (const tag of ["a:avLst", "a:gdLst", "a:ahLst", "a:cxnLst"] as const) sub(geometry, tag);
  sub(geometry, "a:rect", { l: "0", t: "0", r: "r", b: "b" });
  const path = sub(sub(geometry, "a:pathLst"), "a:path", {
    w: Math.max(emu(width), 1),
    h: Math.max(emu(height), 1),
  });
  if (!filled) path.setAttribute("fill", "none");
  for (const [command, points] of segments) {
    if (command === "Z") {
      sub(path, "a:close");
      continue;
    }
    const holder = sub(path, SEGMENT_TAGS[command]);
    for (const [x, y] of points) sub(holder, "a:pt", { x: emu(x), y: emu(y) });
  }
  return geometry;
}

export function parseSvgPath(data: string): Segment[] {
  const tokens = [...data.matchAll(PATH_TOKEN)].map(match => match[0]);
  const segments: Segment[] = [];
  let current: Point = [0, 0];
  let start: Point = [0, 0];
  let command = "";
  let index = 0;
  while (index < tokens.length) {
    if (/^[A-Za-z]$/.test(tokens[index]!)) {
      command = tokens[index]!;
      index += 1;
    } else if (!command) {
      throw new ValueError("path data must start with a command");
    }
    const upper = command.toUpperCase();
    const relative = command !== upper;
    const arity = ARITY[upper]!;
    if (upper === "Z") {
      segments.push(["Z", []]);
      current = start;
      command = "";
      continue;
    }
    const values = tokens.slice(index, index + arity).map(token => toFloat(token));
    if (values.length < arity)
      throw new ValueError(`path command ${repr(command)} is missing coordinates`);
    index += arity;
    const [baseX, baseY] = relative ? current : [0, 0];
    const target: Point =
      upper === "H"
        ? [baseX + values[0]!, current[1]]
        : upper === "V"
          ? [current[0], baseY + values[0]!]
          : [baseX + values.at(-2)!, baseY + values.at(-1)!];
    if (upper === "M") {
      segments.push(["M", [target]]);
      start = target;
      command = relative ? "l" : "L";
    } else if (upper === "L" || upper === "H" || upper === "V") {
      segments.push(["L", [target]]);
    } else if (upper === "Q") {
      segments.push(["Q", [[baseX + values[0]!, baseY + values[1]!], target]]);
    } else if (upper === "C") {
      segments.push([
        "C",
        [
          [baseX + values[0]!, baseY + values[1]!],
          [baseX + values[2]!, baseY + values[3]!],
          target,
        ],
      ]);
    } else {
      segments.push(...arcToCubics(current, values, target));
    }
    current = target;
  }
  return segments;
}

function square(value: number): number {
  const result = value ** 2;
  if (!Number.isFinite(result) && Number.isFinite(value))
    throw new OverflowError("(34, 'Result too large')");
  return result;
}

function divide(numerator: number, denominator: number): number {
  if (denominator === 0) throw new ZeroDivisionError("float division by zero");
  return numerator / denominator;
}

function trig(fn: (angle: number) => number, angle: number): number {
  if (angle === Infinity || angle === -Infinity) throw new ValueError("math domain error");
  return fn(angle);
}

function ceil(value: number): number {
  if (Number.isNaN(value)) throw new ValueError("cannot convert float NaN to integer");
  if (!Number.isFinite(value)) throw new OverflowError("cannot convert float infinity to integer");
  return Math.ceil(value);
}

function arcToCubics(start: Point, values: readonly number[], end: Point): Segment[] {
  let radiusX = Math.abs(values[0]!);
  let radiusY = Math.abs(values[1]!);
  const rotation = values[2]! * (Math.PI / 180);
  const largeArc = values[3] !== 0;
  const sweep = values[4] !== 0;
  if (start[0] === end[0] && start[1] === end[1]) return [];
  if (radiusX === 0 || radiusY === 0) return [["L", [end]]];
  const cosR = trig(Math.cos, rotation);
  const sinR = trig(Math.sin, rotation);
  const halfX = (start[0] - end[0]) / 2;
  const halfY = (start[1] - end[1]) / 2;
  const x1 = cosR * halfX + sinR * halfY;
  const y1 = -sinR * halfX + cosR * halfY;
  const scale = divide(x1 * x1, radiusX * radiusX) + divide(y1 * y1, radiusY * radiusY);
  if (scale > 1) {
    radiusX = radiusX * Math.sqrt(scale);
    radiusY = radiusY * Math.sqrt(scale);
  }
  const numerator =
    square(radiusX) * square(radiusY) - square(radiusX) * square(y1) - square(radiusY) * square(x1);
  const denominator = square(radiusX) * square(y1) + square(radiusY) * square(x1);
  const ratio = divide(numerator, denominator);
  const factor = Math.sqrt(0 > ratio ? 0 : ratio) * (largeArc === sweep ? -1 : 1);
  const centreX1 = divide(factor * radiusX * y1, radiusY);
  const centreY1 = divide(-factor * radiusY * x1, radiusX);
  const centreX = cosR * centreX1 - sinR * centreY1 + (start[0] + end[0]) / 2;
  const centreY = sinR * centreX1 + cosR * centreY1 + (start[1] + end[1]) / 2;
  const angle1 = Math.atan2(divide(y1 - centreY1, radiusY), divide(x1 - centreX1, radiusX));
  const angle2 = Math.atan2(divide(-y1 - centreY1, radiusY), divide(-x1 - centreX1, radiusX));
  let delta = angle2 - angle1;
  if (sweep && delta < 0) delta += 2 * Math.PI;
  else if (!sweep && delta > 0) delta -= 2 * Math.PI;

  const onEllipse = (angle: number): Point => {
    const x = radiusX * trig(Math.cos, angle);
    const y = radiusY * trig(Math.sin, angle);
    return [centreX + cosR * x - sinR * y, centreY + sinR * x + cosR * y];
  };
  const tangent = (angle: number): Point => {
    const x = -radiusX * trig(Math.sin, angle);
    const y = radiusY * trig(Math.cos, angle);
    return [cosR * x - sinR * y, sinR * x + cosR * y];
  };

  const pieces = Math.max(ceil(Math.abs(delta) / (Math.PI / 2) - 1e-9), 1);
  const step = delta / pieces;
  const handle = (4 / 3) * trig(Math.tan, step / 4);
  const segments: Segment[] = [];
  for (let piece = 0; piece < pieces; piece += 1) {
    const fromAngle = angle1 + piece * step;
    const toAngle = angle1 + (piece + 1) * step;
    const from = onEllipse(fromAngle);
    const to = onEllipse(toAngle);
    const fromTangent = tangent(fromAngle);
    const toTangent = tangent(toAngle);
    const control1: Point = [from[0] + handle * fromTangent[0], from[1] + handle * fromTangent[1]];
    const control2: Point = [to[0] - handle * toTangent[0], to[1] - handle * toTangent[1]];
    segments.push(["C", [control1, control2, piece === pieces - 1 ? end : to]]);
  }
  return segments;
}
