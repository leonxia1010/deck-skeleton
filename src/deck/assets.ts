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

function walked(from: string, names: readonly string[], links: number): string | null {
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
    if (links === MOST_LINKS) return null;
    const target = readlinkSync(next),
      end = walked(isAbsolute(target) ? "/" : at, target.split("/"), links + 1);
    if (end === null) return null;
    if (!existsSync(end)) return [next, ...names.slice(i + 1)].join("/");
    at = end;
  }
  return at;
}

function reached(base: string, text: string, links: number): string | null {
  const names = text.split("/"),
    last = names.pop()!,
    folder = walked(isAbsolute(text) ? "/" : base, names, links);
  return folder === null ? null : followed(`${folder === "/" ? "" : folder}/${last}`, links);
}

export function followed(path: string, links = 0): string | null {
  if (!isLink(path)) return path;
  if (links === MOST_LINKS) return null;
  return reached(realpathSync(dirname(path)), readlinkSync(path), links + 1);
}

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
  const at = resolve(path),
    end = reached(process.cwd(), path, 0);
  if (end === null) return;
  if ((isLink(at) || !relative(root, at).startsWith("..")) && strays(root, end))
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
