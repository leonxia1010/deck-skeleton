import { parseSvgPath, type Point, type Segment } from "../../pptx/blocks/geometry.ts";
import { segmentsPath } from "../web/geometry.ts";
import type { Raw } from "../deck.ts";
import { colorIn, inkOf, type Ramp, rampTo } from "./color.ts";
import type { Drawing, Drawn, SvgPaint } from "./inpage.ts";
import { at, type Matrix, type Pose, poseOf } from "./matrix.ts";
import { type Env, HALF, type Part, placed, regionOf, three } from "./parts.ts";
import type { Node, Rect } from "./seen.ts";

const MOST_SHAPES = 60;
const NUMBER = /\s*,?\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)/iy,
  FLAG = /\s*,?\s*([01])/y,
  LETTER = /\s*([MLHVCSQTAZ])/iy;
const TAKES: Readonly<Record<string, number>> = {
  M: 2,
  L: 2,
  H: 1,
  V: 1,
  C: 6,
  S: 4,
  Q: 4,
  T: 2,
  A: 7,
  Z: 0,
};

export function plainPath(d: string): string {
  let k = 0,
    command = "",
    x = 0,
    y = 0,
    sx = 0,
    sy = 0,
    mirror: readonly [string, number, number] | null = null;
  const out: string[] = [];
  const take = (form: RegExp): string | null => {
    form.lastIndex = k;
    const got = form.exec(d);
    if (!got) return null;
    k = form.lastIndex;
    return got[1]!;
  };
  for (;;) {
    const letter = take(LETTER);
    if (letter) command = letter;
    else if (!command || command.toUpperCase() === "Z") break;
    const upper = command.toUpperCase(),
      own = command !== upper,
      v: number[] = [];
    for (let n = 0; n < TAKES[upper]!; n++) {
      const got = take(upper === "A" && (n === 3 || n === 4) ? FLAG : NUMBER);
      if (got === null) return out.join("");
      v.push(Number(got));
    }
    const [bx, by] = own ? [x, y] : [0, 0],
      pair = (n: number): [number, number] => [v[n]! + bx, v[n + 1]! + by];
    if (upper === "Z") {
      out.push("Z");
      [x, y] = [sx, sy];
      mirror = null;
      continue;
    }
    if (upper === "H") [x] = [v[0]! + bx];
    else if (upper === "V") [y] = [v[0]! + by];
    if (upper === "H" || upper === "V" || upper === "L" || upper === "M") {
      if (upper === "L" || upper === "M") [x, y] = pair(0);
      out.push(`${upper === "M" ? "M" : "L"}${x},${y}`);
      if (upper === "M") {
        [sx, sy] = [x, y];
        command = own ? "l" : "L";
      }
      mirror = null;
    } else if (upper === "A") {
      const [ex, ey] = pair(5);
      out.push(`A${v.slice(0, 5).join(" ")} ${ex},${ey}`);
      [x, y] = [ex, ey];
      mirror = null;
    } else {
      const cubic = upper === "C" || upper === "S",
        reflected: [number, number] =
          mirror?.[0] === (cubic ? "C" : "Q") ? [2 * x - mirror[1], 2 * y - mirror[2]] : [x, y],
        points =
          upper === "C"
            ? [pair(0), pair(2), pair(4)]
            : upper === "S"
              ? [reflected, pair(0), pair(2)]
              : upper === "Q"
                ? [pair(0), pair(2)]
                : [reflected, pair(0)];
      out.push(`${cubic ? "C" : "Q"}${points.map(p => p.join(",")).join(" ")}`);
      const [cx, cy] = points.at(-2)!;
      [x, y] = points.at(-1)!;
      mirror = [cubic ? "C" : "Q", cx, cy];
    }
  }
  return out.join("");
}

function boundsOf(segments: readonly Segment[]): Rect {
  const xs: number[] = [],
    ys: number[] = [];
  let from: Point = [0, 0];
  for (const [command, points] of segments) {
    if (!points.length) continue;
    if (command === "M") {
      xs.push(points[0]![0]);
      ys.push(points[0]![1]);
      from = points[0]!;
      continue;
    }
    const all = [from, ...points],
      n = points.length;
    for (let k = 0; k <= 16; k++) {
      const t = k / 16,
        mix = (axis: 0 | 1) => {
          let row = all.map(p => p[axis]);
          if (n === 1) return row[0]! + (row[1]! - row[0]!) * t;
          while (row.length > 1) row = row.slice(1).map((v, j) => row[j]! + (v - row[j]!) * t);
          return row[0]!;
        };
      xs.push(mix(0));
      ys.push(mix(1));
    }
    from = points.at(-1)!;
  }
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  return [x, y, Math.max(...xs) - x, Math.max(...ys) - y];
}

