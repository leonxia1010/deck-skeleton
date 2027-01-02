import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, posix, resolve } from "node:path";
import { assetsIn, inAssets, strays } from "../deck/assets.ts";
import { byCodePoint } from "../deck/chars.ts";
import mimeTypes from "../deck/mime.json";
import { sha1 } from "../deck/stamps.ts";
import { MOST_REFERRED } from "./limits.ts";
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

const MOST_FOLDED = 50_000,
  LONGEST_FOLDED = 1000;

export const MIME: Readonly<Record<string, string>> = mimeTypes;
export const HTML = /\.html?$/i;
export const STRAYS =
  "是个链接，指到稿子目录外面。把文件本身放进 assets/，存档和拷贝稿子才带得上它";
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
