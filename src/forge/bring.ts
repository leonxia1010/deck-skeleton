import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join, posix } from "node:path";
import { storedImage } from "../deck/edit.ts";
import { BadRequest, DeckError } from "../deck/error.ts";
import mimeTypes from "../deck/mime.json";
import { Conflict } from "../deck/pages.ts";
import { expandTree, isRaw, type Json, type Raw } from "./deck.ts";
import { deckRaw } from "./edit.ts";
import { PIECES } from "./paste.ts";
import { maybe, object, raw, text } from "./shape.ts";
import { FILE_KEYS, filesUsed, named } from "./uses.ts";
import { HTML, inAssets, onDisk } from "./webfile.ts";

type Files = ReadonlyMap<string, Buffer>;
type Load = readonly [file: string, files: Files];
export type Haul = { blocks: Json; loads: readonly Load[] };

const MIME: Readonly<Record<string, string>> = mimeTypes;
const NEARBY = /^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i;
const PATIENCE = 10_000;
const ASKED = object({ from: text, blocks: PIECES, styles: maybe(raw) });

export function lend(root: string, file: string): { files: Record<string, string> } {
  if (!inAssets(file)) throw new BadRequest("file 只能写 assets/ 里的文件");
  const shelf = onDisk(root), files = filesUsed(shelf, HTML.test(file) ? { html: file } : { image: file }).filter(inAssets);
  for (const path of files) {
    if (!shelf.has(path)) throw new Conflict(`那份稿子里也找不到 ${path}`);
    if (shelf.strays(path)) throw new Conflict(`${path} 是个链接，指到那份稿子外面，带不过来`);
  }
  return { files: Object.fromEntries(files.map(path => [path, Buffer.from(shelf.read(path)).toString("base64")])) };
}

async function borrow(from: string, file: string): Promise<Files> {
  const got = await fetch(`${from}/api/lend?file=${encodeURIComponent(file)}`, { redirect: "error", signal: AbortSignal.timeout(PATIENCE) }).catch(() => null);
  if (!got) throw new Conflict(`没粘贴：拿不到 ${file}，那份稿子的本地服务没开着。开着它再粘一次`);
  const body: Json = await got.json().catch(() => null), files = isRaw(body) && isRaw(body.files) ? Object.entries(body.files) : [];
  if (!got.ok || !files.some(([path]) => path === file)) throw new Conflict(`没粘贴：${isRaw(body) && typeof body.error === "string" ? body.error : `那边没给 ${file}`}`);
  return new Map(files.map(([path, data]) => {
    if (!inAssets(path) || typeof data !== "string") throw new Conflict(`没粘贴：那边给的 ${path} 不在 assets/ 里`);
    return [path, Buffer.from(data, "base64")];
  }));
}

function shelved(root: string, page: string, files: Files): { at: string; wrote: string[] } {
  const stem = basename(page, extname(page));
  for (let n = 1; ; n++) {
    const to = (path: string) => (n === 1 ? path : posix.join("assets", `${stem}-${n}`, path.slice("assets/".length)));
    const placed = [...files].map(([path, bytes]) => ({ path: to(path), full: join(root, to(path)), bytes }));
    if (placed.some(({ full, bytes }) => existsSync(full) && !readFileSync(full).equals(bytes))) continue;
    const fresh = placed.filter(({ full }) => !existsSync(full));
    for (const { full, bytes } of fresh) {
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, bytes);
    }
    return { at: to(page), wrote: fresh.map(({ path }) => path) };
  }
}

function pictured(root: string, file: string, bytes: Buffer): { at: string; wrote: string[] } {
  const had = existsSync(join(root, file)), at = storedImage(root, file, basename(file), MIME[extname(file).toLowerCase()] ?? "", bytes);
  return { at, wrote: had && at === file ? [] : [at] };
}

const moved = (node: Json, to: ReadonlyMap<string, string>): Json =>
  Array.isArray(node) ? node.map(x => moved(x, to)) : isRaw(node) ? Object.fromEntries(Object.entries(node).map(([key, v]) => [key, FILE_KEYS.has(key) && typeof v === "string" ? (to.get(v) ?? v) : moved(v, to)])) : node;

export async function gather(root: string, body: Json): Promise<Haul> {
  const fault = ASKED.fault(body);
  if (fault) throw new BadRequest(`${fault.at}${fault.says}`);
  const { from, blocks, styles = {} } = body as { from: string; blocks: Json; styles?: Raw };
  if (!NEARBY.test(from)) throw new Conflict("没粘贴：只能从这台电脑上开着的稿子粘过来");
  const own = deckRaw(root).styles;
  const looks = new Map([...Object.entries(styles).filter((x): x is [string, string] => typeof x[1] === "string"), ...Object.keys(isRaw(own) ? own : {}).map((name): [string, string] => [name, `@${name}`])]);
  const dressed = expandTree(blocks, looks, () => "没粘贴"), wanted = [...new Set(named(dressed).map(([, path]) => path))];
  const outside = wanted.find(path => !inAssets(path));
  if (outside !== undefined) throw new Conflict(`没粘贴：${outside} 不在那份稿子的 assets/ 里，带不过来`);
  const loads: Load[] = [];
  for (const file of wanted) loads.push([file, await borrow(from, file)]);
  return { blocks: dressed, loads };
}

export function unload(root: string, { blocks, loads }: Haul): { blocks: Json; files: string[] } {
  const landed = loads.map(([file, files]) => [file, HTML.test(file) ? shelved(root, file, files) : pictured(root, file, files.get(file)!)] as const);
  return { blocks: moved(blocks, new Map(landed.map(([file, { at }]) => [file, at]))), files: [...new Set(landed.flatMap(([, { wrote }]) => wrote))] };
}