type Curve = readonly [Point, Point, Point, Point];
const PIECES = 32;

function curvesOf(segments: readonly Segment[]): Curve[] | null {
  const out: Curve[] = [];
  let from: Point = [0, 0],
    start: Point = [0, 0];
  for (const [k, [command, p]] of segments.entries()) {
    if (command === "M") {
      if (k) return null;
      from = start = p[0]!;
      continue;
    }
    const to = command === "Z" ? start : p.at(-1)!,
      near = (a: Point, b: Point, t: number): Point => [
        a[0] + (b[0] - a[0]) * t,
        a[1] + (b[1] - a[1]) * t,
      ];
    if (command !== "Z" || Math.hypot(to[0] - from[0], to[1] - from[1]) > 0.01)
      out.push(
        command === "C"
          ? [from, p[0]!, p[1]!, to]
          : command === "Q"
            ? [from, near(from, p[0]!, 2 / 3), near(to, p[0]!, 2 / 3), to]
            : [from, near(from, to, 1 / 3), near(from, to, 2 / 3), to],
      );
    from = to;
  }
  return out;
}

function split([a, b, c, d]: Curve, t: number): [Curve, Curve] {
  const mix = (p: Point, q: Point): Point => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t],
    [ab, bc, cd] = [mix(a, b), mix(b, c), mix(c, d)],
    [abc, bcd] = [mix(ab, bc), mix(bc, cd)],
    mid = mix(abc, bcd);
  return [
    [a, ab, abc, mid],
    [mid, bcd, cd, d],
  ];
}

function marksOf([a, b, c, d]: Curve): number[] {
  const at = (t: number, k: 0 | 1) =>
    a[k] * (1 - t) ** 3 + 3 * b[k] * t * (1 - t) ** 2 + 3 * c[k] * t * t * (1 - t) + d[k] * t ** 3;
  const out = [0];
  for (let k = 1; k <= PIECES; k++)
    out.push(
      out.at(-1)! +
        Math.hypot(
          at(k / PIECES, 0) - at((k - 1) / PIECES, 0),
          at(k / PIECES, 1) - at((k - 1) / PIECES, 1),
        ),
    );
  return out;
}

function dashed(segments: Segment[], { dash, offset }: Drawn): Segment[] | null {
  const curves = curvesOf(segments);
  if (!curves) return null;
  const marks = curves.map(marksOf),
    length = marks.reduce((sum, m) => sum + m.at(-1)!, 0),
    [on, off] = [dash[0]!, dash[1] ?? dash[0]!],
    round = on + off,
    shift = ((offset % round) + round) % round;
  if (dash.length > 2 || !round) return null;
  const spans: [number, number][] = [];
  for (let from = -shift; from < length; from += round) {
    const [a, b] = [Math.max(0, from), Math.min(length, from + on)];
    if (b - a > 0.05) spans.push([a, b]);
    if (spans.length > 1) return null;
  }
  const [span] = spans;
  if (!span) return [];
  if (span[0] < 0.05 && span[1] > length - 1) return segments;
  const out: Curve[] = [];
  let past = 0;
  curves.forEach((curve, k) => {
    const row = marks[k]!,
      own = row.at(-1)!,
      where = (want: number): number => {
        const near = row.findIndex(v => v >= want),
          j = near < 1 ? 1 : near;
        return near < 0
          ? 1
          : (j - 1 + (want - row[j - 1]!) / (row[j]! - row[j - 1]! || 1)) / PIECES;
      },
      [a, b] = [Math.max(0, span[0] - past), Math.min(own, span[1] - past)];
    past += own;
    if (b - a < 0.01) return;
    const [ta, tb] = [where(a), where(b)],
      [upTo] = tb < 1 ? split(curve, tb) : [curve];
    out.push(ta > 0 ? split(upTo, ta / tb)[1] : upTo);
  });
  return [["M", [out[0]![0]]], ...out.map(([, b, c, d]): Segment => ["C", [b, c, d]])];
}

