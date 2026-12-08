import { getSystemErrorMessage } from "node:util";
import type { Json } from "./schema.ts";

export class ValueError extends Error {
  override name = "ValueError";
}

export class PythonTypeError extends Error {
  override name = "TypeError";
}

export class OverflowError extends Error {
  override name = "OverflowError";
}

export class ZeroDivisionError extends Error {
  override name = "ZeroDivisionError";
}

export class KeyError extends Error {
  override name = "KeyError";
}

export class OSError extends Error {
  override name = "OSError";
}

const ERRNO: Readonly<Record<string, readonly [string, string]>> = {
  ENOENT: ["FileNotFoundError", "No such file or directory"],
  EACCES: ["PermissionError", "Permission denied"],
  EPERM: ["PermissionError", "Operation not permitted"],
  EISDIR: ["IsADirectoryError", "Is a directory"],
  ENOTDIR: ["NotADirectoryError", "Not a directory"],
  ENAMETOOLONG: ["OSError", "File name too long"],
};

export function strerror(error: NodeJS.ErrnoException): string | undefined {
  return error.code !== undefined && Object.hasOwn(ERRNO, error.code) ? ERRNO[error.code]![1] : undefined;
}

export function osError(error: unknown, path: string): unknown {
  const { code, errno } = (error ?? {}) as { code?: string; errno?: number };
  if (code === undefined) return error;
  const [name, text] = Object.hasOwn(ERRNO, code) ? ERRNO[code]! : ["OSError", errno === undefined ? code : getSystemErrorMessage(errno)];
  const translated = new OSError(`${errno === undefined ? "" : `[Errno ${Math.abs(errno)}] `}${text}: ${repr(path)}`);
  translated.name = name;
  return translated;
}

export class UnicodeEncodeError extends ValueError {
  override name = "UnicodeEncodeError";
}

export class UnicodeDecodeError extends ValueError {
  override name = "UnicodeDecodeError";
}

function continuation(byte: number | undefined): boolean {
  return byte !== undefined && byte >= 0x80 && byte <= 0xbf;
}

type Utf8Step = Readonly<{ size: number; error: string | null }>;

function utf8Step(bytes: Uint8Array, at: number): Utf8Step {
  const lead = bytes[at]!;
  if (lead < 0x80) return { size: 1, error: null };
  if (lead < 0xc2 || lead > 0xf4) return { size: 1, error: "invalid start byte" };
  const left = bytes.length - at;
  const size = lead < 0xe0 ? 2 : lead < 0xf0 ? 3 : 4;
  const low = lead === 0xe0 ? 0xa0 : lead === 0xf0 ? 0x90 : 0x80;
  const high = lead === 0xed ? 0x9f : lead === 0xf4 ? 0x8f : 0xbf;
  for (let offset = 1; offset < size; offset += 1) {
    if (offset >= left) return { size: left, error: "unexpected end of data" };
    const byte = bytes[at + offset]!;
    const valid = offset === 1 ? byte >= low && byte <= high : continuation(byte);
    if (!valid) return { size: offset, error: "invalid continuation byte" };
  }
  return { size, error: null };
}

export function decodeUtf8(bytes: Uint8Array): string {
  for (let at = 0; at < bytes.length; ) {
    const { size, error } = utf8Step(bytes, at);
    if (error !== null) {
      const where = size === 1 ? `byte 0x${bytes[at]!.toString(16).padStart(2, "0")} in position ${at}` : `bytes in position ${at}-${at + size - 1}`;
      throw new UnicodeDecodeError(`'utf-8' codec can't decode ${where}: ${error}`);
    }
    at += size;
  }
  return new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
}

export class IndexError extends Error {
  override name = "IndexError";
}

export function len(value: Json): number {
  if (typeof value === "string") return [...value].length;
  if (Array.isArray(value)) return value.length;
  if (typeof value === "object" && value !== null) return Object.keys(value).length;
  throw new PythonTypeError(`object of type '${typeName(value)}' has no len()`);
}

export function item(value: Json, index: number): Json {
  if (typeof value === "string") return [...value][index]!;
  if (Array.isArray(value)) return value[index]!;
  throw new KeyError(String(index));
}

export function at<T>(items: readonly T[], index: number): T {
  const found = items[index < 0 ? items.length + index : index];
  if (index < -items.length || found === undefined) throw new IndexError("list index out of range");
  return found;
}

export const SPACE ="\\t-\\r\\x1c-\\x20\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";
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

export function typeName(value: Json): string {
  if (value === null) return "NoneType";
  if (typeof value === "boolean") return "bool";
  if (typeof value === "number") return Number.isInteger(value) ? "int" : "float";
  if (typeof value === "string") return "str";
  return Array.isArray(value) ? "list" : "dict";
}

function asciiNumber(value: string): string {
  return [...value]
    .map(char => (char.codePointAt(0)! < 0x80 ? char : DIGIT.test(char) ? String(digitValue(char)) : IS_SPACE.test(char) ? " " : char))
    .join("")
    .replace(/^[ \t-\r]+|[ \t-\r]+$/g, "");
}

export function toFloat(value: Json): number {
  if (typeof value === "number") return value;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (typeof value !== "string") throw new PythonTypeError(`float() argument must be a string or a real number, not '${typeName(value)}'`);
  const ascii = asciiNumber(value);
  const special = SPECIAL.exec(ascii);
  if (special) return special[2]!.toLowerCase() === "nan" ? NaN : special[1] === "-" ? -Infinity : Infinity;
  if (!DECIMAL.test(ascii)) throw new ValueError(`could not convert string to float: ${repr(value)}`);
  return Number(ascii.replaceAll("_", ""));
}

