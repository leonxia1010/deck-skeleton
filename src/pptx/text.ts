import type { Element } from "@xmldom/xmldom";
import { type Color, colorElement, fillElement, isGradient, parsePaint } from "./color.ts";
import {
  clear,
  emu,
  find,
  findAll,
  insert,
  iter,
  make,
  remove,
  setText,
  sub,
  xmlValue,
} from "./oxml.ts";
import { NS } from "./package.ts";
import {
  iterate,
  lookup,
  PythonTypeError,
  repr,
  roundInt,
  scaled,
  str,
  strip,
  toFloat,
  toInt,
  truthy,
  typeName,
  ValueError,
} from "../python.ts";
import { isObject, type Json, type JsonObject } from "./schema.ts";
import { mergeStyle, parseSt, type Style } from "./style.ts";

export const LATIN_LANG = "en-US";
export const CJK_LANG = "zh-CN";
export const DEFAULT_LIST_INDENT = 18;
export const BOLD_WEIGHT = 600;

const CJK = /[぀-ヿ㐀-䶿一-鿿豈-﫿가-힯]/;
const INVALID_XML = /[\x00-\x08\x0c\x0e-\x1f]/g;
const LIST_HEAD = /^(ul|ol)(\p{Nd})?$/u;
const ALIGN: Readonly<Record<string, string>> = {
  left: "l",
  center: "ctr",
  right: "r",
  justify: "just",
  distributed: "dist",
};
const ANCHOR: Readonly<Record<string, string>> = {
  top: "t",
  center: "ctr",
  middle: "ctr",
  bottom: "b",
};
const VERTICAL: Readonly<Record<string, string>> = {
  vert: "eaVert",
  cw: "vert",
  ccw: "vert270",
  stacked: "wordArtVert",
};
const FIELDS: Readonly<Record<string, string>> = {
  page: "slidenum",
  date: "datetime1",
  datetime: "datetime1",
};
const NUMBER_BASE: Readonly<Record<string, string>> = {
  "1": "arabic",
  a: "alphaLc",
  A: "alphaUc",
  i: "romanLc",
  I: "romanUc",
};
const NUMBER_SUFFIX: Readonly<Record<string, string>> = {
  "{}.": "Period",
  "{})": "ParenR",
  "({})": "ParenBoth",
  "{}": "Plain",
};
const HYPERLINK_COLOR_EXT = "{A12FA001-AC4F-418D-AE19-62706E023703}";
const HYPERLINK_COLOR_NS = "http://schemas.microsoft.com/office/drawing/2018/hyperlinkcolor";

export type TextDefaults = Readonly<{
  style: Style;
  alignment: Json;
  lineSpacing: Json;
  spaceBefore: Json;
  spaceAfter: Json;
  charSpacing: Json;
  pageNumber: number;
  link: ((url: string) => string) | null;
}>;

export type ListSpec = Readonly<{
  ordered: boolean;
  level: bigint;
  marker: string;
  numberType: string;
  font: string | null;
  color: Color | null;
  sizePt: number | null;
  indent: number;
}>;

export type RunSpec = Readonly<{
  text: string;
  style: Style;
  fieldName: Json;
  lineBreak: boolean;
  charSpacing: Json;
  lang: string;
  href: string | null;
  baseline: number;
}>;

export type ParagraphSpec = Readonly<{
  runs: readonly RunSpec[];
  style: Style;
  alignment: Json;
  lineSpacing: Json;
  spaceBefore: Json;
  spaceAfter: Json;
  charSpacing: Json;
  bullet: ListSpec | null;
}>;

export type BodyOptions = Readonly<{
  margin: readonly [number, number, number, number] | null;
  vAlignment?: Json;
  wordWrap?: Json;
  autofit?: Json;
  columns?: Json;
  columnGap?: Json;
  textDir?: Json;
}>;

const EMPTY_PARAGRAPH: ParagraphSpec = {
  runs: [],
  style: {},
  alignment: null,
  lineSpacing: null,
  spaceBefore: null,
  spaceAfter: null,
  charSpacing: null,
  bullet: null,
};
const LIST_DEFAULTS = {
  ordered: false,
  level: 0n,
  marker: "•",
  numberType: "arabicPeriod",
  font: null,
  color: null,
  sizePt: null,
} as const;

function get(node: JsonObject, key: string, fallback: Json = null): Json {
  return Object.hasOwn(node, key) ? node[key]! : fallback;
}

function partition(text: string, separator: string): [string, string] {
  const at = text.indexOf(separator);
  return at < 0 ? [text, ""] : [text.slice(0, at), text.slice(at + separator.length)];
}

function isUnset(style: Style): boolean {
  return Object.values(style).every(value => value === undefined);
}

