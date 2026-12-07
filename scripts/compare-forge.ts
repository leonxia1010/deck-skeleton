import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { parseArgs } from "node:util";
import { cleanUp, spawn, tempDir, upgrade } from "../tests/harness.ts";
import { type Case, boundaryCases } from "./forge-cases.ts";
import { snapshot } from "./forge-snapshot.ts";
import { copyDeck, REAL_KEYS, realDecks, SAMPLES } from "./decks.ts";

type Input = Case & { paths: string[] };
type Tally = { cases: number; rejected: number; diffs: number; blocks: number };

const BRIDGE = join(import.meta.dir, "forge_bridge.py");

function forgeDir(given: string | undefined, samples: string): string {
  const fromSamples = existsSync(samples) ? (JSON.parse(readFileSync(samples, "utf8")) as Record<string, unknown>).pptx_forge : undefined;
  const dir = given ?? process.env.PPTX_FORGE ?? (typeof fromSamples === "string" ? fromSamples : undefined);
  if (!dir) throw new Error("不知道 pptx-forge 在哪：用 --forge 指它的目录，或设环境变量 PPTX_FORGE，或在 tests/samples.local.json 里写 pptx_forge");
  return dir.replace(/^~(?=\/)/, homedir());
}

function written(cases: Case[], work: string): Input[] {
  const dir = join(work, "cases");
  mkdirSync(dir);
  return cases.map((item, index) => {
    const paths = item.files.map((content, k) => {
      const path = join(dir, `${index}-${k}.forge`);
      writeFileSync(path, content);
      return path;
    });
    return { ...item, paths };
  });
}

function fixtures(forge: string): Input[] {
  const dir = join(forge, "tests", "fixtures");
  const names = readdirSync(dir).filter(name => name.endsWith(".forge")).sort();
  const one = names.map(name => ({ group: "pptx-forge 的样例", name, files: [], paths: [join(dir, name)] }));
  return [...one, { group: "pptx-forge 的样例", name: names.join(" + "), files: [], paths: names.map(name => join(dir, name)) }];
}

function realForges(work: string, forge: string, samples: string): Input[] {
  const decks = realDecks(samples);
  const found: Input[] = [];
  for (const key of REAL_KEYS) {
    const source = decks[key];
    if (!source) continue;
    const deck = join(work, key, basename(source));
    mkdirSync(join(work, key));
    copyDeck(source, deck);
    const upgraded = upgrade(deck, "python");
    if (upgraded.code !== 0) throw new Error(`${key} 升级失败：${upgraded.err || upgraded.out}`);
    for (const flags of [[], ["--presenter"]]) {
      const done = spawn(["python3", "-I", "skeleton/topptx.py", "--keep", "--forge", forge, ...flags], deck, { ...process.env, TMPDIR: work });
      const kept = /中间文件在 (.+)$/m.exec(done.out)?.[1];
      if (done.code !== 0 || !kept) throw new Error(`${key} 转 PPT${flags.join(" ")} 失败：${done.err || done.out}`);
      for (const name of readdirSync(kept).filter(n => n.endsWith(".forge")).sort()) {
        const path = join(work, `${key}${flags.join("")}-${name}`);
        copyFileSync(join(kept, name), path);
        const label = `${key}${flags.length ? " 讲者版" : ""} ${name}`;
        found.push({ group: "真稿子", name: label, files: [], paths: [path] });
        const zipped = `${path}.gz`;
        writeFileSync(zipped, Bun.gzipSync(readFileSync(path)));
        found.push({ group: "真稿子", name: `${label} gzip`, files: [], paths: [zipped] });
      }
    }
  }
  return found;
}

function python(forge: string, inputs: Input[]): unknown[] {
  const done = Bun.spawnSync(["uv", "run", "--quiet", "--project", forge, "python", "-I", BRIDGE], {
    stdin: Buffer.from(JSON.stringify(inputs.map(i => i.paths))),
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" },
    stdout: "pipe",
    stderr: "pipe",
  });
  if (done.exitCode !== 0) throw new Error(`Python 桥出错：${done.stderr.toString()}`);
  return JSON.parse(done.stdout.toString()) as unknown[];
}

