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
import { gitBytes } from "../deck/archive.ts";
import { DeckError, UsageError } from "../deck/error.ts";
import { FORGE_IGNORES, leavePagesOut, newIgnoreFile } from "../deck/history.ts";
import {
  askWhoCommits,
  copySkeleton,
  hasSkeletonOf,
  knowsWhoCommits,
  makeRepo,
  resolved,
  run,
  SKIP,
  versionOf,
} from "../deck/newdeck.ts";
import { textAt } from "../deck/read.ts";
import { EMU_PER_PT } from "../pptx/oxml.ts";
import { layOut } from "./archive.ts";
import { build } from "./build.ts";
import { CONFIG_FILE, DECK_FILE, type Deck, isRaw, type Page, type Raw } from "./deck.ts";
import { effectsOf } from "./effects.ts";
import { formatForge } from "./format.ts";
import { hasGit, hold } from "./held.ts";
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
import { spare } from "./links.ts";
import { minute } from "./named.ts";
import { fromHtml } from "./old/convert.ts";
import { mustBeOld } from "./old/source.ts";
import { signed, startFrom, standing } from "./pack.ts";
import { newerThan, type Parcel, readParcel } from "./parcel.ts";
import { Pictures } from "./pictures.ts";
import { arrived } from "./threads.ts";
import { variantIn } from "./variants.ts";
import { checkWeb } from "./webblock.ts";

const NEW_USAGE =
  "用法：bun <技能目录>/skeleton/cli.js new <稿子目录> [--title 标题] [--langs zh,en] [--from 原稿.pptx，或同事给的 .deck，或 HTML 版稿子的文件夹 [--json]]";
const SHELL_DIR = "assets/tpl",
  PACKED = /\.deck$/i;
const UPGRADE_USAGE = "用法：bun <技能目录>/skeleton/cli.js upgrade <稿子目录>";

function readJson(path: string): Raw {
  return JSON.parse(textAt(path)) as Raw;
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
    options: {
      title: { type: "string" },
      langs: { type: "string" },
      from: { type: "string" },
      json: { type: "boolean" },
    },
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
  if (values.from !== undefined && PACKED.test(values.from)) {
    if (values.title !== undefined || langs !== null)
      throw new UsageError(
        `${NEW_USAGE}\n打开同事打包的 .deck 时不写 --title 和 --langs，标题和语言都在那个文件里`,
      );
    return open(skill, deck, values.from);
  }
  const folder =
    values.from !== undefined && statSync(values.from, { throwIfNoEntry: false })?.isDirectory()
      ? values.from
      : null;
  if (values.json && folder === null)
    throw new UsageError(`${NEW_USAGE}\n--json 只在转 HTML 版的稿子时能写`);
  if (folder !== null && langs !== null)
    throw new UsageError(`${NEW_USAGE}\n转 HTML 版的稿子时不写 --langs，有哪几种语言照老稿子的`);
  const old = folder === null ? null : mustBeOld(folder, deck);
  if (!Bun.which("git"))
    throw new DeckError(
      "新建稿子要用 git，这台电脑上没找到。先装 git（macOS 上跑 xcode-select --install），再新建",
    );
  askWhoCommits(deck);
  if (old !== null)
    return convert(
      skill,
      deck,
      old,
      values.title,
      values.json ? console.error : console.log,
      line => {
        if (values.json) console.log(line);
      },
    );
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
    const cfgPath = join(deck, CONFIG_FILE);
    writeFileSync(cfgPath, JSON.stringify({ ...readJson(cfgPath), title }, null, 2) + "\n");
    await started(skill, deck, "带示范页");
  });
  console.log(
    `稿子建好了：${deck}\n打开 ${join(deck, "index.html")} 看示范页。写页面前先读技能里的 references/forge-conventions.md。`,
  );
}

async function convert(
  skill: string,
  deck: string,
  old: string,
  title: string | undefined,
  say: (line: string) => void,
  tell: (line: string) => void,
): Promise<void> {
  const { told, notes } = await allOrNothing(deck, async () => {
    copySkeleton(skill, deck);
    const made = await fromHtml(old, deck, title, say);
    await started(skill, deck, `从 HTML 版转来 ${made.pages} 页`, say);
    return made;
  });
  for (const page of told) tell(JSON.stringify(page));
  tell(JSON.stringify({ notes }));
  say(
    `稿子建好了：${deck}\n打开 ${join(deck, "index.html")} 对着老稿子看一遍。老稿子没有动，还在 ${old}，改动记录和以前存的版本也在那里。`,
  );
}

