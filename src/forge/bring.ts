import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, extname, join, posix } from "node:path";
import { inAssets } from "../deck/assets.ts";
import { BadRequest, DeckError } from "../deck/error.ts";
import { Conflict } from "../deck/pages.ts";
import { expandTree, isRaw, type Json, type Raw } from "./deck.ts";
import { deckRaw } from "./edit.ts";
import { PIECES } from "./paste.ts";
import { maybe, object, raw, text } from "./shape.ts";
import { FILE_KEYS, filesUsed, named, ORIGINAL } from "./uses.ts";
import { folded, HTML, isPicture, onDisk, packNow, type Shelf } from "./webfile.ts";

type Files = ReadonlyMap<string, Buffer>;
type Load = readonly [file: string, files: Files];
type Fresh = readonly { path: string; bytes: Buffer }[];
export type Haul = { blocks: Json; loads: readonly Load[] };

const NEARBY = /^http:\/\/(127\.0\.0\.1|localhost\.?|\[::1\])(:\d+)?$/i;
const PATIENCE = 10_000;
const MEGABYTE = 1024 * 1024;
const MOST = 100;
const TOO_BIG = `要带的文件加起来超过 ${MOST} MB。把大的图或视频压小，再复制一次`;
const LOADING = /\.(html?|css|js)$/i;
const METAFILE = /\.[ew]mf$/i;
const HIDDEN = /\p{Cc}/u;
const ASKED = object({ from: text, blocks: PIECES, styles: maybe(raw) });
const refused = (why: string) => new Conflict(`没粘贴：${why}`);

export function lend(root: string, file: string): { files: Record<string, string> } {
  if (!inAssets(file)) throw new BadRequest("file 只能写 assets/ 里的文件");
  const shelf = onDisk(root),
    checked = (path: string) => {
      if (!shelf.has(path)) throw new Conflict(`那份稿子里也找不到 ${path}`);
      if (shelf.strays(path)) throw new Conflict(`${path} 是个链接，指到那份稿子外面，带不过来`);
      return path;
    };
  const files = filesUsed(shelf, HTML.test(checked(file)) ? { html: file } : { image: file })
    .filter(inAssets)
    .map(checked);
  if (files.reduce((sum, path) => sum + statSync(join(root, path)).size, 0) > MOST * MEGABYTE)
    throw new Conflict(TOO_BIG);
  return {
    files: Object.fromEntries(
      files.map(path => [path, Buffer.from(shelf.read(path)).toString("base64")]),
    ),
  };
}

async function answerOf(from: string, file: string): Promise<{ ok: boolean; body: Json }> {
  const parts: Uint8Array[] = [];
  let size = 0,
    ok = false;
  try {
    const got = await fetch(`${from}/api/lend?file=${encodeURIComponent(file)}`, {
      redirect: "error",
      signal: AbortSignal.timeout(PATIENCE),
    });
    ok = got.ok;
    for await (const part of got.body ?? []) {
      size += part.length;
      if (size > MOST * MEGABYTE * 1.5) throw refused(TOO_BIG);
      parts.push(part);
    }
  } catch (e) {
    if (e instanceof DeckError) throw e;
    const slow = e instanceof Error && e.name === "TimeoutError";
    throw refused(
      slow
        ? `等了 ${PATIENCE / 1000} 秒，那份稿子还没把 ${file} 给过来。等它忙完再粘一次`
        : `拿不到 ${file}，那份稿子的本地服务没开着。开着它再粘一次`,
    );
  }
  try {
    return { ok, body: JSON.parse(Buffer.concat(parts).toString()) as Json };
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
    return { ok, body: null };
  }
}

const lent = (files: Files): Shelf => {
  const all = new Map([...files].map(([path, bytes]) => [folded(path), bytes] as const));
  return {
    root: "",
    has: path => all.has(folded(path)),
    read: path => all.get(folded(path))!,
    stamp: () => "",
    strays: () => false,
  };
};

async function borrow(from: string, file: string): Promise<Files> {
  const { ok, body } = await answerOf(from, file),
    given = isRaw(body) && isRaw(body.files) ? Object.entries(body.files) : [];
  if (!ok || !given.some(([path]) => path === file))
    throw refused(isRaw(body) && typeof body.error === "string" ? body.error : `那边没给 ${file}`);
  const files = new Map(
    given.map(([path, data]) => {
      if (HIDDEN.test(path))
        throw refused(
          `文件名 ${JSON.stringify(path)} 里有看不见的字符。在那份稿子里改个名，再复制一次`,
        );
      if (!inAssets(path) || typeof data !== "string")
        throw refused(`那边给的 ${path} 不是 assets/ 里的文件`);
      return [path, Buffer.from(data, "base64")] as const;
    }),
  );
  const { files: uses, wrong } = HTML.test(file)
    ? packNow(lent(files), file)
    : { files: [file], wrong: [] };
  if (wrong.length) throw refused(wrong[0]!);
  const asked = new Set(uses.map(folded)),
    extra = [...files.keys()].find(path => !asked.has(folded(path)));
  if (extra !== undefined) throw refused(`那边多给了一个没要的文件 ${extra}`);
  return files;
}

