import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { readFileSync, writeFileSync } from "node:fs";
import type { Json, Raw } from "./deck.ts";

const OPEN = "";
const CLOSE = "";
const PART = /^ppt\/(?:slides\/slide|slideLayouts\/slideLayout|slideMasters\/slideMaster)\d+\.xml$/;
const MARKED = new RegExp(
  `<a:rPr\\b([^>]*?)(/?)>((?:(?!<a:rPr\\b)[\\s\\S])*?<a:t>)${OPEN}(-?\\d+(?:\\.\\d+)?)${CLOSE}`,
  "g",
);

const isRaw = (v: Json | undefined): v is Raw =>
  typeof v === "object" && v !== null && !Array.isArray(v);

export function baselineOf(run: Json | undefined): number {
  return isRaw(run) && typeof run.baseline === "number" && Number.isFinite(run.baseline)
    ? run.baseline
    : 0;
}

function marked(run: Json): Json {
  const shift = baselineOf(run);
  if (!isRaw(run) || typeof run.text !== "string") return run;
  const { baseline: _, ...rest } = run;
  return shift
    ? { ...rest, text: run.text.replace(/(^|[\v\n])/g, `$1${OPEN}${shift}${CLOSE}`) }
    : rest;
}

export function markBaselines(node: Json): Json {
  if (Array.isArray(node)) return node.map(markBaselines);
  if (!isRaw(node)) return node;
  const out = Object.fromEntries(Object.entries(node).map(([k, v]) => [k, markBaselines(v)]));
  return Array.isArray(node.runs) ? { ...out, runs: node.runs.map(marked) } : out;
}

export function applyBaselines(path: string): void {
  const files = unzipSync(readFileSync(path));
  const marked = Object.keys(files).filter(
    name => PART.test(name) && strFromU8(files[name]!).includes(OPEN),
  );
  if (!marked.length) return;
  for (const name of marked) {
    const xml = strFromU8(files[name]!).replace(
      MARKED,
      (_, attrs: string, closed: string, between: string, shift: string) =>
        `<a:rPr${attrs} baseline="${Math.round(Number(shift) * 1000)}"${closed}>${between}`,
    );
    files[name] = strToU8(xml.replaceAll(new RegExp(`${OPEN}-?\\d+(?:\\.\\d+)?${CLOSE}`, "g"), ""));
  }
  writeFileSync(path, zipSync(files));
}
