import { Conflict } from "../deck/pages.ts";
import { parsePaint } from "../pptx/color.ts";
import { type BlockType, blockType } from "../pptx/schema.ts";
import { ValueError } from "../python.ts";
import { isRaw, type Json, type Raw } from "./deck.ts";
import { recorded, STYLED } from "./recorded.ts";
import { leaf, oneOf, type Shape } from "./shape.ts";

type Field = {
  what: string;
  on: readonly BlockType[];
  value: Shape<Json>;
  read: (block: Raw, styles: Raw) => Json;
  write: (block: Raw, value: Json, styles: Raw) => Raw;
};

const SHAPED: readonly BlockType[] = [
  "tbox",
  "rect",
  "circle",
  "ellipse",
  "trapezoid",
  "chevron",
  "home_plate",
  "arrow",
  "arc",
  "barc",
  "pie",
  "preset",
];
const WORDED: readonly BlockType[] = [...SHAPED, "table"];
const LINED: readonly BlockType[] = [...SHAPED, "line", "lines", "path"];

const SIZE = /^\d+(?:\.\d+)?pt$/i;

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const between = (low: number, high: number, unit = "") =>
  leaf(` ${low} 到 ${high} 的数${unit}`, (v): v is number => isNum(v) && v >= low && v <= high);
export const RADIUS = leaf("不小于 0 的数，单位 pt", (v): v is number => isNum(v) && v >= 0);
const PAINT = leaf(
  '颜色，如 "#accent1"；不要边线写 null',
  (v): v is string | null => v === null || (typeof v === "string" && isPaint(v)),
);
const SPACING = leaf(
  ' 0.1 到 100 的数，或 "20pt"',
  (v): v is number | string =>
    (isNum(v) && v >= 0.1 && v <= 100) || (typeof v === "string" && SIZE.test(v)),
);

function isPaint(v: string): boolean {
  try {
    return parsePaint(v) !== null;
  } catch (e) {
    if (e instanceof ValueError) return false;
    throw e;
  }
}

const tokensOf = (st: Json | undefined): string[] =>
  typeof st === "string"
    ? st
        .split(",")
        .map(t => t.trim())
        .filter(Boolean)
    : [];
const unsized = (st: Json | undefined): string[] => tokensOf(st).filter(t => !SIZE.test(t));

function sizeIn(st: Json | undefined, styles: Raw): number | null {
  const size = tokensOf(st)
    .flatMap(t => (t.startsWith("@") ? tokensOf(styles[t.slice(1).trim()]) : [t]))
    .findLast(t => SIZE.test(t));
  return size === undefined ? null : parseFloat(size);
}

function sized(st: Json | undefined, size: number): string {
  const tokens = unsized(st);
  return tokens
    .toSpliced(tokens.findLastIndex(t => t.startsWith("@")) + 1, 0, `${size}pt`)
    .join(", ");
}

const without = (node: Raw, key: string): Raw =>
  Object.fromEntries(Object.entries(node).filter(([k]) => k !== key));

function following(node: Raw, size: number, styles: Raw): Raw {
  if (typeof node.st !== "string") return node;
  const rest = unsized(node.st).join(", ");
  return sizeIn(rest, styles) !== null
    ? { ...node, st: sized(rest, size) }
    : rest
      ? { ...node, st: rest }
      : without(node, "st");
}

function each(node: Json, change: (node: Raw) => Raw): Json {
  if (Array.isArray(node)) return node.map(x => each(x, change));
  return isRaw(node)
    ? change(Object.fromEntries(Object.entries(node).map(([k, v]) => [k, each(v, change)])))
    : node;
}

function inside(block: Raw, change: (node: Raw) => Raw): Raw {
  const kind = blockType(block)!,
    key = kind === "preset" ? "text" : kind;
  return block[key] === undefined ? {} : { [key]: each(block[key], change) };
}

function own(key: string, absent: Json): Pick<Field, "read" | "write"> {
  const read = (block: Raw) => block[key] ?? absent;
  return { read, write: (block, value) => (read(block) === value ? {} : { [key]: value }) };
}

function worded(key: string): Pick<Field, "read" | "write"> {
  return {
    read: block => block[key] ?? null,
    write: (block, value) => ({ [key]: value, ...inside(block, node => without(node, key)) }),
  };
}

const fontSize: Pick<Field, "read" | "write"> = {
  read: (block, styles) => sizeIn(block.st, styles),
  write: (block, value, styles) => ({
    ...(sizeIn(block.st, styles) === value ? {} : { st: sized(block.st, value as number) }),
    ...inside(block, node => following(node, value as number, styles)),
  }),
};

const stroke = own("stroke", "none");

const radius = own("corner_radius", 0);
const clipOf = (block: Raw): Raw => (isRaw(block.clip) ? block.clip : {});
const corner: Pick<Field, "read" | "write"> = {
  read: (block, styles) => radius.read("image" in block ? clipOf(block) : block, styles),
  write: (block, value, styles) => {
    if (!("image" in block)) return radius.write(block, value, styles);
    const clip = clipOf(block),
      changed = radius.write(clip, value, styles);
    if (["circle", "ellipse", "path"].some(k => k in clip))
      throw new Conflict("这张图已经裁成别的形状了，没有圆角能改");
    return Object.keys(changed).length ? { clip: { rect: "", ...clip, ...changed } } : {};
  },
};

export const STYLES: Readonly<Record<string, Field>> = {
  font_size: {
    what: recorded(STYLED.font_size),
    on: WORDED,
    value: between(1, 4000, "，单位 pt"),
    ...fontSize,
  },
  alignment: {
    what: recorded(STYLED.alignment),
    on: WORDED,
    value: oneOf(["left", "center", "right", "justify", "distributed"]),
    ...worded("alignment"),
  },
  line_spacing: {
    what: recorded(STYLED.line_spacing),
    on: WORDED,
    value: SPACING,
    ...worded("line_spacing"),
  },
  corner_radius: {
    what: recorded(STYLED.corner_radius),
    on: ["rect", "image"],
    value: RADIUS,
    ...corner,
  },
  opacity: {
    what: recorded(STYLED.opacity),
    on: [...LINED, "image"],
    value: between(0, 1),
    ...own("opacity", 1),
  },
  stroke: {
    what: recorded(STYLED.stroke),
    on: LINED,
    value: PAINT,
    read: stroke.read,
    write: (block, value, styles) => stroke.write(block, value ?? "none", styles),
  },
  line_width: {
    what: recorded(STYLED.line_width),
    on: LINED,
    value: between(0.1, 1584, "，单位 pt"),
    ...own("line_width", null),
  },
  dash: {
    what: recorded(STYLED.dash),
    on: LINED,
    value: oneOf(["solid", "dashed", "dotted"]),
    ...own("dash", "solid"),
  },
};
