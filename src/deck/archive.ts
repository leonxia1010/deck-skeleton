import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { strip } from "../python.ts";
import { keepIn } from "./assets.ts";
import { byCodePoint } from "./chars.ts";
import { DeckError } from "./error.ts";
import { pageName } from "./names.ts";

export const KEPT_AT_BUILD = "build";
export const KEPT_AT_PAGE_SAVE = "page-save";
export const KEPT_BEFORE_RESTORE = "before-restore";
export const KEPT_AFTER_RESTORE = "after-restore";
export const KEPT_BEFORE_TAKE = "before-take";
export const KEPT_AFTER_TAKE = "after-take";
export const KEPT_BEFORE_PAGE_OPS = "before-page-ops";
export const ARCHIVE_LINE = "refs/deck-archive/main";
const COMPARING = "refs/deck-archive/comparing";
const SOURCES = ["pages", "assets", "master.html", "tokens.css", "theme.css", "deck.json"];
const COMMITTER = {
  GIT_AUTHOR_NAME: "deck-skeleton",
  GIT_AUTHOR_EMAIL: "deck-skeleton@localhost",
  GIT_COMMITTER_NAME: "deck-skeleton",
  GIT_COMMITTER_EMAIL: "deck-skeleton@localhost",
};
const SOURCE_LABEL: Record<string, string> = {
  "master.html": "母版",
  "tokens.css": "整稿的配色字体",
  "theme.css": "配色和字号",
  "deck.json": "设置",
};
const HEX = /^[0-9a-f]+$/;

export class ArchiveError extends DeckError {}

export class GitError extends ArchiveError {
  constructor(
    args: readonly string[],
    readonly said: string,
  ) {
    super(`git ${args.join(" ")} 失败：${said}`);
  }
}

export type Touched = { pages: string[]; other: string[]; reordered: boolean };
export type Kept = { id: string; ts: bigint; kept_at: string; first: boolean } & Touched;

type How = {
  index?: string;
  stdin?: string | Uint8Array;
  tolerate?: number[] | "any";
  who?: Partial<typeof COMMITTER>;
};

export function gitBytes(
  root: string,
  args: string[],
  { index, stdin, tolerate = [], who = COMMITTER }: How = {},
): Buffer | null {
  const env = { ...process.env, ...who, ...(index ? { GIT_INDEX_FILE: index } : {}) };
  const r = Bun.spawnSync(["git", "-C", root, "-c", "core.quotepath=false", ...args], {
    env,
    stdin: typeof stdin === "string" ? Buffer.from(stdin) : stdin,
    stdout: "pipe",
    stderr: "pipe",
  });
  if (r.exitCode === 0) return r.stdout;
  if (tolerate === "any" || tolerate.includes(r.exitCode)) return null;
  throw new GitError(args, strip(r.stderr.toString()));
}

function git(root: string, args: string[], how: How = {}): string | null {
  const out = gitBytes(root, args, how);
  return out === null ? null : strip(out.toString());
}

function pathsFrom(root: string, args: string[], how: How = {}): string[] {
  return git(root, [...args, "-z"], how)!
    .split("\0")
    .filter(Boolean);
}

type Repo = { top: string; gitDir: string; format?: string };
let asked: Map<string, Repo> | null = null;
export const oneShot = (): void => void (asked ??= new Map());
export const isOneShot = (): boolean => asked !== null;

export function repoAround(root: string): Repo | null {
  const known = asked?.get(root);
  if (known) return known;
  const found = git(root, ["rev-parse", "--show-toplevel", "--absolute-git-dir"], {
    tolerate: [128],
  });
  if (found === null) return null;
  const [top, gitDir] = found.split("\n") as [string, string],
    repo = { top, gitDir };
  if (asked && realpathSync(top) === realpathSync(root)) asked.set(root, repo);
  return repo;
}

export function objectFormat(root: string): string {
  const ask = () => git(root, ["rev-parse", "--show-object-format"])!,
    known = asked && repoAround(root) && asked.get(root);
  return known ? (known.format ??= ask()) : ask();
}

function ownGitDir(root: string): string {
  let found: Repo | null;
  try {
    found = repoAround(root);
  } catch (e) {
    if (e instanceof ArchiveError) throw e;
    throw new ArchiveError("这台电脑上没有 git，留不了存档");
  }
  if (found === null)
    throw new ArchiveError(
      "稿子目录还不是 git 仓库，留不了存档。在稿子目录里跑一次 git init 就有了",
    );
  if (realpathSync(found.top) !== realpathSync(root))
    throw new ArchiveError("稿子目录嵌在别的 git 仓库里，没有自己的仓库，留不了存档");
  return found.gitDir;
}

