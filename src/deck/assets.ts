import { existsSync, lstatSync, readdirSync, readlinkSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, posix, relative, resolve } from "node:path";
import { Conflict } from "./error.ts";

const MOST_LINKS = 32;

export const inAssets = (path: string) =>
  posix.normalize(path) === path && path.startsWith("assets/") && !path.endsWith("/");

function isLink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

type Hops = { left: number };

function walked(from: string, names: readonly string[], hops: Hops): string | null {
  let at = from;
  for (const [i, name] of names.entries()) {
    if (name === "" || name === ".") continue;
    if (name === "..") {
      at = dirname(at);
      continue;
    }
    const next = join(at, name);
    if (!isLink(next)) {
      at = next;
      continue;
    }
    if (hops.left === 0) return null;
    hops.left -= 1;
    const target = readlinkSync(next),
      end = walked(isAbsolute(target) ? "/" : at, target.split("/"), hops);
    if (end === null) return null;
    if (!existsSync(end)) return [next, ...names.slice(i + 1)].join("/");
    at = end;
  }
  return at;
}

function spot(base: string, text: string, hops: Hops): string | null {
  const names = text.split("/"),
    last = names.pop()!,
    folder = walked(isAbsolute(text) ? "/" : base, names, hops);
  return folder === null ? null : `${folder === "/" ? "" : folder}/${last}`;
}

function ended(at: string, hops: Hops): string | null {
  if (!isLink(at)) return at;
  if (hops.left === 0) return null;
  hops.left -= 1;
  const next = spot(dirname(at), readlinkSync(at), hops);
  return next === null ? null : ended(next, hops);
}

export const followed = (path: string): string | null =>
  isLink(path)
    ? ended(join(realpathSync.native(dirname(path)), basename(path)), { left: MOST_LINKS })
    : path;

function landsAt(path: string): string | null {
  if (existsSync(path)) return realpathSync(path);
  if (isLink(path)) return null;
  const folder = landsAt(dirname(path));
  return folder === null ? null : join(folder, basename(path));
}

export function strays(root: string, path: string): boolean {
  const real = landsAt(resolve(root, path));
  return real === null || relative(realpathSync(root), real).startsWith("..");
}

export const linkedOut = (root: string, path: string): boolean =>
  !relative(root, resolve(root, path)).startsWith("..") && strays(root, path);

export const linkLine = (root: string, path: string): string =>
  `${relative(root, resolve(root, path))} 是个链接，或者在链接里，指到稿子目录外面`;

export function keepIn(root: string, paths: Iterable<string>): void {
  for (const path of paths)
    if (linkedOut(root, path))
      throw new Conflict(`没写：${linkLine(root, path)}。把链接换成真的文件或文件夹，再试一次`);
}

export function readIn(root: string, path: string): void {
  if (linkedOut(root, path))
    throw new Conflict(`没读：${linkLine(root, path)}。把文件本身放进稿子，再试一次`);
}

export function outTo(root: string, path: string): void {
  const hops = { left: MOST_LINKS },
    at = spot(realpathSync.native(process.cwd()), path, hops),
    end = at === null ? null : ended(at, hops);
  if (at === null || end === null) return;
  if ((isLink(at) || !relative(root, resolve(path)).startsWith("..")) && strays(root, end))
    throw new Conflict(
      `没写：${path} 是个链接，或者在链接里，指到稿子目录外面。写过去会盖掉那边的文件，用 -o 换个文件名`,
    );
}

export function assetsIn(root: string): { files: string[]; stray: string[] } {
  const files: string[] = [],
    stray: string[] = [];
  const visit = (path: string, link: boolean, above: readonly string[]): void => {
    if (link && strays(root, path)) return void stray.push(path);
    const at = join(root, path),
      found = statSync(at, { throwIfNoEntry: false });
    if (found?.isFile()) files.push(path);
    if (!found?.isDirectory()) return;
    const real = realpathSync(at);
    if (above.includes(real)) return;
    for (const entry of readdirSync(at, { withFileTypes: true }))
      visit(`${path}/${entry.name}`, entry.isSymbolicLink(), [...above, real]);
  };
  visit("assets", isLink(join(root, "assets")), []);
  return { files, stray };
}
