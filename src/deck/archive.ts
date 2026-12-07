import { existsSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { strip } from "./chars.ts";

export const KEPT_AT_BUILD = "build";
const KEPT_BEFORE_PAGE_OPS = "before-page-ops";
const ARCHIVE_LINE = "refs/deck-archive/main";
const COMPARING = "refs/deck-archive/comparing";
const SOURCES = ["pages", "assets", "master.html", "theme.css", "deck.json"];
const COMMITTER = {
  GIT_AUTHOR_NAME: "deck-skeleton", GIT_AUTHOR_EMAIL: "deck-skeleton@localhost",
  GIT_COMMITTER_NAME: "deck-skeleton", GIT_COMMITTER_EMAIL: "deck-skeleton@localhost",
};

export class ArchiveError extends Error {}

type How = { index?: string; tolerate?: number[] };

function git(root: string, args: string[], how: How = {}): string | null {
  const env = { ...process.env, ...COMMITTER, ...(how.index ? { GIT_INDEX_FILE: how.index } : {}) };
  const r = Bun.spawnSync(["git", "-C", root, "-c", "core.quotepath=false", ...args], { env, stdout: "pipe", stderr: "pipe" });
  if (r.exitCode === 0) return strip(r.stdout.toString());
  if (how.tolerate?.includes(r.exitCode)) return null;
  throw new ArchiveError(`git ${args.join(" ")} 失败：${strip(r.stderr.toString())}`);
}

function ownGitDir(root: string): string {
  let found: string | null;
  try {
    found = git(root, ["rev-parse", "--show-toplevel", "--absolute-git-dir"], { tolerate: [128] });
  } catch (e) {
    if (e instanceof ArchiveError) throw e;
    throw new ArchiveError("这台电脑上没有 git，留不了存档");
  }
  if (found === null) throw new ArchiveError("稿子目录还不是 git 仓库，留不了存档。在稿子目录里跑一次 git init 就有了");
  const [top, gitDir] = found.split("\n") as [string, string];
  if (realpathSync(top) !== realpathSync(root)) throw new ArchiveError("稿子目录嵌在别的 git 仓库里，没有自己的仓库，留不了存档");
  return gitDir;
}

function stagedSources(root: string, gitDir: string): string {
  const index = join(gitDir, "deck-archive.index");
  const here = SOURCES.filter(p => existsSync(join(root, p)));
  const gone = SOURCES.filter(p => !here.includes(p));
  if (here.length) git(root, ["add", "-A", "--", ...here], { index });
  if (gone.length) git(root, ["rm", "-r", "-q", "--cached", "--ignore-unmatch", "--", ...gone], { index });
  return index;
}

function newest(root: string): string | null {
  return git(root, ["rev-parse", "-q", "--verify", ARCHIVE_LINE], { tolerate: [1] });
}

function keep(root: string, keptAt: string, gitDir: string): string | null {
  const index = stagedSources(root, gitDir);
  const tree = git(root, ["write-tree"], { index })!, parent = newest(root);
  if (parent && git(root, ["rev-parse", parent + "^{tree}"]) === tree
    && (keptAt !== KEPT_BEFORE_PAGE_OPS || git(root, ["log", "-1", "--format=%s", parent]) === keptAt)) return null;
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