function isEmptyParagraph(spec: ParagraphSpec): boolean {
  return (
    spec.runs.length === 0 &&
    isUnset(spec.style) &&
    [
      spec.alignment,
      spec.lineSpacing,
      spec.spaceBefore,
      spec.spaceAfter,
      spec.charSpacing,
      spec.bullet,
    ].every(value => value === null)
  );
}

function parseList(value: Json, indent: Json): ListSpec | null {
  if (value === null || value === false) return null;
  const baseIndent = indent === null ? DEFAULT_LIST_INDENT : toFloat(indent);
  if (isObject(value)) return listFromObject(value, baseIndent);
  if (typeof value !== "string") throw new ValueError(`invalid list spec ${repr(value)}`);
  const [head, rest] = partition(value, ",");
  const match = LIST_HEAD.exec(strip(head));
  if (!match) throw new ValueError(`invalid list spec ${repr(value)}`);
  const level = match[2] ? toInt(match[2]) : 0n;
  const [rawMarker, rawExtra] = partition(rest, "@");
  const marker = strip(rawMarker);
  const extra = strip(rawExtra);
  if (match[1] === "ul")
    return {
      ...LIST_DEFAULTS,
      level,
      marker: marker || "•",
      font: extra || null,
      indent: baseIndent,
    };
  const base = lookup(NUMBER_BASE, marker || "1") ?? "arabic";
  let suffix = lookup(NUMBER_SUFFIX, extra || "{}.") ?? "Period";
  if (suffix === "Plain" && base !== "arabic") suffix = "Period";
  return { ...LIST_DEFAULTS, ordered: true, level, numberType: base + suffix, indent: baseIndent };
}

function listFromObject(value: JsonObject, indent: number): ListSpec {
  const marker = get(value, "marker");
  const markerText = isObject(marker) ? get(marker, "text") : marker;
  const markerStyle = isObject(marker) ? parseSt(get(marker, "st")) : {};
  const type = get(value, "type");
  const ordered = type === "number" || type === "ordered" || type === "ol";
  const level = toInt(get(value, "level", 0));
  const text = truthy(markerText) ? str(markerText) : "•";
  return {
    ordered,
    level,
    marker: text,
    numberType: LIST_DEFAULTS.numberType,
    font: markerStyle.font ?? null,
    color: markerStyle.color && !isGradient(markerStyle.color) ? markerStyle.color : null,
    sizePt: markerStyle.sizePt ?? null,
    indent: toFloat(get(value, "list_indent", indent)),
  };
}

export function parseParagraphs(content: Json): ParagraphSpec[] {
  if (content === null) return [EMPTY_PARAGRAPH];
  if (Array.isArray(content)) {
    const paragraphs = content.flatMap(parseParagraphs);
    return paragraphs.length ? paragraphs : [EMPTY_PARAGRAPH];
  }
  if (isObject(content)) return paragraphsFromObject(content);
  return str(content)
    .split("\n")
    .map(line => ({ ...EMPTY_PARAGRAPH, runs: runs(line) }));
}

export function plainText(content: Json): string {
  return parseParagraphs(content)
    .map(paragraph => paragraph.runs.map(run => (run.lineBreak ? "\n" : run.text)).join(""))
    .join("\n");
}

function runs(
  text: string,
  style: Style = {},
  fieldName: Json = null,
  charSpacing: Json = null,
  href: string | null = null,
  baseline = 0,
): RunSpec[] {
  const lang = CJK.test(text) ? CJK_LANG : LATIN_LANG;
  const found: RunSpec[] = [];
  text.split(/[\v\n]/).forEach((piece, index) => {
    if (index)
      found.push({
        text: "",
        style,
        fieldName: null,
        lineBreak: true,
        charSpacing,
        lang,
        href: null,
        baseline: 0,
      });
    const cleaned = piece.replace(INVALID_XML, "");
    if (cleaned || truthy(fieldName))
      found.push({
        text: cleaned,
        style,
        fieldName,
        lineBreak: false,
        charSpacing,
        lang,
        href,
        baseline,
      });
  });
  return found;
}

function styled(node: JsonObject): Style {
  let style = parseSt(get(node, "st"));
  const color = get(node, "color");
  if (typeof color === "string") {
    const paint = parsePaint(color);
    if (paint !== null) style = mergeStyle(style, { color: paint });
  }
  const weight = get(node, "weight");
  if ((typeof weight === "number" || typeof weight === "boolean") && style.bold === undefined)
    style = mergeStyle(style, { bold: Number(weight) >= BOLD_WEIGHT });
  return style;
}

