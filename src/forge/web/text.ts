import { cssString } from "../../deck/css.ts";
import type { SchemeRgb } from "../../pptx/theme.ts";
import { isGradient } from "../../pptx/color.ts";
import {
  type Context,
  get,
  margin as marginOf,
  OOXML_DEFAULT_MARGIN,
  textDefaults,
} from "../../pptx/context.ts";
import { lookup, strip, toFloat, truthy } from "../../python.ts";
import { type Block, isObject, type Json } from "../../pptx/schema.ts";
import { mergeStyle, type Style } from "../../pptx/style.ts";
import {
  CJK_LANG,
  type ListSpec,
  type ParagraphSpec,
  parseParagraphs,
  type TextDefaults,
} from "../../pptx/text.ts";
import { LINK } from "./link.ts";
import { colorCss, escapeHtml, gradientCss, px } from "./paint.ts";

export type Look = Readonly<{ latin: string; ea: string; scheme: SchemeRgb }>;
export type Rect = readonly [left: number, top: number, width: number, height: number];

export const DEFAULT_SIZE = 18;
export const LINE_FACTOR = 1.2;
const SHIFTED = 2 / 3;
const INVALID_XML = /[\x00-\x08\x0c\x0e-\x1f]/g;

const AMBIGUOUS = /((?:(?<!\u200d)[§¨°±´¶·×÷‐-‧‰-″‵※℃№Ⅰ-Ⅻ←-↙∀-⋿①-⓿─-╿■-◿☀-⛿])+)/g;
const ALWAYS_EA = /([×÷]+)/g;
const ALIGN: Readonly<Record<string, string>> = {
  left: "left",
  center: "center",
  right: "right",
  justify: "justify",
  distributed: "justify",
};
const SELF: Readonly<Record<string, string>> = {
  left: "flex-start",
  center: "center",
  right: "flex-end",
  justify: "flex-start",
  distributed: "flex-start",
};
const ANCHOR: Readonly<Record<string, string>> = {
  top: "flex-start",
  center: "center",
  middle: "center",
  bottom: "flex-end",
};
const WRITING: Readonly<Record<string, string>> = {
  vert: "vertical-rl",
  cw: "vertical-rl",
  ccw: "sideways-lr",
  stacked: "vertical-lr",
};
const TURNED: Readonly<Record<string, string>> = { cw: "sideways", stacked: "upright" };
const ROMAN: readonly (readonly [number, string])[] = [
  [1000, "m"],
  [900, "cm"],
  [500, "d"],
  [400, "cd"],
  [100, "c"],
  [90, "xc"],
  [50, "l"],
  [40, "xl"],
  [10, "x"],
  [9, "ix"],
  [5, "v"],
  [4, "iv"],
  [1, "i"],
];

export function family(name: string, quote?: "'"): string {
  return cssString(name.replace(/^"(.*)"$/s, "$1"), quote);
}

function faceList(style: Style, look: Look): string {
  const latin = style.font ?? look.latin;
  const ea = style.eaFont ?? look.ea;
  return [latin, ea]
    .filter(name => name)
    .map(name => family(name))
    .join(", ");
}

function fontCss(style: Style, look: Look, underline = false): string {
  const css = [
    `font-family:${faceList(style, look)}`,
    `font-size:${px(style.sizePt ?? DEFAULT_SIZE)}`,
    `font-weight:${style.bold ? 700 : 400}`,
    `font-style:${style.italic ? "italic" : "normal"}`,
  ];
  const decoration = [
    style.underline || underline ? "underline" : "",
    style.strike ? "line-through" : "",
  ]
    .filter(Boolean)
    .join(" ");
  if (decoration) css.push(`text-decoration:${decoration}`);
  const color = style.color ?? { scheme: "tx1", alpha: 1 };
  if (isGradient(color))
    css.push(
      `background:${gradientCss(color, look.scheme)}`,
      "-webkit-background-clip:text",
      "background-clip:text",
      "color:transparent",
    );
  else css.push(`color:${colorCss(color)}`);
  return css.join(";");
}

function points(value: Json): number {
  if (typeof value === "string" && strip(value).toLowerCase().endsWith("pt"))
    return toFloat(strip(value).slice(0, -2));
  return toFloat(value);
}

function lineHeight(spacing: Json, size: number): number {
  if (spacing === null) return LINE_FACTOR * size;
  if (typeof spacing === "string" && strip(spacing).toLowerCase().endsWith("pt"))
    return points(spacing);
  return toFloat(spacing) * LINE_FACTOR * size;
}

function eastAsian(text: string, cjk: boolean, ea: string): string {
  const escaped = escapeHtml(text);
  if (!ea) return escaped;
  return escaped.replace(
    cjk ? AMBIGUOUS : ALWAYS_EA,
    match => `<span style="font-family:${escapeHtml(family(ea))}">${match}</span>`,
  );
}

function roman(value: number): string {
  let rest = value;
  return ROMAN.map(([size, letters]) => {
    const count = Math.floor(rest / size);
    rest -= count * size;
    return letters.repeat(count);
  }).join("");
}

