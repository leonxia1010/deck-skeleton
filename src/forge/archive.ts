import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, posix } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  ArchiveError,
  gitBytes,
  GitError,
  onTheLine,
  repoAround,
  type Touched,
  whyUnavailable,
} from "../deck/archive.ts";
import { linkedOut, strays } from "../deck/assets.ts";
import { byCodePoint } from "../deck/chars.ts";
import { pageName } from "../deck/names.ts";
import { CONFIG_FILE, DECK_FILE, isRaw, type Json, type Raw } from "./deck.ts";
import { shown, staysInside } from "./parcel.ts";
import type { Files } from "./patch.ts";
import { Recent } from "./recent.ts";
import { filesUsed } from "./uses.ts";
import { isRecord, variantIn } from "./variants.ts";
import { folded, onDisk } from "./webfile.ts";

export const LINE = "refs/deck-archive/main";
const TRIES = 8;
export const GONE = "这份稿子的 git 里少了东西，这一份存档用不了";
const MOST_LISTED = 2 ** 25,
  MOST_TOLD = 2 ** 26;
const SOURCES = ["pages", "assets", DECK_FILE, CONFIG_FILE];
const PART: Record<string, string> = {
  master: "母版",
  theme: "主题",
  styles: "主题",
  st: "主题",
  guides: "参考线",
};

export type Verb = "退" | "收";
export type Kept = { id: string; ts: string; kept_at: string; first: boolean } & Touched;
type Step = { was: string; now: string; moves: Move[] };
type Move = { was: string; path: string; old: string | null; new: string | null };

const git = (root: string, args: string[], how: Parameters<typeof gitBytes>[2] = {}) =>
  gitBytes(root, args, how)?.toString().trim() ?? null;
const parts = (bytes: string) => bytes.split("\0").filter(Boolean);
export const isText = (path: string) =>
  path === DECK_FILE || path === CONFIG_FILE || isPage(path) || isAside(path);
const isForge = (path: string) => /^pages\/[^/]+\.forge$/.test(path);
export const isPage = (path: string) => isForge(path) && variantIn(path) === null;
export const isAside = (path: string) =>
  (isForge(path) && !isPage(path)) || (path.startsWith("pages/") && isRecord(path));

export class UnreadableArchive extends ArchiveError {
  readonly git: string;
  constructor({ said }: GitError) {
    const git = [...new Set(said.split("\n").map(line => line.trim()))].join(" ");
    super(`这份稿子的存档读不出来：${git}`);
    this.git = git;
  }
}
export async function legibly<T>(job: () => T | Promise<T>): Promise<T> {
  try {
    return await job();
  } catch (e) {
    throw e instanceof GitError ? new UnreadableArchive(e) : e;
  }
}
export function whyNoArchive(root: string): string {
  const why = whyUnavailable(root),
    own = join(root, ".git");
  if (!why || !existsSync(own)) return why;
  try {
    gitBytes(root, [`--git-dir=${own}`, "rev-parse"]);
  } catch (e) {
    if (e instanceof GitError) throw new UnreadableArchive(e);
  }
  return why;
}

export function fed(root: string, args: string[], stdin: string | Buffer, index?: string): Buffer {
  const r = Bun.spawnSync(["git", "-C", root, ...args], {
    stdin: typeof stdin === "string" ? Buffer.from(stdin) : stdin,
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, ...(index ? { GIT_INDEX_FILE: index } : {}) },
  });
  if (r.exitCode !== 0) throw new GitError(args, r.stderr.toString().trim());
  return r.stdout;
}

const blobId = (bytes: Uint8Array, format: "sha1" | "sha256" = "sha1") =>
  createHash(format).update(`blob ${bytes.length}\0`).update(bytes).digest("hex");

export function putBlobs(root: string, contents: readonly Uint8Array[]): string[] {
  const stream = contents.flatMap(bytes => [
    Buffer.from(`blob\ndata ${bytes.length}\n`),
    bytes,
    Buffer.from("\n"),
  ]);
  fed(
    root,
    ["fast-import", "--quiet", "--done"],
    Buffer.concat([...stream, Buffer.from("done\n")]),
  );
  return contents.map(bytes => blobId(bytes));
}