export function whyUnavailable(root: string): string {
  try {
    ownGitDir(root);
  } catch (e) {
    if (e instanceof ArchiveError) return e.message;
    throw e;
  }
  return "";
}

function stagedSources(root: string, gitDir: string): string {
  const index = join(gitDir, "deck-archive.index");
  const here = SOURCES.filter(p => existsSync(join(root, p)));
  const gone = SOURCES.filter(p => !here.includes(p));
  if (here.length) git(root, ["add", "-A", "--", ...here], { index });
  if (gone.length)
    git(root, ["rm", "-r", "-q", "--cached", "--ignore-unmatch", "--", ...gone], { index });
  return index;
}

function newest(root: string): string | null {
  return git(root, ["rev-parse", "-q", "--verify", ARCHIVE_LINE], { tolerate: [1] });
}

export function keep(root: string, keptAt: string, gitDir = ownGitDir(root)): string | null {
  const index = stagedSources(root, gitDir);
  const tree = git(root, ["write-tree"], { index })!,
    parent = newest(root);
  if (
    parent &&
    git(root, ["rev-parse", parent + "^{tree}"]) === tree &&
    (keptAt !== KEPT_BEFORE_PAGE_OPS || git(root, ["log", "-1", "--format=%s", parent]) === keptAt)
  )
    return null;
  const commit = git(root, ["commit-tree", tree, ...(parent ? ["-p", parent] : []), "-m", keptAt])!;
  git(root, ["update-ref", ARCHIVE_LINE, commit, ...(parent ? [parent] : [])]);
  return commit;
}

export function keepIfAvailable(root: string, keptAt: string): string | null {
  let gitDir: string;
  try {
    gitDir = ownGitDir(root);
  } catch (e) {
    if (e instanceof ArchiveError) return null;
    throw e;
  }
  return keep(root, keptAt, gitDir);
}

function touched(statuses: string[][]): Touched {
  const pages: string[] = [],
    other: string[] = [],
    moves: string[][] = [];
  for (const [status, ...paths] of statuses) {
    if (
      status!.startsWith("R") &&
      paths.length === 2 &&
      paths[0]!.startsWith("pages/") &&
      pageName(paths[0]!) === pageName(paths[1]!)
    ) {
      moves.push(paths);
      continue;
    }
    for (const path of paths) {
      const [into, what] = path.startsWith("pages/")
        ? [pages, pageName(path)]
        : [other, path.startsWith("assets/") ? "图" : (SOURCE_LABEL[path] ?? path)];
      if (!into.includes(what)) into.push(what);
    }
  }
  const byBoth = (a: string[], b: string[]) =>
    byCodePoint(a[0]!, b[0]!) || byCodePoint(a[1]!, b[1]!);
  const sorted = [...moves].sort(byBoth),
    byTarget = [...moves].sort((a, b) => byCodePoint(a[1]!, b[1]!));
  return { pages, other, reordered: sorted.some((m, k) => m !== byTarget[k]) };
}

function statuses(text: string): string[][] {
  const fields = text.split("\0").filter(Boolean);
  const out: string[][] = [];
  for (let k = 0; k < fields.length;) {
    const width = "RC".includes(fields[k]![0]!) ? 3 : 2;
    out.push(fields.slice(k, k + width));
    k += width;
  }
  return out;
}

export function timeline(root: string): Kept[] {
  if (!newest(root)) return [];
  const log = git(root, [
    "log",
    "--root",
    "-z",
    "--name-status",
    "--find-renames=100%",
    "--format=%x01%H%x09%ct%x09%P%x09%s",
    ARCHIVE_LINE,
  ])!;
  return log
    .split("\x01")
    .slice(1)
    .map(entry => {
      const cut = entry.indexOf("\0");
      const [head, rest] = cut < 0 ? [entry, ""] : [entry.slice(0, cut), entry.slice(cut + 1)];
      const [id, ts, parent, keptAt] = head.split("\t") as [string, string, string, string];
      return {
        id,
        ts: BigInt(ts),
        kept_at: keptAt,
        first: !parent,
        ...touched(statuses(rest.replace(/^\n+/, ""))),
      };
    });
}

