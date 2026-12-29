import { SPACE, splitWhitespace, strip } from "../python.ts";
import { S } from "./chars.ts";
import { DeckError } from "./error.ts";
import { norm } from "./text.ts";
import entityTable from "./entities.json";

export type Attr = readonly [name: string, value: string | null];

export interface Element {
  readonly tag: string;
  readonly attrs: readonly Attr[];
  readonly raw: string;
  readonly start: number;
  readonly openEnd: number;
  readonly closeStart: number;
  readonly end: number;
  readonly parent: Element | null;
  readonly children: readonly Node[];
}

export type Node = Element | string;

export type Mark = { start: number; end: number; tagEnd: number; value: string; tag: string };

type Token =
  | { kind: "open"; tag: string; attrs: Attr[]; start: number; raw: string; selfClosing: boolean }
  | { kind: "close"; tag: string; start: number }
  | { kind: "text"; text: string };

type Building = { -readonly [K in keyof Element]: Element[K] } & {
  parent: Building | null;
  children: Node[];
};

const set = (...names: string[]): ReadonlySet<string> => new Set(names);

export const VOID = set(
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "source",
  "track",
  "wbr",
);
export const BLOCKS = set(
  "address",
  "article",
  "aside",
  "blockquote",
  "div",
  "dl",
  "fieldset",
  "figure",
  "footer",
  "form",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "header",
  "hr",
  "main",
  "nav",
  "ol",
  "p",
  "pre",
  "section",
  "table",
  "ul",
);
export const INLINE = set(
  "a",
  "abbr",
  "b",
  "bdi",
  "bdo",
  "br",
  "cite",
  "code",
  "del",
  "dfn",
  "em",
  "i",
  "ins",
  "kbd",
  "mark",
  "q",
  "s",
  "samp",
  "small",
  "span",
  "strong",
  "sub",
  "sup",
  "time",
  "u",
  "var",
  "wbr",
);
export const CONTAINERS = set(
  "article",
  "aside",
  "div",
  "dl",
  "figure",
  "footer",
  "header",
  "main",
  "nav",
  "ol",
  "section",
  "table",
  "tbody",
  "tfoot",
  "thead",
  "tr",
  "ul",
);
export const OPAQUE = set("math", "script", "style", "svg", "template");
export const CELLS = set("td", "th");

const IMPLIED_END: ReadonlyMap<
  string,
  readonly [closes: ReadonlySet<string>, within: ReadonlySet<string>]
> = new Map([
  ["li", [set("li"), set("ul", "ol")]],
  ["td", [CELLS, set("tr", "table")]],
  ["th", [CELLS, set("tr", "table")]],
  ["tr", [set("tr"), set("table", "tbody", "thead", "tfoot")]],
]);

const TAG_NAME = String.raw`[a-zA-Z][^\t\n\r\f />\x00]*`;
const GAP = `(?:${S}|/(?!>))*`;
const ATTR_NAME = `(?<=['"${SPACE}/])[^${SPACE}/>][^${SPACE}/=>]*`;
const ATTR_VALUE = `('[^']*'|"[^"]*"|(?!['"])[^>${SPACE}]*)`;
const anchored = (source: string, flags = "") => new RegExp(source, "y" + flags);
const searching = (source: string, flags = "") => new RegExp(source, "g" + flags);

