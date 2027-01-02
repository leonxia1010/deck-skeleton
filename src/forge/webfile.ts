import { type CSSToken, tokenizer, TokenType } from "@csstools/css-tokenizer";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, posix, resolve } from "node:path";
import { assetsIn, inAssets, strays } from "../deck/assets.ts";
import { byCodePoint } from "../deck/chars.ts";
import { DeckError } from "../deck/error.ts";
import { unescape } from "../deck/html.ts";
import mimeTypes from "../deck/mime.json";
import { sha1 } from "../deck/stamps.ts";
import { MOST_REFERRED, tangled } from "./limits.ts";
import { Recent } from "./recent.ts";
import { caseless } from "./shown.ts";

export type Walked = { left: number; from: Map<string, string[]> };
export type Shelf = {
  root: string;
  has: (path: string) => boolean;
  read: (path: string) => Uint8Array;
  stamp: (path: string) => string;
  strays: (path: string) => boolean;
  walked?: Walked;
};
export const walked = (): Walked => ({ left: MOST_REFERRED, from: new Map() });
export type Swaps = ReadonlyMap<string, { id: string; bytes: Uint8Array } | null>;
export type Packed = {
  text: string;
  files: string[];
  wrong: string[];
  remote: string[];
  links: [page: string, to: string][];
  sha: string;
};

export type Kind = "html" | "css";
type Load = readonly [ref: string, framed: boolean];
type Met = {
  load: (...load: Load) => string;
  link?: (to: string) => void;
  torn?: (said: string) => void;
  deep?: () => void;
  tick: (parts: number) => void;
};

export const MOST_PACKED = 2 ** 29;
const MOST_KEPT = 2 ** 28,
  MOST_KNOWN = 2 ** 25,
  MOST_NESTED = 32,
  MOST_LOADED = 1000,
  MOST_PARTS = 10_000_000,
  ELEMENT = 5,
  MOST_FOLDED = 50_000,
  LONGEST_FOLDED = 1000;
