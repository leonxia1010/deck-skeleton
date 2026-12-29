import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { DeckError, UsageError } from "../deck/error.ts";
import { FORGE_IGNORES, leavePagesOut, newIgnoreFile } from "../deck/history.ts";
import {
  askWhoCommits,
  copySkeleton,
  hasSkeletonOf,
  resolved,
  run,
  SKIP,
  versionOf,
} from "../deck/newdeck.ts";
import { EMU_PER_PT } from "../pptx/oxml.ts";
import { build } from "./build.ts";
import { DECK_FILE, type Raw } from "./deck.ts";
import { formatForge } from "./format.ts";
import { importTemplate, readLayers } from "./import.ts";
import {
  importSlides,
  layoutsOnPages,
  openSource,
  reading,
  readSource,
  type Source,
  unread,
} from "./importdeck.ts";
import { Pictures } from "./pictures.ts";

const NEW_USAGE =
  "用法：bun <技能目录>/skeleton/cli.js new <稿子目录> [--title 标题] [--langs zh,en] [--from 原稿.pptx]";
const SHELL_DIR = "assets/tpl";
const UPGRADE_USAGE = "用法：bun <技能目录>/skeleton/cli.js upgrade <稿子目录>";

function readJson(path: string): Raw {
  return JSON.parse(readFileSync(path, "utf8")) as Raw;
}

function keepLangs(deck: string, langs: string[]): void {
  const path = join(deck, DECK_FILE);
  const raw = readJson(path);
  const offered = raw.langs as string[];
  const missing = langs.filter(l => !offered.includes(l));
  if (missing.length)
    throw new UsageError(
      `${NEW_USAGE}\n示范稿的语言是 ${offered.join("、")}，--langs 从里面选：没有 ${missing.join("、")}`,
    );
  const only = (side: Raw) =>
    Object.fromEntries(
      Object.entries(side).filter(([k]) => !offered.includes(k) || langs.includes(k)),
    );
  raw.langs = langs;
  if (raw.master) raw.master = Object.fromEntries(langs.map(l => [l, (raw.master as Raw)[l]!]));
  writeFileSync(path, formatForge(raw));
  for (const file of readdirSync(join(deck, "pages"))) {
    const page = join(deck, "pages", file);
    writeFileSync(page, formatForge(only(readJson(page))));
  }
}

async function allOrNothing<T>(deck: string, make: () => Promise<T>): Promise<T> {
  const parents: string[] = [];
  for (let dir = dirname(deck); !existsSync(dir); dir = dirname(dir)) parents.push(dir);
  const given = existsSync(deck);
  try {
    return await make();
  } catch (error) {
    for (const made of given ? readdirSync(deck).map(name => join(deck, name)) : [deck])
      rmSync(made, { recursive: true, force: true });
    for (const dir of parents) if (existsSync(dir) && !readdirSync(dir).length) rmdirSync(dir);
    throw error;
  }
}

export async function create(skill: string, argv: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: { title: { type: "string" }, langs: { type: "string" }, from: { type: "string" } },
  });
  if (positionals.length !== 1) throw new UsageError(`${NEW_USAGE}\n要给一个稿子目录`);
  const deck = resolved(positionals[0]!);
  const langs =
    values.langs
      ?.split(",")
      .map(l => l.trim())
      .filter(Boolean) ?? null;
  if (langs !== null && !langs.length)
    throw new UsageError(
      `${NEW_USAGE}\n--langs 里一种语言都没写。用逗号隔开，第一种是默认语言，如 --langs zh,en`,
    );
  if (existsSync(deck) && readdirSync(deck).length)
    throw new DeckError(`目录已有内容，不覆盖：${deck}`);
  if (!Bun.which("git"))
    throw new DeckError(
      "新建稿子要用 git，这台电脑上没找到。先装 git（macOS 上跑 xcode-select --install），再新建",
    );
  askWhoCommits(deck);
  const title = values.title || basename(deck);
  if (values.from !== undefined) {
    if (langs !== null && langs.length > 1)
      throw new UsageError(
        `${NEW_USAGE}\n从 PPTX 导入的稿子只有一种语言，--langs 只写它的那一种，如 --langs en`,
      );
    const lang = langs?.[0] ?? "zh",
      given = values.from,
      source = resolve(given);
    if (!existsSync(source) || !statSync(source).isFile())
      throw new DeckError(`找不到原稿：${given}`);
    const pictures = new Pictures(),
      presentation = openSource(source, given, pictures.convert);
    let read = readSource(presentation, given, lang);
    reading(given, "母版和版式", () => readLayers(presentation, [lang]));
    if (await pictures.draw(line => console.log(line)))
      read = readSource(presentation, given, lang);
    const compare = await allOrNothing(deck, async () => {
      const made = await importDeck(skill, deck, title, lang, source, given, read, pictures);
      await started(skill, deck, `从 PPTX 导入 ${made.pages} 页`);
      return made.compare;
    });
    console.log(
      `稿子建好了：${deck}\n打开 ${join(deck, "index.html")} 对着原稿看一遍。改页面前先读技能里的 references/forge-conventions.md。`,
    );
    await compare();
    return;
  }
  await allOrNothing(deck, async () => {
    cpSync(join(skill, "template"), deck, {
      recursive: true,
      filter: src => !SKIP.has(basename(src)),
    });
    copySkeleton(skill, deck);
    if (langs !== null) keepLangs(deck, langs);
    const cfgPath = join(deck, "deck.json");
    writeFileSync(cfgPath, JSON.stringify({ ...readJson(cfgPath), title }, null, 2) + "\n");
    await started(skill, deck, "带示范页");
  });
  console.log(
    `稿子建好了：${deck}\n打开 ${join(deck, "index.html")} 看示范页。写页面前先读技能里的 references/forge-conventions.md。`,
  );
}

