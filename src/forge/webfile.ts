import { type CSSToken, tokenize, TokenType } from "@csstools/css-tokenizer";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, extname, join, posix, relative, resolve, sep } from "node:path";
import { byCodePoint } from "../deck/chars.ts";
import { unescape } from "../deck/html.ts";
import mimeTypes from "../deck/mime.json";

export type Shelf = { root: string; has: (path: string) => boolean; read: (path: string) => Uint8Array; stamp: (path: string) => string; strays: (path: string) => boolean };
export type Swaps = ReadonlyMap<string, { id: string; bytes: Uint8Array } | null>;
export type Packed = { text: string; files: string[]; wrong: string[]; remote: string[]; sha: string };

const MIME: Readonly<Record<string, string>> = mimeTypes;
const REMOTE = /^(https?:)?\/\//i;
const INSIDE = /^(#|(data|blob|about|javascript):)/i;
const SCHEME = /^[a-z][a-z\d+.-]*:/i;
export const HTML = /\.html?$/i;
const LINKING = new Set(["link", "image", "use", "feimage"]);
const FRAMES = new Set(["iframe", "frame", "embed", "object"]);
const DRAWN_IN_FRAMES = new Set(["text/html", "image/svg+xml"]);
const LOADS = new Set(["url", "src", "image-set", "-webkit-image-set"]);
const CANDIDATE = /[\s,]*(\S*[^\s,])(?:,+|((?:\([^)]*\)|[^,(])*))/g;
const STRAYS = "是个链接，指到稿子目录外面。把文件本身放进 assets/，存档和拷贝稿子才带得上它";

export const folded = (path: string) => posix.normalize(path).normalize().toLowerCase();
export const inAssets = (path: string) => posix.normalize(path) === path && path.startsWith("assets/") && !path.endsWith("/");
export const isPicture = (path: string) => (MIME[extname(path).toLowerCase()] ?? "").startsWith("image/");
export const textOf = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

function isLink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

function landsAt(path: string): string | null {
  if (existsSync(path)) return realpathSync(path);
  if (isLink(path)) return null;
  const folder = landsAt(dirname(path));
  return folder === null ? null : join(folder, basename(path));
}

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
    strays: path => {
      const real = landsAt(at(path));
      return real === null || relative(realpathSync(root), real).startsWith("..");
    },
  };
}

export function htmlIn(root: string): string[] {
  const assets = join(root, "assets"), shelf = onDisk(root);
  if (!existsSync(assets)) return [];
  return readdirSync(assets, { recursive: true, encoding: "utf8" }).filter(f => HTML.test(f)).map(f => posix.join("assets", ...f.split(sep))).filter(f => shelf.has(f) && !shelf.strays(f)).sort(byCodePoint);
}

