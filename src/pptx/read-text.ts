import type { Element } from "@xmldom/xmldom";
import { bulletNode, indentOf, listOf } from "./bullet.ts";
import { DEFAULT_SIZE, LINE_FACTOR } from "./defaults.ts";
import { elements, EMU_PER_PT, find, findAll, inverted, type Tag, walk } from "./oxml.ts";
import { NS } from "./package.ts";
import { ALIGN, ANCHOR, VERTICAL } from "./text.ts";
import { tidyProps, tidyText } from "./tidy.ts";
import type { Json, JsonObject } from "./schema.ts";
import { BODY, PARAGRAPH, RUN, TEXT, unread } from "./unread.ts";
import { colorText, firstTone, scheme, type Tone, toneIn } from "./read-color.ts";
import type { Insets } from "./read-geometry.ts";
import {
  type Draft,
  lose,
  number,
  type Reader,
  round,
  type Scope,
  warnOnce,
  yes,
} from "./reader.ts";

export type Text = Readonly<{ content: Json; props: JsonObject }>;

const DEFAULT_TAB = "914400";
const COMPLEX_SCRIPT = /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Thai}\p{Script=Devanagari}]/u;
const CLEAR: Tone = { name: null, rgb: [1, 1, 1], alpha: 0 };
const ALIGN_NAMES: Readonly<Record<string, string>> = {
  ...inverted(ALIGN),
  justLow: "justify",
  thaiDist: "distributed",
};
export const ANCHOR_NAMES: Readonly<Record<string, string>> = {
  ...inverted(ANCHOR),
  ctr: "center",
  just: "top",
  dist: "top",
};
const VERTICAL_NAMES: Readonly<Record<string, string>> = {
  ...inverted(VERTICAL),
  mongolianVert: "vert",
};
const level = (index: number) => `a:lvl${index + 1}pPr` as Tag;

export function textOf(
  element: Element,
  style: Element | undefined,
  scope: Scope,
  reader: Reader,
  where: string,
  insets: Insets,
): Text {
  const body = find(element, "p:txBody");
  if (!body) return { content: "", props: {} };
  const reference = style && find(style, "a:fontRef");
  const fontRef = reference
    ? { slot: reference.getAttribute("idx") ?? "none", tone: toneIn(reference, reader, undefined) }
    : null;
  return bodyText(body, fontRef, scope, reader, where, insets);
}

export function paragraphsIn(
  body: Element,
  fontRef: FontRef,
  scope: Scope,
  reader: Reader,
  where: string,
): Draft[] {
  const properties = find(body, "a:bodyPr");
  const autofit = properties && find(properties, "a:normAutofit");
  const voice: Voice = {
    list: find(body, "a:lstStyle"),
    fontRef,
    scale: number(autofit, "fontScale", 100000) / 100000,
    tighter: number(autofit, "lnSpcReduction") / 100000,
    scope,
    where,
  };
  return findAll(body, "a:p").map(paragraph => paragraphOf(paragraph, voice, reader));
}

export function isBlank(paragraphs: readonly JsonObject[]): boolean {
  return !paragraphs.some(paragraph =>
    (paragraph.runs as JsonObject[]).some(
      run => run.field !== undefined || String(run.text ?? "").trim(),
    ),
  );
}

