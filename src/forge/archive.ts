import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { ArchiveError, gitBytes, onTheLine, type Touched, whyUnavailable } from "../deck/archive.ts";
import { byCodePoint } from "../deck/chars.ts";
import { pageName } from "../deck/names.ts";
import { DECK_FILE, isRaw, type Json, type Raw } from "./deck.ts";
import type { Files } from "./patch.ts";

const LINE = "refs/deck-archive/main";
const SOURCES = ["pages", "assets", DECK_FILE, "deck.json"];
const PART: Record<string, string> = { master: "母版", theme: "主题", styles: "主题", st: "主题", guides: "参考线" };

export type Kept = { id: string; ts: string; kept_at: string; first: boolean } & Touched;
type Step = { was: string; now: string; moves: Move[] };
type Move = { was: string; path: string; old: string | null; new: string | null };

const bytesOf = (root: string, args: string[], how: Parameters<typeof gitBytes>[2] = {}) => gitBytes(root, ["-c", "core.autocrlf=false", ...args], how);
const git = (root: string, args: string[], how: Parameters<typeof gitBytes>[2] = {}) => bytesOf(root, args, how)?.toString().trim() ?? null;
const parts = (bytes: string) => bytes.split("\0").filter(Boolean);
export const isPage = (path: string) => /^pages\/[^/]+\.forge$/.test(path);

function stage(root: string): string {
  const index = join(git(root, ["rev-parse", "--absolute-git-dir"])!, "deck-archive.index");
  const here = SOURCES.filter(p => existsSync(join(root, p))), gone = SOURCES.filter(p => !here.includes(p));
  if (here.length) git(root, ["add", "-A", "--", ...here], { index });
  if (gone.length) git(root, ["rm", "-r", "-q", "--cached", "--ignore-unmatch", "--", ...gone], { index });
  return index;
}

export function treeNow(root: string): string {
  const why = whyUnavailable(root);
  if (why) throw new ArchiveError(why);
  return git(root, ["write-tree"], { index: stage(root) })!;
}

export const treeOf = (root: string, id: string) => git(root, ["rev-parse", `${id}^{tree}`])!;
const newest = (root: string) => git(root, ["rev-parse", "-q", "--verify", LINE], { tolerate: [1] });

export function keep(root: string, tree: string, keptAt: string): string | null {
  const parent = newest(root);
  if (parent && treeOf(root, parent) === tree) return null;
  const commit = git(root, ["commit-tree", tree, ...(parent ? ["-p", parent] : []), "-m", keptAt])!;
  git(root, ["update-ref", LINE, commit, ...(parent ? [parent] : [])]);
  return commit;
}

function movesIn(raw: string): Move[] {
  const fields = parts(raw), out: Move[] = [], blob = (sha: string) => (/^0+$/.test(sha) ? null : sha);
  for (let k = 0; k < fields.length;) {
    const [, , old, now, how] = fields[k++]!.trim().split(" ") as [string, string, string, string, string];
    const was = fields[k++]!, path = how.startsWith("R") ? fields[k++]! : was;
    out.push({ was, path, old: blob(old), new: blob(now) });
  }
  return out;
}

export function between(root: string, before: string, after: string, paired = true): Move[] {
  return movesIn(bytesOf(root, ["diff-tree", "-r", "-z", "--raw", "--no-abbrev", paired ? "--find-renames=100%" : "--no-renames", before, after])!.toString());
}

function blobs(root: string, ids: Iterable<string>): Map<string, Buffer> {
  const want = [...new Set(ids)], out = new Map<string, Buffer>();
  if (!want.length) return out;
  const r = Bun.spawnSync(["git", "-C", root, "cat-file", "--batch"], { stdin: Buffer.from(want.join("\n") + "\n"), stdout: "pipe", stderr: "pipe" });
  for (let at = 0; at < r.stdout.length;) {
    const end = r.stdout.indexOf(10, at), [id, type, size] = r.stdout.subarray(at, end).toString().split(" ");
    if (type !== "blob") throw new ArchiveError("这份稿子的 git 里少了东西，这一份存档用不了");
    out.set(id!, r.stdout.subarray(end + 1, end + 1 + Number(size)));
    at = end + 2 + Number(size);
  }
  return out;
}

function rawIn(bytes: Buffer | undefined): Raw | null {
  try {
    const data = JSON.parse(bytes?.toString() ?? "") as Json;
    return isRaw(data) ? data : null;
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
    return null;
  }
}

function deckParts(before: Buffer | undefined, after: Buffer | undefined): string[] {
  const was = rawIn(before), now = rawIn(after);
  if (!was || !now) return [DECK_FILE];
  const changed = (a: Raw, b: Raw) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(key => !isDeepStrictEqual(a[key], b[key]));
  const layouts = (raw: Raw) => (isRaw(raw.layouts) ? raw.layouts : {});
  const out = changed(was, now).flatMap(key => (key === "layouts" ? changed(layouts(was), layouts(now)).map(name => `版式「${name}」`) : [PART[key] ?? "设置"]));
  return out.length ? [...new Set(out)] : ["文件的排法"];
}

