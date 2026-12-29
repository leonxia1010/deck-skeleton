import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Chrome } from "../../src/deck/chrome.ts";
import {
  Bench,
  everything,
  FAST,
  oneOfEach,
  PAYLOADS,
  readAll,
  sweep,
  valuesOf,
} from "./values.ts";

process.env.CHROME ??= join(import.meta.dir, "..", "ego-chrome.ts");

const flag = (name: string, fallback: string) =>
  process.argv.find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
const work = mkdtempSync(join(tmpdir(), "forge-values-")),
  dir = join(work, "deck"),
  chrome = Chrome.within(work),
  out = flag("out", "");
const counted = (list: readonly string[]) =>
  [...Map.groupBy(list, item => item)]
    .map(([item, { length }]) => `  ${String(length).padStart(6)}  ${item}`)
    .sort()
    .reverse();
try {
  everything(dir);
  const all = valuesOf(readAll(dir)),
    only = flag("only", ""),
    values = (process.argv.includes("--each") ? oneOfEach(all) : all).filter(({ file, kind }) =>
      `${file} ${kind}`.includes(only),
    ),
    payloads = PAYLOADS.filter(({ name }) => !process.argv.includes("--fast") || FAST.has(name));
  const bench = await Bench.open(chrome, Number(flag("port", "0"))),
    from = performance.now(),
    { tried, refused, bad, odd } = await sweep(bench, dir, values, payloads, line =>
      console.error(`${line}  ${Math.round((performance.now() - from) / 1000)} s`),
    );
  bench.close();
  console.log(
    `${values.length} 个值，${payloads.length} 种写法，画了 ${tried} 次，${refused} 次说清原因停下，${bad.length} 次页面里多出或少了东西，${odd.length} 次报的不是一句人话。${Math.round((performance.now() - from) / 1000)} 秒`,
  );
  console.log(
    [
      "按哪个值：",
      ...counted(bad.map(({ value }) => value.kind)),
      "按哪种写法：",
      ...counted(bad.map(({ payload }) => payload)),
      "按看到什么：",
      ...counted(bad.flatMap(({ found, drawn }) => found.map(what => `${drawn} ${what}`))),
      "报错：",
      ...counted(odd.map(({ value, found }) => `${value.kind} ${found[0]}`)),
    ].join("\n"),
  );
  if (out) writeFileSync(out, JSON.stringify([...bad, ...odd], null, 1));
  process.exitCode = bad.length + odd.length ? 1 : 0;
} finally {
  await chrome.close();
  rmSync(work, { recursive: true, force: true });
}
