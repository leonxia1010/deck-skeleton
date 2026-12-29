import { floatStr, str } from "../python.ts";

export type Json = null | boolean | bigint | number | string | Json[] | { [key: string]: Json };
export type Obj = { [key: string]: Json };
type Dumpable =
  | Json
  | undefined
  | readonly Dumpable[]
  | ReadonlyMap<string, Dumpable>
  | { readonly [key: string]: Dumpable };

type Reviver = (
  this: unknown,
  key: string,
  value: unknown,
  context: { source?: string },
) => unknown;
const keepIntegers: Reviver = (_, value, context) =>
  typeof value === "number" && context.source !== undefined && !/[.eE]/.test(context.source)
    ? BigInt(context.source)
    : value;

export function parse(text: string): Json {
  return JSON.parse(text, keepIntegers as (key: string, value: unknown) => unknown);
}

export function isObj(value: Json | undefined): value is Obj {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function asText(value: Json | undefined): string {
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "number") return floatStr(value);
  if (typeof value === "object" && value !== null) return dump(value);
  return str(value ?? null);
}

const SHORT: Record<string, string> = {
  '"': '\\"',
  "\\": "\\\\",
  "\n": "\\n",
  "\r": "\\r",
  "\t": "\\t",
  "\b": "\\b",
  "\f": "\\f",
};

function quote(text: string, ascii: boolean): string {
  const escaped = text.replace(
    ascii ? /["\\]|[^ -~]/g : /["\\\x00-\x1f]/g,
    c => SHORT[c] ?? `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
  return `"${escaped}"`;
}

export function dump(
  value: Dumpable,
  how: { ascii?: boolean; sortKeys?: boolean; indent?: number } = {},
): string {
  const wrap = (open: string, items: string[], close: string, depth: number) => {
    if (how.indent === undefined || !items.length) return `${open}${items.join(", ")}${close}`;
    const pad = "\n" + " ".repeat(how.indent * (depth + 1));
    return `${open}${pad}${items.join("," + pad)}\n${" ".repeat(how.indent * depth)}${close}`;
  };
  const go = (v: Dumpable, depth: number): string => {
    if (v === null || v === undefined) return "null";
    if (typeof v === "boolean") return v ? "true" : "false";
    if (typeof v === "bigint") return v.toString();
    if (typeof v === "number")
      return Number.isFinite(v)
        ? floatStr(v)
        : Number.isNaN(v)
          ? "NaN"
          : v > 0
            ? "Infinity"
            : "-Infinity";
    if (typeof v === "string") return quote(v, how.ascii ?? false);
    if (Array.isArray(v))
      return wrap(
        "[",
        v.map(x => go(x, depth + 1)),
        "]",
        depth,
      );
    const entries: [string, Dumpable][] = v instanceof Map ? [...v] : Object.entries(v);
    if (how.sortKeys) entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return wrap(
      "{",
      entries.map(([k, x]) => `${quote(k, how.ascii ?? false)}: ${go(x, depth + 1)}`),
      "}",
      depth,
    );
  };
  return go(value, 0);
}