function bodyText(
  body: Element,
  fontRef: FontRef,
  scope: Scope,
  reader: Reader,
  where: string,
  insets: Insets,
): Text {
  const properties = find(body, "a:bodyPr");
  const paragraphs = paragraphsIn(body, fontRef, scope, reader, where);
  if (isBlank(paragraphs)) return { content: "", props: {} };
  const inset = reader.page ? sharedIndent(paragraphs, reader, where) : 0;
  const centered =
    yes(properties, "anchorCtr") && paragraphs.some(({ alignment }) => alignment !== "center");
  lose(reader, where, [
    ...unread([properties], BODY),
    ...(centered ? ["整段字在框里左右居中的排法"] : []),
    ...(!reader.page && number(properties, "numCol", 1) > 1 ? ["分栏"] : []),
  ]);
  const props: Draft = {
    v_alignment: ANCHOR_NAMES[properties?.getAttribute("anchor") ?? "t"] ?? "top",
    margin: [
      number(properties, "lIns", 91440) + inset,
      number(properties, "rIns", 91440),
      number(properties, "tIns", 45720),
      number(properties, "bIns", 45720),
    ].map((value, side) => round(value / EMU_PER_PT + insets[side]!)),
  };
  if (properties?.getAttribute("wrap") === "none") props.word_wrap = false;
  const vertical = VERTICAL_NAMES[properties?.getAttribute("vert") ?? ""];
  if (vertical) props.text_dir = vertical;
  if (!reader.page) return { content: paragraphs, props };
  if (properties && find(properties, "a:normAutofit")) props.autofit = "text";
  else if (properties && find(properties, "a:spAutoFit")) props.autofit = "shape";
  if (number(properties, "numCol", 1) > 1) {
    props.columns = number(properties, "numCol");
    if (number(properties, "spcCol"))
      props.column_gap = round(number(properties, "spcCol") / EMU_PER_PT);
  }
  const tidied = tidyText(paragraphs, yes(properties, "spcFirstLastPara"));
  return { content: tidied.content, props: { ...tidied.props, ...tidyProps(props) } };
}

export type FontRef = Readonly<{ slot: string; tone: Tone | null }> | null;
type Voice = Readonly<{
  list: Element | undefined;
  fontRef: FontRef;
  scale: number;
  tighter: number;
  scope: Scope;
  where: string;
}>;

export function sharedIndent(paragraphs: Draft[], reader: Reader, where: string): number {
  const indents = paragraphs.map(
    ({ indent }) => indent as readonly [left: number, first: number] | undefined,
  );
  for (const paragraph of paragraphs) delete paragraph.indent;
  const told = indents.filter((_, index) => (paragraphs[index]!.runs as JsonObject[]).length);
  const [first] = told;
  if (first && told.every(indent => indent?.[0] === first[0] && !indent[1])) return first[0];
  if (told.some(indent => indent && (indent[0] || indent[1])))
    warnOnce(reader, `${where}有几段没有项目符号却有缩进，缩进没搬`);
  return 0;
}