export function swappedOn(shelf: Shelf, swaps: Swaps): Shelf {
  const ask = <T>(path: string, swapped: (file: { id: string; bytes: Uint8Array }) => T, gone: T, kept: (path: string) => T): T => {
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

export function wrongFile(shelf: Shelf, value: unknown, key: string, example: string, kind: RegExp, what: string): string | null {
  if (typeof value !== "string" || !value) return `${key} 要写${what}的路径，如 "${example}"`;
  if (!inAssets(value)) return `${key} 写的 ${value} 不在 assets/ 里。挪到 assets/ 下面，存档和拷贝稿子才带得上它`;
  if (!kind.test(value)) return `${key} 写的 ${value} 不是${what}`;
  if (!shelf.has(value)) return `找不到 ${key} 写的 ${value}`;
  return shelf.strays(value) ? `${key} 写的 ${value} ${STRAYS}` : null;
}

function fileNamed(ref: string): string {
  const path = ref.replace(/[?#].*$/, "");
  try {
    return decodeURIComponent(path);
  } catch (e) {
    if (!(e instanceof URIError)) throw e;
    return path;
  }
}

const isGap = ([type]: CSSToken) => type === TokenType.Whitespace || type === TokenType.Comment;

export function packNow(shelf: Shelf, page: string): Packed {
  const files = new Set([page]), remote = new Set<string>(), wrong = new Set<string>();
  const inline = (given: string, trail: readonly string[], framed = false): string => {
    const ref = given.trim(), from = trail.at(-1)!;
    const stop = (why: string) => {
      wrong.add(`${from} 引的 ${ref} ${why}`);
      return given;
    };
    if (REMOTE.test(ref)) remote.add(ref);
    if (!ref || REMOTE.test(ref) || INSIDE.test(ref)) return given;
    if (SCHEME.test(ref)) return stop("装不进网页，换台电脑就打不开。把那个文件放进 assets/，写相对路径");
    const path = posix.join(posix.dirname(from), fileNamed(ref));
    if (!inAssets(path)) return stop("不在 assets/ 里");
    files.add(path);
    if (!shelf.has(path)) return stop(`找不到（按 ${path} 找的）`);
    if (shelf.strays(path)) return stop(STRAYS);
    const type = MIME[extname(path).toLowerCase()] ?? "application/octet-stream", drawn = framed && DRAWN_IN_FRAMES.has(type);
    if (type !== "text/css" && !drawn) return `data:${type};base64,${Buffer.from(shelf.read(path)).toString("base64")}`;
    if (trail.includes(path)) return stop(`绕成圈了：${[...trail.slice(trail.indexOf(path)), path].join(" → ")}。去掉其中一处`);
    const text = textOf(shelf.read(path)), whole = [...trail, path];
    return `data:${type}${type === "text/html" ? ";charset=utf-8" : ""};base64,${Buffer.from(drawn ? markup(text, whole) : css(text, whole)).toString("base64")}`;
  };
  const css = (text: string, trail: readonly string[]): string => {
    const open: string[] = [];
    let importing = false;
    return tokenize({ css: text }).map(token => {
      const [type, said] = token;
      const ref = type === TokenType.URL || (type === TokenType.String && (importing || LOADS.has(open.at(-1) ?? ""))) ? token[4].value : null;
      if (type === TokenType.Function || type === TokenType.OpenParen) open.push(type === TokenType.Function ? token[4].value.toLowerCase() : "");
      if (type === TokenType.CloseParen) open.pop();
      if (type === TokenType.BadURL) wrong.add(`${trail.at(-1)} 里的 ${said.slice(0, 80)} 写坏了，路径里有空格或引号，要用引号包起来`);
      if (!isGap(token)) importing = type === TokenType.AtKeyword && token[4].value.toLowerCase() === "import";
      const now = ref === null ? null : inline(ref, trail);
      if (now === ref || now === null) return said;
      return type === TokenType.URL ? `url(${now})` : `${said[0]}${now}${said[0]}`;
    }).join("");
  };
  const markup = (source: string, trail: readonly string[]): string => {
    let style = "";
    const inlined = (tag: string, name: string, value: string): string => {
      if (name === "srcdoc") return markup(value, trail);
      if (name === "style") return css(value, trail);
      if (name === "srcset" || name === "imagesrcset") return [...value.matchAll(CANDIDATE)].map(([, ref, size]) => `${inline(ref!, trail)} ${size?.trim() ?? ""}`.trim()).join(", ");
      const loads = name === "src" || name === "poster" || (name === "data" && tag === "object") || (/^(xlink:)?href$/.test(name) && LINKING.has(tag));
      return loads ? inline(value, trail, FRAMES.has(tag)) : value;
    };
    return new HTMLRewriter()
      .on("*", {
        element(el) {
          for (const [name, raw] of [...el.attributes] as [string, string][]) {
            const value = unescape(raw), now = inlined(el.tagName.toLowerCase(), name, value);
            if (now !== value) el.setAttribute(name, now.replaceAll("&", "&amp;"));
          }
        },
      })
      .on("style", {
        text(chunk) {
          style += chunk.text;
          if (!chunk.lastInTextNode) return void chunk.remove();
          chunk.replace(css(style, trail), { html: true });
          style = "";
        },
      })
      .transform(source);
  };
  const source = shelf.has(page) ? textOf(shelf.read(page)) : "", text = /\.css$/i.test(page) ? css(source, [page]) : /\.js$/i.test(page) ? source : markup(source, [page]);
  if (!shelf.has(page)) wrong.add(`找不到 ${page}`);
  return { text, files: [...files], wrong: [...wrong], remote: [...remote], sha: createHash("sha1").update(text).digest("hex") };
}

const kept = new Map<string, { stamp: string; packed: Packed }>();

export function pack(shelf: Shelf, page: string): Packed {
  const key = resolve(shelf.root, page), known = kept.get(key), stampOf = (files: readonly string[]) => files.map(shelf.stamp).join("|");
  if (known && known.stamp === stampOf(known.packed.files)) return known.packed;
  const packed = packNow(shelf, page);
  kept.set(key, { stamp: stampOf(packed.files), packed });
  return packed;
}