function paragraphsFromObject(node: JsonObject): ParagraphSpec[] {
  const shared = {
    style: styled(node),
    alignment: get(node, "alignment"),
    lineSpacing: get(node, "line_spacing"),
    spaceBefore: get(node, "space_before"),
    spaceAfter: get(node, "space_after"),
    charSpacing: get(node, "char_spacing"),
    bullet: parseList(get(node, "list"), get(node, "list_indent")),
  };
  if (Object.hasOwn(node, "runs")) {
    const found = iterate(node.runs!).flatMap(item => {
      if (!isObject(item)) return runs(str(item));
      const href = get(item, "href"),
        baseline = get(item, "baseline");
      return runs(
        str(get(item, "text", "")),
        styled(item),
        get(item, "field"),
        get(item, "char_spacing"),
        typeof href === "string" && href ? href : null,
        typeof baseline === "number" && Number.isFinite(baseline) ? baseline : 0,
      );
    });
    return [{ ...shared, runs: found }];
  }
  return str(get(node, "text", ""))
    .split("\n")
    .map(line => ({ ...shared, runs: runs(line) }));
}

export function writeText(
  txBody: Element,
  content: Json,
  defaults: TextDefaults,
  bareWhenEmpty = true,
): void {
  findAll(txBody, "a:p").forEach(remove);
  const paragraphs = parseParagraphs(content);
  if (bareWhenEmpty && paragraphs.length === 1 && isEmptyParagraph(paragraphs[0]!)) {
    sub(sub(txBody, "a:p"), "a:endParaRPr");
    return;
  }
  for (const spec of paragraphs) txBody.appendChild(paragraphElement(txBody, spec, defaults));
  const body = find(txBody, "a:bodyPr");
  if (body && (truthy(defaults.spaceBefore) || truthy(defaults.spaceAfter)))
    body.setAttribute("spcFirstLastPara", "1");
}

function atLeastTwo(columns: Json): boolean {
  if (typeof columns === "number" || typeof columns === "boolean") return Number(columns) >= 2;
  throw new PythonTypeError(
    `'>=' not supported between instances of '${typeName(columns)}' and 'int'`,
  );
}

export function configureBody(txBody: Element, options: BodyOptions): void {
  let body = find(txBody, "a:bodyPr");
  if (!body) {
    body = make(txBody.ownerDocument!, "a:bodyPr");
    insert(txBody, 0, body);
  }
  clear(body);
  if (options.margin !== null)
    (["lIns", "rIns", "tIns", "bIns"] as const).forEach((name, index) =>
      body.setAttribute(name, xmlValue(emu(options.margin![index]!))),
    );
  body.setAttribute("wrap", options.wordWrap === false ? "none" : "square");
  const anchor = options.vAlignment ?? null;
  body.setAttribute("anchor", lookup(ANCHOR, truthy(anchor) ? anchor : "top") ?? "t");
  const vertical = lookup(VERTICAL, options.textDir ?? null);
  if (vertical) body.setAttribute("vert", vertical);
  const columns = options.columns ?? null;
  if (truthy(columns) && atLeastTwo(columns)) {
    body.setAttribute("numCol", BigInt(Math.trunc(Number(columns))).toString());
    const gap = options.columnGap ?? null;
    if (gap !== null) body.setAttribute("spcCol", xmlValue(scaled(gap, 12700)));
  }
  if (options.autofit === "shape") sub(body, "a:spAutoFit");
  else if (options.autofit === "text") sub(body, "a:normAutofit");
}

function first(...values: Json[]): Json {
  return values.find(value => value !== null)!;
}

