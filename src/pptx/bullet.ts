import type { Element } from "@xmldom/xmldom";
import { elements, EMU_PER_PT } from "./oxml.ts";
import type { Json, JsonObject } from "./schema.ts";
import { DEFAULT_LIST_INDENT } from "./text.ts";

export type Paint = (holder: Element) => string | null;
export type Indent = Readonly<{ left: number; first: number }>;

const LEVELS = 9;
const NUMBER = /^(arabic|alphaLc|alphaUc|romanLc|romanUc)(Period|ParenR|ParenBoth|Plain)$/;
const BASES: Readonly<Record<string, string>> = {
  arabic: "1",
  alphaLc: "a",
  alphaUc: "A",
  romanLc: "i",
  romanUc: "I",
};
const SUFFIXES: Readonly<Record<string, string>> = {
  ParenR: "{})",
  ParenBoth: "({})",
  Plain: "{}",
};
const SYMBOL_FONTS = /^(wingdings|symbol)$/i;
const SYMBOLS: Readonly<Record<string, string>> = {
  "§": "▪",
  v: "❖",
  "Ø": "➢",
  "ü": "✓",
  l: "●",
  n: "■",
  u: "◆",
  q: "❑",
  p: "□",
  "·": "•",
};

export function indentOf(attribute: (name: string) => string): Indent {
  return {
    left: Number(attribute("marL") || 0) / EMU_PER_PT,
    first: Number(attribute("indent") || 0) / EMU_PER_PT,
  };
}

export function bulletNode(chain: readonly (Element | undefined)[]): Element | undefined {
  const found = chain.flatMap(node =>
    node
      ? elements(node).filter(item => /^bu(None|Char|AutoNum|Blip)$/.test(item.localName ?? ""))
      : [],
  )[0];
  return found?.localName === "buNone" ? undefined : found;
}

function placed(
  { left, first }: Indent,
  depth: number,
): Readonly<{ level: number; width: number }> {
  const steps = first < 0 ? Math.min(LEVELS, Math.max(1, Math.round(left / -first))) : depth + 1;
  return { level: steps - 1, width: left / steps || DEFAULT_LIST_INDENT };
}

function nearest(
  chain: readonly (Element | undefined)[],
  names: readonly string[],
): Element | undefined {
  return chain.flatMap(node =>
    node ? elements(node).filter(item => names.includes(item.localName ?? "")) : [],
  )[0];
}

export function listOf(
  bullet: Element,
  chain: readonly (Element | undefined)[],
  indent: Indent,
  depth: number,
  size: number,
  paint: Paint,
  warn: (what: string) => void,
): JsonObject {
  const { level, width } = placed(indent, depth);
  const at: JsonObject =
    width === DEFAULT_LIST_INDENT ? {} : { list_indent: Math.round(width * 100) / 100 };
  const color = nearest(chain, ["buClr", "buClrTx"]),
    scale = nearest(chain, ["buSzPts", "buSzPct", "buSzTx"]);
  const tone = color?.localName === "buClr" ? paint(color) : null;
  const share = Number(scale?.getAttribute("val")?.replace("%", "000") ?? 0);
  const points =
    scale?.localName === "buSzPts"
      ? share / 100
      : scale?.localName === "buSzPct" && share !== 100000
        ? (share / 100000) * size
        : 0;
  const look = [
    ...(points ? [`${Math.round(points * 100) / 100}pt`] : []),
    ...(tone ? [tone] : []),
  ];
  return {
    list:
      bullet.localName === "buAutoNum"
        ? numbered(bullet, level, look, warn)
        : marked(bullet, chain, level, look, warn),
    ...at,
  };
}

function numbered(
  bullet: Element,
  level: number,
  look: readonly string[],
  warn: (what: string) => void,
): Json {
  const type = bullet.getAttribute("type") ?? "arabicPeriod";
  const [, base = "arabic", suffix = "Period"] = NUMBER.exec(type) ?? [];
  if (!NUMBER.test(type)) warn(`编号是 PowerPoint 的「${type}」，搬成了 1. 2. 3.`);
  if (Number(bullet.getAttribute("startAt") ?? 1) !== 1)
    warn(`编号从 ${bullet.getAttribute("startAt")} 开始，搬成了从 1 开始`);
  if (look.length && base === "arabic" && suffix === "Period")
    return { type: "number", level, marker: { st: look.join(", ") } };
  const head = level ? `ol${level}` : "ol";
  if (suffix === "Period") return base === "arabic" ? head : `${head}, ${BASES[base]}`;
  return `${head}, ${BASES[base]}@${SUFFIXES[suffix]}`;
}

function marked(
  bullet: Element,
  chain: readonly (Element | undefined)[],
  level: number,
  look: readonly string[],
  warn: (what: string) => void,
): Json {
  if (bullet.localName === "buBlip") warn("项目符号是图片，搬成了圆点");
  const face = nearest(chain, ["buFont", "buFontTx"])?.getAttribute("typeface") ?? "";
  const given = bullet.getAttribute("char") || "•";
  const char = /[\uF000-\uF0FF]/.test(given)
    ? String.fromCharCode(given.charCodeAt(0) & 0xff)
    : given;
  const known = SYMBOL_FONTS.test(face) ? SYMBOLS[char] : undefined;
  const text = known ?? char,
    font = known || !face || face.startsWith("+") || (text === "•" && face === "Arial") ? "" : face;
  const st = [...look, ...(font ? [font] : [])].join(", ");
  if (look.length || /[,@]/.test(text))
    return { type: "bullet", level, marker: { text, ...(st ? { st } : {}) } };
  const head = level ? `ul${level}` : "ul";
  return text === "•" && !font ? head : `${head}, ${text}${font && `@${font}`}`;
}
