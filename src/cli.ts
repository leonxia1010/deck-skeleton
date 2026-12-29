import { existsSync, realpathSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { isMainThread } from "node:worker_threads";
import { main as build } from "./deck/build.ts";
import { main as check } from "./deck/check.ts";
import { DeckError, plainMessage, UsageError } from "./deck/error.ts";
import { answerSubsets, subsetInHelper } from "./deck/fonts.ts";
import { create, upgrade } from "./deck/newdeck.ts";
import { textAt } from "./deck/read.ts";
import { serve } from "./deck/serve.ts";
import { main as pdf } from "./deck/topdf.ts";
import { main as tokens } from "./deck/tokens.ts";
import { main as pptx } from "./deck/topptx.ts";
import { main as forge } from "./pptx/cli.ts";

const MIN_BUN = "1.4.5";

function version(): string {
  for (const dir of [import.meta.dir, dirname(import.meta.dir)]) {
    const file = join(dir, "VERSION");
    if (existsSync(file)) return textAt(file).trim();
  }
  return "dev";
}

function skillRoot(): string {
  const skill =
    basename(import.meta.dir) === "skeleton"
      ? dirname(import.meta.dir)
      : join(dirname(import.meta.dir), "skill");
  if (!existsSync(join(skill, "template")))
    throw new DeckError(
      `新建、升级要用技能目录里的 cli.js：bun <技能目录>/skeleton/cli.js new 或 upgrade。${skill} 不是技能目录（没有 template/）`,
    );
  return skill;
}

function deckRoot(command: string): string {
  if (basename(import.meta.dir) !== "skeleton") return realpathSync(process.cwd());
  const deck = dirname(import.meta.dir);
  if (existsSync(join(deck, "template")))
    throw new DeckError(
      `技能目录里的 cli.js 只管新建和升级。${command} 用稿子里的：bun <稿子目录>/skeleton/cli.js ${command}`,
    );
  return realpathSync(deck);
}

if (!isMainThread) answerSubsets();
else {
  subsetInHelper(import.meta.path);
  if (!Bun.semver.satisfies(Bun.version, `>=${MIN_BUN}`)) {
    console.error(
      `Bun 版本太旧：现在是 ${Bun.version}，要 ${MIN_BUN} 或更新。升级：brew upgrade bun`,
    );
    process.exit(1);
  }

  const [command, ...args] = process.argv.slice(2);
  try {
    if (command === "--version") console.log(version());
    else if (command === "build") await build(deckRoot(command), args);
    else if (command === "serve") await serve(deckRoot(command), args);
    else if (command === "check") await check(deckRoot(command), args);
    else if (command === "pptx") await pptx(deckRoot(command), args);
    else if (command === "pdf") await pdf(deckRoot(command), args);
    else if (command === "tokens") tokens(deckRoot(command), args);
    else if (command === "new") await create(skillRoot(), args);
    else if (command === "upgrade") await upgrade(skillRoot(), args);
    else if (command === "forge") process.exitCode = forge(args);
    else {
      console.error(
        "用法：bun cli.js --version | build [--version 版本] [--final] [--presenter] | serve [--port 端口] [--lan] | check [--lang 语言] | pptx [--lang 语言] [-o 文件] [--version 版本] [--presenter] [--keep] | pdf [--lang 语言] [-o 文件] [--version 版本] [--presenter] [--keep] | tokens --from 底版.pptx | new 目录 [--title 标题] [--langs 语言] | upgrade 目录 | forge <输入.forge>... -o <输出.pptx> [--asset-dir 目录]... [--json]",
      );
      process.exit(2);
    }
  } catch (e) {
    const said = plainMessage(e);
    if (said === null) throw e;
    console.error(said);
    process.exit(e instanceof UsageError ? 2 : 1);
  }
}
