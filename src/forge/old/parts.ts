import type { Raw } from "../deck.ts";
import type { FontLook } from "./inpage.ts";
import type { Names } from "./color.ts";
import type { Matrix, Pose } from "./matrix.ts";
import { cover, poseOf } from "./matrix.ts";
import type { Node, Pseudo, Rect } from "./seen.ts";

export type Role = "ground" | "edge" | "text" | "picture" | "drawing" | "table" | "chart" | "web";
type Spoken = { node: Node; pseudo: Pseudo | null };
export type RunNote = Spoken & { from: Spoken[]; color: string; ramp: RunRamp | null };
export type RunRamp = { node: Node; css: string; size: string };
export type Line = { x: number; y: number; w: number; h: number; text: string; key: string };
export type Part = {
  node: Node;
  role: Role;
  order: number;
  block: Raw;
  box: Rect;
  turn: number;
  region: Rect;
  scale: number;
  lines: Line[];
  notes: RunNote[];
  drawn: { node: Node; unit: number } | null;
  ramp: { css: string; size: string; radius: number } | null;
  pseudo: Pseudo | null;
  web: { shell: boolean; why: string; apart: Node[]; only: Node | null } | null;
};

export const stepOf = ({ notes: [note], drawn, node }: Part): number | null =>
  (note?.node ?? drawn?.node ?? node).step;

export type Env = {
  names: Names;
  keep: (src: string) => string | null;
  called: (ref: string) => string;
  keepText: (name: string, text: string) => string;
  fontOf: (node: Node, style: Readonly<Record<string, string>>) => { lt: string; ea: string };
  ascents: Readonly<Record<string, FontLook>>;
  lang: string;
  moverOf: (node: Node) => number | null;
  counting: (node: Node) => boolean;
  say: (line: string) => void;
};

export const HALF = 0.5;
export const px = (text: string | undefined): number => parseFloat(text ?? "") || 0;
export const three = (v: number): number => Math.round(v * 1000) / 1000 || 0;

export function poseIn(m: Matrix | null): Pose | null {
  const pose = m && poseOf(m);
  return pose && !pose.mirrored ? pose : null;
}

export function placed(m: Matrix, pose: Pose, [x, y, w, h]: Rect): Pick<Part, "box" | "turn"> {
  const cx = m[0] * (x + w / 2) + m[2] * (y + h / 2) + m[4],
    cy = m[1] * (x + w / 2) + m[3] * (y + h / 2) + m[5],
    [wide, tall] = [w * pose.scale, h * pose.scale];
  return {
    box: [cx - wide / 2, cy - tall / 2, wide, tall],
    turn: Math.abs(pose.turn) < 0.01 ? 0 : pose.turn,
  };
}

export function regionOf(m: Matrix, [x, y, w, h]: Rect, out = 0): Rect {
  return cover(m, [x - out, y - out, w + out * 2, h + out * 2]);
}

export const contentOf = ({
  rect: [x, y, w, h],
  style,
}: Pick<Node["laid"] & {}, "rect" | "style">) => {
  const side = (name: string) => px(style[`padding-${name}`]) + px(style[`border-${name}-width`]),
    [left, top] = [side("left"), side("top")];
  return [x + left, y + top, w - left - side("right"), h - top - side("bottom")] as const;
};

export const inMaster = (node: Node): boolean => {
  for (let up: Node | null = node; up; up = up.parent) if (up.cls.includes("master")) return true;
  return node.cls.includes("pgno");
};
