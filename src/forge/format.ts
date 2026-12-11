import type { Json, Raw } from "./deck.ts";

const LISTS = new Set(["blocks", "notes"]);
const OPEN_DEPTH = 3;

const pad = (depth: number) => "  ".repeat(depth);
const key = (k: string) => JSON.stringify(k);
const isRaw = (v: Json): v is Raw => typeof v === "object" && v !== null && !Array.isArray(v);

function inline(v: Json): string {
  if (Array.isArray(v)) return `[${v.map(inline).join(", ")}]`;
  if (isRaw(v)) return `{${Object.entries(v).map(([k, x]) => `${key(k)}: ${inline(x)}`).join(", ")}}`;
  return JSON.stringify(v);
}

function lines(items: string[], depth: number, ends: "[]" | "{}"): string {
  const [open, close] = [ends[0]!, ends[1]!];
  if (!items.length) return ends;
  return `${open}\n${items.map(i => pad(depth + 1) + i).join(",\n")}\n${pad(depth)}${close}`;
}

function block(b: Json, depth: number): string {
  if (!isRaw(b) || !Array.isArray(b.group)) return inline(b);
  return `{${Object.entries(b).map(([k, x]) => `${key(k)}: ${k === "group" ? list(x as Json[], depth) : inline(x)}`).join(", ")}}`;
}

function list(items: Json[], depth: number): string {
  return lines(items.map(b => block(b, depth + 1)), depth, "[]");
}

function node(v: Json, depth: number, name: string, parent: string): string {
  if (Array.isArray(v) && (LISTS.has(name) || parent === "master")) return list(v, depth);
  if (isRaw(v) && depth < OPEN_DEPTH) return lines(Object.entries(v).map(([k, x]) => `${key(k)}: ${node(x, depth + 1, k, name)}`), depth, "{}");
  return inline(v);
}

export function formatForge(raw: Raw): string {
  return node(raw, 0, "", "") + "\n";
}