function alpha(value: number): string {
  let rest = value;
  let text = "";
  while (rest > 0) {
    text = String.fromCharCode(97 + ((rest - 1) % 26)) + text;
    rest = Math.floor((rest - 1) / 26);
  }
  return text;
}

function numberText(type: string, value: number): string {
  const base = type.startsWith("alphaLc")
    ? alpha(value)
    : type.startsWith("alphaUc")
      ? alpha(value).toUpperCase()
      : type.startsWith("romanLc")
        ? roman(value)
        : type.startsWith("romanUc")
          ? roman(value).toUpperCase()
          : String(value);
  if (type.endsWith("ParenBoth")) return `(${base})`;
  if (type.endsWith("ParenR")) return `${base})`;
  if (type.endsWith("Plain")) return base;
  return `${base}.`;
}

function bulletHtml(bullet: ListSpec, counter: number, style: Style, look: Look): string {
  const marker = bullet.ordered ? numberText(bullet.numberType, counter) : bullet.marker;
  const markerStyle = mergeStyle(style, {
    ...(bullet.font ? { font: bullet.font } : {}),
    ...(bullet.color ? { color: bullet.color } : {}),
    ...(bullet.sizePt ? { sizePt: bullet.sizePt } : {}),
    underline: false,
    strike: false,
  });
  return `<span class="bu" style="display:inline-block;inline-size:${px(bullet.indent)};text-indent:0;${escapeHtml(fontCss(markerStyle, look))}">${escapeHtml(marker)}</span>`;
}

function sourceParagraphs(content: Json): Json[] {
  if (content === null) return [null];
  if (Array.isArray(content)) {
    const found = content.flatMap(sourceParagraphs);
    return found.length ? found : [null];
  }
  if (isObject(content) && Object.hasOwn(content, "runs")) return [content];
  const text = isObject(content) ? (content.text ?? "") : content;
  return String(text)
    .split("\n")
    .map(() => content);
}

function sourceRuns(paragraph: Json): Json[] {
  return isObject(paragraph) && Array.isArray(paragraph.runs) ? paragraph.runs : [];
}

function runIndexes(paragraph: Json): number[] {
  return sourceRuns(paragraph).flatMap((item, j) => {
    const text = isObject(item) ? (item.text ?? "") : item;
    const field = isObject(item) && truthy(item.field ?? null);
    return String(text)
      .split(/[\v\n]/)
      .flatMap((piece, index) => [
        ...(index ? [j] : []),
        ...(piece.replace(INVALID_XML, "") || field ? [j] : []),
      ]);
  });
}

function baseline(run: Json | undefined): number {
  return isObject(run) && typeof run.baseline === "number" && Number.isFinite(run.baseline)
    ? run.baseline
    : 0;
}

function paragraphHtml(
  spec: ParagraphSpec,
  defaults: TextDefaults,
  look: Look,
  edges: { first: boolean; last: boolean; keep: boolean },
  counter: number,
  wrap: boolean,
  k: number,
  source: Json,
): string {
  const style = mergeStyle(defaults.style, spec.style);
  const spacing = spec.charSpacing === null ? defaults.charSpacing : spec.charSpacing;
  const alignment = truthy(spec.alignment)
    ? spec.alignment
    : truthy(defaults.alignment)
      ? defaults.alignment
      : "left";
  const from = runIndexes(source);
  let endStyle = style;
  const sizes: number[] = [];
  const runs = spec.runs.map((run, index) => {
    const runStyle = mergeStyle(style, run.style);
    endStyle = runStyle;
    const size = runStyle.sizePt ?? DEFAULT_SIZE;
    sizes.push(size);
    if (run.lineBreak) return "<br>";
    const text = run.fieldName === "page" ? String(defaults.pageNumber) : run.text;
    const runSpacing = run.charSpacing === null ? spacing : run.charSpacing;
    const letter = truthy(runSpacing) ? `;letter-spacing:${px(toFloat(runSpacing))}` : "";
    const body = eastAsian(text, run.lang === CJK_LANG, runStyle.eaFont ?? look.ea);
    const field = run.fieldName === "page" ? ` data-field="page"` : "";
    const j = from[index] ?? -1,
      href = run.href !== null && LINK.test(run.href) ? run.href : null;
    const shift = baseline(sourceRuns(source)[j]);
    const shown = shift ? mergeStyle(runStyle, { sizePt: size * SHIFTED }) : runStyle;
    let span = `<span data-r="${k}:${j}"${field}${shift ? ` data-fs="${px(size)}"` : ""} style="${escapeHtml(fontCss(shown, look, href !== null))}${letter}">${body}</span>`;
    if (shift)
      span = `<sup data-b="${shift}" style="vertical-align:${px((size * shift) / 100)};font-size:inherit;line-height:0">${span}</sup>`;
    return href === null
      ? span
      : `<a href="${escapeHtml(href)}" style="color:inherit;text-decoration:inherit">${span}</a>`;
  });
  if (!sizes.length) sizes.push(endStyle.sizePt ?? DEFAULT_SIZE);
  const size = Math.max(...sizes);
  const lineSpacing = spec.lineSpacing === null ? defaults.lineSpacing : spec.lineSpacing;
  const before =
    edges.first && !edges.keep ? 0 : points(spec.spaceBefore ?? defaults.spaceBefore ?? 0);
  const after = edges.last && !edges.keep ? 0 : points(spec.spaceAfter ?? defaults.spaceAfter ?? 0);
  const css = [
    `text-align:${lookup(ALIGN, alignment) ?? "left"}`,
    `line-height:${px(lineHeight(lineSpacing, size))}`,
    `margin-top:${px(before)}`,
    `margin-bottom:${px(after)}`,
    `font-family:${faceList(endStyle, look)}`,
    `font-size:${px(endStyle.sizePt ?? DEFAULT_SIZE)}`,
  ];
  if (alignment === "distributed") css.push("text-align-last:justify");
  if (!wrap)
    css.push(
      "white-space:pre",
      "width:max-content",
      `align-self:${lookup(SELF, alignment) ?? "flex-start"}`,
    );
  const bullet = spec.bullet;
  let head = "";
  if (bullet) {
    const level = Number(bullet.level);
    css.push(
      `padding-inline-start:${px(bullet.indent * (level + 1))}`,
      `text-indent:${px(-bullet.indent)}`,
    );
    head = bulletHtml(
      bullet,
      counter,
      mergeStyle(style, spec.runs.find(run => !run.lineBreak)?.style ?? {}),
      look,
    );
  }
  const body = runs.join("") || "&#8203;";
  return `<div class="p" data-k="${k}" style="${escapeHtml(css.join(";"))}">${head}${body}</div>`;
}

