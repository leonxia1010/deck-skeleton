import { parseSvgPath } from "../pptx/blocks/geometry.ts";
import { truthy, ValueError } from "../python.ts";
import { segmentsPath } from "./web/geometry.ts";
import type { Json, Raw } from "./deck.ts";

export type Frame = [left: number, top: number, width: number, height: number];
type Point = [number, number];
type Map = { at: (p: Point) => Point; sx: number; sy: number };

const SIDES = ["left", "top", "width", "height"] as const;
const round = (n: number) => Math.round(n * 100) / 100;
const isRaw = (v: Json | undefined): v is Raw => typeof v === "object" && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

export const isFrame = (v: unknown): v is Frame => Array.isArray(v) && v.length === 4 && v.every(isNum) && v[2]! >= 0 && v[3]! >= 0;

function boxOf(b: Raw): Frame | null {
  const box = Array.isArray(b.bbox) && b.bbox.length === 4 ? b.bbox : null;
  const v = SIDES.map((k, i) => (k in b ? b[k] : box ? box[i] : null));
  return v.every(isNum) ? (v as Frame) : null;
}

function hull(frames: readonly Frame[]): Frame | null {
  if (!frames.length) return null;
  const l = Math.min(...frames.map(f => f[0])), t = Math.min(...frames.map(f => f[1]));
  const r = Math.max(...frames.map(f => f[0] + f[2])), b = Math.max(...frames.map(f => f[1] + f[3]));
  return [l, t, r - l, b - t];
}

function point(text: string): Point | null {
  const parts = text.trim().split(",");
  const p = parts.map(Number);
  return parts.length === 2 && p.every(Number.isFinite) ? [p[0]!, p[1]!] : null;
}

function lineEnds(v: Json | undefined): [Point, Point] | null {
  if (typeof v !== "string" || !v.includes("->")) return null;
  const [a, b] = v.split("->").map(point);
  return a && b ? [a, b] : null;
}

function polyline(v: Json | undefined): Point[] | null {
  if (typeof v !== "string") return null;
  const points = v.trim().split(/\s+/).map(point);
  return points.length >= 2 && points.every(p => p !== null) ? (points as Point[]) : null;
}

function pathPoints(v: Json | undefined): Point[] | null {
  if (typeof v !== "string") return null;
  try {
    return parseSvgPath(v).flatMap(([, ps]) => ps.map(([x, y]): Point => [x, y]));
  } catch (e) {
    if (e instanceof ValueError) return null;
    throw e;
  }
}

const loose = (b: Raw) => Array.isArray(b.group) && !(truthy(b.local_coord ?? null) && boxOf(b));

export function frameOf(b: Raw): Frame | null {
  const box = boxOf(b);
  if ("line" in b) {
    const ends = lineEnds(b.line);
    if (!ends) return null;
    const [ox, oy] = box ? [box[0], box[1]] : [0, 0];
    const [[x1, y1], [x2, y2]] = ends;
    return [ox + Math.min(x1, x2), oy + Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1)];
  }
  if (loose(b)) return hull((b.group as Json[]).filter(isRaw).map(frameOf).filter((f): f is Frame => f !== null));
  if ("image" in b && isRaw(b.clip)) return boxOf(b.clip) ?? box;
  if (!box && ("lines" in b || "path" in b)) {
    const points = "lines" in b ? polyline(b.lines) : pathPoints(b.path);
    return points ? hull(points.map(([x, y]): Frame => [x, y, 0, 0])) : null;
  }
  return box;
}

function mapBox(f: Frame, m: Map): Frame {
  const [x, y] = m.at([f[0], f[1]]);
  return [round(x), round(y), round(f[2] * m.sx), round(f[3] * m.sy)];
}

function boxKeys(b: Raw, f: Frame): Raw {
  const out: Raw = { bbox: f };
  SIDES.forEach((k, i) => {
    if (k in b) out[k] = f[i]!;
  });
  return out;
}

const pt = ([x, y]: Point) => `${round(x)},${round(y)}`;

function scaled(m: Map): Map {
  return { at: ([x, y]) => [x * m.sx, y * m.sy], sx: m.sx, sy: m.sy };
}

function reshape(b: Raw, m: Map): Raw {
  const box = boxOf(b);
  if ("line" in b) {
    const ends = lineEnds(b.line)!;
    const [ox, oy] = box ? [box[0], box[1]] : [0, 0];
    const moved = ends.map(([x, y]) => m.at([ox + x, oy + y]));
    const nb = box && mapBox(box, m);
    const [nx, ny] = nb ? [nb[0], nb[1]] : [0, 0];
    return { line: moved.map(([x, y]) => pt([x - nx, y - ny])).join("->"), ...(nb ? boxKeys(b, nb) : {}) };
  }
  if (loose(b)) return { group: (b.group as Json[]).map(c => (isRaw(c) && frameOf(c) ? { ...c, ...reshape(c, m) } : c)) };
  const out: Raw = box ? boxKeys(b, mapBox(box, m)) : {};
  if (Array.isArray(b.group)) out.group = (b.group as Json[]).map(c => (isRaw(c) && frameOf(c) ? { ...c, ...reshape(c, scaled(m)) } : c));
  if ("image" in b && isRaw(b.clip) && boxOf(b.clip)) out.clip = { ...b.clip, ...boxKeys(b.clip, mapBox(boxOf(b.clip)!, m)) };
  if (Array.isArray(b.col_widths) && b.col_widths.every(isNum)) out.col_widths = (b.col_widths as number[]).map(w => round(w * m.sx));
  if (Array.isArray(b.row_heights) && b.row_heights.every(isNum)) out.row_heights = (b.row_heights as number[]).map(h => round(h * m.sy));
  const points = "lines" in b ? polyline(b.lines) : "path" in b ? pathPoints(b.path) : null;
  if (points) {
    const origin = box ? null : mapBox(frameOf(b)!, m);
    const move = ([x, y]: Point): Point => {
      if (!origin) return [round(x * m.sx), round(y * m.sy)];
      const [mx, my] = m.at([x, y]);
      return [round(mx - origin[0]), round(my - origin[1])];
    };
    if ("lines" in b) out.lines = points.map(p => pt(move(p))).join(" ");
    else out.path = segmentsPath(parseSvgPath(b.path as string).map(([c, ps]) => [c, ps.map(([x, y]) => move([x, y]))]));
    if (origin) Object.assign(out, boxKeys(b, origin));
  }
  return out;
}

export function lineTo(b: Raw, [x1, y1, x2, y2]: readonly number[]): Raw {
  const box = boxOf(b);
  const [ox, oy] = box ? [box[0], box[1]] : [0, 0];
  return { line: `${pt([x1! - ox, y1! - oy])}->${pt([x2! - ox, y2! - oy])}` };
}

export function reframe(b: Raw, from: Frame, to: Frame): Raw {
  const sx = from[2] > 0 ? to[2] / from[2] : 1, sy = from[3] > 0 ? to[3] / from[3] : 1;
  return reshape(b, { at: ([x, y]) => [to[0] + (x - from[0]) * sx, to[1] + (y - from[1]) * sy], sx, sy });
}