const known = new Map<string, string[]>(), orders = new Map<string, string[]>();

function pagesIn(root: string, id: string): string[] {
  if (!orders.has(id)) orders.set(id, parts(git(root, ["ls-tree", "-r", "-z", "--name-only", id, "pages/"])!).filter(isPage).sort(byCodePoint).map(pageName));
  return orders.get(id)!;
}

function shuffled(was: readonly string[], now: readonly string[]): boolean {
  const left = now.filter(name => was.includes(name));
  return was.filter(name => now.includes(name)).some((name, k) => name !== left[k]);
}

function touched(root: string, steps: readonly Step[]): Touched[] {
  const key = (m: Move) => `${m.old} ${m.new}`, decks = steps.flatMap(s => s.moves).filter(m => m.path === DECK_FILE && !known.has(key(m)));
  const texts = blobs(root, decks.flatMap(m => [m.old, m.new].filter(id => id !== null)));
  for (const m of decks) known.set(key(m), deckParts(texts.get(m.old ?? ""), texts.get(m.new ?? "")));
  return steps.map(({ was, now, moves }) => {
    const pages = new Set<string>(), other = new Set<string>();
    const turned = moves.some(m => isPage(m.path) && (m.was !== m.path || !m.old || !m.new));
    for (const m of moves) {
      if (m.old === m.new && isPage(m.path) && pageName(m.was) === pageName(m.path)) continue;
      if (isPage(m.path)) [m.was, m.path].forEach(path => pages.add(pageName(path)));
      else if (m.path === DECK_FILE) known.get(key(m))!.forEach(part => other.add(part));
      else other.add(m.path.startsWith("assets/") ? "图" : m.path === "deck.json" ? "设置" : m.path);
    }
    return { pages: [...pages], other: [...other], reordered: was !== "" && turned && shuffled(pagesIn(root, was), pagesIn(root, now)) };
  });
}

const stamped = (seconds: string) => new Date(Number(seconds) * 1000).toISOString().slice(0, 19) + "Z";
export const keptOn = (root: string, id: string) => stamped(git(root, ["log", "-1", "--format=%ct", id])!);

export function differs(root: string, id: string): { id: string; ts: string; then: string[] } & Touched {
  const now = treeNow(root), moves = between(root, onTheLine(root, id), now);
  return { id, ts: keptOn(root, id), then: pagesIn(root, id), ...touched(root, [{ was: id, now, moves }])[0]! };
}

export function timeline(root: string): Kept[] {
  if (!newest(root)) return [];
  const log = bytesOf(root, ["log", "--root", "-z", "--raw", "--no-abbrev", "--find-renames=100%", "--format=%x01%H%x09%ct%x09%P%x09%s", LINE])!.toString();
  const entries = log.split("\x01").slice(1).map(entry => {
    const cut = entry.indexOf("\0"), [id, ts, parent, kept_at] = (cut < 0 ? entry : entry.slice(0, cut)).trim().split("\t") as [string, string, string, string];
    return { head: { id, ts: stamped(ts), kept_at, first: !parent }, was: parent, now: id, moves: cut < 0 ? [] : movesIn(entry.slice(cut + 1)) };
  });
  const told = touched(root, entries);
  return entries.map(({ head }, k) => ({ ...head, ...told[k]! }));
}

export function namesEver(root: string): string[] {
  if (whyUnavailable(root) || !newest(root)) return [];
  const paths = parts(bytesOf(root, ["log", "-z", "--format=", "--name-only", LINE, "--", "pages/"])!.toString());
  return [...new Set(paths.map(path => path.trim()).filter(isPage).map(pageName))];
}

export function putBack(root: string, id: string): void {
  const index = stage(root), then = new Set(parts(git(root, ["ls-tree", "-r", "-z", "--name-only", id])!));
  const dropped = parts(git(root, ["ls-files", "-z"], { index })!).filter(path => !then.has(path));
  git(root, ["read-tree", id], { index });
  git(root, ["checkout-index", "-a", "-f"], { index });
  for (const path of dropped) rmSync(join(root, path), { force: true });
}

export function movedOn(root: string, files: Files): string | undefined {
  const idOf = (path: string) => {
    if (!existsSync(join(root, path))) return null;
    const bytes = readFileSync(join(root, path));
    return createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
  };
  return files.find(({ path, old }) => idOf(path) !== old)?.path;
}

export function swapFiles(root: string, files: Files): void {
  const wanted = files.flatMap(f => f.new ?? []), bytes = blobs(root, wanted);
  if (!wanted.every(id => bytes.has(id))) throw new ArchiveError("这条改动要用的存档不在这份稿子的 git 里了");
  for (const { path, new: id } of files) {
    const at = join(root, path);
    if (id === null) rmSync(at, { force: true });
    else {
      mkdirSync(dirname(at), { recursive: true });
      writeFileSync(at, bytes.get(id)!);
    }
  }
}