function listNumbers(paragraphs: readonly ParagraphSpec[]): number[] {
  return paragraphs.map((spec, index) => {
    const bullet = spec.bullet;
    if (!bullet?.ordered) return 0;
    let number = 1;
    for (const before of paragraphs.slice(0, index).reverse()) {
      const level = before.bullet?.level ?? 0n;
      if (level > bullet.level) continue;
      if (
        level < bullet.level ||
        !before.bullet?.ordered ||
        before.bullet.numberType !== bullet.numberType
      )
        break;
      number += 1;
    }
    return number;
  });
}

export function paragraphsHtml(
  content: Json,
  defaults: TextDefaults,
  look: Look,
  wrap = true,
): string {
  const paragraphs = parseParagraphs(content),
    sources = sourceParagraphs(content);
  const keep = truthy(defaults.spaceBefore) || truthy(defaults.spaceAfter);
  const numbers = listNumbers(paragraphs);
  return paragraphs
    .map((spec, index) =>
      paragraphHtml(
        spec,
        defaults,
        look,
        { first: index === 0, last: index === paragraphs.length - 1, keep },
        numbers[index]!,
        wrap,
        index,
        sources[index] ?? null,
      ),
    )
    .join("");
}

export function hasText(content: Json): boolean {
  return parseParagraphs(content).some(spec =>
    spec.runs.some(run => run.lineBreak || run.text !== "" || truthy(run.fieldName)),
  );
}

export function textBoxHtml(
  rect: Rect,
  content: Json,
  block: Block,
  ctx: Context,
  look: Look,
  turn = "",
): string {
  if (!hasText(content)) return "";
  const [left, top, width, height] = rect;
  const [l, r, t, b] = marginOf(ctx) ?? OOXML_DEFAULT_MARGIN;
  const wrap = get(ctx, "word_wrap") !== false;
  const anchor = get(ctx, "v_alignment");
  const css = [
    `left:${px(left)}`,
    `top:${px(top)}`,
    `width:${px(width)}`,
    `height:${px(height)}`,
    `padding:${px(t)} ${px(r)} ${px(b)} ${px(l)}`,
    `justify-content:${lookup(ANCHOR, truthy(anchor) ? anchor : "top") ?? "flex-start"}`,
  ];
  const writing = lookup(WRITING, block.text_dir ?? null);
  if (writing) css.push(`writing-mode:${writing}`);
  const turned = lookup(TURNED, block.text_dir ?? null);
  if (turned) css.push(`text-orientation:${turned}`);
  if (turn) css.push(`transform:${turn}`);
  let body = paragraphsHtml(content, textDefaults(ctx), look, wrap);
  const columns = block.columns;
  if ((typeof columns === "number" || typeof columns === "boolean") && Number(columns) >= 2) {
    const gap = block.column_gap;
    body = `<div style="column-count:${Math.trunc(Number(columns))};column-gap:${px(typeof gap === "number" ? gap : 0)};column-fill:auto;max-block-size:100%;orphans:1;widows:1">${body}</div>`;
  }
  return `<div class="tb" style="${escapeHtml(css.join(";"))}">${body}</div>`;
}

export function rectCss(rect: Rect): string {
  return `left:${px(rect[0])};top:${px(rect[1])};width:${px(rect[2])};height:${px(rect[3])}`;
}
