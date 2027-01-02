import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Conflict } from "../deck/error.ts";
import { unescape } from "../deck/html.ts";
import { sha1 } from "../deck/stamps.ts";
import { type Cut, CUT, spliced, turned } from "./patch.ts";
import { object, type Shaped, text } from "./shape.ts";
import { type Line, type Part, spoken, trimmed } from "./webline.ts";

type Placed = Part & { readonly at: number; readonly raw: string };
export type WebState = { path: string; sha: string; lines: Line[] };
export const WEB = object({ path: text, was: text, now: text, cut: CUT });
export type Web = Shaped<typeof WEB>;

const UNSEEN = "script,style,title,template,noscript,iframe,noembed,noframes,xmp",
  CDATA = "<![CDATA[",
  INLINE = new Set(
    "a abbr b bdi bdo big cite code data del dfn em font i ins kbd label mark nobr q s samp small span strike strong sub sup time tt u var wbr".split(
      " ",
    ),
  ),
  LETTERS = /&(?:nbsp|#x[\da-f]+|#\d+|\w+);?|[^]/gi,
  TAGS = /<(\/?)([a-z][^\s/>]*)[^>]*>|[^]/gi,
  OPEN_ENTITY = /&#?\w*$/,
  LONGEST_ENTITY = 40;
const strict = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
export function htmlAt(root: string, path: string): string {
  const bytes = readFileSync(join(root, path));
  try {
    return strict.decode(bytes);
  } catch (e) {
    if (!(e instanceof TypeError)) throw e;
    throw new Conflict(`${path} 不是 UTF-8 编码，在这里改不了。另存成 UTF-8 再改`);
  }
}

const isBlank = (letter: string) => !unescape(letter).trim();
const read = (raw: string) => unescape(raw).replace(/\r\n?/g, "\n");
const escaped = (words: string) =>
  words.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

function core({ at, raw, ...part }: Placed, first: boolean, last: boolean): Placed {
  const letters = raw.match(LETTERS)!,
    from = first ? letters.findIndex(letter => !isBlank(letter)) : 0,
    to = last ? letters.findLastIndex(letter => !isBlank(letter)) + 1 : letters.length,
    kept = letters.slice(from, to).join("");
  return { ...part, at: at + letters.slice(0, from).join("").length, raw: kept, text: read(kept) };
}

function textNodes(html: string): { at: number; raw: string; seen: boolean }[] {
  const start = html.startsWith("\uFEFF") ? 1 : 0,
    mark = randomUUID(),
    nodes: { raw: string; seen: boolean }[] = [];
  let unseen = 0,
    raw = "";
  const between = new HTMLRewriter()
    .on(UNSEEN, {
      element(el) {
        if (!el.canHaveContent) return;
        unseen++;
        el.onEndTag(() => void unseen--);
      },
    })
    .onDocument({
      text(chunk) {
        raw += chunk.text;
        if (!chunk.lastInTextNode) return void chunk.remove();
        nodes.push({ raw, seen: !unseen });
        raw = "";
        chunk.replace(mark, { html: true });
      },
    })
    .transform(html.slice(start))
    .split(mark);
  let end = start;
  return nodes.map(({ raw, seen }, k) => {
    const at = end + between[k]!.length;
    end = at + raw.length;
    return { at, raw, seen: seen && !html.endsWith(CDATA, at) };
  });
}

function tagsBefore(html: string): string[] {
  const mark = randomUUID();
  return new HTMLRewriter()
    .on("*", {
      element(el) {
        const names = Array.from(el.attributes, ([name]) => name!);
        names.forEach(name => el.removeAttribute(name));
      },
    })
    .onDocument({
      comments: comment => void comment.remove(),
      text(chunk) {
        if (chunk.lastInTextNode) chunk.replace(mark, { html: true });
        else chunk.remove();
      },
    })
    .transform(html.replace(/^\uFEFF/, ""))
    .split(mark);
}

function placedIn(html: string): Placed[][] {
  const tags = tagsBefore(html),
    lines: Placed[][] = [[]];
  let open: string[] = [],
    gap = false;
  textNodes(html).forEach(({ at, raw, seen }, k) => {
    for (const [, close, name] of tags[k]!.matchAll(TAGS)) {
      const tag = name?.toLowerCase() ?? "";
      if (!INLINE.has(tag)) {
        lines.push([]);
        open = [];
        gap = false;
      } else if (close) open = open.filter((_, n) => n !== open.lastIndexOf(tag));
      else if (tag !== "wbr") open.push(tag);
    }
    if (!seen) return;
    const line = lines.at(-1)!,
      text = read(raw);
    if (text.trim()) line.push({ at, raw, text, styled: open.length > 0, gap });
    gap = !text.trim() && line.length > 0;
  });
  return lines.flatMap(line =>
    line.length ? [line.map((part, k) => core(part, k === 0, k === line.length - 1))] : [],
  );
}

export const linesIn = (html: string): Line[] =>
  placedIn(html).map(line => line.map(({ text, styled, gap }) => ({ text, styled, gap })));
export const wordsIn = (html: string): string => linesIn(html).map(spoken).join("\n");
export const webState = (path: string, html: string): WebState => ({
  path,
  sha: sha1(html),
  lines: linesIn(html),
});

function sourceFor(html: string, at: number, words: string): string {
  const joins =
    /^[\w;#]/.test(words) && OPEN_ENTITY.test(html.slice(Math.max(0, at - LONGEST_ENTITY), at));
  return joins ? `&#${words.charCodeAt(0)};${escaped(words.slice(1))}` : escaped(words);
}
export function lineCut(html: string, at: number, typed: readonly string[]): Cut {
  const values = trimmed(typed),
    changed = placedIn(html)[at]!.flatMap((part, k) =>
      [typed[k], values[k]].includes(part.text) ? [] : [{ ...part, value: values[k]! }],
    ),
    from = changed[0]?.at ?? 0;
  let end = from,
    now = "";
  for (const { at, raw, value } of changed) {
    now += html.slice(end, at) + sourceFor(html, at, value);
    end = at + raw.length;
  }
  return { at: from, old: html.slice(from, end), new: now };
}
export const withLine = (html: string, at: number, typed: readonly string[]): string =>
  spliced(html, lineCut(html, at, typed))!;

export const flipped = ({ was, now, cut, ...web }: Web): Web => ({
  ...web,
  was: now,
  now: was,
  cut: turned(cut),
});

export function lifted(web: Web, later: readonly Web[]): { at: number; later: Web[] } | null {
  const grown = web.cut.old.length - web.cut.new.length,
    out: Web[] = [];
  let { at } = web.cut,
    sha = web.now;
  for (const one of later) {
    const { cut } = one;
    if (one.was !== sha) return null;
    sha = one.now;
    if (cut.at >= at + web.cut.new.length)
      out.push({ ...one, cut: { ...cut, at: cut.at + grown } });
    else if (cut.at + cut.old.length <= at) {
      out.push(one);
      at += cut.new.length - cut.old.length;
    } else return null;
  }
  return { at, later: out };
}

export function takenBack(
  html: string,
  web: Web,
  later: readonly Web[],
): { html: string; web: Web; later: Web[] } | null {
  const lift = lifted(web, later);
  if (!lift || sha1(html) !== (later.at(-1) ?? web).now) return null;
  const cut = { ...web.cut, at: lift.at },
    without = spliced(html, turned(cut))!;
  let text = without;
  const rest = lift.later
    .toReversed()
    .map(one => {
      const now = sha1(text);
      text = spliced(text, turned(one.cut))!;
      return { ...one, was: sha1(text), now };
    })
    .toReversed();
  return { html: without, web: { ...web, was: sha1(without), now: sha1(html), cut }, later: rest };
}
