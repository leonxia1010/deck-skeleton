import { splitTop } from "./color.ts";
import type { Hover, Motion } from "./inpage.ts";
import type { Matrix } from "./matrix.ts";
import type { Rect } from "./seen.ts";

export type Move = { x: number; y: number; turn: number; sx: number; sy: number };
export const STILL: Move = { x: 0, y: 0, turn: 0, sx: 1, sy: 1 };
export const MOVERS = new Set(["transform", "translate", "rotate", "scale"]);

const degrees = (text: string): number =>
  text.endsWith("turn")
    ? parseFloat(text) * 360
    : text.endsWith("grad")
      ? parseFloat(text) * 0.9
      : text.endsWith("rad")
        ? (parseFloat(text) * 180) / Math.PI
        : parseFloat(text);

export const lengthOf = (text: string, whole: number): number | null => {
  const n = parseFloat(text);
  if (Number.isNaN(n)) return null;
  if (text.endsWith("%")) return (n / 100) * whole;
  return text === "0" || text.endsWith("px") ? n : null;
};

export function moveIn(value: string, [, , w, h]: Rect): Move | null {
  if (value === "none") return STILL;
  const move = { ...STILL };
  let stage = 0;
  for (const made of splitTop(value, " ")) {
    const parsed = /^([a-z0-9]+)\((.*)\)$/i.exec(made);
    if (!parsed) return null;
    const name = parsed[1]!.toLowerCase(),
      args = splitTop(parsed[2]!);
    if (name.startsWith("translate")) {
      if (stage > 0) return null;
      const across = name === "translatey" || name === "translatez" ? 0 : lengthOf(args[0]!, w),
        down =
          name === "translatey"
            ? lengthOf(args[0]!, h)
            : name === "translate" || name === "translate3d"
              ? lengthOf(args[1] ?? "0", h)
              : 0;
      if (across === null || down === null) return null;
      if (name === "translate3d" && parseFloat(args[2]!)) return null;
      move.x += across;
      move.y += down;
    } else if (name === "rotate" || name === "rotatez") {
      if (stage > 1) return null;
      stage = 1;
      move.turn += degrees(args[0]!);
    } else if (/^scale(x|y|3d)?$/.test(name)) {
      stage = 2;
      const [a = 1, b = a] = args.map(Number);
      move.sx *= name === "scaley" ? 1 : a;
      move.sy *= name === "scalex" ? 1 : name === "scaley" ? a : b;
    } else if (name === "matrix") {
      const [a, b, c, d, e, f] = args.map(Number) as unknown as Matrix;
      if (stage > 0 || Math.abs(a * c + b * d) > 1e-4 || a * d - b * c <= 0) return null;
      stage = 2;
      Object.assign(move, {
        x: move.x + e,
        y: move.y + f,
        turn: (Math.atan2(b, a) * 180) / Math.PI,
        sx: Math.hypot(a, b),
        sy: Math.hypot(c, d),
      });
    } else return null;
  }
  return move;
}

export function moveOf(props: Readonly<Record<string, string>>, box: Rect): Move | null {
  const move = props.transform === undefined ? { ...STILL } : moveIn(props.transform, box);
  if (!move) return null;
  const out = { ...move };
  if (props.translate !== undefined && props.translate !== "none") {
    const [x = "0", y = "0"] = props.translate.split(" "),
      [dx, dy] = [lengthOf(x, box[2]), lengthOf(y, box[3])];
    if (dx === null || dy === null) return null;
    out.x += dx;
    out.y += dy;
  }
  if (props.rotate !== undefined && props.rotate !== "none") {
    if (move.x || move.y) return null;
    out.turn += degrees(props.rotate);
  }
  if (props.scale !== undefined && props.scale !== "none") {
    if (move.x || move.y || move.turn) return null;
    const [a = 1, b = a] = props.scale.split(" ").map(Number);
    out.sx *= a;
    out.sy *= b;
  }
  return out;
}

export const posesOf = (motions: readonly Motion[], hovers: readonly Hover[]) => [
  ...motions.flatMap(m => m.frames.map(f => f.props)),
  ...hovers.map(h => h.props),
];

export function swept(box: Rect, own: Rect, move: Move): Rect {
  const [ox, oy] = [own[0] + own[2] / 2, own[1] + own[3] / 2],
    turned = Math.abs(move.turn % 180) > 0.01,
    [w, h] = [box[2] * Math.abs(move.sx), box[3] * Math.abs(move.sy)],
    cx = ox + (box[0] + box[2] / 2 - ox) * move.sx + move.x,
    cy = oy + (box[1] + box[3] / 2 - oy) * move.sy + move.y;
  const round = Math.hypot(w, h) + (turned ? Math.hypot(cx - ox - move.x, cy - oy - move.y) : 0);
  return turned ? [cx - round / 2, cy - round / 2, round, round] : [cx - w / 2, cy - h / 2, w, h];
}
