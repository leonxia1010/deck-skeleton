import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { unescape } from "../deck/html.ts";
import { Conflict } from "../deck/pages.ts";
import { sha1 } from "../deck/serve.ts";
import { type Cut, CUT, spliced, turned } from "./patch.ts";
import { object, type Shaped, text } from "./shape.ts";

type Piece = { at: number; raw: string };
export type WebState = { path: string; sha: string; texts: string[] };
export const WEB = object({ path: text, was: text, now: text, cut: CUT });
export type Web = Shaped<typeof WEB>;

const UNSEEN = "script,style,title,template,noscript,iframe,noembed,noframes,xmp",
  CDATA = "<![CDATA[",
  LETTERS = /&#?\w+;?|[^]/g;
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
const escaped = (words: string) =>
  words.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

function coreOf(raw: string): Piece | null {
  const letters = raw.match(LETTERS) ?? [],
    from = letters.findIndex(letter => !isBlank(letter)),
    to = letters.findLastIndex(letter => !isBlank(letter)) + 1;
  return from < 0
    ? null
    : { at: letters.slice(0, from).join("").length, raw: letters.slice(from, to).join("") };
}

function piecesIn(html: string): Piece[] {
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
  return nodes.flatMap(({ raw, seen }, k) => {
    const at = end + between[k]!.length,
      core = seen && !html.slice(0, at).endsWith(CDATA) ? coreOf(raw) : null;
    end = at + raw.length;
    return core ? [{ at: at + core.at, raw: core.raw }] : [];
  });
}

export const wordsIn = (raw: string): string => unescape(raw).replace(/\r\n?/g, "\n").trim();
export const textsIn = (html: string): string[] => piecesIn(html).map(({ raw }) => wordsIn(raw));
export const webState = (path: string, html: string): WebState => ({
  path,
  sha: sha1(html),
  texts: textsIn(html),
});

export function textCut(html: string, at: number, words: string): Cut {
  const piece = piecesIn(html)[at]!;
  return { at: piece.at, old: piece.raw, new: escaped(words.trim()) };
}
export const withText = (html: string, at: number, words: string): string =>
  spliced(html, textCut(html, at, words))!;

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
