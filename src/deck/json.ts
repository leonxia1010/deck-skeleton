export type Json = null | boolean | bigint | number | string | Json[] | { [key: string]: Json };
export type Obj = { [key: string]: Json };
type Dumpable = Json | undefined | readonly Dumpable[] | ReadonlyMap<string, Dumpable> | { readonly [key: string]: Dumpable };

type Reviver = (this: unknown, key: string, value: unknown, context: { source?: string }) => unknown;
const keepIntegers: Reviver = (_, value, context) =>
  typeof value === "number" && context.source !== undefined && !/[.eE]/.test(context.source) ? BigInt(context.source) : value;

export function parse(text: string): Json {
  return JSON.parse(text, keepIntegers as (key: string, value: unknown) => unknown);
}

export function isObj(value: Json | undefined): value is Obj {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function truthy(value: Json | undefined): boolean {
  if (Array.isArray(value)) return value.length > 0;
  if (isObj(value)) return Object.keys(value).length > 0;
  if (typeof value === "number") return value !== 0;
  return Boolean(value);
}

export function floatRepr(x: number): string {
  if (Number.isNaN(x)) return "nan";
  if (!Number.isFinite(x)) return x > 0 ? "inf" : "-inf";
  if (x === 0) return Object.is(x, -0) ? "-0.0" : "0.0";
  const [mantissa, power] = Math.abs(x).toExponential().split("e") as [string, string];
  const digits = mantissa.replace(".", "");
  const exp = Number(power);
  const sign = x < 0 ? "-" : "";
  if (exp < -4 || exp >= 16) {
    const head = digits.length > 1 ? `${digits[0]}.${digits.slice(1)}` : digits;
    return `${sign}${head}e${exp < 0 ? "-" : "+"}${String(Math.abs(exp)).padStart(2, "0")}`;
  }
  if (exp < 0) return `${sign}0.${"0".repeat(-exp - 1)}${digits}`;
  return `${sign}${digits.slice(0, exp + 1).padEnd(exp + 1, "0")}.${digits.slice(exp + 1) || "0"}`;
}

export function str(value: Json | undefined): string {
  if (typeof value === "string") return value;
  if (value === null || value === undefined) return "None";
  if (typeof value === "boolean") return value ? "True" : "False";
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "number") return floatRepr(value);
  return dump(value);
}

const SHORT: Record<string, string> = { '"': '\\"', "\\": "\\\\", "\n": "\\n", "\r": "\\r", "\t": "\\t", "\b": "\\b", "\f": "\\f" };

function quote(text: string, ascii: boolean): string {
  const escaped = text.replace(ascii ? /["\\]|[^ -~]/g : /["\\\x00-\x1f]/g, c => SHORT[c] ?? `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
  return `"${escaped}"`;
}

export function dump(value: Dumpable, how: { ascii?: boolean; sortKeys?: boolean; indent?: number } = {}): string {
  const wrap = (open: string, items: string[], close: string, depth: number) => {
    if (how.indent === undefined || !items.length) return `${open}${items.join(", ")}${close}`;
    const pad = "\n" + " ".repeat(how.indent * (depth + 1));
    return `${open}${pad}${items.join("," + pad)}\n${" ".repeat(how.indent * depth)}${close}`;
  };
  const go = (v: Dumpable, depth: number): string => {
    if (v === null || v === undefined) return "null";
    if (typeof v === "boolean") return v ? "true" : "false";
    if (typeof v === "bigint") return v.toString();
    if (typeof v === "number") return Number.isFinite(v) ? floatRepr(v) : Number.isNaN(v) ? "NaN" : v > 0 ? "Infinity" : "-Infinity";
    if (typeof v === "string") return quote(v, how.ascii ?? false);
    if (Array.isArray(v)) return wrap("[", v.map(x => go(x, depth + 1)), "]", depth);
    const entries: [string, Dumpable][] = v instanceof Map ? [...v] : Object.entries(v);
    if (how.sortKeys) entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return wrap("{", entries.map(([k, x]) => `${quote(k, how.ascii ?? false)}: ${go(x, depth + 1)}`), "}", depth);
  };
  return go(value, 0);
}
