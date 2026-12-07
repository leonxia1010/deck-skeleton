import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { marks, tree } from "../src/deck/html.ts";
import { CASES } from "../tests/parser-cases.ts";
import { PYTHON, contextShifts, countElements, expectedFromPython, firstDiff, python, pythonSnapshots, snapshot } from "./parser-snapshot.ts";
import { PINNED_RANDOM, randomPages } from "./random-html.ts";


type Input = { group: string; name: string; text: string };

const root = join(import.meta.dir, "..");
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const read = (path: string) => utf8.decode(readFileSync(path));

function htmlUnder(dir: string, pattern = "**/*.html"): string[] {
  return existsSync(dir) ? [...new Bun.Glob(pattern).scanSync({ cwd: dir })].sort() : [];
}

function realDecks(samplesFile: string): Input[] {
  if (!existsSync(samplesFile)) return [];
  const samples = JSON.parse(read(samplesFile)) as Record<string, unknown>;
  return ["sample", "ref", "round1", "round1_ref"].flatMap(key => {
    const value = samples[key];
    if (typeof value !== "string") return [];
    const deck = value.replace(/^~(?=\/)/, homedir());
    const files = [...htmlUnder(join(deck, "pages"), "*.html").map(f => join("pages", f)), ...(existsSync(join(deck, "master.html")) ? ["master.html"] : [])];
    return files.map(f => ({ group: "真稿子", name: `${key}/${f}`, text: read(join(deck, f)) }));
  });
}

function inputs(samplesFile: string, randomCount: number): Input[] {
  const fromRepo = (group: string, dir: string) => htmlUnder(join(root, dir)).map(f => ({ group, name: join(dir, f), text: read(join(root, dir, f)) }));
  return [
    ...realDecks(samplesFile),
    ...fromRepo("tests/fixtures", "tests/fixtures"),
    ...fromRepo("skill/template", "skill/template"),
    ...Object.entries(CASES).map(([name, text]) => ({ group: "边界例子", name, text })),
    ...randomPages(randomCount, 1).map((text, k) => ({ group: "随机生成", name: `#${k}`, text })),
  ];
}

function compare(all: Input[]) {
  const theirs = pythonSnapshots(all.map(i => i.text));
  const groups = new Map<string, { files: number; elements: number; diffs: number; shifts: number }>();
  const shown: string[] = [];
  all.forEach((input, k) => {
    const py = theirs[k]!;
    const diff = firstDiff(snapshot(input.text), expectedFromPython(py));
    const g = groups.get(input.group) ?? { files: 0, elements: 0, diffs: 0, shifts: 0 };
    g.files += 1;
    g.elements += countElements(py);
    g.shifts += contextShifts(py);
    if (diff) {
      g.diffs += 1;
      if (shown.length < 10) shown.push(`${input.group} ${input.name}  ${diff}`);
    }
    groups.set(input.group, g);
  });
  console.table([...groups].map(([group, g]) => ({ 类别: group, 文件: g.files, 元素: g.elements, 差异: g.diffs, "前后文因表情符号少截": g.shifts })));
  shown.forEach(line => console.log(line));
  const entitiesSame = python([], "entities") === readFileSync(join(root, "src/deck/entities.json"), "utf8");
  console.log(entitiesSame ? "实体表和 Python 的一样" : "实体表和 Python 的不一样：python3 -I scripts/parser_bridge.py entities > src/deck/entities.json");
  return shown.length === 0 && entitiesSame;
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]!;
}

function bench(texts: string[], runs: number) {
  const payload = Buffer.from(JSON.stringify(texts));
  const once = (cmd: string[]) => Number(Bun.spawnSync(cmd, { stdin: payload }).stdout.toString().trim());
  const ts = Array.from({ length: runs }, () => once([process.execPath, import.meta.path, "--time"]));
  const py = Array.from({ length: runs }, () => once([PYTHON, "-I", join(import.meta.dir, "parser_bridge.py"), "time"]));
  const kb = texts.reduce((s, t) => s + t.length, 0) / 1024;
  console.log(`${texts.length} 个文件，${kb.toFixed(0)}K 字，每边 ${runs} 个进程，每个进程解析一遍（树和版本标记）`);
  console.log(`TS     每次 ${ts.map(x => x.toFixed(1)).join(" ")} 毫秒，中间值 ${median(ts).toFixed(1)}`);
  console.log(`Python 每次 ${py.map(x => x.toFixed(1)).join(" ")} 毫秒，中间值 ${median(py).toFixed(1)}`);
}

function timeOnce() {
  const texts = JSON.parse(readFileSync(0, "utf8")) as string[];
  const t0 = performance.now();
  for (const t of texts) {
    tree(t);
    marks(t);
  }
  console.log(performance.now() - t0);
}

const { values } = parseArgs({
  options: {
    samples: { type: "string", default: join(root, "tests", "samples.local.json") },
    random: { type: "string", default: "500" },
    pin: { type: "boolean", default: false },
    bench: { type: "boolean", default: false },
    time: { type: "boolean", default: false },
  },
});

console.error(`对照的 Python：${Bun.spawnSync([PYTHON, "--version"]).stdout.toString().trim()}`);
if (values.time) {
  timeOnce();
} else if (values.pin) {
  const texts = [...Object.values(CASES), ...randomPages(PINNED_RANDOM.count, PINNED_RANDOM.seed)];
  writeFileSync(join(root, "tests", "parser-expected.json"), JSON.stringify(pythonSnapshots(texts)));
} else if (values.bench) {
  bench(realDecks(values.samples).map(i => i.text), 5);
} else if (!compare(inputs(values.samples, Number(values.random)))) {
  process.exit(1);
}
