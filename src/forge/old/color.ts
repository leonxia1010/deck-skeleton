import { gradientStops } from "../web/paint.ts";
import { type Gradient, parsePaint } from "../../pptx/color.ts";
import type { SchemeRgb } from "../../pptx/theme.ts";
import type { Rect } from "./seen.ts";

export type Rgba = readonly [r: number, g: number, b: number, a: number];
export type Stop = { at: number; color: Rgba };
export type Ramp = {
  kind: "linear" | "circle";
  angle: number;
  center: readonly [x: number, y: number];
  reach: number;
  stops: Stop[];
};
export type Names = ReadonlyMap<string, string>;

const STEPS = [2, 3, 5, 9, 17],
  CLOSE = 5,
  PROBES = 64,
  PLAIN: Names = new Map();
const SIDES: Readonly<Record<string, number>> = { top: 0, right: 90, bottom: 180, left: 270 };

export function splitTop(text: string, by = ","): string[] {
  const out: string[] = [];
  let depth = 0,
    from = 0,
    quote = "";
  for (let k = 0; k < text.length; k++) {
    const c = text[k]!;
    if (quote) {
      if (c === quote && text[k - 1] !== "\\") quote = "";
    } else if (c === '"' || c === "'") quote = c;
    else if (c === "(") depth++;
    else if (c === ")") depth--;
    else if (!depth && (by === " " ? /\s/.test(c) : c === by)) {
      out.push(text.slice(from, k));
      from = k + 1;
    }
  }
  return [...out, text.slice(from)].map(s => s.trim()).filter(Boolean);
}

export function colorIn(text: string): Rgba | null {
  if (text === "transparent") return [0, 0, 0, 0];
  const plain = /^rgba?\(([^)]+)\)$/.exec(text),
    wide = /^color\(srgb ([^)]+)\)$/.exec(text),
    parts = (plain ?? wide)?.[1]!.split(/[\s,/]+/).filter(Boolean);
  if (!parts || parts.length < 3) return null;
  const [r, g, b] = parts.slice(0, 3).map(v => parseFloat(v) * (wide ? 255 : 1)),
    a = parts[3] === undefined ? 1 : parseFloat(parts[3]) / (parts[3].endsWith("%") ? 100 : 1);
  return [r!, g!, b!, a];
}

const two = (v: number) =>
  Math.round(Math.max(0, Math.min(255, v)))
    .toString(16)
    .padStart(2, "0")
    .toUpperCase();

export const hexOf = ([r, g, b]: Rgba): string => two(r) + two(g) + two(b);

export function inkOf(color: Rgba, names: Names, opacity = 1): string {
  const alpha = Math.min(1, color[3] * opacity),
    hex = hexOf(color),
    name = names.get(hex) ?? hex;
  return alpha > 0.998 ? `#${name}` : `#${two(alpha * 255)}${name}`;
}

function angleIn(text: string, w: number, h: number): number | null {
  if (/^-?[\d.]+(deg|turn|rad|grad)$/.test(text)) {
    const n = parseFloat(text);
    return text.endsWith("turn")
      ? n * 360
      : text.endsWith("grad")
        ? n * 0.9
        : text.endsWith("rad")
          ? (n * 180) / Math.PI
          : n;
  }
  if (!text.startsWith("to ")) return null;
  const sides = text.slice(3).split(/\s+/);
  if (sides.length === 1) return SIDES[sides[0]!] ?? null;
  const turn = (Math.atan2(h, w) * 180) / Math.PI,
    up = sides.includes("top"),
    right = sides.includes("right");
  return up ? (right ? turn : 360 - turn) : right ? 180 - turn : 180 + turn;
}

const lengthIn = (text: string, whole: number): number =>
  text.endsWith("%") ? (parseFloat(text) / 100) * whole : parseFloat(text);

function placeIn(text: string, w: number, h: number): [number, number] {
  const said = text.trim().split(/\s+/),
    one = (word: string | undefined, whole: number) =>
      word === undefined || word === "center"
        ? whole / 2
        : word === "left" || word === "top"
          ? 0
          : word === "right" || word === "bottom"
            ? whole
            : lengthIn(word, whole);
  if (["top", "bottom"].includes(said[0]!) || ["left", "right"].includes(said[1] ?? ""))
    said.reverse();
  return [one(said[0], w), one(said[1], h)];
}

function stopsIn(parts: string[], length: number): Stop[] | null {
  const found: { at: number | null; color: Rgba }[] = [];
  for (const part of parts) {
    const words = splitTop(part, " "),
      color = colorIn(words[0]!);
    if (!color) return null;
    const spots = words.slice(1).map(word => lengthIn(word, length) / length);
    if (spots.some(Number.isNaN)) return null;
    if (!spots.length) found.push({ at: null, color });
    for (const at of spots) found.push({ at, color });
  }
  if (found.length < 2) return null;
  found[0]!.at ??= 0;
  found.at(-1)!.at ??= 1;
  let most = -Infinity;
  found.forEach((stop, k) => {
    if (stop.at === null) {
      const next = found.findIndex((s, j) => j > k && s.at !== null),
        from = found[k - 1]!.at!;
      stop.at = from + (found[next]!.at! - from) / (next - k + 1);
    }
    most = stop.at = Math.max(most, stop.at);
  });
  return found as Stop[];
}

