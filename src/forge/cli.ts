import { existsSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { parseArgs, type ParseArgsConfig } from "node:util";
import { isMainThread } from "node:worker_threads";
import { exportName, versionName } from "../deck/config.ts";
import { keepIn } from "../deck/assets.ts";
import { DeckError, plainMessage, UsageError } from "../deck/error.ts";
import { answerSubsets, subsetInHelper } from "../deck/fonts.ts";
import { validateDocument } from "../pptx/parser.ts";
import { renderDocument } from "../pptx/renderer.ts";
import { ForgeError, type JsonObject } from "../pptx/schema.ts";
import { applyBaselines, markBaselines } from "./baseline.ts";
import { build, stampIds } from "./build.ts";
import { check } from "./check.ts";
import { deckFiles, loadDeck, save, type Raw } from "./deck.ts";
import { flatten, versionOf } from "./flatten.ts";
import { importTemplate, requireImported, templateOf, untouched } from "./import.ts";
import { create, upgrade } from "./newdeck.ts";
import { pdf } from "./pdf.ts";
import { serve } from "./serve.ts";
import { reply, selfIn, wait } from "./wait.ts";
import { readyWeb } from "./webblock.ts";

const MIN_BUN = "1.4.5";
const USAGE = `用法：bun skeleton/cli.js <命令>
  --version                         骨架版本
  new <稿子目录> [--title 标题] [--langs zh,en] [--from 原稿.pptx]
  upgrade <稿子目录>
  build [--final | --presenter | --version 版本]
  serve [--port 端口] [--lan]
  pptx [--lang 语言] [--presenter | --version 版本] [-o 输出.pptx] [--asset-dir 目录]...
  pdf [--lang 语言] [--presenter | --version 版本] [-o 输出.pdf] [--keep]
  check [--lang 语言]
  import-template <模板.pptx> [--replace]
  fmt
  wait --by 名字                    等网页上交给 AI 的下一句话，来了就打印出来
  reply <编号> '怎么改的' [--by 名字] [--failed]
build、serve、pptx、pdf、check、import-template、fmt、wait、reply 在稿子目录里跑；也可以在命令后面写稿子目录`;

type Options = NonNullable<ParseArgsConfig["options"]>;
const VERSION_OPTIONS = { version: { type: "string" }, presenter: { type: "boolean", default: false } } as const;

function args<O extends Options>(argv: string[], options: O) {
  return parseArgs({ args: argv, allowPositionals: true, options });
}

function skillRoot(): string {
  const skill = basename(import.meta.dir) === "skeleton" ? dirname(import.meta.dir) : join(import.meta.dir, "..", "..", "skill-forge");
  if (!existsSync(join(skill, "template"))) throw new DeckError(`新建、升级要用技能目录里的 cli.js。${skill} 不是技能目录（没有 template/）`);
  return skill;
}

function deckRoot(positionals: string[]): string {
  if (positionals.length > 1) throw new UsageError(`${USAGE}\n只能给一个稿子目录`);
  if (positionals.length) return realpathSync(positionals[0]!);
  if (basename(import.meta.dir) !== "skeleton") return realpathSync(process.cwd());
  const deck = dirname(import.meta.dir);
  if (existsSync(join(deck, "template"))) throw new DeckError("技能目录里的 cli.js 只管新建和升级。别的命令用稿子里的：bun <稿子目录>/skeleton/cli.js");
  return realpathSync(deck);
}

function chosen(values: { version?: string; presenter?: boolean; final?: boolean }, fallback: string | null): string | null {
  return values.version || (values.presenter ? "presenter" : values.final ? "external" : fallback);
}

function version(): string {
  for (const dir of [import.meta.dir, dirname(import.meta.dir)]) {
    const file = join(dir, "VERSION");
    if (existsSync(file)) return readFileSync(file, "utf8").trim();
  }
  return "dev";
}

async function pptx(argv: string[]): Promise<void> {
  const { values, positionals } = args(argv, { ...VERSION_OPTIONS, lang: { type: "string" }, output: { type: "string", short: "o" }, "asset-dir": { type: "string", multiple: true, default: [] } });
  const root = deckRoot(positionals);
  const deck = loadDeck(root);
  requireImported(deck);
  stampIds(deck, line => console.log(line));
  const vid = chosen(values, "external")!;
  const view = versionOf(deck, vid);
  const langs = values.lang ? [values.lang] : deck.langs;
  if (values.output !== undefined && langs.length > 1) throw new DeckError("-o 只能和 --lang 一起用：一种语言一个文件");
  for (const m of await readyWeb(deck)) console.log("转 PPTX 时注意，" + m);
  const template = deck.config.pptx.template && templateOf(root, deck.config.pptx.template);
  const asIs = template ? untouched(deck, template) : [];
  for (const lang of langs) {
    const { doc } = flatten(deck, lang, vid);
    if (template) {
      doc.template = template;
      const layouts = doc.layouts as Record<string, Raw>;
      for (const name of asIs) layouts[name]!.as_is = true;
    }
    const own = exportName(root, deck.config, vid, lang, ".pptx"), out = values.output ?? join(root, own);
    if (values.output === undefined) keepIn(root, [own]);
    const rendered = renderDocument(validateDocument(markBaselines(doc) as JsonObject), out, root, values["asset-dir"] as string[], root);
    applyBaselines(out);
    const panels = doc.panels as JsonObject[];
    console.log(`已转好 ${out}：${panels.length} 页（${lang}）`);
    console.log(`版本：${versionName(vid, view.name)}`);
    const memos = panels.filter(p => p.memo).length;
    if (memos) console.log(`讲稿：${memos} 页放进了备注。这个文件带着讲稿，只给自己人`);
    for (const m of rendered.warnings) console.log("转 PPTX 时注意，" + m);
  }
}

function fmt(argv: string[]): void {
  const deck = loadDeck(deckRoot(args(argv, {}).positionals));
  const changed = save(deck, deckFiles(deck));
  for (const file of changed) console.log(`整理好了：${file}`);
  if (!changed.length) console.log("都是整理好的，没有改文件");
}

async function run(command: string | undefined, rest: string[]): Promise<number> {
  if (command === "--version") console.log(version());
  else if (command === "new") await create(skillRoot(), rest);
  else if (command === "upgrade") await upgrade(skillRoot(), rest);
  else if (command === "build") {
    const { values, positionals } = args(rest, { ...VERSION_OPTIONS, final: { type: "boolean", default: false } });
    await build(deckRoot(positionals), chosen(values, null));
  } else if (command === "serve") {
    const { values, positionals } = args(rest, { port: { type: "string" }, lan: { type: "boolean", default: false } });
    const port = Number(values.port ?? 8765);
    if (!Number.isInteger(port) || port <= 0) throw new UsageError(`${USAGE}\n--port 要写端口号，如 --port 9000`);
    await serve(deckRoot(positionals), port, values.lan!);
  } else if (command === "pptx") await pptx(rest);
  else if (command === "pdf") {
    const { values, positionals } = args(rest, { ...VERSION_OPTIONS, lang: { type: "string" }, output: { type: "string", short: "o" }, keep: { type: "boolean", default: false } });
    await pdf(deckRoot(positionals), chosen(values, "external")!, values.lang ?? null, values.output ?? null, values.keep!);
  } else if (command === "check") {
    const { values, positionals } = args(rest, { lang: { type: "string" } });
    await check(deckRoot(positionals), values.lang ?? null);
  } else if (command === "import-template") {
    const { values, positionals } = args(rest, { replace: { type: "boolean", default: false } });
    if (!positionals.length) throw new UsageError(`${USAGE}\nimport-template 要写模板文件，如 import-template assets/tpl/模板.pptx`);
    importTemplate(deckRoot(positionals.slice(1)), positionals[0]!, values.replace!);
  } else if (command === "fmt") fmt(rest);
  else if (command === "wait") {
    const { values, positionals } = args(rest, { by: { type: "string" } });
    const by = values.by?.replace(/\s+/g, " ").trim();
    if (!by) throw new UsageError(`${USAGE}\nwait 要写你是谁，如 wait --by Codex`);
    await wait(deckRoot(positionals), by, selfIn(positionals[0]));
  } else if (command === "reply") {
    const { values, positionals } = args(rest, { by: { type: "string" }, failed: { type: "boolean", default: false } });
    const [id, said, ...deck] = positionals;
    if (!id || !said?.trim()) throw new UsageError(`${USAGE}\nreply 要写编号和一两句话，如 reply a1b2c3 '标题缩成一行了'`);
    reply(deckRoot(deck), id, said.trim(), values.by, values.failed!, selfIn(deck[0]));
  }
  else {
    console.error(USAGE);
    return 2;
  }
  return 0;
}

export async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  try {
    return await run(command, rest);
  } catch (e) {
    if (e instanceof TypeError && "code" in e && String(e.code).startsWith("ERR_PARSE_ARGS")) {
      console.error(`${USAGE}\n${e.message}`);
      return 2;
    }
    const msg = e instanceof ForgeError ? `转 PPTX 出错：${e.message}` : plainMessage(e);
    if (msg === null) throw e;
    console.error(msg);
    return e instanceof UsageError ? 2 : 1;
  }
}

if (!isMainThread) answerSubsets();
else if (import.meta.main) {
  subsetInHelper(import.meta.path);
  if (!Bun.semver.satisfies(Bun.version, `>=${MIN_BUN}`)) {
    console.error(`Bun 版本太旧：现在是 ${Bun.version}，要 ${MIN_BUN} 或更新。升级：brew upgrade bun`);
    process.exit(1);
  }
  process.exitCode = await main(process.argv.slice(2));
}
