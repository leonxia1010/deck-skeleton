import { type Paint, parsePaint } from "./color.ts";
import { toFloat } from "../python.ts";
import type { Placed } from "./qc.ts";
import type { Block, Json, JsonObject } from "./schema.ts";
import { mergeStyle, parseSt, type Style } from "./style.ts";
import type { SchemeRgb } from "./theme.ts";
import type { TextDefaults } from "./text.ts";

export const INHERITED_PROPS = [
  "fill",
  "stroke",
  "line_width",
  "dash",
  "alignment",
  "v_alignment",
  "line_spacing",
  "space_before",
  "space_after",
  "char_spacing",
  "margin",
  "margin_left",
  "margin_right",
  "margin_top",
  "margin_bottom",
  "word_wrap",
  "autofit",
] as const;

export type InheritedProp = (typeof INHERITED_PROPS)[number];
export type Props = Readonly<Partial<Record<InheritedProp, Json>>>;
export type BBox = readonly [number, number, number, number];
export type Margin = readonly [number, number, number, number];

export const OOXML_DEFAULT_MARGIN: Margin = [7.2, 7.2, 3.6, 3.6];

export type RenderEnv = Readonly<{
  baseDir: string;
  assetDirs: readonly string[];
  deckRoot: string | null;
  slideWidth: number;
  slideHeight: number;
  warnings: string[];
  placed: Placed[];
  scheme: SchemeRgb;
}>;

export type Context = Readonly<{
  env: RenderEnv;
  slideNumber: number;
  pageNumber: number;
  style: Style;
  props: Props;
  offset: readonly [number, number];
  path: string;
  link: ((url: string) => string) | null;
  parked: boolean;
  grouped: boolean;
}>;

export function rootContext(env: RenderEnv): Context {
  return {
    env,
    slideNumber: 0,
    pageNumber: 0,
    style: {},
    props: {},
    offset: [0, 0],
    path: "blocks",
    link: null,
    parked: false,
    grouped: false,
  };
}

const MARGIN_SIDES = ["margin_left", "margin_right", "margin_top", "margin_bottom"] as const;
const BOX_KEYS = ["left", "top", "width", "height"] as const;

export function child(ctx: Context, node: JsonObject, path?: string): Context {
  const own = Object.fromEntries(
    INHERITED_PROPS.filter(key => Object.hasOwn(node, key)).map(key => [key, node[key]!]),
  );
  return {
    ...ctx,
    style: mergeStyle(ctx.style, parseSt(node.st)),
    props: { ...ctx.props, ...own },
    path: path ?? ctx.path,
    parked: ctx.parked || node._off === true,
  };
}

export function get(ctx: Context, key: InheritedProp): Json {
  return ctx.props[key] ?? null;
}

export function textDefaults(ctx: Context): TextDefaults {
  return {
    style: ctx.style,
    alignment: get(ctx, "alignment"),
    lineSpacing: get(ctx, "line_spacing"),
    spaceBefore: get(ctx, "space_before"),
    spaceAfter: get(ctx, "space_after"),
    charSpacing: get(ctx, "char_spacing"),
    pageNumber: ctx.pageNumber,
    link: ctx.link,
  };
}

export function paint(ctx: Context, key: InheritedProp): Paint | null {
  const value = ctx.props[key];
  return typeof value === "string" ? parsePaint(value) : null;
}

export function margin(ctx: Context): Margin | null {
  const base = ctx.props.margin;
  const given = Array.isArray(base) && base.length === 4;
  const overrides = MARGIN_SIDES.map(side => ctx.props[side] ?? null);
  if (!given && overrides.every(override => override === null)) return null;
  const sides: readonly Json[] = given ? base : OOXML_DEFAULT_MARGIN;
  const [left, right, top, bottom] = sides.map((side, index) => toFloat(overrides[index] ?? side));
  return [left!, right!, top!, bottom!];
}

export function resolveBbox(block: Block): BBox | null {
  const bbox = block.bbox;
  const values = BOX_KEYS.map((key, index) =>
    Object.hasOwn(block, key)
      ? block[key]
      : Array.isArray(bbox) && bbox.length === 4
        ? bbox[index]
        : null,
  );
  const numbers = values.filter(value => typeof value === "number");
  return numbers.length === 4 ? [numbers[0]!, numbers[1]!, numbers[2]!, numbers[3]!] : null;
}

export function warn(ctx: Context, message: string): void {
  ctx.env.warnings.push(`[slide ${ctx.slideNumber}] ${ctx.path}: ${message}`);
}

export function record(ctx: Context, bbox: BBox, hasText: boolean, id: string | null): void {
  if (ctx.parked) return;
  const onSlide = [bbox[0] + ctx.offset[0], bbox[1] + ctx.offset[1], bbox[2], bbox[3]] as const;
  ctx.env.placed.push({ slide: ctx.slideNumber, path: ctx.path, id, bbox: onSlide, hasText });
}