const TAG_FIND = anchored(`(${TAG_NAME})${GAP}`);
const ATTR_FIND = anchored(`(${ATTR_NAME})(${S}*=+${S}*${ATTR_VALUE})?${GAP}`);
const START_TAG_END = anchored(
  `<${TAG_NAME}(?:[${SPACE}/]*(?:${ATTR_NAME}(?:${S}*=+${S}*${ATTR_VALUE}${S}*)?${GAP})*)?${S}*`,
);
const END_TAG_FIND = anchored(`</${S}*([a-zA-Z][-.a-zA-Z0-9:_]*)${S}*>`);
const DECL_NAME = anchored(`[a-zA-Z][-_.a-zA-Z0-9]*${S}*`);
const COMMENT_CLOSE = searching(`--${S}*>`);
const SECTION_CLOSE = searching(String.raw`\]${S}*\]${S}*>`);
const MS_SECTION_CLOSE = searching(String.raw`\]${S}*>`);
const RAW_TEXT_END: ReadonlyMap<string, RegExp> = new Map(
  ["script", "style"].map(tag => [tag, searching(`</${S}*${tag}${S}*>`, "iu")]),
);
const MARKED_SECTIONS: ReadonlyMap<string, RegExp> = new Map([
  ...["temp", "cdata", "ignore", "include", "rcdata"].map(name => [name, SECTION_CLOSE] as const),
  ...["if", "else", "endif"].map(name => [name, MS_SECTION_CLOSE] as const),
]);

const ENTITIES: ReadonlyMap<string, string> = new Map(Object.entries(entityTable));
const CHARREF = /&(#[0-9]+;?|#[xX][0-9a-fA-F]+;?|[^\t\n\f <&#;]{1,32};?)/g;
const WINDOWS_1252 =
  "\u20ac\x81\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\x8d\u017d\x8f\x90\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\x9d\u017e\u0178";

function codepoint(num: number): string {
  if (num === 0) return "\ufffd";
  if (num === 0x0d) return "\r";
  if (num >= 0x80 && num <= 0x9f) return WINDOWS_1252[num - 0x80]!;
  if ((num >= 0xd800 && num <= 0xdfff) || num > 0x10ffff) return "\ufffd";
  const dropped =
    (num >= 0x1 && num <= 0x8) ||
    num === 0xb ||
    (num >= 0xe && num <= 0x1f) ||
    num === 0x7f ||
    (num >= 0xfdd0 && num <= 0xfdef) ||
    (num & 0xffff) >= 0xfffe;
  return dropped ? "" : String.fromCodePoint(num);
}

function charref(ref: string): string {
  if (ref[0] === "#")
    return codepoint(
      ref[1] === "x" || ref[1] === "X" ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10),
    );
  const whole = ENTITIES.get(ref);
  if (whole !== undefined) return whole;
  for (let x = ref.length - 1; x > 1; x--) {
    const head = ENTITIES.get(ref.slice(0, x));
    if (head !== undefined) return head + ref.slice(x);
  }
  return "&" + ref;
}

export function unescape(text: string): string {
  return text.includes("&") ? text.replace(CHARREF, (_, ref: string) => charref(ref)) : text;
}

function search(re: RegExp, src: string, from: number): RegExpExecArray | null {
  re.lastIndex = from;
  return re.exec(src);
}