const MIME: Readonly<Record<string, string>> = mimeTypes;
const REMOTE = {
  test: (ref: string): boolean =>
    /^(https?:)?\/\//i.test(ref) && URL.parse(ref, "file:///")?.host !== "",
};
const INSIDE = /^(#|(data|blob|about|javascript):)/i;
const SCHEME = /^[a-z][a-z\d+.-]*:/i;
export const HTML = /\.html?$/i;
const LOCAL = /^(?:file|[a-z]):/i;
const CLICKED = new Set(["a", "area"]);
const LINKING = new Set(["link", "image", "use", "feimage"]);
const FRAMES = new Set(["iframe", "frame", "embed", "object"]);
const DRAWN_IN_FRAMES = new Set(["text/html", "image/svg+xml"]);
const LOADS = new Set(["url", "src", "image-set", "-webkit-image-set"]);
const HREF = /^(xlink:)?href$/;
const PAPERED = new Set(["body", "table", "thead", "tbody", "tfoot", "tr", "td", "th"]);
const PAINTS = new Set([
  "fill",
  "stroke",
  "filter",
  "mask",
  "clip-path",
  "cursor",
  "marker-start",
  "marker-mid",
  "marker-end",
]);
const CHANGING = new Set(["set", "animate"]);
const CHANGED_TO = new Set(["to", "from"]);
const ENCODED = /^(data:[^,]*);base64,(.*)$/is;
const GAPS = /[\s,]*/y,
  WORD = /\S+/y,
  SIZE = /(?:\([^)]*\)?|[^,(])*/y;
const STRAYS = "是个链接，指到稿子目录外面。把文件本身放进 assets/，存档和拷贝稿子才带得上它";
const LONG = "里的东西太多，浏览器放不动。删掉用不着的，或者换成一张图";
const DEEP = `套得太深了，一个网页里最多套 ${MOST_NESTED} 层。去掉几层`,
  CROWDED = (page: string) =>
    `${page} 引的文件太多，一个网页最多引 ${MOST_LOADED} 个。少引几个，或者把小图拼成一张`,
  HEAVY = (page: string) =>
    `${page} 连同它引的文件装成一个网页，超过 512 MB，浏览器放不出来。把大的图或视频压小，或者少引几次`;

const plain = new Map<string, string>();
export function folded(path: string): string {
  const known = plain.get(path);
  if (known !== undefined) return known;
  const now = caseless(posix.normalize(path));
  if (plain.size >= MOST_FOLDED) plain.clear();
  if (path.length <= LONGEST_FOLDED) plain.set(path, now);
  return now;
}
export const isPicture = (path: string) =>
  (MIME[extname(path).toLowerCase()] ?? "").startsWith("image/");
export const textOf = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

export function onDisk(root: string): Shelf {
  const at = (path: string) => resolve(root, path);
  return {
    root,
    has: path => existsSync(at(path)) && statSync(at(path)).isFile(),
    read: path => readFileSync(at(path)),
    stamp: path => {
      if (!existsSync(at(path))) return "";
      const { size, mtimeNs } = statSync(at(path), { bigint: true });
      return `${size} ${mtimeNs}`;
    },
    strays: path => strays(root, path),
  };
}

export function htmlIn(root: string): string[] {
  return assetsIn(root)
    .files.filter(path => HTML.test(path))
    .sort(byCodePoint);
}

export function swappedOn(shelf: Shelf, swaps: Swaps): Shelf {
  const ask = <T>(
    path: string,
    swapped: (file: { id: string; bytes: Uint8Array }) => T,
    gone: T,
    kept: (path: string) => T,
  ): T => {
    const swap = swaps.get(folded(path));
    return swap === undefined ? kept(path) : swap === null ? gone : swapped(swap);
  };
  return {
    root: shelf.root,
    has: path => ask(path, () => true, false, shelf.has),
    read: path => ask(path, file => file.bytes, new Uint8Array(), shelf.read),
    stamp: path => ask(path, file => file.id, "", shelf.stamp),
    strays: path => ask(path, () => false, false, shelf.strays),
  };
}

export const withPage = (shelf: Shelf, path: string, html: string): Shelf =>
  swappedOn(shelf, new Map([[folded(path), { id: sha1(html), bytes: Buffer.from(html) }]]));

export function wrongFile(
  shelf: Shelf,
  value: unknown,
  key: string,
  example: string,
  kind: RegExp,
  what: string,
): string | null {
  if (typeof value !== "string" || !value) return `${key} 要写${what}的路径，如 "${example}"`;
  if (!inAssets(value))
    return `${key} 写的 ${value} 不在 assets/ 里。挪到 assets/ 下面，存档和拷贝稿子才带得上它`;
  if (!kind.test(value)) return `${key} 写的 ${value} 不是${what}`;
  if (!shelf.has(value)) return `找不到 ${key} 写的 ${value}`;
  return shelf.strays(value) ? `${key} 写的 ${value} ${STRAYS}` : null;
}

function fileNamed(ref: string): string {
  const end = ref.search(/[?#]/),
    path = end < 0 ? ref : ref.slice(0, end);
  try {
    return decodeURIComponent(path);
  } catch (e) {
    if (!(e instanceof URIError)) throw e;
    return path;
  }
}

const isGap = ([type]: CSSToken) => type === TokenType.Whitespace || type === TokenType.Comment;
const isAway = (ref: string) => !ref || REMOTE.test(ref) || INSIDE.test(ref);
const typeOf = (path: string) => MIME[extname(path).toLowerCase()] ?? "application/octet-stream";
export const aimedAt = (from: string, ref: string) =>
  ref.startsWith("//") ? fileNamed(ref) : posix.join(posix.dirname(from), fileNamed(ref));
export const kindOf = (path: string, framed: boolean): Kind | null =>
  typeOf(path) === "text/css" ? "css" : framed && DRAWN_IN_FRAMES.has(typeOf(path)) ? "html" : null;
const pageKind = (page: string): Kind | null =>
  /\.css$/i.test(page) ? "css" : /\.js$/i.test(page) ? null : "html";

function candidatesIn(srcset: string): [ref: string, size: string][] {
  const out: [string, string][] = [];
  let at = 0;
  const next = (form: RegExp): string => {
    form.lastIndex = at;
    const said = form.exec(srcset)?.[0] ?? "";
    at += said.length;
    return said;
  };
  while ((next(GAPS), at < srcset.length)) {
    const word = next(WORD);
    let end = word.length;
    while (word[end - 1] === ",") end--;
    out.push([word.slice(0, end), end < word.length ? "" : next(SIZE).trim()]);
  }
  return out;
}

function css(text: string, { load, torn, tick }: Met): string {
  const open: string[] = [],
    out: string[] = [],
    tokens = tokenizer({ css: text });
  let importing = false;
  while (!tokens.endOfFile()) {
    tick(1);
    const token = tokens.nextToken(),
      [type, said] = token;
    const ref =
      type === TokenType.URL ||
      (type === TokenType.String && (importing || LOADS.has(open.at(-1) ?? "")))
        ? token[4].value
        : null;
    if (type === TokenType.Function || type === TokenType.OpenParen)
      open.push(type === TokenType.Function ? token[4].value.toLowerCase() : "");
    if (type === TokenType.CloseParen) open.pop();
    if (type === TokenType.BadURL) torn?.(said);
    if (!isGap(token))
      importing = type === TokenType.AtKeyword && token[4].value.toLowerCase() === "import";
    const now = ref === null ? ref : load(ref, false);
    out.push(
      now === ref || now === null
        ? said
        : type === TokenType.URL
          ? `url(${now})`
          : `${said[0]}${now}${said[0]}`,
    );
  }
  return out.join("");
}

const withoutSemicolons = (uri: string): string =>
  uri.replace(
    ENCODED,
    (_, type: string, body: string) =>
      `${type.replace(/;.*/s, "")},${Buffer.from(body, "base64").toString("hex").replace(/../g, "%$&")}`,
  );

function markup(source: string, met: Met, depth = 0): string {
  let style = "";
  const inlined = (tag: string, name: string, value: string, changes: string): string => {
    if (name === "srcdoc") {
      if (depth < MOST_NESTED) return markup(value, met, depth + 1);
      met.deep?.();
      return value;
    }
    if (name === "style" || (PAINTS.has(name) && value.includes("("))) return css(value, met);
    if (name === "srcset" || name === "imagesrcset")
      return candidatesIn(value)
        .map(([ref, size]) => `${met.load(ref, false)} ${size}`.trim())
        .join(", ");
    const changed = CHANGING.has(tag) && HREF.test(changes);
    if (changed && name === "values")
      return value
        .split(";")
        .map(ref => withoutSemicolons(met.load(ref, false)))
        .join(";");
    if (HREF.test(name) && CLICKED.has(tag)) met.link?.(value);
    const loads =
      name === "src" ||
      name === "poster" ||
      (changed && CHANGED_TO.has(name)) ||
      (name === "background" && PAPERED.has(tag)) ||
      (name === "data" && tag === "object") ||
      (HREF.test(name) && LINKING.has(tag));
    return loads ? met.load(value, FRAMES.has(tag)) : value;
  };
  return new HTMLRewriter()
    .on("*", {
      element(el) {
        met.tick(ELEMENT);
        const changes = el.getAttribute("attributeName")?.trim() ?? "";
        for (const [name, raw] of [...el.attributes] as [string, string][]) {
          const value = unescape(raw),
            now = inlined(el.tagName.toLowerCase(), name, value, changes);
          if (now !== value) el.setAttribute(name, now.replaceAll("&", "&amp;"));
        }
      },
    })
    .on("style", {
      text(chunk) {
        style += chunk.text;
        if (!chunk.lastInTextNode) return void chunk.remove();
        chunk.replace(css(style, met), { html: true });
        style = "";
      },
    })
    .transform(source);
}

class TooMuch extends DeckError {
  constructor() {
    super(`老稿子有一个网页或样式文件${LONG}`);
  }
}
const readAs = (kind: Kind, text: string, met: Omit<Met, "tick">): string => {
  let left = MOST_PARTS;
  const tick = (parts: number) => {
    left -= parts;
    if (left < 0) throw new TooMuch();
  };
  return kind === "css" ? css(text, { ...met, tick }) : markup(text, { ...met, tick });
};

export function relinked(kind: Kind, text: string, load: Met["load"]): string {
  return readAs(kind, text, {
    load: (given, framed) => (isAway(given.trim()) ? given : load(given, framed)),
  });
}

const loads = new Recent<Load[]>(MOST_KNOWN);

function loadsOf(shelf: Shelf, path: string, kind: Kind): Load[] {
  const stamp = shelf.stamp(path),
    key = `${kind} ${stamp} ${resolve(shelf.root, folded(path))}`,
    known = stamp ? loads.get(key) : undefined;
  if (known) return known;
  const found = new Map<string, Load>(),
    text = textOf(shelf.read(path));
  let weight = 0;
  try {
    readAs(kind, text, {
      load: (given, framed) => {
        const ref = given.trim(),
          one = `${framed} ${ref}`;
        if (!isAway(ref) && !SCHEME.test(ref) && !found.has(one)) {
          found.set(one, [ref, framed]);
          weight += ref.length;
        }
        return given;
      },
    });
  } catch (e) {
    if (!(e instanceof TooMuch)) throw e;
  }
  const refs = [...found.values()];
  return stamp ? loads.set(key, refs, key.length + weight) : refs;
}

function reached(shelf: Shelf, page: string): Set<string> {
  const files = new Set([page]),
    queued = new Set<string>(),
    due: { path: string; kind: Kind; depth: number }[] = [];
  const queue = (path: string, kind: Kind | null, depth: number) => {
    const key = `${kind} ${folded(path)}`;
    if (!kind || depth > MOST_NESTED || queued.has(key)) return;
    queued.add(key);
    due.push({ path, kind, depth });
  };
  queue(page, pageKind(page), 0);
  for (const { path, kind, depth } of due) {
    if (!shelf.has(path) || (depth && shelf.strays(path))) continue;
    for (const [ref, framed] of loadsOf(shelf, path, kind)) {
      if (shelf.walked && --shelf.walked.left < 0) throw tangled();
      const to = aimedAt(path, ref);
      if (!inAssets(to)) continue;
      files.add(to);
      if (files.size > MOST_LOADED) return files;
      queue(to, kindOf(to, framed), depth + 1);
    }
  }
  return files;
}

export function filesFrom(shelf: Shelf, page: string): string[] {
  const known = shelf.walked?.from.get(page);
  if (known) return known;
  const files = [...reached(shelf, page)];
  shelf.walked?.from.set(page, files);
  return files;
}

export function packNow(shelf: Shelf, page: string): Packed {
  const remote = new Set<string>(),
    wrong = new Set<string>(),
    links = new Map<string, [page: string, to: string]>(),
    made = new Map<string, string>(),
    stopped = new Set<string>();
  let room = MOST_PACKED;
  const link = (given: string, from: string) => {
    const to = given.trim();
    if (to && !REMOTE.test(to) && !INSIDE.test(to) && (LOCAL.test(to) || !SCHEME.test(to)))
      links.set(`${from} ${to}`, [from, to]);
  };
  const whole = (kind: Kind, trail: readonly string[]): string => {
    const from = trail.at(-1)!,
      text = textOf(shelf.read(from));
    try {
      return readAs(kind, text, {
        load: (ref, framed) => inline(ref, framed, trail),
        link: to => link(to, from),
        torn: said =>
          void wrong.add(
            `${from} 里的 ${said.slice(0, 80)} 写坏了，路径里有空格或引号，要用引号包起来`,
          ),
        deep: () => void wrong.add(`${from} 里的 srcdoc ${DEEP}`),
      });
    } catch (e) {
      if (!(e instanceof TooMuch)) throw e;
      wrong.add(`${from} ${LONG}`);
      return text;
    }
  };
  const inline = (given: string, framed: boolean, trail: readonly string[]): string => {
    const ref = given.trim(),
      from = trail.at(-1)!;
    const asked = `${framed} ${from} ${ref}`;
    const stop = (why: string) => {
      wrong.add(`${from} 引的 ${ref} ${why}`);
      stopped.add(asked);
      return given;
    };
    if (room < 0 || stopped.has(asked)) return given;
    if (REMOTE.test(ref)) remote.add(ref);
    if (isAway(ref)) return given;
    if (SCHEME.test(ref))
      return stop("装不进网页，换台电脑就打不开。把那个文件放进 assets/，写相对路径");
    const path = aimedAt(from, ref);
    if (!inAssets(path)) return stop("不在 assets/ 里");
    if (!shelf.has(path)) return stop(`找不到（按 ${path} 找的）`);
    if (shelf.strays(path)) return stop(STRAYS);
    const kind = kindOf(path, framed),
      key = `${kind} ${path}`;
    if (kind && trail.includes(path))
      return stop(
        `绕成圈了：${[...trail.slice(trail.indexOf(path)), path].join(" → ")}。去掉其中一处`,
      );
    if (kind && trail.length > MOST_NESTED) return stop(DEEP);
    let uri = made.get(key);
    if (uri === undefined) {
      const bytes = kind ? Buffer.from(whole(kind, [...trail, path])) : shelf.read(path),
        type = typeOf(path);
      if (bytes.length > room) room = -1;
      else
        uri = `data:${type}${type === "text/html" && kind ? ";charset=utf-8" : ""};base64,${Buffer.from(bytes).toString("base64")}`;
    }
    if (uri === undefined || uri.length > room) {
      room = -1;
      wrong.add(HEAVY(page));
      return given;
    }
    room -= uri.length;
    made.set(key, uri);
    return uri;
  };
  const kind = pageKind(page),
    text = !shelf.has(page) ? "" : kind ? whole(kind, [page]) : textOf(shelf.read(page));
  const files = filesFrom(shelf, page);
  if (!shelf.has(page)) wrong.add(`找不到 ${page}`);
  if (files.length > MOST_LOADED) wrong.add(CROWDED(page));
  return {
    text,
    files,
    wrong: [...wrong],
    remote: [...remote],
    links: [...links.values()],
    sha: createHash("sha1").update(text).digest("hex"),
  };
}

const kept = new Recent<{ stamp: string; packed: Packed }>(MOST_KEPT);

export function pack(shelf: Shelf, page: string): Packed {
  const key = resolve(shelf.root, page),
    known = kept.get(key),
    stampOf = (files: readonly string[]) => files.map(shelf.stamp).join("|");
  if (known && known.stamp === stampOf(known.packed.files)) return known.packed;
  const packed = packNow(shelf, page);
  return kept.set(key, { stamp: stampOf(packed.files), packed }, packed.text.length).packed;
}