function paintOf(
  env: Env,
  paint: SvgPaint,
  opacity: number,
  drawn: Drawn,
  own: Rect,
  box: Rect,
): string | null {
  if (paint === null || paint === "odd") return null;
  if ("color" in paint) return inkOf(colorIn(paint.color)!, env.names, opacity);
  const into = (x: number, y: number): [number, number] => {
      const [a, b] = at(paint.m as unknown as Matrix, x, y);
      return at(
        drawn.m as unknown as Matrix,
        paint.box ? own[0] + a * own[2] : a,
        paint.box ? own[1] + b * own[3] : b,
      );
    },
    [x1, y1] = into(...paint.from),
    [x2, y2] = into(...paint.to),
    length = Math.hypot(x2 - x1, y2 - y1);
  if (!length) return null;
  const ramp: Ramp = {
    kind: "linear",
    angle: (Math.atan2(x2 - x1, y1 - y2) * 180) / Math.PI,
    center: [(x1 + x2) / 2 - box[0], (y1 + y2) / 2 - box[1]],
    reach: length,
    stops: paint.stops.map(s => {
      const [r, g, b, a] = colorIn(s.color)!;
      return { at: s.at, color: [r, g, b, a * s.alpha] as const };
    }),
  };
  return rampTo(ramp, box, box, env.names, opacity);
}

export function drawnPart(
  env: Env,
  node: Node,
  shape: Node,
  drawn: Drawn,
  m: Matrix,
  pose: Pose,
  opacity: number,
  order: number,
): Part | string {
  if (drawn.odd) return drawn.odd === "marker" ? "线头是自己画的" : "图形上有裁切或镂空";
  if (drawn.fill === "odd" || drawn.stroke === "odd") return "这种填色写不成块";
  const u = HALF * pose.scale;
  const local = parseSvgPath(plainPath(drawn.d));
  if (!local.length || !local.some(([c]) => c !== "M")) return "";
  if (!drawn.fill && !drawn.stroke) return "";
  const whole = local.map(([command, points]): Segment => [
      command,
      points.map(([x, y]) => at(drawn.m as unknown as Matrix, x, y)),
    ]),
    world = drawn.stroke && drawn.dash.length ? dashed(whole, drawn) : whole;
  if (!world) return "虚线的间隔写不成块";
  if (!world.length) return "";
  const own = boundsOf(local),
    box = boundsOf(world),
    turned = poseOf(drawn.m as unknown as Matrix),
    { round } = drawn,
    seen = opacity * drawn.opacity;
  const fill = paintOf(env, drawn.fill, seen, drawn, own, box) ?? "none",
    stroke = paintOf(env, drawn.stroke, seen, drawn, own, box);
  if (drawn.stroke && !stroke) return "这种描边写不成块";
  const edge: Raw = stroke ? { stroke, line_width: three(drawn.width * u) } : {};
  const ends: Raw = drawn.cap === "round" && stroke ? { line_ends: ["round", "round"] } : {};
  const [, b, c] = drawn.m as [number, number, number, number],
    straight = Math.abs(b) < 1e-4 && Math.abs(c) < 1e-4,
    circle =
      round &&
      world === whole &&
      !drawn.dash.length &&
      (straight || (turned && round[2] === round[3]));
  const block: Raw = circle
    ? { [Math.abs(box[2] - box[3]) < 0.02 ? "circle" : "ellipse"]: "", fill, ...edge }
    : {
        path: segmentsPath(
          world.map(([command, points]): Segment => [
            command,
            points.map(([x, y]) => [(x - box[0]) * u, (y - box[1]) * u] as const),
          ]),
        ),
        ...(fill === "none" ? {} : { fill }),
        ...edge,
        ...ends,
      };
  return {
    node,
    role: "drawing",
    order,
    block,
    ...placed(m, pose, box),
    region: regionOf(m, box, drawn.stroke ? drawn.width / 2 + 1 : 1),
    scale: pose.scale,
    lines: [],
    notes: [],
    drawn: { node: shape, unit: drawn.unit * u },
    ramp: null,
    pseudo: null,
    web: null,
  };
}

export const drawable = (drawing: Drawing): boolean =>
  !drawing.odd && drawing.parts.length <= MOST_SHAPES;