export function pageFilesIn(root: string, sha: string): string[] {
  return git(root, ["ls-tree", "-r", "-z", "--name-only", onTheLine(root, sha), "pages/"])!
    .split("\0")
    .filter(p => p.endsWith(".html"))
    .sort(byCodePoint);
}

export function namesEver(root: string): Set<string> {
  if (whyUnavailable(root) || !newest(root)) return new Set();
  const files = git(root, ["log", "--format=", "--name-only", ARCHIVE_LINE, "--", "pages/"])!.split(
    "\n",
  );
  return new Set(files.filter(p => p.endsWith(".html")).map(pageName));
}

export const idLength = (root: string): number => (objectFormat(root) === "sha256" ? 64 : 40);
export const isWholeId = (root: string, said: string): boolean =>
  HEX.test(said) && said.length === idLength(root);

export function onTheLine(root: string, sha: string): string {
  ownGitDir(root);
  if (
    !isWholeId(root, sha) ||
    !newest(root) ||
    git(root, ["merge-base", "--is-ancestor", sha, ARCHIVE_LINE], { tolerate: [1, 128] }) === null
  ) {
    throw new ArchiveError("没有这一份存档");
  }
  return sha;
}

export function differsFromNow(root: string, sha: string): Touched {
  const index = stagedSources(root, ownGitDir(root));
  return touched(
    statuses(
      git(
        root,
        ["diff", "--cached", "-z", "--name-status", "--find-renames=100%", onTheLine(root, sha)],
        { index },
      )!,
    ),
  );
}

export function compareWith(root: string, sha: string): void {
  git(root, ["update-ref", COMPARING, onTheLine(root, sha)]);
}

export function stopComparing(root: string): void {
  if (!whyUnavailable(root)) git(root, ["update-ref", "-d", COMPARING]);
}

export function comparing(root: string): { id: string; ts: number } | null {
  let found: string | null;
  try {
    found = git(root, ["log", "-1", "--format=%H %ct", COMPARING, "--"], { tolerate: [128] });
  } catch (e) {
    if (e instanceof ArchiveError) throw e;
    return null;
  }
  if (!found) return null;
  const [id, ts] = found.split(/\s+/) as [string, string];
  return { id, ts: Number(ts) };
}

export function restore(root: string, sha: string, page: string | null): string[] {
  const gitDir = ownGitDir(root);
  onTheLine(root, sha);
  keep(root, KEPT_BEFORE_RESTORE, gitDir);
  return page !== null ? restorePage(root, sha, page) : restoreAll(root, sha, gitDir);
}

function restoreAll(root: string, sha: string, gitDir: string): string[] {
  const index = stagedSources(root, gitDir);
  const then = new Set(pathsFrom(root, ["ls-tree", "-r", "--name-only", sha]));
  const dropped = pathsFrom(root, ["ls-files"], { index }).filter(p => !then.has(p));
  const changed = pathsFrom(root, ["diff", "--cached", "--name-only", sha], { index });
  git(root, ["read-tree", sha], { index });
  git(root, ["checkout-index", "-a", "-f"], { index });
  for (const path of [...new Set(dropped)].sort(byCodePoint))
    rmSync(join(root, path), { force: true });
  return changed;
}

function restorePage(root: string, sha: string, page: string): string[] {
  const then = pathsFrom(root, ["ls-tree", "-r", "--name-only", sha]).filter(
    p => p.startsWith("pages/") && p.endsWith(".html") && pageName(p) === page,
  );
  if (!then.length) throw new ArchiveError("那一份存档里没有这一页");
  const old = gitBytes(root, ["show", `${sha}:${then[0]}`])!;
  const dir = join(root, "pages");
  const now = existsSync(dir)
    ? readdirSync(dir)
        .filter(f => f.endsWith(".html") && pageName(f) === page)
        .sort(byCodePoint)
        .map(f => `pages/${f}`)
    : [];
  const target = now[0] ?? then[0]!;
  keepIn(root, [target]);
  if (now.length && readFileSync(join(root, target)).equals(old))
    throw new ArchiveError("这一页现在和那一份存档里的一样");
  mkdirSync(dirname(join(root, target)), { recursive: true });
  writeFileSync(join(root, target), old);
  return [target];
}

export function checkout(root: string, sha: string, into: string, index: string): void {
  git(root, ["read-tree", onTheLine(root, sha)], { index });
  git(root, ["checkout-index", "-a", `--prefix=${into}/`], { index });
}
