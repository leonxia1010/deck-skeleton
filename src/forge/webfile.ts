import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, posix } from "node:path";
import { DeckError } from "../deck/error.ts";
import mimeTypes from "../deck/mime.json";

export type Packed = { text: string; files: string[]; remote: string[]; sha: string };

const MIME: Readonly<Record<string, string>> = mimeTypes;
const REMOTE = /^(https?:)?\/\//i;
const ELSEWHERE = /^(#|[a-z][a-z\d+.-]*:)/i;
const LINKING = new Set(["link", "image", "use", "feimage"]);
const CSS_REF = /url\(\s*(["']?)(.*?)\1\s*\)|@import\s+(["'])(.*?)\3/g;

const plain = (value: string) => value.replaceAll("&quot;", '"').replaceAll("&#39;", "'").replaceAll("&amp;", "&");
export const inAssets = (path: string) => posix.normalize(path) === path && path.startsWith("assets/");
export function wrongFile(root: string, value: unknown, key: string, example: string, kind: RegExp, what: string): string | null {
  if (typeof value !== "string" || !value) return `${key} 要写${what}的路径，如 "${example}"`;
  if (!inAssets(value)) return `${key} 写的 ${value} 不在 assets/ 里。挪到 assets/ 下面，存档和拷贝稿子才带得上它`;
  if (!kind.test(value)) return `${key} 写的 ${value} 不是${what}`;
  return isFile(join(root, value)) ? null : `找不到 ${key} 写的 ${value}`;
}
export const isFile = (path: string) => statSync(path, { throwIfNoEntry: false })?.isFile() ?? false;

function fileNamed(ref: string): string {
  const path = ref.replace(/[?#].*$/, "");
  try {
    return decodeURIComponent(path);
  } catch (e) {
    if (!(e instanceof URIError)) throw e;
    return path;
  }
}

function packNow(root: string, page: string): Packed {
  const files = new Set<string>(), remote = new Set<string>();
  const read = (path: string) => {
    files.add(path);
    return readFileSync(join(root, path));
  };
  const inline = (given: string, from: string): string => {
    const ref = given.trim();
    if (REMOTE.test(ref)) remote.add(ref);
    if (!ref || REMOTE.test(ref) || ELSEWHERE.test(ref)) return given;
    const path = posix.join(posix.dirname(from), fileNamed(ref));
    if (!inAssets(path)) throw new DeckError(`${from} 引的 ${ref} 不在 assets/ 里`);
    if (!isFile(join(root, path))) throw new DeckError(`${from} 引的 ${ref} 找不到（按 ${path} 找的）`);
    const bytes = read(path), type = MIME[extname(path).toLowerCase()] ?? "application/octet-stream";
    return `data:${type};base64,${(type === "text/css" ? Buffer.from(css(bytes.toString("utf8"), path)) : bytes).toString("base64")}`;
  };
  const css = (text: string, from: string): string =>
    text.replace(CSS_REF, (_, quote: string | undefined, url: string | undefined, mark: string, imported: string) =>
      (url === undefined ? `@import ${mark}${inline(imported, from)}${mark}` : `url(${quote}${inline(url, from)}${quote})`));
  let style = "";
  const markup = (source: string) => new HTMLRewriter()
    .on("*", {
      element(el) {
        for (const [name, raw] of [...el.attributes] as [string, string][]) {
          const value = plain(raw);
          const now = name === "src" || name === "poster" || (name === "data" && el.tagName === "object") || (/^(xlink:)?href$/.test(name) && LINKING.has(el.tagName.toLowerCase())) ? inline(value, page)
            : name === "srcset" ? value.split(/,\s+/).map(one => one.trim().replace(/^\S+/, ref => inline(ref, page))).join(", ")
            : name === "style" ? css(value, page)
            : value;
          if (now !== value) el.setAttribute(name, now);
        }
      },
    })
    .on("style", {
      text(chunk) {
        style += chunk.text;
        if (!chunk.lastInTextNode) return void chunk.remove();
        chunk.replace(css(style, page), { html: true });
        style = "";
      },
    })
    .transform(source);
  const source = read(page).toString("utf8"), text = /\.css$/i.test(page) ? css(source, page) : /\.js$/i.test(page) ? source : markup(source);
  return { text, files: [...files], remote: [...remote], sha: createHash("sha1").update(text).digest("hex") };
}

const kept = new Map<string, { stamp: string; packed: Packed }>();

function stampOf(root: string, files: readonly string[]): string {
  return files.map(file => {
    const at = join(root, file);
    if (!existsSync(at)) return "";
    const { size, mtimeNs } = statSync(at, { bigint: true });
    return `${size} ${mtimeNs}`;
  }).join("|");
}

export function pack(root: string, page: string): Packed {
  const key = join(root, page), known = kept.get(key);
  if (known && known.stamp === stampOf(root, known.packed.files)) return known.packed;
  if (!isFile(key)) throw new DeckError(`找不到 ${page}`);
  const packed = packNow(root, page);
  kept.set(key, { stamp: stampOf(root, packed.files), packed });
  return packed;
}

export function packedIn(root: string, page: string): Packed | null {
  try {
    return pack(root, page);
  } catch (e) {
    if (!(e instanceof DeckError)) throw e;
    return null;
  }
}