function paragraphOf(paragraph: Element, voice: Voice, reader: Reader): Draft {
  const { list, fontRef, scale, scope, where } = voice;
  const properties = find(paragraph, "a:pPr");
  const depth = number(properties, "lvl");
  const levels = [list, ...reader.textStyles].map(styles => styles && find(styles, level(depth)));
  const nodes = [properties, ...levels];
  const chain = (tag: Tag) => nodes.map(node => node && find(node, tag));
  const attribute = (name: string) =>
    nodes.find(node => node?.getAttribute(name))?.getAttribute(name) ?? "";
  const defaults = chain("a:defRPr");
  const written = elements(paragraph).filter(
    part => ["r", "fld"].includes(part.localName ?? "") && find(part, "a:t")?.textContent,
  );
  const words = written.map(part => find(part, "a:t")!.textContent).join("");
  const tabbed =
    words.includes("\t") &&
    (chain("a:tabLst").some(list => list && elements(list).length) ||
      !["", DEFAULT_TAB].includes(attribute("defTabSz")));
  const foreign =
    COMPLEX_SCRIPT.test(words) &&
    [...written.map(part => find(part, "a:rPr")), ...defaults].some(
      node => node && !["", "+mn-cs"].includes(find(node, "a:cs")?.getAttribute("typeface") ?? ""),
    );
  lose(reader, where, [
    ...unread([paragraph], TEXT),
    ...(written.length ? unread(nodes, PARAGRAPH) : []),
    ...written.flatMap(part => unread([find(part, "a:rPr"), ...defaults], RUN)),
    ...(tabbed ? ["制表位"] : []),
    ...(foreign ? ["阿拉伯文、泰文这类文字的字体"] : []),
    ...(written.some(part => part.getAttribute("type")?.startsWith("datetime"))
      ? ["会自己更新的日期（写成了现在存着的那个日期）"]
      : []),
    ...(!reader.page && written.length && bulletNode(nodes) ? ["项目符号"] : []),
    ...(!reader.page && written.some(part => part.getElementsByTagNameNS(NS.a, "hlinkClick").length)
      ? ["链接"]
      : []),
  ]);
  const runStyle = (own: Element | undefined) => runSt(own, defaults, fontRef, scale, reader);
  const runs: JsonObject[] = elements(paragraph).flatMap((part): JsonObject[] => {
    const own = find(part, "a:rPr");
    const st = runStyle(own);
    const extra: Draft = {};
    const [baseline, spacing] = ["baseline", "spc"].map(name =>
      number(
        [own, ...defaults].find(node => node?.hasAttribute(name)),
        name,
      ),
    );
    if (baseline) extra.baseline = baseline / 1000;
    if (spacing) extra.char_spacing = spacing / 100;
    const href = reader.page && linkOf(own, scope, reader, where);
    if (href) extra.href = href;
    const text = () =>
      st.caps
        ? (find(part, "a:t")?.textContent ?? "").toUpperCase()
        : (find(part, "a:t")?.textContent ?? "");
    if (part.localName === "r") return [{ text: text(), st: st.text, ...extra }];
    if (part.localName === "br") return [{ text: "\n", st: st.text }];
    if (part.localName === "fld")
      return [
        part.getAttribute("type") === "slidenum"
          ? { field: "page", st: st.text, ...extra }
          : { text: text(), st: st.text, ...extra },
      ];
    return [];
  });
  const end = runStyle(find(paragraph, "a:endParaRPr"));
  const out: Draft = { runs, st: end.text };
  const align = ALIGN_NAMES[attribute("algn")];
  if (align) out.alignment = align;
  const first = elements(paragraph).find(part => part.localName === "r");
  const size = first ? runStyle(find(first, "a:rPr")).size : end.size;
  const spacing = chain("a:lnSpc").find(Boolean);
  const percent = spacing && find(spacing, "a:spcPct");
  const fixed = spacing && find(spacing, "a:spcPts");
  if (percent || (voice.tighter && reader.page && !fixed))
    out.line_spacing = round(
      number(percent, "val", 100000) / 100000 - (reader.page ? voice.tighter : 0),
    );
  else if (fixed) out.line_spacing = `${round(number(fixed, "val") / 100)}pt`;
  for (const [tag, key] of [
    ["a:spcBef", "space_before"],
    ["a:spcAft", "space_after"],
  ] as const) {
    const space = chain(tag).find(Boolean);
    const points = space && find(space, "a:spcPts");
    const share = space && find(space, "a:spcPct");
    if (points) out[key] = round(number(points, "val") / 100);
    else if (share) out[key] = round((number(share, "val") / 100000) * size * LINE_FACTOR);
  }
  if (!reader.page) return out;
  const indent = indentOf(attribute),
    bullet = bulletNode(nodes);
  const paint = (holder: Element) => {
    const tone = toneIn(holder, reader, undefined);
    return tone && colorText(tone);
  };
  if (bullet && runs.length)
    Object.assign(
      out,
      listOf(bullet, nodes, indent, depth, size, paint, what =>
        warnOnce(reader, `${where}的${what}`),
      ),
    );
  else out.indent = [indent.left * EMU_PER_PT, indent.first * EMU_PER_PT];
  return out;
}

function linkOf(
  own: Element | undefined,
  scope: Scope,
  reader: Reader,
  where: string,
): string | null {
  const link = own && find(own, "a:hlinkClick");
  if (!link) return null;
  const rel = reader.presentation.pkg
    .rels(scope.part)
    .find(item => item.id === link.getAttributeNS(NS.r, "id"));
  if (rel?.external) return rel.target;
  warnOnce(reader, `${where}有链接指到稿子里别的页，链接没搬`);
  return null;
}

