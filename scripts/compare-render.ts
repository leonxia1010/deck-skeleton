import { strFromU8, strToU8, unzipSync } from "fflate";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { DEFAULT_TEMPLATE } from "../src/pptx/presentation.ts";
import { cleanUp, REPO, spawn, tempDir } from "../tests/harness.ts";
import { keptForges, SAMPLES, sourceAt, stopResidents } from "./decks.ts";
import { boundaryCases } from "./forge-cases.ts";
import { blockCases, deriveTemplates, edgeCases, PREP, type RenderCase } from "./render-cases.ts";

type Outcome =
  | { ok: true; slides: number; warnings: readonly string[] }
  | { ok: false; error: string };
type Render = (
  inputs: readonly string[],
  output: string,
) => { slideCount: number; warnings: readonly string[] };
type Tally = { cases: number; rejected: number; diffs: number; invalid: number; inherited: number };

const FIXTURES = join(REPO, "tests", "fixtures", "forge");
const TIMES = /<dcterms:(created|modified)[^>]*>[^<]*<\/dcterms:\1>/g;
const FIELD_ID = /(<a:fld id=")\{[0-9A-F-]+\}"/g;

async function programAt(ref: string, under: string): Promise<Render> {
  const { renderFiles } = (await import(
    join(sourceAt(ref, under), "src", "pptx", "renderer.ts")
  )) as { renderFiles: Render };
  return renderFiles;
}

function withoutTemplate(text: string): string {
  const { template: _, ...rest } = JSON.parse(text) as Record<string, unknown>;
  return JSON.stringify(rest);
}

function fixtures(): RenderCase[] {
  const names = readdirSync(FIXTURES)
    .filter(name => name.endsWith(".forge"))
    .sort();
  const files = Object.fromEntries(
    names.map(name => [name, readFileSync(join(FIXTURES, name), "utf8")]),
  );
  return [
    ...names.map(name => ({
      group: "示例 .forge",
      name,
      files: { [name]: files[name]! },
      inputs: [name],
    })),
    { group: "示例 .forge", name: names.join(" + "), files, inputs: names },
  ];
}

function realCases(work: string, samples: string): { cases: RenderCase[]; template?: string } {
  const cases: RenderCase[] = [];
  let template: string | undefined;
  mkdirSync(join(work, "real"));
  for (const { key, presenter, name, path } of keptForges(join(work, "real"), samples)) {
    const label = `${key === "sample" ? "报价稿" : "研讨稿"}${presenter ? " 讲者版" : ""} ${name}`;
    const text = readFileSync(path, "utf8");
    const given = (JSON.parse(text) as { template?: unknown }).template;
    if (typeof given === "string") template ??= given;
    cases.push({
      group: typeof given === "string" ? "真稿子 自己的底版" : "真稿子 没写底版",
      name: label,
      files: { "in.forge": text },
      inputs: ["in.forge"],
    });
    if (typeof given === "string")
      cases.push({
        group: "真稿子 空白模板",
        name: label,
        files: { "in.forge": withoutTemplate(text) },
        inputs: ["in.forge"],
      });
  }
  return { cases, template };
}

function readingCases(): RenderCase[] {
  return boundaryCases().map(({ group, name, files }) => {
    const named = files.map((content, k) => [`${k}.forge`, content] as const);
    return {
      group: `读 .forge ${group}`,
      name,
      files: Object.fromEntries(named),
      inputs: named.map(([path]) => path),
    };
  });
}

function prepareTemplates(work: string, render: Render, real?: string) {
  const dir = join(work, "templates");
  mkdirSync(dir);
  for (const [name, text] of Object.entries(PREP)) {
    writeFileSync(join(dir, `${name}.forge`), text);
    render([join(dir, `${name}.forge`)], join(dir, `${name}.pptx`));
  }
  return deriveTemplates(
    { slides: join(dir, "slides.pptx"), plain: join(dir, "plain.pptx") },
    dir,
    DEFAULT_TEMPLATE,
    real,
  );
}

function place(work: string, index: number, item: RenderCase): { a: string; b: string } {
  const base = join(work, "cases", String(index));
  mkdirSync(base, { recursive: true });
  for (const [name, content] of Object.entries(item.files)) {
    mkdirSync(join(base, name, ".."), { recursive: true });
    writeFileSync(join(base, name), content);
  }
  const [a, b] = [`${base}-a`, `${base}-b`];
  cpSync(base, a, { recursive: true });
  cpSync(base, b, { recursive: true });
  return { a, b };
}

function run(render: Render, dir: string, item: RenderCase): Outcome {
  const clean = (text: string) =>
    text.replaceAll(realpathSync(dir), "<case>").replaceAll(dir, "<case>");
  try {
    const result = render(
      item.inputs.map(name => join(dir, name)),
      join(dir, "out.pptx"),
    );
    return { ok: true, slides: result.slideCount, warnings: result.warnings.map(clean) };
  } catch (error) {
    return {
      ok: false,
      error: clean(error instanceof Error ? `${error.name}: ${error.message}` : String(error)),
    };
  }
}

function parts(path: string): [string, Uint8Array][] {
  return Object.entries(unzipSync(readFileSync(path))).map(([name, data]) =>
    name.endsWith(".xml")
      ? [name, strToU8(strFromU8(data).replace(TIMES, "").replace(FIELD_ID, '$1{}"'))]
      : [name, data],
  );
}

function pptxDiff(a: string, b: string): string | null {
  const [x, y] = [parts(a), parts(b)];
  const names = (list: [string, Uint8Array][]) => list.map(([name]) => name).join("\n");
  if (names(x) !== names(y))
    return `部件不同\n      A：${names(x).replaceAll("\n", " ")}\n      B：${names(y).replaceAll("\n", " ")}`;
  for (const [k, [name, p]] of x.entries()) {
    const q = y[k]![1];
    if (Buffer.from(p).equals(Buffer.from(q))) continue;
    const at = p.findIndex((byte, i) => byte !== q[i]);
    const first = at === -1 ? Math.min(p.length, q.length) : at;
    const show = (data: Uint8Array) =>
      Buffer.from(data.subarray(Math.max(0, first - 120), first + 120)).toString("utf8");
    return `${name} 第 ${first} 个字节起不同\n      A：${show(p)}\n      B：${show(q)}`;
  }
  return null;
}

function sameMerged(a: string, b: string): boolean {
  const read = (dir: string) =>
    existsSync(join(dir, "merged.forge")) ? readFileSync(join(dir, "merged.forge"), "utf8") : null;
  return read(a) === read(b);
}

function validate(path: string): string | null {
  const done = spawn(["officecli", "validate", path], join(path, ".."));
  return done.code === 0 && /Validation passed/.test(done.out)
    ? null
    : (done.out + done.err).trim().slice(0, 300);
}

const { values } = parseArgs({
  options: {
    a: { type: "string", default: "HEAD" },
    b: { type: "string", default: "." },
    samples: { type: "string", default: SAMPLES },
    "no-real": { type: "boolean", default: false },
    show: { type: "string", default: "20" },
    rejects: { type: "boolean", default: false },
    validate: { type: "boolean", default: false },
    only: { type: "string" },
  },
});

const work = tempDir("render-compare-");
try {
  const [renderA, renderB] = [
    await programAt(values.a!, join(work, "programs")),
    await programAt(values.b!, join(work, "programs")),
  ];
  console.error(`A=${values.a}，B=${values.b}`);
  const real = values["no-real"] ? { cases: [] } : realCases(work, values.samples!);
  const templates = prepareTemplates(work, renderA, real.template);
  const cases = [
    ...fixtures(),
    ...real.cases,
    ...readingCases(),
    ...edgeCases(templates),
    ...blockCases(),
  ].filter(item => !values.only || item.group === values.only);
  const dirs = cases.map((item, index) => place(work, index, item));
  const outcomes = cases.map(
    (item, index) =>
      [run(renderA, dirs[index]!.a, item), run(renderB, dirs[index]!.b, item)] as const,
  );

  const tallies = new Map<string, Tally>();
  const shown: string[] = [];
  const rejects: string[] = [];
  cases.forEach((item, index) => {
    const tally = tallies.get(item.group) ?? {
      cases: 0,
      rejected: 0,
      diffs: 0,
      invalid: 0,
      inherited: 0,
    };
    tallies.set(item.group, tally);
    tally.cases += 1;
    const [x, y] = outcomes[index]!;
    const { a, b } = dirs[index]!;
    const problems: string[] = [];
    if (!x.ok && !y.ok) {
      tally.rejected += 1;
      rejects.push(`${item.group} ${item.name}\n      ${y.error}`);
      if (x.error !== y.error) problems.push(`报错不同\n      A：${x.error}\n      B：${y.error}`);
    } else if (!x.ok || !y.ok)
      problems.push(`只有一边出错：A ${x.ok ? "成功" : x.error}；B ${y.ok ? "成功" : y.error}`);
    else {
      if (x.slides !== y.slides) problems.push(`页数 ${x.slides} ≠ ${y.slides}`);
      if (!Bun.deepEquals(x.warnings, y.warnings))
        problems.push(
          `警告不同\n      A：${JSON.stringify(x.warnings).slice(0, 400)}\n      B：${JSON.stringify(y.warnings).slice(0, 400)}`,
        );
      const diff = pptxDiff(join(a, "out.pptx"), join(b, "out.pptx"));
      if (diff) problems.push(diff);
      if (item.inputs.length > 1 && !sameMerged(a, b)) problems.push("merged.forge 内容不同");
      if (values.validate) {
        const invalid = validate(join(b, "out.pptx"));
        if (invalid !== null && validate(join(a, "out.pptx")) === invalid) tally.inherited += 1;
        else if (invalid) {
          tally.invalid += 1;
          problems.push(`officecli validate 没过：${invalid}`);
        }
      }
    }
    if (problems.length) {
      tally.diffs += 1;
      if (shown.length < Number(values.show))
        shown.push(`${item.group} ${item.name}\n    ${problems.join("\n    ")}`);
    }
  });
  console.table(
    [...tallies].map(([group, t]) => ({
      类别: group,
      输入: t.cases,
      两边都拒绝: t.rejected,
      差异: t.diffs,
      ...(values.validate ? { 校验没过: t.invalid, "A 一样没过": t.inherited } : {}),
    })),
  );
  shown.forEach(line => console.log(line));
  if (values.rejects) rejects.forEach(line => console.log(line));
  process.exitCode = [...tallies.values()].every(t => t.diffs === 0) ? 0 : 1;
} finally {
  stopResidents(work);
  cleanUp();
}