const octal = (c: string) => `\\${c.charCodeAt(0).toString(8).padStart(3, "0")}`;
const quoted = (path: string) =>
  /[\x00-\x1f"]/.test(path) ? `"${path.replace(/[\x00-\x1f"\\]/g, octal)}"` : path;

const hashed = new Map<string, { stamp: string; id: string }>();

function stampOf(at: string): string | null {
  const st = existsSync(at) ? statSync(at, { bigint: true }) : null;
  return st?.isFile() ? [st.ino, st.size, st.mtimeNs, st.ctimeNs].join(" ") : null;
}

function idsOf(root: string, paths: readonly string[]): [path: string, id: string][] {
  const files = paths.flatMap(path => {
    const at = join(root, path),
      stamp = stampOf(at);
    return stamp === null ? [] : [{ path, at, stamp }];
  });
  const fresh = files.filter(f => hashed.get(f.at)?.stamp !== f.stamp);
  const ids = fed(
    root,
    ["hash-object", "-w", "--no-filters", "--stdin-paths"],
    fresh.map(f => quoted(f.path) + "\n").join(""),
  )
    .toString()
    .trim()
    .split("\n");
  fresh.forEach((f, k) => hashed.set(f.at, { stamp: f.stamp, id: ids[k]! }));
  return files.map(f => [f.path, hashed.get(f.at)!.id]);
}

export function treeFrom(
  root: string,
  files: readonly (readonly [path: string, id: string])[],
): string {
  const index = join(
    repoAround(root)?.gitDir ?? git(root, ["rev-parse", "--absolute-git-dir"])!,
    `deck-archive.${process.pid}.index`,
  );
  rmSync(index, { force: true });
  try {
    fed(
      root,
      ["update-index", "-z", "--index-info"],
      files.map(([path, id]) => `100644 ${id}\t${path}\0`).join(""),
      index,
    );
    return git(root, ["write-tree"], { index })!;
  } finally {
    rmSync(index, { force: true });
  }
}

const loose = (root: string, paths: readonly string[]) =>
  parts(
    gitBytes(root, ["ls-files", "-z", "-o", "--exclude-standard", "--", ...paths], {
      index: "deck-archive.none",
    })!.toString(),
  );

export function treeNow(root: string): string {
  const why = whyNoArchive(root);
  if (why) throw new ArchiveError(why);
  const paths = loose(root, SOURCES).filter(path => isText(path) || !linkedOut(root, path)),
    tree = () => treeFrom(root, idsOf(root, paths));
  try {
    return tree();
  } catch (e) {
    if (!(e instanceof GitError) || !hashed.size) throw e;
    hashed.clear();
    return tree();
  }
}

export const keptApart = (root: string, path: string): boolean =>
  !SOURCES.includes(posix.normalize(path).split("/")[0]!) ||
  linkedOut(root, path) ||
  !loose(root, [`:(literal)${path}`]).length;

export const treeOf = (root: string, id: string) => git(root, ["rev-parse", `${id}^{tree}`])!;
const NEWEST = ["rev-parse", "-q", "--verify", LINE];
export function newest(root: string): string | null {
  const read = () => git(root, NEWEST, { tolerate: [1] }),
    id = read();
  if (id !== null || !existsSync(join(root, ".git", LINE))) return id;
  const again = read();
  if (again === null) throw new GitError(NEWEST, `broken ref ${LINE}`);
  return again;
}
export const snapshot = (root: string, id: string): string => treeOf(root, onTheLine(root, id));
let lined: { last: string | null; line: ReadonlyMap<string, number> } = {
  last: null,
  line: new Map(),
};
export function lineOf(root: string): ReadonlyMap<string, number> {
  const last = newest(root);
  if (last !== lined.last)
    lined = {
      last,
      line: new Map(
        last === null
          ? []
          : git(root, ["rev-list", "--reverse", last])!
              .split("\n")
              .map((id, place) => [id, place]),
      ),
    };
  return lined.line;
}

export function keep(
  root: string,
  tree: string,
  keptAt: string,
  first: (id: string) => void,
  more: () => string | null = () => null,
): string | null {
  for (let tries = 0; tries < TRIES; tries++) {
    Bun.sleepSync(Math.random() * 20 * tries);
    const parent = newest(root);
    if (parent && treeOf(root, parent) === tree) return null;
    const commit = git(root, [
      "commit-tree",
      tree,
      ...(parent ? ["-p", parent] : []),
      ...[keptAt, more()].flatMap(words => (words === null ? [] : ["-m", words])),
    ])!;
    first(commit);
    if (git(root, ["update-ref", LINE, commit, parent ?? ""], { tolerate: [1, 128] }) !== null)
      return commit;
  }
  throw new ArchiveError("这会儿往稿子的 git 里留不了存档，再试一次");
}

function movesIn(raw: string): Move[] {
  const fields = parts(raw),
    out: Move[] = [],
    blob = (sha: string) => (/^0+$/.test(sha) ? null : sha);
  for (let k = 0; k < fields.length;) {
    const [, , old, now, how] = fields[k++]!.trim().split(" ") as [
      string,
      string,
      string,
      string,
      string,
    ];
    const was = fields[k++]!,
      path = how.startsWith("R") ? fields[k++]! : was;
    out.push({ was, path, old: blob(old), new: blob(now) });
  }
  return out;
}

function movesBetween(root: string, before: string, after: string, renames: string): Move[] {
  return movesIn(
    gitBytes(root, [
      "diff-tree",
      "-r",
      "-z",
      "--raw",
      "--no-abbrev",
      renames,
      before,
      after,
    ])!.toString(),
  );
}

export const between = (root: string, before: string, after: string): Files =>
  movesBetween(root, before, after, "--no-renames").map(({ path, old, new: id }) => ({
    path,
    old,
    new: id,
  }));

export function blobs(root: string, ids: Iterable<string>): Map<string, Buffer> {
  const want = [...new Set(ids)],
    out = new Map<string, Buffer>();
  if (!want.length) return out;
  const stdout = fed(root, ["cat-file", "--batch"], want.join("\n") + "\n");
  for (let at = 0; at < stdout.length;) {
    const end = stdout.indexOf(10, at),
      [id, type, size] = stdout.subarray(at, end).toString().split(" ");
    if (type !== "blob") throw new ArchiveError(GONE);
    out.set(id!, stdout.subarray(end + 1, end + 1 + Number(size)));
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
  const was = rawIn(before),
    now = rawIn(after);
  if (!was || !now) return [DECK_FILE];
  const changed = (a: Raw, b: Raw) =>
    [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(
      key => !isDeepStrictEqual(a[key], b[key]),
    );
  const layouts = (raw: Raw) => (isRaw(raw.layouts) ? raw.layouts : {});
  const out = changed(was, now).flatMap(key =>
    key === "layouts"
      ? changed(layouts(was), layouts(now)).map(name => `版式「${name}」`)
      : [PART[key] ?? "设置"],
  );
  return out.length ? [...new Set(out)] : ["文件的排法"];
}

const known = new Map<string, string[]>(),
  orders = new Map<string, string[]>();

function pagesIn(root: string, id: string): string[] {
  if (!orders.has(id))
    orders.set(
      id,
      parts(git(root, ["ls-tree", "-r", "-z", "--name-only", id, "pages/"])!)
        .filter(isPage)
        .sort(byCodePoint)
        .map(pageName),
    );
  return orders.get(id)!;
}

function shuffled(was: readonly string[], now: readonly string[]): boolean {
  const left = now.filter(name => was.includes(name));
  return was.filter(name => now.includes(name)).some((name, k) => name !== left[k]);
}

function touched(root: string, steps: readonly Step[]): Touched[] {
  const key = (m: Move) => `${m.old} ${m.new}`,
    decks = steps.flatMap(s => s.moves).filter(m => m.path === DECK_FILE && !known.has(key(m)));
  const texts = blobs(
    root,
    decks.flatMap(m => [m.old, m.new].filter(id => id !== null)),
  );
  for (const m of decks)
    known.set(key(m), deckParts(texts.get(m.old ?? ""), texts.get(m.new ?? "")));
  return steps.map(({ was, now, moves }) => {
    const pages = new Set<string>(),
      other = new Set<string>();
    const turned = moves.some(m => isPage(m.path) && (m.was !== m.path || !m.old || !m.new));
    for (const m of moves) {
      if (m.old === m.new && isPage(m.path) && pageName(m.was) === pageName(m.path)) continue;
      if (isPage(m.path)) [m.was, m.path].filter(isPage).forEach(path => pages.add(pageName(path)));
      else if (isAside(m.path)) other.add("没在用的方案");
      else if (m.path === DECK_FILE) known.get(key(m))!.forEach(part => other.add(part));
      else
        other.add(m.path.startsWith("assets/") ? "图" : m.path === "deck.json" ? "设置" : m.path);
    }
    return {
      pages: [...pages],
      other: [...other],
      reordered: was !== "" && turned && shuffled(pagesIn(root, was), pagesIn(root, now)),
    };
  });
}

const stamped = (seconds: string) =>
  new Date(Number(seconds) * 1000).toISOString().slice(0, 19) + "Z";
export const keptOn = (root: string, id: string) =>
  stamped(git(root, ["log", "-1", "--format=%ct", id])!);

export const besideOf = (root: string, id: string): string =>
  git(root, ["log", "-1", "--format=%b", id])!;

export const keptTimes = (root: string): [id: string, ts: string][] =>
  git(root, ["log", "--format=%H %ct", LINE])!
    .split("\n")
    .map(line => {
      const [id, seconds] = line.split(" ") as [string, string];
      return [id, stamped(seconds)];
    });

function filesTurned(root: string, now: string, moves: readonly Move[]): Record<string, string[]> {
  const turned = new Set(
      moves
        .filter(m => m.old !== m.new || folded(m.was) !== folded(m.path))
        .flatMap(m => [m.was, m.path])
        .map(folded),
    ),
    shelf = onDisk(root);
  return Object.fromEntries(
    Object.entries(textsIn(root, now))
      .filter(([file]) => isPage(file))
      .flatMap(([file, text]) => {
        const files = filesUsed(shelf, rawIn(Buffer.from(text)) ?? undefined).filter(path =>
          turned.has(folded(path)),
        );
        return files.length ? [[pageName(file), files]] : [];
      }),
  );
}

export function differs(
  root: string,
  tree: string,
): { then: string[]; files: Record<string, string[]> } & Touched {
  const now = treeNow(root),
    moves = movesBetween(root, tree, now, "--find-renames=100%");
  const { pages, ...rest } = touched(root, [{ was: tree, now, moves }])[0]!,
    files = filesTurned(root, now, moves);
  return {
    then: pagesIn(root, tree),
    files,
    pages: [...new Set([...pages, ...Object.keys(files)])],
    ...rest,
  };
}

export function timeline(root: string): Kept[] {
  if (!newest(root)) return [];
  const log = gitBytes(root, [
    "log",
    "--root",
    "-z",
    "--raw",
    "--no-abbrev",
    "--find-renames=100%",
    "--format=%x01%H%x09%ct%x09%P%x09%s",
    LINE,
  ])!.toString();
  const entries = log
    .split("\x01")
    .slice(1)
    .map(entry => {
      const cut = entry.indexOf("\0"),
        [id, ts, parent, kept_at] = (cut < 0 ? entry : entry.slice(0, cut)).trim().split("\t") as [
          string,
          string,
          string,
          string,
        ];
      return {
        head: { id, ts: stamped(ts), kept_at, first: !parent },
        was: parent,
        now: id,
        moves: cut < 0 ? [] : movesIn(entry.slice(cut + 1)),
      };
    });
  const told = touched(root, entries);
  return entries.map(({ head }, k) => ({ ...head, ...told[k]! }));
}

export function namesEver(root: string): string[] {
  if (whyUnavailable(root) || !newest(root)) return [];
  const paths = parts(
    gitBytes(root, ["log", "-z", "--format=", "--name-only", LINE, "--", "pages/"])!.toString(),
  );
  return [
    ...new Set(
      paths
        .map(path => path.trim())
        .filter(isPage)
        .map(pageName),
    ),
  ];
}

const listings = new Recent<ReadonlyMap<string, string>>(MOST_LISTED),
  told = new Recent<Readonly<Record<string, string>>>(MOST_TOLD);

export function filesIn(root: string, tree: string): ReadonlyMap<string, string> {
  const known = listings.get(tree);
  if (known) return known;
  const list = gitBytes(root, ["ls-tree", "-r", "-z", tree])!.toString();
  return listings.set(
    tree,
    new Map(parts(list).map(line => [line.slice(line.indexOf("\t") + 1), line.split(/[ \t]/)[2]!])),
    list.length,
  );
}

export function textsIn(root: string, tree: string): Readonly<Record<string, string>> {
  const known = told.get(tree);
  if (known) return known;
  const files = [...filesIn(root, tree)].filter(([path]) => isText(path)),
    bytes = blobs(
      root,
      files.map(([, id]) => id),
    );
  return told.set(
    tree,
    Object.freeze(Object.fromEntries(files.map(([path, id]) => [path, bytes.get(id)!.toString()]))),
    files.reduce((sum, [, id]) => sum + bytes.get(id)!.length, 0),
  );
}

export function layOut(root: string, tree: string, into: string): void {
  const files = filesIn(root, tree),
    astray = [...files.keys()].find(path => !staysInside(path));
  if (astray !== undefined)
    throw new ArchiveError(`那一份里有不该有的路径（${shown(astray)}），没打开。换一份再试`);
  const bytes = blobs(root, files.values());
  for (const [path, blob] of files) {
    mkdirSync(dirname(join(into, path)), { recursive: true });
    writeFileSync(join(into, path), bytes.get(blob)!);
  }
}

const listed = (dir: string) =>
  existsSync(dir) ? readdirSync(dir).map(name => name.normalize()) : [];
const there = (root: string, path: string) =>
  path
    .normalize()
    .split("/")
    .every((name, k, all) => listed(join(root, ...all.slice(0, k))).includes(name));

export function movedOn(root: string, files: Files): string | undefined {
  const idOf = (path: string, old: string | null) => {
    if (!there(root, path)) return null;
    const at = join(root, path),
      known = hashed.get(at);
    if (known && known.stamp === stampOf(at)) return known.id;
    return blobId(readFileSync(at), old?.length === 64 ? "sha256" : "sha1");
  };
  return files.find(({ path, old }) => idOf(path, old) !== old)?.path;
}

function openDir(root: string, dir: string): void {
  if (dir === ".") return;
  const at = join(root, dir),
    up = dirname(dir),
    name = basename(dir).normalize();
  openDir(root, up);
  if (!existsSync(at)) return mkdirSync(at);
  const beside = readdirSync(join(root, up)).filter(
    n => n.normalize().toLowerCase() === name.toLowerCase(),
  );
  if (!beside.some(n => n.normalize() === name)) renameSync(join(root, up, beside[0]!), at);
}

function newBytes(root: string, files: Files): Map<string, Uint8Array> {
  const wanted = files.flatMap(f => f.new ?? []),
    bytes = blobs(root, wanted);
  if (!wanted.every(id => bytes.has(id)))
    throw new ArchiveError("这条改动要用的存档不在这份稿子的 git 里了");
  return bytes;
}

export function swappedIn(
  root: string,
  files: Files,
): Map<string, { id: string; bytes: Uint8Array }> {
  const bytes = newBytes(root, files);
  return new Map(
    files.flatMap(({ path, new: id }) =>
      id === null ? [] : [[path, { id, bytes: bytes.get(id)! }] as const],
    ),
  );
}

export function noLinks(root: string, files: Files, verb: Verb): void {
  for (const { path, old } of files) {
    const folder = strays(root, dirname(path));
    if (!folder && !(old === null && strays(root, path))) continue;
    const why = folder
      ? "那里有个链接指到稿子目录外面。把链接换成真的文件夹"
      : "它是个链接，指到稿子目录外面。把链接换成真的文件，或者删掉它";
    throw new ArchiveError(
      `${path} ${verb === "退" ? "退不回去" : "收不进来"}，${why}，再${verb}一次`,
    );
  }
}

export function swapFiles(root: string, files: Files, verb: Verb = "退"): string | undefined {
  const bytes = newBytes(root, files);
  noLinks(root, files, verb);
  const late = movedOn(root, files);
  if (late) return late;
  for (const { path, new: id } of files) if (id === null) rmSync(join(root, path), { force: true });
  for (const { path, new: id } of files) {
    if (id === null) continue;
    const tmp = join(root, dirname(path), `.${basename(path)}.tmp`);
    openDir(root, dirname(path));
    writeFileSync(tmp, bytes.get(id)!);
    renameSync(tmp, join(root, path));
  }
  return undefined;
}