function linkTone(own: Element | undefined, reader: Reader): Tone | null {
  const link = own && find(own, "a:hlinkClick");
  if (
    !reader.page ||
    !link ||
    [...walk(link)].some(node => node.localName === "hlinkClr" && node.getAttribute("val") === "tx")
  )
    return null;
  return scheme("hlink", reader, undefined);
}

export function runSt(
  own: Element | undefined,
  defaults: readonly (Element | undefined)[],
  fontRef: FontRef,
  scale: number,
  reader: Reader,
): Readonly<{ text: string; size: number; caps: boolean }> {
  const [paragraphDefault, shapeList, ...shared] = defaults;
  const chain = [own, paragraphDefault, shapeList];
  const later = shared;
  const attribute = (name: string) =>
    [...chain, ...later].find(node => node?.hasAttribute(name))?.getAttribute(name) ?? null;
  const size = round((Number(attribute("sz") ?? DEFAULT_SIZE * 100) / 100) * scale);
  const flag = (name: string, off: string) => {
    const value = attribute(name);
    return value !== null && value !== off && value !== "0" && value !== "false";
  };
  const fillOfNode = (node: Element | undefined) =>
    node &&
    elements(node).find(child =>
      ["noFill", "solidFill", "gradFill"].includes(child.localName ?? ""),
    );
  const colorNode = chain.map(fillOfNode).find(Boolean);
  const laterNode = later.map(fillOfNode).find(Boolean);
  const tone =
    linkTone(own, reader) ??
    (colorNode
      ? colorNode.localName === "noFill"
        ? hollow(colorNode, reader)
        : firstTone(colorNode, reader)
      : (fontRef?.tone ?? (laterNode ? firstTone(laterNode, reader) : null)));
  const face = (tag: Tag, kind: "lt" | "ea") => {
    const early = chain
      .map(node => node && find(node, tag)?.getAttribute("typeface"))
      .find(Boolean);
    const fromRef =
      fontRef && fontRef.slot !== "none"
        ? `+${fontRef.slot === "major" ? "mj" : "mn"}-${kind}`
        : null;
    const typeface =
      early ??
      fromRef ??
      later.map(node => node && find(node, tag)?.getAttribute("typeface")).find(Boolean) ??
      null;
    const name = typeface && themeFont(typeface, reader);
    return reader.page &&
      typeface?.startsWith("+mn-") &&
      name === (reader.page.minor?.[kind === "lt" ? "latin" : "ea"] ?? null)
      ? null
      : name;
  };
  const parts = [`${size}pt`];
  if (flag("b", "0")) parts.push("bold");
  if (flag("i", "0")) parts.push("italic");
  if (flag("u", "none")) parts.push("underline");
  if (flag("strike", "noStrike")) parts.push("strike");
  const shown = tone ?? scheme("tx1", reader, undefined);
  parts.push(shown ? colorText(shown) : "#tx1");
  const latin = face("a:latin", "lt");
  const ea = face("a:ea", "ea");
  if (latin) parts.push(`lt:${latin}`);
  if (ea) parts.push(`ea:${ea}`);
  return { text: parts.join(", "), size, caps: !!reader.page && attribute("cap") === "all" };
}

function themeFont(typeface: string, reader: Reader): string | null {
  const match = /^\+(mj|mn)-(lt|ea|cs)$/.exec(typeface);
  if (!match) return typeface;
  const fonts = reader.theme.fonts[match[1] === "mj" ? "major" : "minor"];
  return (match[2] === "ea" ? fonts?.ea : match[2] === "lt" ? fonts?.latin : null) || null;
}

function hollow(fill: Element, reader: Reader): Tone {
  const outline = find(fill.parentNode as Element, "a:ln"),
    drawn =
      outline &&
      elements(outline).find(
        child => child.localName === "solidFill" || child.localName === "gradFill",
      );
  return (drawn && firstTone(drawn, reader)) ?? CLEAR;
}