function tokens(src: string): Token[] {
  const out: Token[] = [];
  const n = src.length;
  const mode: { rawText: { tag: string; end: RegExp } | null } = { rawText: null };

  const data = (text: string) => out.push({ kind: "text", text });
  const content = (text: string) => data(mode.rawText ? text : unescape(text));
  const afterGt = (from: number) => {
    const gt = src.indexOf(">", from);
    return gt < 0 ? -1 : gt + 1;
  };
  const matchEnd = (m: RegExpExecArray | null) => (m ? m.index + m[0].length : -1);

  const wholeStartTag = (i: number) => {
    const j = matchEnd(search(START_TAG_END, src, i));
    const next = src.slice(j, j + 1);
    if (next === ">") return j + 1;
    if (next === "/") return src.startsWith("/>", j) ? j + 2 : -1;
    if (next === "" || /[a-zA-Z=/]/.test(next)) return -1;
    return j > i ? j : i + 1;
  };

  const startTag = (i: number) => {
    const endpos = wholeStartTag(i);
    if (endpos < 0) return endpos;
    const raw = src.slice(i, endpos);
    const name = search(TAG_FIND, src, i + 1)!;
    const tag = name[1]!.toLowerCase();
    const attrs: Attr[] = [];
    let k = TAG_FIND.lastIndex;
    while (k < endpos) {
      const m = search(ATTR_FIND, src, k);
      if (!m) break;
      attrs.push([m[1]!.toLowerCase(), attrValue(m[2], m[3])]);
      k = ATTR_FIND.lastIndex;
    }
    const close = strip(src.slice(k, endpos));
    if (close !== ">" && close !== "/>") {
      data(raw);
      return endpos;
    }
    const selfClosing = close === "/>";
    out.push({ kind: "open", tag, attrs, start: i, raw, selfClosing });
    const end = RAW_TEXT_END.get(tag);
    if (end && !selfClosing) mode.rawText = { tag, end };
    return endpos;
  };

  const endTag = (i: number) => {
    const gtpos = afterGt(i + 1);
    if (gtpos < 0) return -1;
    const m = search(END_TAG_FIND, src, i);
    if (!m) {
      if (mode.rawText) {
        data(src.slice(i, gtpos));
        return gtpos;
      }
      const name = search(TAG_FIND, src, i + 2);
      if (!name) return src.startsWith("</>", i) ? i + 3 : afterGt(i + 2);
      out.push({ kind: "close", tag: name[1]!.toLowerCase(), start: i });
      return afterGt(TAG_FIND.lastIndex);
    }
    const tag = m[1]!.toLowerCase();
    if (mode.rawText && tag !== mode.rawText.tag) {
      data(src.slice(i, gtpos));
      return gtpos;
    }
    out.push({ kind: "close", tag, start: i });
    mode.rawText = null;
    return gtpos;
  };

  const markedSection = (i: number) => {
    const at = i + 3;
    if (at === n) return -1;
    const m = search(DECL_NAME, src, at);
    if (!m)
      throw new DeckError(
        `页面里有骨架不认识的写法 ${src.slice(i, i + 20).split("\n", 1)[0]}，<![ 后面不是名字。删掉它，或改成注释 <!-- … -->`,
      );
    if (at + m[0].length === n) return -1;
    const name = strip(m[0]).toLowerCase();
    const close = MARKED_SECTIONS.get(name);
    if (!close)
      throw new DeckError(`页面里有骨架不认识的写法 <![${name}，删掉它，或改成注释 <!-- … -->`);
    return matchEnd(search(close, src, at));
  };

  const declaration = (i: number) => {
    if (src.startsWith("<![", i)) return markedSection(i);
    if (src.slice(i, i + 9).toLowerCase() === "<!doctype") return afterGt(i + 9);
    return afterGt(i + 2);
  };

  let i = 0;
  while (i < n) {
    let j: number;
    if (mode.rawText) {
      const m = search(mode.rawText.end, src, i);
      if (!m) break;
      j = m.index;
    } else {
      j = src.indexOf("<", i);
      if (j < 0) j = n;
    }
    if (i < j) content(src.slice(i, j));
    i = j;
    if (i === n) break;
    let k: number;
    if (/[a-zA-Z]/.test(src[i + 1] ?? "")) k = startTag(i);
    else if (src.startsWith("</", i)) k = endTag(i);
    else if (src.startsWith("<!--", i)) k = matchEnd(search(COMMENT_CLOSE, src, i + 4));
    else if (src.startsWith("<?", i)) k = afterGt(i + 2);
    else if (src.startsWith("<!", i)) k = declaration(i);
    else if (i + 1 < n) {
      data("<");
      k = i + 1;
    } else break;
    if (k < 0) {
      k = src.indexOf(">", i + 1);
      if (k < 0) {
        k = src.indexOf("<", i + 1);
        if (k < 0) k = i + 1;
      } else k += 1;
      content(src.slice(i, k));
    }
    i = k;
  }
  if (i < n && !mode.rawText) content(src.slice(i));
  return out;
}