export function toInt(value: Json): bigint {
  if (typeof value === "number") {
    if (Number.isNaN(value)) throw new ValueError("cannot convert float NaN to integer");
    if (!Number.isFinite(value)) throw new OverflowError("cannot convert float infinity to integer");
    return BigInt(Math.trunc(value));
  }
  if (typeof value === "boolean") return value ? 1n : 0n;
  if (typeof value !== "string") throw new PythonTypeError(`int() argument must be a string, a bytes-like object or a real number, not '${typeName(value)}'`);
  const ascii = asciiNumber(value);
  if (!/^[+-]?\d(?:_?\d)*$/.test(ascii)) throw new ValueError(`invalid literal for int() with base 10: ${repr(value)}`);
  return BigInt(ascii.replaceAll("_", ""));
}

export function scaled(value: Json, factor: number): number {
  if (typeof value === "number") return roundInt(value * factor);
  if (typeof value === "boolean") return value ? factor : 0;
  if (typeof value === "string" || Array.isArray(value)) throw new PythonTypeError(`type ${typeName(value)} doesn't define __round__ method`);
  throw new PythonTypeError(`unsupported operand type(s) for *: '${typeName(value)}' and 'int'`);
}

export function lookup<T>(table: Readonly<Record<string, T>>, key: Json): T | undefined {
  if (typeof key === "object" && key !== null) throw new PythonTypeError(`unhashable type: '${typeName(key)}'`);
  return typeof key === "string" && Object.hasOwn(table, key) ? table[key] : undefined;
}

export function iterate(value: Json): Json[] {
  if (Array.isArray(value)) return [...value];
  if (typeof value === "string") return [...value];
  if (typeof value === "object" && value !== null) return Object.keys(value);
  throw new PythonTypeError(`'${typeName(value)}' object is not iterable`);
}

export function splitWhitespace(text: string): string[] {
  return text.split(new RegExp(`[${SPACE}]+`)).filter(part => part);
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

function exactDigits(value: number): readonly [digits: string, exponent: number] {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, Math.abs(value));
  const bits = view.getBigUint64(0);
  const biased = Number(bits >> 52n);
  const fraction = bits & 0xfffffffffffffn;
  const mantissa = biased ? fraction | 0x10000000000000n : fraction;
  const power = Math.max(biased, 1) - 1075;
  return power >= 0 ? [(mantissa << BigInt(power)).toString(), 0] : [(mantissa * 5n ** BigInt(-power)).toString(), power];
}

export function formatGeneral(value: number, precision: number): string {
  if (!Number.isFinite(value)) return Number.isNaN(value) ? "nan" : value > 0 ? "inf" : "-inf";
  const sign = value < 0 || Object.is(value, -0) ? "-" : "";
  if (value === 0) return `${sign}0`;
  let [digits, exponent] = exactDigits(value);
  if (digits.length > precision) {
    const rest = digits.slice(precision);
    let head = BigInt(digits.slice(0, precision));
    if (rest[0]! > "5" || (rest[0] === "5" && (/[1-9]/.test(rest.slice(1)) || head % 2n === 1n))) head += 1n;
    exponent += digits.length - precision;
    digits = head.toString();
  }
  const trimmed = digits.replace(/0+$/, "");
  exponent += digits.length - trimmed.length;
  const leading = trimmed.length - 1 + exponent;
  if (leading < -4 || leading >= precision) {
    const mantissa = trimmed.length > 1 ? `${trimmed[0]}.${trimmed.slice(1)}` : trimmed;
    return `${sign}${mantissa}e${leading < 0 ? "-" : "+"}${String(Math.abs(leading)).padStart(2, "0")}`;
  }
  if (exponent >= 0) return sign + trimmed + "0".repeat(exponent);
  const whole = trimmed.length + exponent;
  return sign + (whole > 0 ? `${trimmed.slice(0, whole)}.${trimmed.slice(whole)}` : `0.${"0".repeat(-whole)}${trimmed}`);
}

export function formatG(value: number): string {
  return formatGeneral(value, 6);
}

function floatRepr(value: number): string {
  if (Number.isNaN(value)) return "nan";
  if (!Number.isFinite(value)) return value > 0 ? "inf" : "-inf";
  if (value === 0 || Math.abs(value) >= 1e-4) return String(value);
  const [mantissa, exponent] = value.toExponential().split("e") as [string, string];
  const sign = exponent.startsWith("-") ? "-" : "+";
  return `${mantissa}e${sign}${exponent.replace(/^[+-]/, "").padStart(2, "0")}`;
}

export function floatStr(value: number): string {
  if (Number.isNaN(value)) return "nan";
  if (!Number.isFinite(value)) return value > 0 ? "inf" : "-inf";
  const magnitude = Math.abs(value);
  if (magnitude !== 0 && (magnitude < 1e-4 || magnitude >= 1e16)) {
    const [mantissa, exponent] = value.toExponential().split("e") as [string, string];
    return `${mantissa}e${exponent.startsWith("-") ? "-" : "+"}${exponent.replace(/^[+-]/, "").padStart(2, "0")}`;
  }
  const text = Object.is(value, -0) ? "-0" : String(value);
  return Number.isInteger(value) ? `${text}.0` : text;
}

export function fixed(value: number, digits: number): string {
  if (Number.isNaN(value)) return "nan";
  if (!Number.isFinite(value)) return value > 0 ? "inf" : "-inf";
  const rounded = round(value, digits);
  if (rounded === 0 && (value < 0 || Object.is(value, -0))) return `-${(0).toFixed(digits)}`;
  if (Math.abs(rounded) < 1e21) return rounded.toFixed(digits);
  return `${BigInt(rounded)}.${"0".repeat(digits)}`;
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