async function started(skill: string, deck: string, what: string): Promise<void> {
  writeFileSync(join(deck, ".gitignore"), newIgnoreFile(FORGE_IGNORES));
  run(["git", "init", "-q"], deck);
  await build(deck);
  run(["git", "add", "-A"], deck);
  run(["git", "commit", "-q", "-m", `建稿：骨架 ${versionOf(skill)}，${what}`], deck);
}

async function importDeck(
  skill: string,
  deck: string,
  title: string,
  lang: string,
  source: string,
  given: string,
  read: Source,
  pictures: Pictures,
): Promise<{ pages: number; compare: () => Promise<void> }> {
  const [width, height] = read.presentation.slideSize().map(size => size / EMU_PER_PT) as [
    number,
    number,
  ];
  const shell = join(deck, SHELL_DIR, basename(source));
  mkdirSync(join(deck, SHELL_DIR), { recursive: true });
  copyFileSync(source, shell);
  copySkeleton(skill, deck);
  writeFileSync(join(deck, "deck.json"), JSON.stringify({ title }, null, 2) + "\n");
  writeFileSync(
    join(deck, DECK_FILE),
    formatForge({ schema: "deck.v1", width, height, langs: [lang] }),
  );
  const template = await importTemplate(
    deck,
    shell,
    false,
    pictures,
    line => console.log(line.replaceAll(`${deck}/`, "")),
    true,
  ).catch(cause => {
    throw unread(given, "母版和版式", cause);
  });
  const pages = importSlides(deck, read, template.notes);
  for (const line of pictures.left()) console.log(line);
  return { pages, compare: () => template.compare(layoutsOnPages(read)) };
}

export async function upgrade(skill: string, argv: string[]): Promise<void> {
  const { positionals } = parseArgs({ args: argv, allowPositionals: true, options: {} });
  if (positionals.length !== 1) throw new UsageError(`${UPGRADE_USAGE}\n要给一个稿子目录`);
  const deck = resolved(positionals[0]!);
  const skel = join(deck, "skeleton");
  if (!existsSync(join(skel, "VERSION")) || !existsSync(join(deck, DECK_FILE)))
    throw new DeckError(
      `这不是用 forge 版骨架建的稿子（没有 skeleton/VERSION 或 ${DECK_FILE}）：${deck}`,
    );
  const status = Bun.spawnSync(["git", "status", "--porcelain", "--", "skeleton"], {
    cwd: deck,
    stderr: "pipe",
  });
  if (status.exitCode !== 0) throw new DeckError(`稿子目录不是 git 仓库，不升级：${deck}`);
  if (status.stdout.toString().trim() && !hasSkeletonOf(skill, deck))
    throw new DeckError(
      "skeleton/ 里有没提交的改动，先提交或还原再升级：\n" + status.stdout.toString(),
    );
  const old = readFileSync(join(skel, "VERSION"), "utf8").trim();
  rmSync(skel, { recursive: true, force: true });
  copySkeleton(skill, deck);
  const built = await build(deck);
  leavePagesOut(deck, FORGE_IGNORES, built.deck.config);
  console.log(`骨架 ${old} → ${versionOf(skill)}，index.html 已重拼。打开看一眼，没问题再提交。`);
}