function attrValue(assignment: string | undefined, value: string | undefined): string | null {
  if (!assignment) return null;
  let v = value!;
  if (
    (v.slice(0, 1) === "'" && v.slice(-1) === "'") ||
    (v.slice(0, 1) === '"' && v.slice(-1) === '"')
  )
    v = v.slice(1, -1);
  return v ? unescape(v) : v;
}

function lastValue(attrs: readonly Attr[], name: string): string | null {
  return attrs.findLast(([k]) => k === name)?.[1] ?? null;
}

function element(
  tag: string,
  attrs: readonly Attr[],
  start: number,
  raw: string,
  parent: Building | null,
): Building {
  const openEnd = start + raw.length;
  return {
    tag,
    attrs,
    raw,
    start,
    openEnd,
    closeStart: openEnd,
    end: openEnd,
    parent,
    children: [],
  };
}

export function tree(src: string): Element {
  const root = element("", [], 0, "", null);
  root.closeStart = root.end = src.length;
  let cur = root;
  const shut = (node: Building, closeStart: number, end: number) => {
    node.closeStart = closeStart;
    node.end = end;
    cur = node.parent!;
  };
  const nearest = (closes: ReadonlySet<string>, within: ReadonlySet<string>) => {
    for (let x = cur; x !== root && !within.has(x.tag); x = x.parent!)
      if (closes.has(x.tag)) return x;
    return null;
  };
  const closeImplied = (tag: string, pos: number) => {
    const rule = IMPLIED_END.get(tag);
    const target = rule ? nearest(...rule) : BLOCKS.has(tag) && cur.tag === "p" ? cur : null;
    if (target) while (cur !== target.parent) shut(cur, pos, pos);
  };

  for (const t of tokens(src)) {
    if (t.kind === "text") {
      cur.children.push(t.text);
    } else if (t.kind === "open") {
      if (!t.selfClosing) closeImplied(t.tag, t.start);
      const node = element(t.tag, t.attrs, t.start, t.raw, cur);
      cur.children.push(node);
      if (!t.selfClosing && !VOID.has(t.tag)) cur = node;
    } else if (!VOID.has(t.tag)) {
      let open = cur;
      while (open !== root && open.tag !== t.tag) open = open.parent!;
      if (open === root) continue;
      const end = src.indexOf(">", t.start) + 1;
      while (cur !== open) shut(cur, t.start, t.start);
      shut(open, t.start, end);
    }
  }
  while (cur !== root) shut(cur, src.length, src.length);
  return root;
}

export function marks(src: string): { found: Mark[]; unclosed: string[] } {
  const open: { tag: string; mark: Mark | null }[] = [];
  const found: Mark[] = [];
  const unclosed: string[] = [];
  for (const t of tokens(src)) {
    if (t.kind === "open") {
      const value = lastValue(t.attrs, "data-for");
      const tagEnd = t.start + t.raw.length;
      const mark =
        value === null ? null : { start: t.start, end: tagEnd, tagEnd, value, tag: t.tag };
      if (!t.selfClosing && !VOID.has(t.tag)) open.push({ tag: t.tag, mark });
      else if (mark) found.push(mark);
    } else if (t.kind === "close" && !VOID.has(t.tag) && open.some(o => o.tag === t.tag)) {
      const end = src.indexOf(">", t.start) + 1;
      for (let o = open.pop()!; ; o = open.pop()!) {
        if (o.tag === t.tag) {
          if (o.mark) found.push({ ...o.mark, end });
          break;
        }
        if (o.mark) unclosed.push(o.tag);
      }
    }
  }
  unclosed.push(...open.filter(o => o.mark).map(o => o.tag));
  return { found: found.sort((a, b) => a.start - b.start), unclosed };
}

export function isElement(node: Node): node is Element {
  return typeof node !== "string";
}

export function textOf(node: Element): string {
  return node.children.map(c => (!isElement(c) ? c : isNotes(c) ? "" : textOf(c))).join("");
}

export function* walk(node: Element): Generator<Element> {
  for (const c of node.children) {
    if (!isElement(c)) continue;
    yield c;
    yield* walk(c);
  }
}

