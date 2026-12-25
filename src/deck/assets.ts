import { existsSync, lstatSync, readdirSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, join, posix, relative, resolve } from "node:path";

export const inAssets = (path: string) => posix.normalize(path) === path && path.startsWith("assets/") && !path.endsWith("/");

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

export function strays(root: string, path: string): boolean {
  const real = landsAt(resolve(root, path));
  return real === null || relative(realpathSync(root), real).startsWith("..");
}

export function assetsIn(root: string): { files: string[]; stray: string[] } {
  const files: string[] = [], stray: string[] = [];
  const visit = (path: string, link: boolean, above: readonly string[]): void => {
    if (link && strays(root, path)) return void stray.push(path);
    const at = join(root, path), found = statSync(at, { throwIfNoEntry: false });
    if (found?.isFile()) files.push(path);
    if (!found?.isDirectory()) return;
    const real = realpathSync(at);
    if (above.includes(real)) return;
    for (const entry of readdirSync(at, { withFileTypes: true })) visit(`${path}/${entry.name}`, entry.isSymbolicLink(), [...above, real]);
  };
  visit("assets", isLink(join(root, "assets")), []);
  return { files, stray };
}
