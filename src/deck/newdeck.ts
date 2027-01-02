import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { strip } from "../python.ts";
import { parseArgs } from "./args.ts";
import { main as build } from "./build.ts";
import { readConfig } from "./config.ts";
import { DeckError } from "./error.ts";
import { DECK_IGNORES, leavePagesOut, newIgnoreFile } from "./history.ts";
import { dump, isObj, parse } from "./json.ts";
import { textAt } from "./read.ts";

const NEW_HELP = `usage: new [-h] [--title TITLE] [--langs LANGS] deck

新建演示稿：带示范页、自己的 git 仓库和第一次提交，index.html 已经拼好

positional arguments:
  deck           稿子目录，必须不存在或是空的

options:
  -h, --help     show this help message and exit
  --title TITLE  稿子标题，默认用目录名
  --langs LANGS  语言，逗号分隔，第一种是默认语言。例：zh-Hans,en`;

const UPGRADE_HELP = `usage: upgrade [-h] deck

把稿子的 skeleton/ 换成当前版本，不碰 pages/、tokens.css、theme.css、assets/、deck.json

positional arguments:
  deck        稿子目录

options:
  -h, --help  show this help message and exit`;

const FORGE_DECK_FILE = "deck.forge";
export const SKIP = new Set([".DS_Store"]);

export function resolved(raw: string): string {
  const full = resolve(raw === "~" || raw.startsWith("~/") ? homedir() + raw.slice(1) : raw);
  let known = full;
  while (!existsSync(known)) known = dirname(known);
  return join(realpathSync(known), full.slice(known.length));
}

export function versionOf(skill: string): string {
  const file = join(skill, "VERSION");
  return existsSync(file) ? strip(textAt(file)) : "dev";
}

export function run(args: string[], cwd: string, env = process.env): void {
  const done = Bun.spawnSync(args, { cwd, env, stdout: "inherit", stderr: "inherit" });
  if (done.exitCode !== 0) throw new DeckError(`${args.join(" ")} 失败，退出码 ${done.exitCode}`);
}

export const knowsWhoCommits = (deck: string): boolean =>
  ["GIT_AUTHOR_IDENT", "GIT_COMMITTER_IDENT"].every(
    who => Bun.spawnSync(["git", "var", who], { cwd: deck, stderr: "ignore" }).exitCode === 0,
  );

export const makeRepo = (deck: string): void =>
  run(["git", "init", "-q"], deck, { ...process.env, GIT_DEFAULT_HASH: "sha1" });

export function askWhoCommits(deck: string): void {
  const made = mkdirSync(deck, { recursive: true }) ?? join(deck, ".git");
  try {
    makeRepo(deck);
    if (!knowsWhoCommits(deck))
      throw new DeckError(
        'git 还不知道你的名字和邮箱，新稿子的第一次提交做不成，所以没有建。先跑下面两条，把引号里的换成你自己的，再新建一次：\n  git config --global user.name "名字"\n  git config --global user.email "邮箱"',
      );
  } finally {
    rmSync(made, { recursive: true, force: true });
  }
}

export function copySkeleton(skill: string, deck: string): void {
  cpSync(join(skill, "skeleton"), join(deck, "skeleton"), {
    recursive: true,
    filter: src => !SKIP.has(basename(src)),
  });
  writeFileSync(join(deck, "skeleton", "VERSION"), versionOf(skill) + "\n");
}

function hasSkeletonOf(skill: string, deck: string): boolean {
  const from = join(skill, "skeleton"),
    to = join(deck, "skeleton");
  const files = (dir: string) =>
    readdirSync(dir, { recursive: true, encoding: "utf8" })
      .filter(f => !SKIP.has(basename(f)) && statSync(join(dir, f)).isFile())
      .sort();
  const ours = files(from);
  return (
    versionOf(skill) === versionOf(to) &&
    files(to)
      .filter(f => f !== "VERSION")
      .join("\0") === ours.join("\0") &&
    ours.every(f => readFileSync(join(from, f)).equals(readFileSync(join(to, f))))
  );
}

