import { parseSvgPath } from "../pptx/blocks/geometry.ts";
import { truthy, ValueError } from "../python.ts";
import { segmentsPath } from "./web/geometry.ts";
import type { Json, Raw } from "./deck.ts";
import { offPage, type Size, turnedBox } from "./offpage.ts";

export type Frame = [left: number, top: number, width: number, height: number];
type Point = [number, number];
type Axis = { readonly from: number; readonly to: number };
type Map = { at: (p: Point) => Point; sx: number; sy: number; x: Axis; y: Axis };

const SIDES = ["left", "top", "width", "height"] as const;
const round = (n: number) => Math.round(n * 100) / 100;
const isRaw = (v: Json | undefined): v is Raw =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

export const isFrame = (v: unknown): v is Frame =>
  Array.isArray(v) && v.length === 4 && v.every(isNum) && v[2]! >= 0 && v[3]! >= 0;

function boxOf(b: Raw): Frame | null {
  const box = Array.isArray(b.bbox) && b.bbox.length === 4 ? b.bbox : null;
  const v = SIDES.map((k, i) => (k in b ? b[k] : box ? box[i] : null));
  return v.every(isNum) ? (v as Frame) : null;
}

function hull(frames: readonly Frame[]): Frame | null {
  if (!frames.length) return null;
  const l = Math.min(...frames.map(f => f[0])),
    t = Math.min(...frames.map(f => f[1]));
  const r = Math.max(...frames.map(f => f[0] + f[2])),
    b = Math.max(...frames.map(f => f[1] + f[3]));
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
  if (loose(b))
    return hull(
      (b.group as Json[])
        .filter(isRaw)
        .map(frameOf)
        .filter((f): f is Frame => f !== null),
    );
  if ("image" in b && isRaw(b.clip)) return boxOf(b.clip) ?? box;
  if (!box && ("lines" in b || "path" in b)) {
    const points = "lines" in b ? polyline(b.lines) : pathPoints(b.path);
    return points ? hull(points.map(([x, y]): Frame => [x, y, 0, 0])) : null;
  }
  return box;
}

export function reachOf(b: Raw): Frame | null {
  const box = loose(b)
    ? hull(
        (b.group as Json[])
          .filter(isRaw)
          .map(reachOf)
          .filter((f): f is Frame => f !== null),
      )
    : frameOf(b);
  return box && turnedBox(box, isNum(b.rot) ? b.rot : 0);
}

type Place = (p: Point) => Point;
const asWritten: Place = p => p;

