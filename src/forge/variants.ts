import { inOrder } from "./lineup.ts";
import { existsSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { DIGIT } from "../deck/chars.ts";
import { BrokenFile } from "../deck/error.ts";
import { pageName } from "../deck/names.ts";
import { textAt } from "../deck/read.ts";
import type { Deck, Raw } from "./deck.ts";

export type Uses = (page: string) => number;
export type Variant = { n: number; file: string };
export type Group = { use: number; all: Variant[] };
export type Bodies = { use: number; bodies: Record<string, string> };

const DIR = "pages/",
  NUMBER = `${DIGIT}+[-_]`;
const NAMED = new RegExp(
  `^(?:pages/)?(?:0-(?=${NUMBER})|(?!${NUMBER}))([^/]+)~([1-9][0-9]*)\\.forge$`,
  "u",
);
const RECORD = /^(?:pages\/)?([^/]+)~\.json$/;
const LEADS = new RegExp(`^${NUMBER}`, "u");
export const SHARED = ["for", "hidden", "section", "transition"] as const;

export const isShared = (key: string | undefined): boolean => SHARED.some(k => k === key);
export const isRecord = (file: string): boolean => RECORD.test(file);
export const recordOf = (page: string): string => `${DIR}${page}~.json`;
export const variantFile = (page: string, n: number): string =>
  `${DIR}${LEADS.test(page) ? "0-" : ""}${page}~${n}.forge`;
export const keyOf = (page: string, n: number): string => (n === 1 ? page : `${page}/${n}`);

export function placeOfKey(key: string): { page: string; n: number } {
  const [page, n = 1] = key.split("/");
  return { page: page!, n: Number(n) };
}

export const absent = (page: string, n?: number): string =>
  n === undefined ? `${page} 这一页已经不在了` : `${page} 的方案 ${n} 已经不在了`;
export const changedSince = (what: string, verb: string, it = "它"): string =>
  `${what}在这之后又改过了，${verb}不了。先把${it}改回去，或者不${verb}这一条`;

export function variantIn(file: string): { page: string; n: number } | null {
  const found = NAMED.exec(file);
  return found && { page: found[1]!, n: Number(found[2]) };
}

export const pageOf = (file: string): string => variantIn(file)?.page ?? pageName(file);

export function align(from: Raw, to: Raw): boolean {
  const keys = Object.keys(from),
    off = SHARED.filter(key => !isDeepStrictEqual(from[key], to[key]));
  for (const key of off) {
    const rest = Object.entries(to).filter(([k]) => k !== key),
      before = keys.slice(0, keys.indexOf(key)).findLast(k => rest.some(([other]) => other === k)),
      at = key in to ? Object.keys(to).indexOf(key) : rest.findIndex(([k]) => k === before) + 1;
    for (const k of Object.keys(to)) delete to[k];
    Object.assign(
      to,
      Object.fromEntries(
        from[key] === undefined ? rest : rest.toSpliced(at, 0, [key, structuredClone(from[key])]),
      ),
    );
  }
  return off.length > 0;
}

export function placeAt(file: string, uses: Uses): { page: string; n: number } {
  const page = pageOf(file);
  return { page, n: variantIn(file)?.n ?? uses(page) };
}

export function keyAt(file: string, uses: Uses): string {
  const { page, n } = placeAt(file, uses);
  return keyOf(page, n);
}

export const keyInHistory = (file: string): string => keyAt(file, () => 1);

const SHAPE = '写成 {"use": 2}，2 是这一页现在用的是方案几';

function useIn(text: string, file: string): number {
  let use: unknown;
  try {
    use = (JSON.parse(text) as { use?: unknown } | null)?.use;
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
  }
  if (typeof use === "number" && Number.isInteger(use) && use > 0) return use;
  throw new BrokenFile(`${file} 写坏了，要${SHAPE}`);
}

function stored(path: string, file: string): string | undefined {
  try {
    return textAt(path);
  } catch (e) {
    if (!(e instanceof Error && "code" in e)) throw e;
    if (e.code === "ENOENT") return undefined;
    throw new BrokenFile(`${file} 读不出来（${e.code}），要是一个能读的文件，${SHAPE}`);
  }
}

export function usesIn(texts: Readonly<Record<string, string>>): Uses {
  return page => {
    const file = recordOf(page),
      text = texts[file];
    return text === undefined ? 1 : useIn(text, file);
  };
}

export function inUse(texts: Readonly<Record<string, string>>, page: string): number[] {
  try {
    return [usesIn(texts)(page)];
  } catch (e) {
    if (!(e instanceof BrokenFile)) throw e;
    return [];
  }
}

export function usesNow(root: string): Uses {
  const known = new Map<string, number>();
  return page => {
    if (!known.has(page)) {
      const file = recordOf(page),
        text = stored(join(root, file), file);
      known.set(page, text === undefined ? 1 : useIn(text, file));
    }
    return known.get(page)!;
  };
}

const listed = (root: string) => (existsSync(join(root, DIR)) ? readdirSync(join(root, DIR)) : []);

export function variantFiles(root: string, page?: string): string[] {
  return listed(root)
    .flatMap(name => {
      const found = variantIn(name);
      return found && (page === undefined || found.page === page)
        ? [{ file: DIR + name, ...found }]
        : [];
    })
    .sort((a, b) => (a.page < b.page ? -1 : a.page > b.page ? 1 : a.n - b.n))
    .map(v => v.file);
}

export const pageless = ({ root, pages }: Pick<Deck, "root" | "pages">): string[] =>
  variantFiles(root).flatMap(file => {
    const { page } = variantIn(file)!;
    return pages.some(p => p.name === page)
      ? []
      : [`${file} 是「${page}」这一页的方案，这一页已经不在了。不要了就删掉这个文件`];
  });

export const unclearUse = ({ root, pages }: Pick<Deck, "root" | "pages">): string[] =>
  recordFiles(root).flatMap(file => {
    const page = asideOf(file)!;
    if (!pages.some(p => p.name === page)) return [];
    try {
      usesNow(root)(page);
      return [];
    } catch (e) {
      if (!(e instanceof BrokenFile)) throw e;
      return [e.message];
    }
  });

export const asideOf = (path: string): string | undefined =>
  variantIn(path)?.page ?? RECORD.exec(path)?.[1];

export const recordFiles = (root: string): string[] =>
  listed(root)
    .filter(isRecord)
    .map(name => DIR + name);

export function groupOf(
  root: string,
  file: string,
  files = variantFiles(root, pageName(file)),
): Group {
  const page = pageName(file),
    use = usesNow(root)(page);
  const others = files.map(f => ({ n: variantIn(f)!.n, file: f })).filter(v => v.n !== use);
  return { use, all: [{ n: use, file }, ...others].sort((a, b) => a.n - b.n) };
}

export function groupsNow(
  root: string,
  pages: readonly string[],
  order: Readonly<Record<string, readonly number[]>> = {},
): Record<string, Group> {
  const files = variantFiles(root);
  return Object.fromEntries(
    pages.flatMap(file => {
      const mine = files.filter(f => variantIn(f)!.page === pageName(file));
      if (!mine.length) return [];
      const { use, all } = groupOf(root, file, mine);
      return [[file, { use, all: inOrder(all, order[pageName(file)]) }] as const];
    }),
  );
}

export function writeUse(root: string, page: string, use: number): string {
  const file = recordOf(page);
  if (use === 1) rmSync(join(root, file), { force: true });
  else writeFileSync(join(root, file), `${JSON.stringify({ use })}\n`);
  return file;
}

export function bodiesOf(root: string, page: string): Bodies | null {
  const files = variantFiles(root, page),
    use = usesNow(root)(page);
  if (!files.length && use === 1) return null;
  return {
    use,
    bodies: Object.fromEntries(files.map(f => [String(variantIn(f)!.n), textAt(join(root, f))])),
  };
}

export function putBodies(root: string, page: string, { use, bodies }: Bodies): string[] {
  const files = Object.entries(bodies).map(([n, text]) => {
    const file = variantFile(page, Number(n));
    writeFileSync(join(root, file), text);
    return file;
  });
  return [...files, writeUse(root, page, use)];
}

export function dropBodies(root: string, page: string): string[] {
  const files = variantFiles(root, page);
  for (const f of files) rmSync(join(root, f), { force: true });
  return [...files, writeUse(root, page, 1)];
}