export function swapSkeleton(skill: string, deck: string): string {
  const status = Bun.spawnSync(["git", "status", "--porcelain", "--", "skeleton"], {
    cwd: deck,
    stderr: "pipe",
  });
  if (status.exitCode !== 0) throw new DeckError(`稿子目录不是 git 仓库，不升级：${deck}`);
  if (strip(status.stdout.toString()) && !hasSkeletonOf(skill, deck))
    throw new DeckError(
      "skeleton/ 里有没提交的改动，先提交或还原再升级：\n" + status.stdout.toString(),
    );
  const skel = join(deck, "skeleton"),
    old = textAt(join(skel, "VERSION"));
  rmSync(skel, { recursive: true, force: true });
  copySkeleton(skill, deck);
  return old;
}

export async function create(skill: string, argv: string[]): Promise<void> {
  const a = parseArgs(
    NEW_HELP,
    [
      { long: "--title", takes: true },
      { long: "--langs", takes: true },
    ],
    argv,
    "deck",
  );
  if (a === null) return console.log(NEW_HELP);
  const deck = resolved(a.get("deck") as string);
  const title = a.get("--title") as string | undefined;
  const langs = ((a.get("--langs") as string | undefined) ?? "zh-Hans")
    .split(",")
    .map(strip)
    .filter(Boolean);
  if (!langs.length)
    throw new DeckError(
      "--langs 里一种语言都没写。用逗号隔开，第一种是默认语言，如 --langs zh-Hans,en",
    );
  if (existsSync(deck) && readdirSync(deck).length)
    throw new DeckError(`目录已有内容，不覆盖：${deck}`);
  if (!Bun.which("git"))
    throw new DeckError(
      "新建稿子要用 git，这台电脑上没找到。先装 git（macOS 上跑 xcode-select --install），再新建",
    );
  askWhoCommits(deck);
  cpSync(join(skill, "template"), deck, {
    recursive: true,
    filter: src => !SKIP.has(basename(src)),
  });
  copySkeleton(skill, deck);
  const cfgPath = join(deck, "deck.json");
  const cfg = parse(textAt(cfgPath));
  if (!isObj(cfg)) throw new DeckError(`${cfgPath} 不是一个对象`);
  cfg.title = title || basename(deck);
  cfg.langs = langs;
  writeFileSync(cfgPath, dump(cfg, { indent: 2 }) + "\n");
  writeFileSync(join(deck, ".gitignore"), newIgnoreFile(DECK_IGNORES));
  makeRepo(deck);
  await build(deck, []);
  run(["git", "add", "-A"], deck);
  run(["git", "commit", "-q", "-m", `建稿：骨架 ${versionOf(skill)}，带示范页`], deck);
  console.log(
    `稿子建好了：${deck}\n打开 ${join(deck, "index.html")} 看示范页。写页面前先读技能里的 references/page-conventions.md。`,
  );
}

export async function upgrade(skill: string, argv: string[]): Promise<void> {
  const a = parseArgs(UPGRADE_HELP, [], argv, "deck");
  if (a === null) return console.log(UPGRADE_HELP);
  const deck = resolved(a.get("deck") as string);
  if (!existsSync(join(deck, "skeleton", "VERSION")))
    throw new DeckError(`这不是用本骨架建的稿子（没有 skeleton/VERSION）：${deck}`);
  if (existsSync(join(deck, FORGE_DECK_FILE)))
    throw new DeckError(
      `这是 forge 版的稿子，这里只升级 HTML 版的，稿子没有动。升级它用 deck-forge 技能的 upgrade：${deck}`,
    );
  const old = strip(swapSkeleton(skill, deck));
  await build(deck, []);
  leavePagesOut(deck, DECK_IGNORES, readConfig(deck));
  console.log(`骨架 ${old} → ${versionOf(skill)}，index.html 已重拼。打开看一眼，没问题再提交。`);
}
