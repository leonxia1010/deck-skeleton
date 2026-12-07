import type { Json } from "./schema.ts";

export class ValueError extends Error {
  override name = "ValueError";
}

export class OverflowError extends Error {
  override name = "OverflowError";
}

const SPACE = "\\t-\\r\\x1c-\\x20\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";
const EDGE_SPACE = new RegExp(`^[${SPACE}]+|[${SPACE}]+$`, "g");
const IS_SPACE = new RegExp(`^[${SPACE}]$`);
const NOT_PRINTABLE = /^[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}\p{Zs}]$/u;
const DIGIT = /^\p{Nd}$/u;
const DECIMAL = /^[+-]?(?:\d(?:_?\d)*(?:\.(?:\d(?:_?\d)*)?)?|\.\d(?:_?\d)*)(?:[eE][+-]?\d(?:_?\d)*)?$/;
const SPECIAL = /^([+-]?)(inf|infinity|nan)$/i;

export function strip(text: string): string {
  return text.replace(EDGE_SPACE, "");
}

export function truthy(value: Json | undefined): boolean {
  if (value === null || value === undefined) return false;
  if (typeof value === "object") return Array.isArray(value) ? value.length > 0 : Object.keys(value).length > 0;
  return Boolean(value);
}

function digitValue(char: string): number {
  let start = char.codePointAt(0)!;
  while (DIGIT.test(String.fromCodePoint(start - 1))) start -= 1;
  return (char.codePointAt(0)! - start) % 10;
}

function typeName(value: Json): string {
  return value === null ? "NoneType" : Array.isArray(value) ? "list" : "dict";
}

export function toFloat(value: Json): number {
  if (typeof value === "number") return value;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (typeof value !== "string") throw new TypeError(`float() argument must be a string or a real number, not '${typeName(value)}'`);
  const ascii = [...value]
    .map(char => (char.codePointAt(0)! < 0x80 ? char : DIGIT.test(char) ? String(digitValue(char)) : IS_SPACE.test(char) ? " " : char))
    .join("")
    .replace(/^[ \t-\r]+|[ \t-\r]+$/g, "");
  const special = SPECIAL.exec(ascii);
  if (special) return special[2]!.toLowerCase() === "nan" ? NaN : special[1] === "-" ? -Infinity : Infinity;
  if (!DECIMAL.test(ascii)) throw new ValueError(`could not convert string to float: ${repr(value)}`);
  return Number(ascii.replaceAll("_", ""));
}

export function round(value: number, digits: number): number {
  if (!Number.isFinite(value) || Math.abs(value) >= 1e21) return value;
  const [whole, fraction] = Math.abs(value).toFixed(100).split(".") as [string, string];
  const kept = fraction.slice(0, digits);
  const rest = fraction.slice(digits);
  const last = Number(kept.at(-1) ?? whole.at(-1));
  const up = rest[0]! > "5" || (rest[0] === "5" && (/[1-9]/.test(rest.slice(1)) || last % 2 === 1));
  const scaled = BigInt(whole + kept) + (up ? 1n : 0n);
  const text = scaled.toString().padStart(digits + 1, "0");
  const magnitude = Number(`${text.slice(0, text.length - digits)}.${text.slice(text.length - digits)}`);
  return value < 0 || Object.is(value, -0) ? -magnitude : magnitude;
}

export function roundInt(value: number): number {
  if (Number.isNaN(value)) throw new ValueError("cannot convert float NaN to integer");
  if (!Number.isFinite(value)) throw new OverflowError("cannot convert float infinity to integer");
  return round(value, 0) + 0;
}

export function mod(value: number, divisor: number): number {
  const rest = value % divisor;
  if (rest === 0) return divisor < 0 ? -0 : 0;
  return rest < 0 !== divisor < 0 ? rest + divisor : rest;
}

export function formatG(value: number): string {
  if (!Number.isFinite(value)) return Number.isNaN(value) ? "nan" : value > 0 ? "inf" : "-inf";
  if (value === 0) return Object.is(value, -0) ? "-0" : "0";
  let exponent = Math.floor(Math.log10(Math.abs(value)));
  if (exponent >= -4 && exponent < 6) {
    const rounded = round(value, 5 - exponent);
    if (Math.abs(rounded) < 10 ** (exponent + 1)) return String(rounded);
    exponent += 1;
    if (exponent < 6) return String(round(value, 5 - exponent));
  }
  const [mantissa, power] = value.toExponential(5).split("e") as [string, string];
  const digits = mantissa.replace(/\.?0+$/, "");
  return `${digits}e${power.startsWith("-") ? "-" : "+"}${power.replace(/^[+-]/, "").padStart(2, "0")}`;
}

function floatRepr(value: number): string {
  if (Number.isNaN(value)) return "nan";
  if (!Number.isFinite(value)) return value > 0 ? "inf" : "-inf";
  if (value === 0 || Math.abs(value) >= 1e-4) return String(value);
  const [mantissa, exponent] = value.toExponential().split("e") as [string, string];
  const sign = exponent.startsWith("-") ? "-" : "+";
  return `${mantissa}e${sign}${exponent.replace(/^[+-]/, "").padStart(2, "0")}`;
}

function numberRepr(value: number): string {
  return Number.isInteger(value) ? BigInt(value).toString() : floatRepr(value);
}

function escape(char: string, quote: string): string {
  if (char === quote || char === "\\") return `\\${char}`;
  if (char === "\t") return "\\t";
  if (char === "\n") return "\\n";
  if (char === "\r") return "\\r";
  const code = char.codePointAt(0)!;
  if (code === 0x20 || !NOT_PRINTABLE.test(char)) return char;
  if (code <= 0xff) return `\\x${code.toString(16).padStart(2, "0")}`;
  if (code <= 0xffff) return `\\u${code.toString(16).padStart(4, "0")}`;
  return `\\U${code.toString(16).padStart(8, "0")}`;
}

export function repr(value: Json): string {
  if (typeof value === "string") {
    const quote = value.includes("'") && !value.includes('"') ? '"' : "'";
    return quote + [...value].map(char => escape(char, quote)).join("") + quote;
  }
  if (value === null) return "None";
  if (typeof value === "boolean") return value ? "True" : "False";
  if (typeof value === "number") return numberRepr(value);
  if (Array.isArray(value)) return `[${value.map(repr).join(", ")}]`;
  return `{${Object.entries(value).map(([key, item]) => `${repr(key)}: ${repr(item)}`).join(", ")}}`;
}

export function str(value: Json): string {
  return typeof value === "string" ? value : repr(value);
}
