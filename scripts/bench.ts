import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { parseArgs } from "node:util";
import { builtConfig, cleanUp, Deck, locate, upgrade, type Command, type Impl } from "../tests/harness.ts";
import { copyDeck, median, realDecks, SAMPLES, stopResidents, type RealKey } from "./decks.ts";

const { values } = parseArgs({
  options: {
    impl: { type: "string", default: "python" },
    deck: { type: "string", default: "sample" },
    runs: { type: "string", default: "5" },
    samples: { type: "string", default: SAMPLES },
  },
});

if (values.impl !== "python" && values.impl !== "bun") throw new Error(`--impl 只认 python 或 bun，现在是「${values.impl}」`);
const impl: Impl = values.impl;
const runs = Number(values.runs);
const source = realDecks(values.samples)[values.deck as RealKey];
if (!source) throw new Error(`${values.samples} 里没有 ${values.deck}`);

const root = realpathSync(mkdtempSync(join(tmpdir(), "dk-bench-")));
const deck = new Deck(join(root, basename(source)), root, impl);
const results: { 量的是: string; 从哪到哪: string; 每次毫秒: string; 中间值: number }[] = [];

function finish(): void {
  cleanUp();
  stopResidents(root);
  rmSync(root, { recursive: true, force: true, maxRetries: 5 });
}

process.on("SIGINT", () => {
  finish();
  process.exit(130);
});

function timed(name: Command, ...args: string[]): number {
  const t0 = performance.now();
  const done = deck.run(name, ...args);
  const ms = performance.now() - t0;
  if (done.code !== 0) throw new Error(`${name} ${args.join(" ")} 退出码 ${done.code}\n${done.err || done.out}`);
  return ms;
}

function record(what: string, span: string, ms: number[]): void {
  results.push({ 量的是: what, 从哪到哪: span, 每次毫秒: ms.map(x => x.toFixed(0)).join(" "), 中间值: Math.round(median(ms)) });
  console.error(`${what}：${ms.map(x => x.toFixed(0)).join(" ")} 毫秒`);
}

async function serveEdit(): Promise<number[]> {
  const s = await deck.serve();
  const cfg = builtConfig(deck.read("index.html"));
  const lang: string = cfg.langs[0];
  const where = { page: "", tag: "", nth: 0 };
  search: for (const page of cfg.pages.slice(1) as string[])
    for (const tag of ["h2", "p", "li"]) {
      try {
        const found = locate(await s.section(page, lang), { tag });
        if (found.at.text.trim().length >= 2 && !found.inner.includes("<")) {
          Object.assign(where, { page, tag });
          break search;
        }
      } catch {}
    }
  if (!where.page) throw new Error("找不到能改字的地方");
  const original = (await s.find(where.page, lang, { tag: where.tag })).inner;
  const out: number[] = [];
  for (let k = 0; k < runs; k++) {
    const { at } = await s.find(where.page, lang, { tag: where.tag });
    const html = k % 2 ? original : original + original.at(-1);
    const t0 = performance.now();
    const saved = await s.save([{ page: where.page, lang, at, html }], "量速度");
    for (;;) {
      const tokens: string[] | null = (await s.get("/api/mtime")).body.tokens;
      if (tokens?.includes(saved.token)) break;
      if (performance.now() - t0 > 120_000) throw new Error("等了 120 秒还没重拼完");
      await Bun.sleep(5);
    }
    out.push(performance.now() - t0);
  }
  await s.stop();
  return out;
}

try {
  mkdirSync(join(root, "t"));
  console.error(`${impl}，稿子 ${values.deck}，每项 ${runs} 次`);
  copyDeck(source, deck.dir);
  const up = upgrade(deck.dir, impl, deck.env);
  if (up.code !== 0) throw new Error(`升级失败：${up.err || up.out}`);
  const cold = Array.from({ length: runs }, () => {
    rmSync(join(root, "t", "deck-skeleton-fonts"), { recursive: true, force: true });
    return timed("build");
  });
  record("拼一次，不走字体缓存", "起进程到进程退出（含启动）；每次先删掉字体缓存", cold);
  timed("build");
  record("拼一次，走字体缓存", "起进程到进程退出（含启动）；先拼一次把缓存填上", Array.from({ length: runs }, () => timed("build")));
  record("本地服务改一个字到重拼完", "发出保存请求到 /api/mtime 报出这次保存的重拼已完成（服务已在跑，不含启动）", await serveEdit());
  record("转一次 PPTX", "起进程到进程退出（含启动、Chrome、pptx-forge、officecli 校验）", Array.from({ length: runs }, () => {
    const ms = timed("pptx");
    stopResidents(root);
    return ms;
  }));
  console.table(results);
} finally {
  finish();
}
