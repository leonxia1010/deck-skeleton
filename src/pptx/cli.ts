import { realpathSync } from "node:fs";
import { parseArgs } from "node:util";
import { DeckError } from "../deck/error.ts";
import { renderFiles } from "./renderer.ts";
import { ForgeError } from "./schema.ts";

const USAGE =
  "用法：bun cli.js forge <输入.forge>... -o <输出.pptx> [--asset-dir 目录]... [--json]";

function pathText(path: string): string {
  const lead = /^\/\/(?!\/)/.test(path) ? "//" : path.startsWith("/") ? "/" : "";
  return (
    lead +
      path
        .split("/")
        .filter(part => part && part !== ".")
        .join("/") || "."
  );
}

function dumps(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(dumps).join(", ")}]`;
  if (value !== null && typeof value === "object")
    return `{${Object.entries(value)
      .map(([key, item]) => `${JSON.stringify(key)}: ${dumps(item)}`)
      .join(", ")}}`;
  return JSON.stringify(value);
}

function parse(argv: string[]) {
  try {
    const { values, positionals } = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        output: { type: "string", short: "o" },
        "asset-dir": { type: "string", multiple: true, default: [] },
        json: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
    });
    if (values.help) return "help";
    if (!positionals.length || values.output === undefined)
      return `缺参数：${[!positionals.length && "输入.forge", values.output === undefined && "-o/--output"].filter(Boolean).join("、")}`;
    return {
      inputs: positionals,
      output: values.output,
      assetDirs: values["asset-dir"],
      json: values.json,
    };
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    return error.message;
  }
}

export function main(argv: string[]): number {
  const args = parse(argv);
  if (args === "help") {
    console.log(USAGE);
    return 0;
  }
  if (typeof args === "string") {
    console.error(`${USAGE}\n${args}`);
    return 2;
  }
  let result;
  try {
    result = renderFiles(args.inputs, args.output, args.assetDirs);
  } catch (error) {
    if (!(error instanceof ForgeError || error instanceof DeckError)) throw error;
    if (args.json) console.log(dumps({ ok: false, error: error.message }));
    else console.error(`error: ${error.message}`);
    return 1;
  }
  if (args.json) {
    const data = {
      op: "render",
      pptxPath: realpathSync(result.output),
      title: "",
      slideCount: result.slideCount,
      changes: [],
      warnings: result.warnings,
      changeCount: 0,
    };
    console.log(dumps({ ok: true, data }));
  } else {
    console.log(`wrote ${pathText(result.output)} (${result.slideCount} slides)`);
    result.warnings.forEach(warning => console.error(`warning: ${warning}`));
  }
  return 0;
}