export function rampIn(text: string, w: number, h: number): Ramp | null {
  const made = /^(linear|radial)-gradient\((.*)\)$/s.exec(text);
  if (!made) return null;
  const parts = splitTop(made[2]!),
    plain = colorIn(splitTop(parts[0]!, " ")[0]!) === null,
    head = plain ? parts.shift()! : "";
  if (/\bin\s/.test(head)) return null;
  if (made[1] === "linear") {
    const angle = head ? angleIn(head, w, h) : 180;
    if (angle === null) return null;
    const turn = (angle * Math.PI) / 180,
      length = Math.abs(w * Math.sin(turn)) + Math.abs(h * Math.cos(turn)),
      stops = stopsIn(parts, length);
    return stops && { kind: "linear", angle, center: [w / 2, h / 2], reach: length, stops };
  }
  const [shape = "", spot = "center"] = head.split(/\bat\b/).map(s => s.trim()),
    center = placeIn(spot, w, h),
    size = shape.replace(/\b(circle|ellipse)\b/g, "").trim(),
    [x, y] = [
      [center[0], w - center[0]],
      [center[1], h - center[1]],
    ] as const,
    far = [Math.max(...x), Math.max(...y)] as const,
    near = [Math.min(...x), Math.min(...y)] as const;
  let reach: number;
  if (!size || size === "farthest-corner") reach = Math.hypot(...far);
  else if (size === "closest-side") reach = Math.min(...near);
  else if (size === "farthest-side") reach = Math.max(...far);
  else if (size === "closest-corner") reach = Math.hypot(...near);
  else {
    const given = size.split(/\s+/).map((v, k) => lengthIn(v, k ? h : w));
    if (given.some(Number.isNaN)) return null;
    reach = given[0]!;
    if (given.length > 1 && Math.abs(given[0]! - given[1]!) > 1) return null;
  }
  const round = shape.includes("circle") || Math.abs(w - h) < 1 || /^[\d.]+px$/.test(size);
  const stops = stopsIn(parts, reach);
  return stops && round ? { kind: "circle", angle: 0, center, reach, stops } : null;
}

export function mixAt(stops: readonly Stop[], at: number): Rgba {
  const next = stops.findIndex(stop => stop.at >= at);
  if (next < 0) return stops.at(-1)!.color;
  if (!next) return stops[0]!.color;
  const [from, to] = [stops[next - 1]!, stops[next]!],
    span = to.at - from.at,
    t = span ? (at - from.at) / span : 1,
    a = from.color[3] + (to.color[3] - from.color[3]) * t;
  if (a <= 0) return [...(from.color[3] ? from.color : to.color).slice(0, 3), 0] as unknown as Rgba;
  const one = (k: number) =>
    (from.color[k]! * from.color[3] * (1 - t) + to.color[k]! * to.color[3] * t) / a;
  return [one(0), one(1), one(2), a];
}

const rough = ([, color, alpha]: readonly [number, string, number]): Rgba => [
  parseInt(color.slice(1, 3), 16),
  parseInt(color.slice(3, 5), 16),
  parseInt(color.slice(5, 7), 16),
  alpha,
];

function asForge(at: (t: number) => Rgba, tail: string, names: Names, opacity: number): string {
  const written = (count: number, by: Names) =>
    Array.from({ length: count }, (_, k) => inkOf(at(k / (count - 1)), by, opacity)).join() + tail;
  const off = (count: number) => {
    const drawn = gradientStops(parsePaint(written(count, PLAIN)) as Gradient, {} as SchemeRgb).map(
      stop => ({ at: stop[0], color: rough(stop) }),
    );
    return Math.max(
      ...Array.from({ length: PROBES + 1 }, (_, k) => {
        const want = at(k / PROBES),
          got = mixAt(drawn, k / PROBES),
          alpha = want[3] * opacity;
        return Math.max(
          Math.abs(alpha - got[3]) * 255,
          ...[0, 1, 2].map(c => Math.abs(want[c]! * alpha - got[c]! * got[3])),
        );
      }),
    );
  };
  return written(STEPS.find(count => off(count) <= CLOSE) ?? STEPS.at(-1)!, names);
}

const num = (v: number) => String(Math.round(v * 100) / 100);

export function rampTo(ramp: Ramp, from: Rect, to: Rect, names: Names, opacity = 1): string {
  if (ramp.kind === "circle") {
    const [cx, cy] = [from[0] + ramp.center[0] - to[0], from[1] + ramp.center[1] - to[1]],
      far = Math.hypot(Math.max(cx, to[2] - cx), Math.max(cy, to[3] - cy));
    return asForge(
      t => mixAt(ramp.stops, (t * far) / ramp.reach),
      `@c${num((cx / to[2]) * 100)},${num((cy / to[3]) * 100)}`,
      names,
      opacity,
    );
  }
  const turn = (ramp.angle * Math.PI) / 180,
    way = [Math.sin(turn), -Math.cos(turn)] as const,
    length = Math.abs(to[2] * way[0]) + Math.abs(to[3] * way[1]),
    apart =
      (to[0] + to[2] / 2 - from[0] - ramp.center[0]) * way[0] +
      (to[1] + to[3] / 2 - from[1] - ramp.center[1]) * way[1];
  return asForge(
    t => mixAt(ramp.stops, ((t - 0.5) * length + apart) / ramp.reach + 0.5),
    `@${num((((ramp.angle - 90) % 360) + 360) % 360)}`,
    names,
    opacity,
  );
}
