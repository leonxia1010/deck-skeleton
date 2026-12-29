import { UsageError } from "./error.ts";

export type Option = { long: string; short?: string; takes: boolean; int?: boolean };
export type Parsed = Map<string, string | true>;

const HELP: Option = { long: "--help", short: "-h", takes: false };
const NEGATIVE = /^-\d+$|^-\d*\.\d+$/;

export function parseArgs(
  help: string,
  options: Option[],
  argv: string[],
  positional?: string,
): Parsed | null {
  const usage = help.slice(0, help.indexOf("\n\n"));
  const prog = usage.split(" ")[1];
  const fail = (msg: string) => new UsageError(`${usage}\n${prog}: error: ${msg}`);
  const all = [HELP, ...options];
  const out: Parsed = new Map();
  const extras: string[] = [];
  for (let k = 0; k < argv.length; k++) {
    const arg = argv[k]!;
    if (arg === "--") {
      extras.push(...argv.slice(k));
      break;
    }
    let option: Option | undefined;
    let inline: string | null = null;
    if (arg.startsWith("--")) {
      const flag = arg.includes("=") ? arg.slice(0, arg.indexOf("=")) : arg;
      inline = arg.includes("=") ? arg.slice(arg.indexOf("=") + 1) : null;
      const exact = all.find(o => o.long === flag);
      const matches = exact ? [exact] : all.filter(o => o.long.startsWith(flag));
      if (matches.length > 1)
        throw fail(`ambiguous option: ${flag} could match ${matches.map(o => o.long).join(", ")}`);
      option = matches[0];
    } else if (arg.startsWith("-") && arg.length > 1) {
      option = all.find(o => o.short === arg.slice(0, 2));
      if (option && arg.length > 2) inline = arg[2] === "=" ? arg.slice(3) : arg.slice(2);
    }
    if (!option) {
      if (positional !== undefined && !out.has(positional) && !arg.startsWith("-"))
        out.set(positional, arg);
      else extras.push(arg);
      continue;
    }
    if (!option.takes) {
      if (inline !== null)
        throw fail(
          `argument ${option.short ? `${option.short}/` : ""}${option.long}: ignored explicit argument '${inline}'`,
        );
      if (option === HELP) return null;
      out.set(option.long, true);
      continue;
    }
    const value = inline ?? argv[k + 1];
    if (
      value === undefined ||
      (inline === null && value.startsWith("-") && !NEGATIVE.test(value))
    ) {
      throw fail(
        `argument ${option.short ? `${option.short}/` : ""}${option.long}: expected one argument`,
      );
    }
    if (option.int && !/^\s*[+-]?\d+\s*$/.test(value))
      throw fail(`argument ${option.long}: invalid int value: '${value}'`);
    out.set(option.long, value);
    if (inline === null) k++;
  }
  if (positional !== undefined && !out.has(positional))
    throw fail(`the following arguments are required: ${positional}`);
  if (extras.length) throw fail(`unrecognized arguments: ${extras.join(" ")}`);
  return out;
}