function ownGit(deck: string): void {
  writeFileSync(join(deck, ".gitignore"), newIgnoreFile(FORGE_IGNORES));
  makeRepo(deck);
}

function committed(skill: string, deck: string, what: string): void {
  const commit = ["commit", "-q", "-m", `建稿：骨架 ${versionOf(skill)}，${what}`];
  run(["git", "add", "-A"], deck);
  if (knowsWhoCommits(deck)) run(["git", ...commit], deck);
  else gitBytes(deck, commit);
}

async function started(
  skill: string,
  deck: string,
  what: string,
  say: (line: string) => void = console.log,
): Promise<void> {
  ownGit(deck);
  await build(deck, say);
  committed(skill, deck, what);
}

function parcelFrom(skill: string, given: string): Parcel {
  const source = resolve(given),
    here = versionOf(skill);
  if (!existsSync(source) || !statSync(source).isFile())
    throw new DeckError(`找不到要打开的文件：${given}`);
  const parcel = readParcel(readFileSync(source)),
    { kind, skeleton } = parcel.manifest.header;
  if (kind !== "deck")
    throw new DeckError(
      `这个文件里只有${kind === "changes" ? "改动" : "批注"}，不是整份稿子。在原来那份稿子里点「收稿」`,
    );
  if (newerThan(skeleton, here))
    throw new DeckError(
      `这个文件是用骨架 ${skeleton} 做的，你装的是 ${here}，旧的读新的会读错。先更新技能，再打开`,
    );
  return parcel;
}

function scriptsLine({ root, pages }: Deck): string {
  const on = new Map<string, { used: number[]; aside: string[] }>(),
    at = (path: string) => on.get(path) ?? on.set(path, { used: [], aside: [] }).get(path)!,
    scripts = (page: Page) =>
      effectsOf(page).flatMap(([kind, path]) => (kind === "js" ? [path] : []));
  for (const [k, page] of pages.entries())
    for (const path of scripts(page)) at(path).used.push(k + 1);
  for (const [file, page] of spare(root)) {
    const { page: name, n } = variantIn(file)!,
      number = pages.findIndex(own => own.name === name) + 1;
    if (number)
      for (const path of scripts(page)) at(path).aside.push(`第 ${number} 页的方案 ${n}（没在用）`);
  }
  return on.size
    ? `里面有 ${on.size} 段放映时会自己运行的程序：${[...on]
        .map(
          ([path, { used, aside }]) =>
            `${[...(used.length ? [`第 ${used.join("、")} 页`] : []), ...aside].join("、")}的 ${path}`,
        )
        .join("；")}`
    : "";
}

async function open(skill: string, deck: string, given: string): Promise<void> {
  if (!hasGit())
    throw new DeckError(
      "打开稿子要用 git，这台电脑上没找到。先装 git（macOS 上跑 xcode-select --install），再打开",
    );
  const parcel = parcelFrom(skill, given),
    { header, comments } = parcel.manifest,
    who = signed(header.by);
  const made = await allOrNothing(deck, async () => {
    mkdirSync(deck, { recursive: true });
    ownGit(deck);
    layOut(deck, hold(deck, "received", parcel).tree, deck);
    startFrom(deck, parcel);
    copySkeleton(skill, deck);
    const { deck: opened } = await standing(
      () => build(deck, () => {}, undefined, checkWeb),
      why => `这个文件里的稿子拼不出来，没打开：${why}。让对方用「打包给同事」重新打一份`,
    );
    committed(skill, deck, `打开${who}打包的 ${opened.pages.length} 页`);
    return opened;
  });
  for (const line of [
    `稿子打开了：${deck}，${made.pages.length} 页，${who} ${minute(header.ts)} 打包的`,
    scriptsLine(made),
    isRaw(comments) && arrived(comments).torn ? "里面有批注写坏了，那几条没带过来" : "",
    "改完在「导出」里点「发回改动」，或跑 bun skeleton/cli.js pack --back",
  ])
    if (line) console.log(line);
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
  writeFileSync(join(deck, CONFIG_FILE), JSON.stringify({ title }, null, 2) + "\n");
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
  const old = textAt(join(skel, "VERSION")).trim();
  rmSync(skel, { recursive: true, force: true });
  copySkeleton(skill, deck);
  const built = await build(deck);
  leavePagesOut(deck, FORGE_IGNORES, built.deck.config);
  console.log(`骨架 ${old} → ${versionOf(skill)}，index.html 已重拼。打开看一眼，没问题再提交。`);
}