function countBlocks(value: unknown): number {
  if (Array.isArray(value)) return value.reduce((sum: number, item) => sum + countBlocks(item), 0);
  if (value === null || typeof value !== "object") return 0;
  const entries = Object.entries(value);
  return (Object.hasOwn(value, "kind") && Object.hasOwn(value, "path") ? 1 : 0) + entries.reduce((sum, [key, item]) => sum + (key === "raw" || key === "block" ? 0 : countBlocks(item)), 0);
}

function firstDiff(a: unknown, b: unknown, tolerance: number, at = ""): string | null {
  if (typeof a === "number" && typeof b === "number") return Math.abs(a - b) <= tolerance ? null : `${at}: ${a} ≠ ${b}`;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b ? null : `${at}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`;
  if (Array.isArray(a) !== Array.isArray(b)) return `${at}: 一边是列表一边不是`;
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort();
  for (const key of keys) {
    const x = (a as Record<string, unknown>)[key];
    const y = (b as Record<string, unknown>)[key];
    if (x === undefined || y === undefined) return `${at}/${key}: 只有${x === undefined ? "新的" : "Python"}有`;
    const diff = firstDiff(x, y, tolerance, `${at}/${key}`);
    if (diff) return diff;
  }
  return null;
}

type Result = { ok: boolean; error?: string };

function compare(inputs: Input[], forge: string, values: { show: number; rejects: boolean; tolerance: number }): boolean {
  const theirs = python(forge, inputs) as Result[];
  const tallies = new Map<string, Tally>();
  const shown: string[] = [];
  const rejects: string[] = [];
  const known: string[] = [];
  inputs.forEach((input, index) => {
    const py = theirs[index]!;
    const ts = snapshot(input.paths) as unknown as Result;
    const bothRejected = !py.ok && !ts.ok;
    const diff = bothRejected ? null : firstDiff(py, ts, values.tolerance);
    if (input.differs) {
      known.push(`${diff ? "不同" : "竟然一样"}  ${input.name}：${input.differs}${diff ? `\n      ${diff.slice(0, 300)}` : ""}`);
      return;
    }
    const tally = tallies.get(input.group) ?? { cases: 0, rejected: 0, diffs: 0, blocks: 0 };
    tally.cases += 1;
    tally.blocks += countBlocks(py);
    if (bothRejected) {
      tally.rejected += 1;
      rejects.push(`${input.group} ${input.name}\n      Python：${py.error}\n      新的：  ${ts.error}`);
    }
    if (diff) {
      tally.diffs += 1;
      if (shown.length < values.show) shown.push(`${input.group} ${input.name}  ${diff.slice(0, 400)}`);
    }
    tallies.set(input.group, tally);
  });
  console.table([...tallies].map(([group, t]) => ({ 类别: group, 输入: t.cases, 块: t.blocks, 两边都拒绝: t.rejected, 差异: t.diffs })));
  shown.forEach(line => console.log(line));
  if (values.rejects) rejects.forEach(line => console.log(line));
  if (known.length) console.log(`已知不同 ${known.length} 个：\n  ${known.join("\n  ")}`);
  return [...tallies.values()].every(t => t.diffs === 0) && known.every(line => line.startsWith("不同"));
}

const { values } = parseArgs({
  options: {
    forge: { type: "string" },
    samples: { type: "string", default: SAMPLES },
    "no-real": { type: "boolean", default: false },
    show: { type: "string", default: "20" },
    rejects: { type: "boolean", default: false },
    tolerance: { type: "string", default: "0.001" },
  },
});

const forge = forgeDir(values.forge, values.samples);
const work = tempDir("forge-compare-");
try {
  const inputs = [
    ...fixtures(forge),
    ...(values["no-real"] ? [] : realForges(work, forge, values.samples)),
    ...written(boundaryCases(), work),
  ];
  const same = compare(inputs, forge, { show: Number(values.show), rejects: values.rejects, tolerance: Number(values.tolerance) });
  process.exitCode = same ? 0 : 1;
} finally {
  cleanUp();
}
