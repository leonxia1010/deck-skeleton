import { cpSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { DEFAULT_TEMPLATE } from "../src/pptx/presentation.ts";
import { renderFiles } from "../src/pptx/renderer.ts";
import { blockType, isObject, type Json } from "../src/pptx/schema.ts";
import { cleanUp, spawn, tempDir } from "../tests/harness.ts";
import { forgeDir, keptForges, SAMPLES, stopResidents } from "./decks.ts";
import { blockCases, deriveTemplates, edgeCases, PREP, type RenderCase } from "./render-cases.ts";

type Outcome = { ok: true; slides: number; warnings: readonly string[] } | { ok: false; error: string };
type Job = { render?: { inputs: string[]; output: string }[]; compare?: [string, string][] };
type Answer = { render: Outcome[]; compare: { diff: string | null }[] };
type Tally = { cases: number; rejected: number; diffs: number; invalid: number; inherited: number };

const BRIDGE = join(import.meta.dir, "render_bridge.py");

function bridge(forge: string, job: Job): Answer {
  const done = Bun.spawnSync(["uv", "run", "--quiet", "--project", forge, "python", "-I", BRIDGE], {
    stdin: Buffer.from(JSON.stringify(job)),
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" },
    stdout: "pipe",
    stderr: "pipe",
  });
  if (done.exitCode !== 0) throw new Error(`Python 桥出错：${done.stderr.toString()}`);
  return JSON.parse(done.stdout.toString()) as Answer;
}

const LATER = new Set(["chart"]);

function later(value: Json): boolean {
  if (!isObject(value)) return false;
  const kind = blockType(value);
  return (kind !== null && LATER.has(kind)) || (kind === "$for" && later(value.block ?? null));
}

function withoutLater(value: Json): Json {
  if (Array.isArray(value)) return value.filter(item => !later(item)).map(withoutLater);
  if (isObject(value)) return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, withoutLater(item)]));
  return value;
}

function withoutLaterBlocks(text: string): string {
  return JSON.stringify(withoutLater(JSON.parse(text) as Json));
}

function withoutTemplate(text: string): string {
  const { template: _, ...rest } = JSON.parse(text) as Record<string, unknown>;
  return JSON.stringify(rest);
}

function fixtures(forge: string): RenderCase[] {
  const dir = join(forge, "tests", "fixtures");
  const names = ["simple.forge", "chart.forge", "macros.forge"].filter(name => existsSync(join(dir, name)));
  const files = Object.fromEntries(names.map(name => [name, withoutLaterBlocks(readFileSync(join(dir, name), "utf8"))]));
  return [
    ...names.map(name => ({ group: "pptx-forge 的样例", name, files: { [name]: files[name]! }, inputs: [name] })),
    { group: "pptx-forge 的样例", name: names.join(" + "), files, inputs: names },
  ];
}

function realCases(work: string, forge: string, samples: string): { cases: RenderCase[]; template?: string } {
  const cases: RenderCase[] = [];
  let template: string | undefined;
  mkdirSync(join(work, "real"));
  for (const { key, presenter, name, path } of keptForges(join(work, "real"), forge, samples)) {
    const label = `${key === "sample" ? "报价稿" : "研讨稿"}${presenter ? " 讲者版" : ""} ${name}`;
    const text = withoutLaterBlocks(readFileSync(path, "utf8"));
    const given = (JSON.parse(text) as { template?: unknown }).template;
    if (typeof given === "string") template ??= given;
    cases.push({ group: typeof given === "string" ? "真稿子 自己的底版" : "真稿子 没写底版", name: label, files: { "in.forge": text }, inputs: ["in.forge"] });
    if (typeof given === "string") cases.push({ group: "真稿子 空白模板", name: label, files: { "in.forge": withoutTemplate(text) }, inputs: ["in.forge"] });
  }
  return { cases, template };
}

function prepareTemplates(work: string, forge: string, real?: string) {
  const dir = join(work, "templates");
  mkdirSync(dir);
  const render = Object.entries(PREP).map(([name, text]) => {
    writeFileSync(join(dir, `${name}.forge`), text);
    return { inputs: [join(dir, `${name}.forge`)], output: join(dir, `${name}.pptx`) };
  });
  const answer = bridge(forge, { render });
  answer.render.forEach((outcome, index) => {
    if (!outcome.ok) throw new Error(`做测试底版失败：${outcome.error}`);
    if (!existsSync(render[index]!.output)) throw new Error("做测试底版失败：没出文件");
  });
  return deriveTemplates({ slides: join(dir, "slides.pptx"), plain: join(dir, "plain.pptx") }, dir, DEFAULT_TEMPLATE, real);
}

function place(work: string, index: number, item: RenderCase): { py: string; ts: string } {
  const base = join(work, "cases", String(index));
  for (const [name, content] of Object.entries(item.files)) {
    mkdirSync(join(base, name, ".."), { recursive: true });
    writeFileSync(join(base, name), content);
  }
  const py = `${base}-py`;
  const ts = `${base}-ts`;
  cpSync(base, py, { recursive: true });
  cpSync(base, ts, { recursive: true });
  return { py, ts };
}

function renderTs(dir: string, item: RenderCase): Outcome {
  try {
    const result = renderFiles(item.inputs.map(name => join(dir, name)), join(dir, "out.pptx"));
    return { ok: true, slides: result.slideCount, warnings: result.warnings };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? `${error.name}: ${error.message}` : String(error) };
  }
}