export function sig(node: Element): string {
  const attrs = node.attrs
    .filter(([k]) => k !== "data-e" && k !== "data-t")
    .map(([k, v]) => [k, v ?? ""] as const)
    .sort(([a, x], [b, y]) => (a < b ? -1 : a > b ? 1 : x < y ? -1 : x > y ? 1 : 0));
  return JSON.stringify([node.tag, attrs]);
}

export function inlinedByBuild(node: Element): boolean {
  return node.attrs.some(([, v]) => (v ?? "").startsWith("assets/"));
}

export function classes(node: Element): string[] {
  return splitWhitespace(lastValue(node.attrs, "class") ?? "");
}

export function isNotes(node: Element): boolean {
  return node.tag === "aside" && classes(node).includes("notes");
}

export function isUnit(node: Element): boolean {
  if (
    VOID.has(node.tag) ||
    node.closeStart === node.end ||
    !(norm(textOf(node)) || CELLS.has(node.tag))
  )
    return false;
  const inside = [...walk(node)];
  if (inside.some(c => !INLINE.has(c.tag) || inlinedByBuild(c))) return false;
  return !CONTAINERS.has(node.tag) || node.children.some(c => !isElement(c) && norm(c) !== "");
}

function* numbered(node: Element): Generator<Element> {
  for (const c of node.children) {
    if (!isElement(c) || isNotes(c)) continue;
    yield c;
    yield* numbered(c);
  }
}

function* unitsUnder(node: Element, index: ReadonlyMap<Element, number>): Generator<number> {
  for (const c of node.children) {
    if (!isElement(c) || isNotes(c) || OPAQUE.has(c.tag)) continue;
    if (isUnit(c)) yield index.get(c)!;
    else yield* unitsUnder(c, index);
  }
}

export class Section {
  readonly top: Element | null;
  readonly els: readonly Element[];
  readonly index: ReadonlyMap<Element, number>;
  readonly units: ReadonlySet<number>;

  constructor(readonly text: string) {
    this.top = tree(text).children.find(isElement) ?? null;
    this.els = this.top ? [...numbered(this.top)] : [];
    this.index = new Map(this.els.map((n, k) => [n, k]));
    this.units = new Set(this.top ? unitsUnder(this.top, this.index) : []);
  }

  notes(): Element[] {
    return this.top ? [...walk(this.top)].filter(isNotes) : [];
  }

  inner(node: Element): string {
    return this.text.slice(node.openEnd, node.closeStart);
  }

  around(node: Element): [before: string, after: string] {
    const before: string[] = [];
    const after: string[] = [];
    let seen = false;
    const go = (n: Element) => {
      for (const c of n.children) {
        if (!isElement(c)) (seen ? after : before).push(c);
        else if (c === node) seen = true;
        else if (!isNotes(c)) go(c);
      }
    };
    if (this.top) go(this.top);
    return [norm(before.join("")), norm(after.join(""))];
  }

  textRanges(node: Element, deep = true): [number, number][] {
    const out: [number, number][] = [];
    let pos = node.openEnd;
    for (const c of node.children) {
      if (!isElement(c)) continue;
      out.push([pos, c.start]);
      if (deep && !OPAQUE.has(c.tag)) out.push(...this.textRanges(c));
      pos = c.end;
    }
    out.push([pos, node.closeStart]);
    return out.filter(([a, b]) => b > a);
  }
}

export function stamp(sectionText: string): string {
  const sec = new Section(sectionText);
  const out: string[] = [];
  let pos = 0;
  sec.els.forEach((n, k) => {
    const cut = n.openEnd - (sectionText.slice(n.openEnd - 2, n.openEnd) === "/>" ? 2 : 1);
    out.push(
      sectionText.slice(pos, cut).replace(/ +$/, "") +
        ` data-e="${k}"` +
        (sec.units.has(k) ? " data-t" : ""),
    );
    pos = cut;
  });
  return out.join("") + sectionText.slice(pos);
}
