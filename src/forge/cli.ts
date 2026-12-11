import { realpathSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { exportName, versionName } from "../deck/config.ts";
import { DeckError, plainMessage } from "../deck/error.ts";
import { validateDocument } from "../pptx/parser.ts";
import { renderDocument } from "../pptx/renderer.ts";
import { ForgeError, type JsonObject } from "../pptx/schema.ts";
import { deckFiles, loadDeck, save, saveIds } from "./deck.ts";
import { flatten } from "./flatten.ts";

const USAGE = "用法：bun src/forge/cli.ts pptx <稿子目录> [--lang 语言] [--version 版本] [--presenter] [-o 输出.pptx] [--asset-dir 目录]...\n      bun src/forge/cli.ts fmt <稿子目录>";

function pptx(argv: string[]): void {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      lang: { type: "string" },
      version: { type: "string" },
      presenter: { type: "boolean", default: false },
      output: { type: "string", short: "o" },
      "asset-dir": { type: "string", multiple: true, default: [] },
    },
  });
  if (positionals.length !== 1) throw new DeckError(`${USAGE}\n要给一个稿子目录`);
  const root = realpathSync(positionals[0]!);
  const deck = loadDeck(root);
  for (const file of saveIds(deck)) console.log(`补上了块的 id：${file}`);
  const vid = values.version || (values.presenter ? "presenter" : "external");
  const langs = values.lang ? [values.lang] : deck.langs;
  if (values.output !== undefined && langs.length > 1) throw new DeckError("-o 只能和 --lang 一起用：一种语言一个文件");
  for (const lang of langs) {
    const { doc, warnings } = flatten(deck, lang, vid);
    const out = values.output ?? join(root, exportName(root, deck.config, vid, lang, ".pptx"));
    const rendered = renderDocument(validateDocument(doc as JsonObject), out, root, values["asset-dir"]);
    const panels = doc.panels as JsonObject[];
    console.log(`已转好 ${out}：${panels.length} 页（${lang}）`);
    console.log(`版本：${versionName(vid, deck.config.versions.get(vid)!.name)}`);
    const memos = panels.filter(p => p.memo).length;
    if (memos) console.log(`讲稿：${memos} 页放进了备注。这个文件带着讲稿，只给自己人`);
    for (const m of warnings) console.log("注意，" + m);
    for (const m of rendered.warnings) console.log("转 PPTX 时注意，" + m);
  }
}

function fmt(argv: string[]): void {
  const { positionals } = parseArgs({ args: argv, allowPositionals: true, options: {} });
  if (positionals.length !== 1) throw new DeckError(`${USAGE}\n要给一个稿子目录`);
  const deck = loadDeck(realpathSync(positionals[0]!));
  const changed = save(deck, deckFiles(deck));
  for (const file of changed) console.log(`整理好了：${file}`);
  if (!changed.length) console.log("都是整理好的，没有改文件");
}

export function main(argv: string[]): number {
  const [command, ...rest] = argv;
  try {
    if (command === "pptx") pptx(rest);
    else if (command === "fmt") fmt(rest);
    else {
      console.error(USAGE);
      return 2;
    }
  } catch (e) {
    if (e instanceof TypeError && "code" in e && String(e.code).startsWith("ERR_PARSE_ARGS")) {
      console.error(`${USAGE}\n${e.message}`);
      return 2;
    }
    const msg = e instanceof ForgeError ? `转 PPTX 出错：${e.message}` : plainMessage(e);
    if (msg === null) throw e;
    console.error(msg);
    return 1;
  }
  return 0;
}

if (import.meta.main) process.exitCode = main(process.argv.slice(2));
