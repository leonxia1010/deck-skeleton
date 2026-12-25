import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { imageBytes } from "../pptx/blocks/image.ts";
import { PRESETS } from "../pptx/blocks/presets.ts";
import { identify } from "../pptx/image-file.ts";
import { OSError, ValueError } from "../python.ts";
import { isRaw, type Json, type Raw } from "./deck.ts";
import { type Frame, isFrame } from "./frame.ts";
import { leaf, maybe, object, oneOf, rule, type Shaped, text } from "./shape.ts";
import { RADIUS } from "./style.ts";

const KINDS = ["tbox", "rect", "circle", "ellipse", "trapezoid", "chevron", "home_plate", "arrow", "arc", "barc", "pie", "preset", "line", "table", "image", "html"] as const;
type Kind = (typeof KINDS)[number];
type Size = [width: number, height: number];

const COUNT = leaf("1 到 20 的整数", (v): v is number => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 20);
const OWNERS = { corner_radius: "rect", name: "preset", src: "image", html: "html", rows: "table", cols: "table" } as const;

export const NEW = rule(
  object({ kind: oneOf(KINDS), bbox: maybe(leaf(" [左, 上, 宽, 高]，单位 pt，宽高不能是负数", isFrame)), corner_radius: maybe(RADIUS), name: maybe(text), src: maybe(text), html: maybe(text), rows: maybe(COUNT), cols: maybe(COUNT) }),
  v => {
    for (const [key, kind] of Object.entries(OWNERS)) if (v[key as keyof typeof OWNERS] !== undefined && v.kind !== kind) return { at: `的 ${key} `, says: `多了，kind 是 ${kind} 时才写` };
    if (v.kind === "preset" && !PRESETS.has(v.name ?? "")) return { at: "的 name ", says: "要写预设形状的名字，如 star5" };
    if (v.kind === "html" && !v.html) return { at: "的 html ", says: "没写，要写网页在稿子目录里的路径，如 assets/web/demo.html" };
    return v.kind === "image" && !v.src ? { at: "的 src ", says: "没写，要写图片在稿子目录里的路径，如 assets/x.png" } : null;
  },
);
export type New = Shaped<typeof NEW>;

const PICTURE: Size = [300, 200];
const ROW = 36, NUDGE = 12;
const FILLED = { fill: "#accent1", st: "#bg1", alignment: "center", v_alignment: "center" };
const DRAWN = { stroke: "#accent1", line_width: 2 };
const LINE_PRESETS = ["arc", "lineInv", "leftBrace", "rightBrace", "leftBracket", "rightBracket", "bracePair", "bracketPair"];
const SQUARE: Size = [150, 150], WIDE: Size = [300, 100];
const SIZES: Record<Exclude<Kind, "table" | "image">, Size> = {
  tbox: [300, 30], line: [300, 0], rect: WIDE, trapezoid: WIDE, chevron: WIDE, home_plate: WIDE, arrow: WIDE,
  circle: SQUARE, ellipse: SQUARE, arc: SQUARE, barc: SQUARE, pie: SQUARE, preset: SQUARE, html: [480, 270],
};

const round = (n: number) => Math.round(n * 100) / 100;

export function addedWhat({ kind }: New): string {
  return kind === "tbox" ? "加文字框" : kind === "line" ? "加线" : kind === "table" ? "加表格" : kind === "image" ? "加图片" : kind === "html" ? "加网页块" : "加形状";
}

function pictureSize(path: string): Size {
  try {
    const info = identify(imageBytes(path, [0, 0, ...PICTURE]));
    if (!info) return PICTURE;
    const scale = Math.min(PICTURE[0] / info.width, PICTURE[1] / info.height);
    return [round(info.width * scale), round(info.height * scale)];
  } catch (e) {
    if (e instanceof OSError || e instanceof ValueError) return PICTURE;
    throw e;
  }
}

function sizeOf(root: string, { kind, rows = 3, src }: New): Size {
  return kind === "table" ? [480, ROW * rows] : kind === "image" ? pictureSize(join(root, src!)) : SIZES[kind];
}

function placed(deck: Raw, [width, height]: Size, others: readonly Raw[]): Frame {
  const at = (n: number): Frame => [round(((deck.width as number) - width) / 2) + n, round(((deck.height as number) - height) / 2) + n, width, height];
  const covered = ([x, y]: Frame) => others.some(b => Array.isArray(b.bbox) && b.bbox[0] === x && b.bbox[1] === y);
  let n = 0;
  while (covered(at(n))) n += NUDGE;
  return at(n);
}

function body(v: New, bbox: Frame): Raw {
  const [, , width, height] = bbox;
  switch (v.kind) {
    case "tbox":
      return { tbox: "", bbox };
    case "line":
      return { line: `0,0->${width},${height}`, bbox, ...DRAWN };
    case "arc":
      return { arc: "", bbox, ...DRAWN };
    case "image":
      return { image: v.src!, bbox };
    case "html":
      return { html: v.html!, bbox };
    case "preset":
      return { preset: v.name!, bbox, ...(LINE_PRESETS.includes(v.name!) ? DRAWN : { ...FILLED, stroke: "#accent1", line_width: 1 }) };
    case "table": {
      const { rows = 3, cols = 3 } = v, blank = () => Array.from({ length: cols }, () => "");
      return {
        table: Array.from({ length: rows }, (_, k): Raw => (k ? { tr: blank() } : { tr: blank(), fill: "#accent1", st: "bold, #bg1" })),
        bbox, col_widths: Array.from({ length: cols }, () => round(width / cols)), row_heights: Array.from({ length: rows }, () => round(height / rows)),
        v_alignment: "center", bw_bottom: 0.75, stroke: "#40tx2",
      };
    }
    default:
      return { [v.kind]: "", bbox, ...(v.corner_radius === undefined ? {} : { corner_radius: v.corner_radius }), ...FILLED };
  }
}

export function newBlock(root: string, id: string, v: New, deck: Raw, others: readonly Raw[]): Raw {
  return { id, ...body(v, v.bbox ?? placed(deck, sizeOf(root, v), others)) };
}

export function idsWithin(node: Json): string[] {
  if (Array.isArray(node)) return node.flatMap(idsWithin);
  if (!isRaw(node)) return [];
  return [...(typeof node.id === "string" ? [node.id] : []), ...Object.values(node).flatMap(idsWithin)];
}

export function freshIds(root: string, near: readonly Raw[], count: number): string[] {
  const past = ["changes.json", "comments.json"].map(f => join(root, "review", f)).filter(existsSync).map(f => readFileSync(f, "utf8"));
  const seen = [...near.map(raw => JSON.stringify(raw)), ...past].flatMap(text => [...text.matchAll(/"b(\d{1,9})"/g)].map(m => Number(m[1])));
  const top = seen.reduce((a, b) => Math.max(a, b), 0);
  return Array.from({ length: count }, (_, k) => `b${top + 1 + k}`);
}