function paragraphElement(txBody: Element, spec: ParagraphSpec, defaults: TextDefaults): Element {
  const style = mergeStyle(defaults.style, spec.style);
  const spacing = spec.charSpacing === null ? defaults.charSpacing : spec.charSpacing;
  const alignment = truthy(spec.alignment)
    ? spec.alignment
    : truthy(defaults.alignment)
      ? defaults.alignment
      : "left";
  const paragraph = make(txBody.ownerDocument!, "a:p");
  const properties = sub(paragraph, "a:pPr", { algn: lookup(ALIGN, alignment) ?? "l", rtl: "0" });

  const bullet = spec.bullet;
  if (bullet) {
    properties.setAttribute("marL", xmlValue(emu(bullet.indent * Number(bullet.level + 1n))));
    properties.setAttribute("indent", xmlValue(-emu(bullet.indent)));
    if (bullet.level)
      properties.setAttribute("lvl", (bullet.level < 8n ? bullet.level : 8n).toString());
  }

  const lineSpacing = spec.lineSpacing === null ? defaults.lineSpacing : spec.lineSpacing;
  if (lineSpacing !== null) spacingElement(properties, "a:lnSpc", lineSpacing, true);
  spacingElement(properties, "a:spcBef", first(spec.spaceBefore, defaults.spaceBefore, 0), false);
  spacingElement(properties, "a:spcAft", first(spec.spaceAfter, defaults.spaceAfter, 0), false);
  if (bullet) bulletProperties(properties, bullet);

  let endStyle = style;
  let endLang = LATIN_LANG;
  for (const run of spec.runs) {
    const runStyle = mergeStyle(style, run.style);
    const runSpacing = run.charSpacing === null ? spacing : run.charSpacing;
    endStyle = runStyle;
    endLang = run.lang;
    if (run.lineBreak) {
      sub(paragraph, "a:br").appendChild(
        runProperties(paragraph, "a:rPr", runStyle, run.lang, runSpacing),
      );
      continue;
    }
    const fieldType = lookup(FIELDS, truthy(run.fieldName) ? run.fieldName : "");
    const text = run.fieldName === "page" ? String(defaults.pageNumber) : run.text;
    const holder = fieldType
      ? sub(paragraph, "a:fld", { id: `{${crypto.randomUUID().toUpperCase()}}`, type: fieldType })
      : sub(paragraph, "a:r");
    const runElement = runProperties(paragraph, "a:rPr", runStyle, run.lang, runSpacing);
    if (run.baseline) runElement.setAttribute("baseline", xmlValue(roundInt(run.baseline * 1000)));
    if (run.href && defaults.link !== null)
      runElement.appendChild(hyperlink(paragraph, defaults.link(run.href)));
    holder.appendChild(runElement);
    setText(sub(holder, "a:t"), text);
  }
  paragraph.appendChild(runProperties(paragraph, "a:endParaRPr", endStyle, endLang, spacing));
  return paragraph;
}

export function markLanguage(root: Element, lang: string): void {
  for (const holder of [...iter(root, ["a:r", "a:br", "a:fld"])]) {
    if (!find(holder, "a:rPr")) insert(holder, 0, make(root.ownerDocument!, "a:rPr"));
  }
  for (const properties of [...iter(root, ["a:rPr", "a:endParaRPr", "a:defRPr"])]) {
    properties.setAttribute("lang", lang);
    properties.setAttribute("altLang", LATIN_LANG);
  }
}

function hyperlink(near: Element, relationshipId: string): Element {
  const doc = near.ownerDocument!;
  const link = make(doc, "a:hlinkClick");
  link.setAttributeNS(NS.r, "r:id", relationshipId);
  const extension = sub(sub(link, "a:extLst"), "a:ext", { uri: HYPERLINK_COLOR_EXT });
  const color = doc.createElementNS(HYPERLINK_COLOR_NS, "ahyp:hlinkClr");
  color.setAttribute("val", "tx");
  extension.appendChild(color);
  return link;
}

function points(value: Json): number | null {
  if (typeof value === "string" && strip(value).toLowerCase().endsWith("pt"))
    return toFloat(strip(value).slice(0, -2));
  return null;
}

function spacingElement(
  properties: Element,
  tag: "a:lnSpc" | "a:spcBef" | "a:spcAft",
  value: Json,
  asMultiple: boolean,
): void {
  const holder = sub(properties, tag);
  const given = points(value);
  if (given === null && asMultiple)
    sub(holder, "a:spcPct", { val: roundInt(toFloat(value) * 100000) });
  else sub(holder, "a:spcPts", { val: roundInt((given === null ? toFloat(value) : given) * 100) });
}

function bulletProperties(properties: Element, bullet: ListSpec): void {
  if (bullet.color)
    sub(properties, "a:buClr").appendChild(colorElement(properties.ownerDocument!, bullet.color));
  if (bullet.sizePt) sub(properties, "a:buSzPts", { val: roundInt(bullet.sizePt * 100) });
  if (bullet.font) sub(properties, "a:buFont", { typeface: bullet.font });
  if (bullet.ordered) sub(properties, "a:buAutoNum", { type: bullet.numberType });
  else sub(properties, "a:buChar", { char: bullet.marker });
}

function runProperties(
  near: Element,
  tag: "a:rPr" | "a:endParaRPr",
  style: Style,
  lang: string,
  charSpacing: Json,
): Element {
  const spc = scaled(truthy(charSpacing) ? charSpacing : 0, 100);
  const element = make(near.ownerDocument!, tag, {
    lang,
    b: style.bold ? "1" : "0",
    i: style.italic ? "1" : "0",
    u: style.underline ? "sng" : "none",
    strike: style.strike ? "sngStrike" : "noStrike",
    spc,
  });
  if (style.sizePt) element.setAttribute("sz", xmlValue(roundInt(style.sizePt * 100)));
  if (style.color) element.appendChild(fillElement(near.ownerDocument!, style.color));
  if (style.font) sub(element, "a:latin", { typeface: style.font });
  if (style.eaFont) sub(element, "a:ea", { typeface: style.eaFont });
  if (style.csFont) sub(element, "a:cs", { typeface: style.csFont });
  return element;
}