function normalized(warnings: readonly string[], dir: string): string[] {
  const real = realpathSync(dir);
  return warnings.map(line => line.replaceAll(real, "<case>").replaceAll(dir, "<case>").replace(/<_io\.BytesIO object at 0x[0-9a-f]+>/g, "<_io.BytesIO object>"));
}

function sameMerged(py: string, ts: string): boolean {
  const read = (dir: string) => (existsSync(join(dir, "merged.forge")) ? JSON.parse(readFileSync(join(dir, "merged.forge"), "utf8")) : null);
  return Bun.deepEquals(read(py), read(ts));
}

function validate(path: string): string | null {
  const done = spawn(["officecli", "validate", path], join(path, ".."));
  return done.code === 0 && /Validation passed/.test(done.out) ? null : (done.out + done.err).trim().slice(0, 300);
}

const { values } = parseArgs({
  options: {
    forge: { type: "string" },
    samples: { type: "string", default: SAMPLES },
    "no-real": { type: "boolean", default: false },
    show: { type: "string", default: "20" },
    rejects: { type: "boolean", default: false },
    validate: { type: "boolean", default: false },
    only: { type: "string" },
  },
});

const forge = forgeDir(values.forge, values.samples);
const work = tempDir("render-compare-");
try {
  const real = values["no-real"] ? { cases: [] } : realCases(work, forge, values.samples);
  const templates = prepareTemplates(work, forge, real.template);
  const cases = [...fixtures(forge), ...real.cases, ...edgeCases(templates), ...blockCases()].filter(item => !values.only || item.group === values.only);
  const dirs = cases.map((item, index) => place(work, index, item));
  const ours = cases.map((item, index) => renderTs(dirs[index]!.ts, item));
  const theirs = bridge(forge, { render: cases.map((item, index) => ({ inputs: item.inputs.map(name => join(dirs[index]!.py, name)), output: join(dirs[index]!.py, "out.pptx") })) }).render;
  const both = cases.flatMap((_, index) => (ours[index]!.ok && theirs[index]!.ok ? [index] : []));
  const xml = bridge(forge, { compare: both.map(index => [join(dirs[index]!.py, "out.pptx"), join(dirs[index]!.ts, "out.pptx")]) }).compare;
  const diffs = new Map(both.map((index, k) => [index, xml[k]!.diff]));

  const tallies = new Map<string, Tally>();
  const shown: string[] = [];
  const rejects: string[] = [];
  const known: string[] = [];
  cases.forEach((item, index) => {
    if (item.differs) {
      const checked = ours[index]!.ok ? validate(join(dirs[index]!.ts, "out.pptx")) : ours[index]!.error;
      const invalid = checked !== null && theirs[index]!.ok && validate(join(dirs[index]!.py, "out.pptx")) === checked ? null : checked;
      const same = theirs[index]!.ok && ours[index]!.ok && !diffs.get(index);
      known.push(`${same ? "竟然一样" : "不同"}  ${item.group} ${item.name}：${item.differs}${invalid ? `\n      新的出的文件有问题：${invalid}` : ""}`);
      return;
    }
    const tally = tallies.get(item.group) ?? { cases: 0, rejected: 0, diffs: 0, invalid: 0, inherited: 0 };
    tallies.set(item.group, tally);
    tally.cases += 1;
    const py = theirs[index]!;
    const ts = ours[index]!;
    const problems: string[] = [];
    if (!py.ok && !ts.ok) {
      tally.rejected += 1;
      rejects.push(`${item.group} ${item.name}\n      Python：${py.error}\n      新的：  ${ts.error}`);
      return;
    }
    if (!py.ok || !ts.ok) problems.push(`只有一边出错：Python ${py.ok ? "成功" : py.error}；新的 ${ts.ok ? "成功" : ts.error}`);
    else {
      if (py.slides !== ts.slides) problems.push(`页数 ${py.slides} ≠ ${ts.slides}`);
      if (!Bun.deepEquals(normalized(py.warnings, dirs[index]!.py), normalized(ts.warnings, dirs[index]!.ts))) problems.push(`警告不同\n      Python：${JSON.stringify(py.warnings).slice(0, 400)}\n      新的：  ${JSON.stringify(ts.warnings).slice(0, 400)}`);
      const diff = diffs.get(index);
      if (diff) problems.push(diff);
      if (item.inputs.length > 1 && !sameMerged(dirs[index]!.py, dirs[index]!.ts)) problems.push("merged.forge 内容不同");
      if (values.validate) {
        const invalid = validate(join(dirs[index]!.ts, "out.pptx"));
        const inherited = invalid !== null && validate(join(dirs[index]!.py, "out.pptx")) === invalid;
        if (inherited) tally.inherited += 1;
        else if (invalid) {
          tally.invalid += 1;
          problems.push(`officecli validate 没过：${invalid}`);
        }
      }
    }
    if (problems.length) {
      tally.diffs += 1;
      if (shown.length < Number(values.show)) shown.push(`${item.group} ${item.name}\n    ${problems.join("\n    ")}`);
    }
  });
  console.table([...tallies].map(([group, t]) => ({ 类别: group, 输入: t.cases, 两边都拒绝: t.rejected, 差异: t.diffs, ...(values.validate ? { 校验没过: t.invalid, "Python 一样没过": t.inherited } : {}) })));
  shown.forEach(line => console.log(line));
  if (values.rejects) rejects.forEach(line => console.log(line));
  if (known.length) console.log(`已知不同 ${known.length} 个：\n  ${known.join("\n  ")}`);
  process.exitCode = [...tallies.values()].every(t => t.diffs === 0) && known.every(line => line.startsWith("不同") && !line.includes("\n")) ? 0 : 1;
} finally {
  stopResidents(work);
  cleanUp();
}