export async function gather(root: string, body: Json): Promise<Haul> {
  const fault = ASKED.fault(body);
  if (fault) throw new BadRequest(`${fault.at}${fault.says}`);
  const { from, blocks, styles = {} } = body as { from: string; blocks: Json; styles?: Raw };
  if (!NEARBY.test(from)) throw refused("只能从这台电脑上开着的稿子粘过来");
  const own = deckRaw(root).styles;
  const looks = new Map([
    ...Object.entries(styles).filter((x): x is [string, string] => typeof x[1] === "string"),
    ...Object.keys(isRaw(own) ? own : {}).map((name): [string, string] => [name, `@${name}`]),
  ]);
  const dressed = expandTree(blocks, looks, () => "没粘贴"),
    files = named(dressed),
    originals = new Set(files.flatMap(([key, path]) => (key === ORIGINAL ? [path] : []))),
    behind = new Set<string>();
  for (const [key, path] of files) {
    if (key === ORIGINAL) {
      if (!inAssets(path) || !METAFILE.test(path)) behind.add(path);
      continue;
    }
    if (!inAssets(path)) throw refused(`${path} 不在那份稿子的 assets/ 里，带不过来`);
    if (!HTML.test(path) && !isPicture(path))
      throw refused(`${path} 不是图片，也不是网页，带不过来`);
  }
  const loads: Load[] = [];
  let size = 0;
  for (const file of new Set(files.map(([, path]) => path))) {
    if (behind.has(file)) continue;
    const given = await borrow(from, file).catch((e: unknown) => {
      if (!originals.has(file) || !(e instanceof Conflict)) throw e;
      return null;
    });
    if (given === null) {
      behind.add(file);
      continue;
    }
    for (const bytes of given.values()) size += bytes.length;
    if (size > MOST * MEGABYTE) throw refused(TOO_BIG);
    loads.push([file, given]);
  }
  return { blocks: behind.size ? leaving(dressed, behind) : dressed, loads };
}

const leaving = (node: Json, behind: ReadonlySet<string>): Json =>
  Array.isArray(node)
    ? node.map(x => leaving(x, behind))
    : isRaw(node)
      ? Object.fromEntries(
          Object.entries(node).flatMap(([key, v]) =>
            key === ORIGINAL && isRaw(v) && typeof v.file === "string" && behind.has(v.file)
              ? []
              : [[key, leaving(v, behind)]],
          ),
        )
      : node;

export function elsewhere(file: string, n: number): (path: string) => string {
  const extension = extname(file),
    stem = basename(file, extension);
  if (n === 1) return path => path;
  return LOADING.test(file)
    ? path => posix.join("assets", `${stem}-${n}`, path.slice("assets/".length))
    : () => posix.join(posix.dirname(file), `${stem}-${n}${extension}`);
}

function place(
  root: string,
  loads: readonly Load[],
): { at: Map<string, string>; fresh: Fresh; used: string[] } {
  const shelf = onDisk(root),
    at = new Map<string, string>(),
    fresh = new Map<string, { path: string; bytes: Buffer }>(),
    used = new Map<string, string>();
  const held = (path: string): Uint8Array | null => {
    if (shelf.strays(path))
      throw refused(
        `${path} 存不进这份稿子，那里有个链接指到稿子外面。把链接换成真的文件夹，再粘一次`,
      );
    return fresh.get(folded(path))?.bytes ?? (shelf.has(path) ? shelf.read(path) : null);
  };
  const fits = ({ path, bytes }: { path: string; bytes: Buffer }) => {
    const had = held(path);
    return had ? bytes.equals(had) : !existsSync(join(root, path));
  };
  for (const [file, files] of loads) {
    for (let n = 1; !at.has(file); n++) {
      const to = elsewhere(file, n),
        spots = [...files].map(([path, bytes]) => ({ path: to(path), bytes }));
      if (!spots.every(fits)) continue;
      for (const spot of spots) {
        if (held(spot.path) === null) fresh.set(folded(spot.path), spot);
        used.set(folded(spot.path), spot.path);
      }
      at.set(file, to(file));
    }
  }
  return { at, fresh: [...fresh.values()], used: [...used.values()] };
}

function firstNew(folder: string): string {
  return existsSync(dirname(folder)) ? folder : firstNew(dirname(folder));
}

function store(root: string, fresh: Fresh): void {
  const made: string[] = [];
  try {
    for (const { path, bytes } of fresh) {
      const full = join(root, path),
        folder = dirname(full);
      if (!existsSync(folder)) made.unshift(firstNew(folder));
      mkdirSync(folder, { recursive: true });
      const file = openSync(full, "wx");
      made.unshift(full);
      try {
        writeFileSync(file, bytes);
      } finally {
        closeSync(file);
      }
    }
  } catch (e) {
    for (const path of made) rmSync(path, { recursive: true, force: true });
    throw e;
  }
}

export const moved = (node: Json, to: ReadonlyMap<string, string>): Json =>
  Array.isArray(node)
    ? node.map(x => moved(x, to))
    : isRaw(node)
      ? Object.fromEntries(
          Object.entries(node).map(([key, v]) => [
            key,
            FILE_KEYS.has(key) && typeof v === "string" ? (to.get(v) ?? v) : moved(v, to),
          ]),
        )
      : node;

export function unload(
  root: string,
  { blocks, loads }: Haul,
): { blocks: Json; made: string[]; used: string[] } {
  try {
    const { at, fresh, used } = place(root, loads);
    store(root, fresh);
    return { blocks: moved(blocks, at), made: fresh.map(({ path }) => path), used };
  } catch (e) {
    if (e instanceof DeckError || !(e instanceof Error && "code" in e)) throw e;
    throw refused(
      "文件存不进这份稿子的 assets/。看看磁盘是不是满了、文件夹能不能写、文件名是不是太长，再粘一次",
    );
  }
}