function turned([left, top, width, height]: Frame, b: Raw): Place {
  const angle = ((isNum(b.rot) ? b.rot : 0) * Math.PI) / 180,
    [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  const [cx, cy] = [left + width / 2, top + height / 2],
    [h, v] = [b.flip === "h" ? -1 : 1, b.flip === "v" ? -1 : 1];
  return ([x, y]) => [
    cx + (x - cx) * h * cos - (y - cy) * v * sin,
    cy + (x - cx) * h * sin + (y - cy) * v * cos,
  ];
}

function within(b: Raw, place: Place): Place {
  if (loose(b)) return place;
  const box = boxOf(b)!,
    turn = turned(box, b);
  return ([x, y]) => place(turn([box[0] + x, box[1] + y]));
}

function drawnAt(b: Raw, place: Place): Frame | null {
  const frame = frameOf(b);
  if (!frame) return null;
  const [l, t, w, h] = frame,
    turn = turned(frame, b);
  return hull(
    (
      [
        [l, t],
        [l + w, t],
        [l, t + h],
        [l + w, t + h],
      ] as const
    ).map(([x, y]): Frame => [...place(turn([x, y])), 0, 0]),
  );
}

const kidsOf = (b: Raw): Raw[] => (Array.isArray(b.group) ? (b.group as Json[]).filter(isRaw) : []);

function isOff(b: Raw, page: Size, place: Place): boolean | null {
  const kids = kidsOf(b);
  if (kids.length) {
    const said = kids.map(kid => isOff(kid, page, within(b, place))).filter(off => off !== null);
    return said.length ? said.every(Boolean) : null;
  }
  const box = drawnAt(b, place);
  return box && offPage(box, page);
}

export function onPage(
  b: Raw,
  page: Size,
  off: (b: Raw) => Raw[],
  place: Place = asWritten,
): Raw[] {
  if (isOff(b, page, place)) return off(b);
  const kids = kidsOf(b);
  return [
    kids.length
      ? { ...b, group: kids.flatMap(kid => onPage(kid, page, off, within(b, place))) }
      : b,
  ];
}

function mapBox(f: Frame, m: Map): Frame {
  const [x, y] = m.at([f[0], f[1]]);
  return [round(x), round(y), sized(f[2], m.sx, m.x), sized(f[3], m.sy, m.y)];
}
const LEAST = 0.01;
const sized = (side: number, by: number, { from, to }: Axis) =>
  from === 0 && side === 0 ? round(to) : side * by > 0 ? Math.max(LEAST, round(side * by)) : 0;
function stretched(points: readonly Point[], m: Map): Point[] {
  const flat = (k: 0 | 1, { from }: Axis) =>
    from === 0 && points.every(p => p[k] === points[0]![k]);
  const x = flat(0, m.x) ? m.x.to : 0,
    y = flat(1, m.y) ? m.y.to : 0,
    last = points.length - 1;
  return points.map((p, k) => {
    const [mx, my] = m.at(p),
      along = k / last;
    return [mx + x * along, my + y * along];
  });
}
function shared(sides: readonly number[], by: number, axis: Axis): number[] {
  return axis.from === 0 && sides.every(side => side === 0)
    ? sides.map(() => round(axis.to / sides.length))
    : sides.map(side => round(side * by));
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
  return { ...m, at: ([x, y]) => [x * m.sx, y * m.sy] };
}

function reshape(b: Raw, m: Map): Raw {
  const box = boxOf(b);
  if ("line" in b) {
    const ends = lineEnds(b.line)!;
    const [ox, oy] = box ? [box[0], box[1]] : [0, 0];
    const moved = stretched(
      ends.map(([x, y]): Point => [ox + x, oy + y]),
      m,
    );
    const nb = box && mapBox(box, m);
    const [nx, ny] = nb ? [nb[0], nb[1]] : [0, 0];
    return {
      line: moved.map(([x, y]) => pt([x - nx, y - ny])).join("->"),
      ...(nb ? boxKeys(b, nb) : {}),
    };
  }
  if (loose(b))
    return {
      group: (b.group as Json[]).map(c =>
        isRaw(c) && frameOf(c) ? { ...c, ...reshape(c, m) } : c,
      ),
    };
  const out: Raw = box ? boxKeys(b, mapBox(box, m)) : {};
  if (Array.isArray(b.group))
    out.group = (b.group as Json[]).map(c =>
      isRaw(c) && frameOf(c) ? { ...c, ...reshape(c, scaled(m)) } : c,
    );
  if ("image" in b && isRaw(b.clip) && boxOf(b.clip))
    out.clip = { ...b.clip, ...boxKeys(b.clip, mapBox(boxOf(b.clip)!, m)) };
  if (Array.isArray(b.col_widths) && b.col_widths.every(isNum))
    out.col_widths = shared(b.col_widths as number[], m.sx, m.x);
  if (Array.isArray(b.row_heights) && b.row_heights.every(isNum))
    out.row_heights = shared(b.row_heights as number[], m.sy, m.y);
  const points = "lines" in b ? polyline(b.lines) : "path" in b ? pathPoints(b.path) : null;
  if (points) {
    const origin = box ? null : mapBox(frameOf(b)!, m),
      [ox, oy] = origin ?? [0, 0];
    const moved = stretched(points, origin ? m : scaled(m)).map(([x, y]): Point => [
      round(x - ox),
      round(y - oy),
    ]);
    if ("lines" in b) out.lines = moved.map(pt).join(" ");
    else
      out.path = segmentsPath(
        parseSvgPath(b.path as string).map(([c, ps]) => [c, ps.map(() => moved.shift()!)]),
      );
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
  const sx = from[2] > 0 ? to[2] / from[2] : 1,
    sy = from[3] > 0 ? to[3] / from[3] : 1;
  return reshape(b, {
    at: ([x, y]) => [to[0] + (x - from[0]) * sx, to[1] + (y - from[1]) * sy],
    sx,
    sy,
    x: { from: from[2], to: to[2] },
    y: { from: from[3], to: to[3] },
  });
}
