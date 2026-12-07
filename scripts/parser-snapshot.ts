import { join } from "node:path";
import { isUnit, marks, Section, sig, stamp, tree, type Element } from "../src/deck/html.ts";
import { at } from "../src/deck/text.ts";

export type Snapshot = { tree: unknown; marks: unknown; sections: unknown[] };
type SectionSnapshot = { at: { before: string; after: string }[]; around: [string, string][] };

const BRIDGE = join(import.meta.dir, "parser_bridge.py");
export const PYTHON = process.env.PYTHON ?? "python3";
const SECTION = /<section\b[\s\S]*?<\/section>/g;

function guarded<T>(fn: () => T): T | { error: true } {
  try {
    return fn();
  } catch {
    return { error: true };
  }
}

function node(n: Element): unknown {
  return [n.tag, n.attrs.map(([k, v]) => [k, v]), n.start, n.openEnd, n.closeStart, n.end, n.raw, n.children.map(c => (typeof c === "string" ? c : node(c)))];
}

function byCodePoint(a: string, b: string): number {
  const x = [...a];
  const y = [...b];
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const d = x[i]!.codePointAt(0)! - y[i]!.codePointAt(0)!;
    if (d) return d;
  }
  return x.length - y.length;
}

function marksOf(text: string) {
  const { found, unclosed } = marks(text);
  return { found: found.map(m => [m.start, m.end, m.tagEnd, m.value, m.tag]), unclosed };
}

function section(text: string, a: number, b: number) {
  const sec = new Section(text);
  const ranges = (deep: boolean) => [...(sec.top ? [sec.top] : []), ...sec.els].map(n => sec.textRanges(n, deep));
  return {
    span: [a, b],
    els: sec.els.map(n => n.start),
    units: [...sec.units].sort((x, y) => x - y),
    unit: sec.els.map(isUnit),
    sig: sec.els.map(n => {
      const [tag, attrs] = JSON.parse(sig(n)) as [string, [string, string][]];
      return [tag, attrs.sort(([k, v], [l, w]) => byCodePoint(k, l) || byCodePoint(v, w))];
    }),
    notes: sec.notes().map(n => n.start),
    at: sec.els.map((_, k) => at(sec, k)),
    around: sec.els.map(n => sec.around(n)),
    deep: ranges(true),
    shallow: ranges(false),
    stamp: stamp(text),
    marks: marksOf(text),
  };
}

export function snapshot(text: string): Snapshot {
  return {
    tree: guarded(() => node(tree(text))),
    marks: guarded(() => marksOf(text)),
    sections: [...text.matchAll(SECTION)].map(m => guarded(() => section(m[0], m.index, m.index + m[0].length))),
  };
}

export function python(texts: string[], ...args: string[]): string {
  const run = Bun.spawnSync([PYTHON, "-I", BRIDGE, ...args], { stdin: Buffer.from(JSON.stringify(texts)) });
  if (run.exitCode !== 0) throw new Error(run.stderr.toString());
  return run.stdout.toString();
}

export function pythonSnapshots(texts: string[]): Snapshot[] {
  return JSON.parse(python(texts));
}

export function countElements(snap: Snapshot): number {
  const count = (n: unknown): number => (Array.isArray(n) ? 1 + (n[7] as unknown[]).reduce<number>((s, c) => s + count(c), 0) : 0);
  return Array.isArray(snap.tree) ? count(snap.tree) - 1 : 0;
}

function sectionWithBrowserContext(py: unknown): unknown {
  if (!py || typeof py !== "object" || !("around" in py)) return py;
  const sec = py as SectionSnapshot;
  return { ...sec, at: sec.at.map((a, k) => ({ ...a, before: sec.around[k]![0].slice(-30), after: sec.around[k]![1].slice(0, 30) })) };
}

export function expectedFromPython(py: Snapshot): Snapshot {
  return { ...py, sections: py.sections.map(sectionWithBrowserContext) };
}

export function contextShifts(py: Snapshot): number {
  const expected = expectedFromPython(py);
  return py.sections.reduce<number>((sum, sec, i) => {
    if (!sec || typeof sec !== "object" || !("at" in sec)) return sum;
    const mine = (expected.sections[i] as SectionSnapshot).at;
    return sum + (sec as SectionSnapshot).at.filter((a, k) => a.before !== mine[k]!.before || a.after !== mine[k]!.after).length;
  }, 0);
}

export function firstDiff(a: unknown, b: unknown, path = ""): string | null {
  if (Object.is(a, b)) return null;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== "object") return `${path || "/"}: ${JSON.stringify(a)?.slice(0, 200)} ≠ ${JSON.stringify(b)?.slice(0, 200)}`;
  const keys = new Set([...Object.keys(a), ...Object.keys(b as object)]);
  for (const k of keys) {
    const d = firstDiff((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${path}/${k}`);
    if (d) return d;
  }
  return null;
}
