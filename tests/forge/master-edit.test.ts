import { afterAll, describe, expect, test } from "bun:test";
import { cpSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ForgeService } from "../../src/forge/serve.ts";
import { cleanUp, REPO, tempDir } from "../harness.ts";

afterAll(cleanUp);

const TEMPLATE = join(REPO, "skill-forge", "template");
const SUMMARY = "pages/02-summary.forge";
const side = (lang: string) => [
  { id: "band", rect: "", bbox: [0, 60, 20, 420], fill: "#accent1" },
  { id: "tag", tbox: lang === "zh" ? "内页角标" : "Inner tag", bbox: [800, 20, 100, 20] },
  { id: "kept", keep: 7, name: "原件 7", bbox: [600, 60, 120, 60] },
];
const LAYOUTS = { 内页: { zh: side("zh"), en: side("en") }, 封面: { master: false, zh: [{ id: "hero", rect: "", bbox: [0, 0, 960, 120] }], en: [{ id: "hero", rect: "", bbox: [0, 0, 960, 120] }] } };

type Reply = { status: number; body: Record<string, any> };
type Deck = { dir: string; call: (method: string, path: string, body?: unknown) => Promise<Reply> };

const text = (dir: string, file: string) => readFileSync(join(dir, file), "utf8");
const raw = (dir: string, file: string) => JSON.parse(text(dir, file));
const files = (dir: string) => Object.fromEntries(["deck.forge", ...readdirSync(join(dir, "pages")).map(f => `pages/${f}`)].map(f => [f, text(dir, f)]));
const inLayout = (dir: string, name: string, lang: string, id: string) => raw(dir, "deck.forge").layouts[name][lang].find((b: { id: string }) => b.id === id);

async function withDeck(run: (deck: Deck) => Promise<void>): Promise<void> {
  const dir = tempDir("forge-master-edit-");
  cpSync(TEMPLATE, dir, { recursive: true });
  writeFileSync(join(dir, "deck.forge"), JSON.stringify({ ...raw(dir, "deck.forge"), layouts: LAYOUTS }, null, 2) + "\n");
  writeFileSync(join(dir, SUMMARY), JSON.stringify({ layout: "内页", ...raw(dir, SUMMARY) }, null, 2) + "\n");
  const service = new ForgeService(dir);
  await service.start();
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: req => service.handle(req, "127.0.0.1") });
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`http://127.0.0.1:${server.port}${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, body: (await res.json()) as Record<string, any> };
  };
  try {
    await run({ dir, call });
  } finally {
    server.stop(true);
  }
}

async function change(deck: Deck, body: Record<string, unknown>): Promise<Reply> {
  const revs = (await deck.call("GET", "/api/edit")).body.revs;
  return deck.call("POST", "/api/edit", { rev: revs[body.file as string], ...body });
}

describe("forge 版按层改 deck.forge", () => {
  test("写了 layout 就改那个版式：只动这一层，记成「版式 内页」，撤销、重做", () =>
    withDeck(async deck => {
      const before = files(deck.dir);
      const done = await change(deck, { file: "deck.forge", layout: "内页", lang: "zh", id: "tag", op: "text", value: "改过的角标" });
      expect(done.status).toBe(200);
      expect(inLayout(deck.dir, "内页", "zh", "tag").tbox).toBe("改过的角标");
      expect(inLayout(deck.dir, "内页", "en", "tag").tbox).toBe("Inner tag");
      const now = raw(deck.dir, "deck.forge"), was = JSON.parse(before["deck.forge"]!);
      expect([now.master, now.layouts.封面]).toEqual([was.master, was.layouts.封面]);
      for (const [file, body] of Object.entries(before)) if (file !== "deck.forge") expect(text(deck.dir, file)).toBe(body);
      const listed = (await deck.call("GET", "/api/changes")).body.changes;
      expect(listed.map((c: Record<string, unknown>) => [c.file, c.layout, c.page, c.what, c.sync])).toEqual([["deck.forge", "内页", "版式 内页", "改字", ["en"]]]);
      expect(text(deck.dir, "review/changes.md")).toContain("### 版式 内页（deck.forge）\n\n- [改字] zh 块 tag「内页角标」→「改过的角标」");
      expect((await deck.call("POST", "/api/undo")).status).toBe(200);
      expect(text(deck.dir, "deck.forge")).toBe(before["deck.forge"]!);
      expect((await deck.call("POST", "/api/redo")).status).toBe(200);
      expect(inLayout(deck.dir, "内页", "zh", "tag").tbox).toBe("改过的角标");
    }));

  test("拖版式里的一块：两种语言原来一样就一起动；没写 layout 的改母版", () =>
    withDeck(async deck => {
      expect((await change(deck, { file: "deck.forge", layout: "内页", lang: "en", id: "band", op: "bbox", value: [30, 60, 20, 420] })).status).toBe(200);
      expect([inLayout(deck.dir, "内页", "zh", "band").bbox, inLayout(deck.dir, "内页", "en", "band").bbox]).toEqual([[30, 60, 20, 420], [30, 60, 20, 420]]);
      expect((await change(deck, { file: "deck.forge", lang: "zh", id: "foot", op: "bbox", value: [56, 480, 400, 18] })).status).toBe(200);
      expect(raw(deck.dir, "deck.forge").master.zh.find((b: { id: string }) => b.id === "foot").bbox).toEqual([56, 480, 400, 18]);
      expect((await deck.call("GET", "/api/changes")).body.changes.map((c: { page: string }) => c.page)).toEqual(["版式 内页", "母版"]);
    }));

  test("地址不对：页面文件写 layout 是 400；没有的版式说块不在了", () =>
    withDeck(async deck => {
      expect((await change(deck, { file: SUMMARY, layout: "内页", lang: "zh", id: "title", op: "text", value: "x" })).status).toBe(400);
      const gone = await change(deck, { file: "deck.forge", layout: "尾页", lang: "zh", id: "band", op: "delete" });
      expect([gone.status, gone.body.error]).toEqual([409, "deck.forge 的版式「尾页」 的 zh 里的块 band 不在了，刷新再改"]);
    }));

  test("AI 在外面同时改了 deck.forge：改的不是同一块就都留下，是同一块就不写", () =>
    withDeck(async deck => {
      const revs = (await deck.call("GET", "/api/edit")).body.revs;
      const outside = raw(deck.dir, "deck.forge");
      outside.layouts.封面.zh[0].fill = "#accent2";
      writeFileSync(join(deck.dir, "deck.forge"), JSON.stringify(outside, null, 2) + "\n");
      const ok = await deck.call("POST", "/api/edit", { file: "deck.forge", rev: revs["deck.forge"], layout: "内页", lang: "zh", id: "band", op: "fill", value: "#accent4" });
      expect(ok.status).toBe(200);
      expect([inLayout(deck.dir, "封面", "zh", "hero").fill, inLayout(deck.dir, "内页", "zh", "band").fill]).toEqual(["#accent2", "#accent4"]);
      const again = raw(deck.dir, "deck.forge");
      again.layouts.内页.zh[0].bbox = [5, 60, 20, 420];
      writeFileSync(join(deck.dir, "deck.forge"), JSON.stringify(again, null, 2) + "\n");
      const clash = await deck.call("POST", "/api/edit", { file: "deck.forge", rev: ok.body.rev, layout: "内页", lang: "zh", id: "band", op: "bbox", value: [40, 60, 20, 420] });
      expect([clash.status, clash.body.error]).toEqual([409, "deck.forge 的版式「内页」 的 zh 里的块 band 在外面改过了，没写。刷新看到新内容再改"]);
      expect(inLayout(deck.dir, "内页", "zh", "band").bbox).toEqual([5, 60, 20, 420]);
    }));

  test("原件只能删：挪、改字是 409，删两种语言一起删", () =>
    withDeck(async deck => {
      const moved = await change(deck, { file: "deck.forge", layout: "内页", lang: "zh", id: "kept", op: "bbox", value: [610, 60, 120, 60] });
      expect([moved.status, moved.body.error]).toEqual([409, "这是原件（模板里搬不过来的东西），只能删，不能挪、不能改"]);
      expect((await change(deck, { file: "deck.forge", layout: "内页", lang: "zh", id: "kept", op: "delete" })).status).toBe(200);
      expect([inLayout(deck.dir, "内页", "zh", "kept"), inLayout(deck.dir, "内页", "en", "kept")]).toEqual([undefined, undefined]);
    }));

  test("全部替换也找版式里的字，列成「版式 内页」，整批撤掉回去", () =>
    withDeck(async deck => {
      const before = text(deck.dir, "deck.forge");
      const dry = await deck.call("POST", "/api/replace", { find: "角标", to: "标记" });
      expect(dry.body.hits.map((h: Record<string, string>) => [h.file, h.layout, h.page, h.lang, h.id])).toEqual([["deck.forge", "内页", "版式 内页", "zh", "tag"]]);
      const done = await deck.call("POST", "/api/replace", { find: "角标", to: "标记", write: true });
      expect(inLayout(deck.dir, "内页", "zh", "tag").tbox).toBe("内页标记");
      expect((await deck.call("POST", "/api/undo", { batch: done.body.batch })).status).toBe(200);
      expect(text(deck.dir, "deck.forge")).toBe(before);
    }));
});

describe("forge 版给页面换版式", () => {
  test("换成别的版式、不用版式、撤销：只动页面文件的 layout，记成「换版式」", () =>
    withDeck(async deck => {
      const before = text(deck.dir, SUMMARY), { layout, ...rest } = raw(deck.dir, SUMMARY);
      expect(layout).toBe("内页");
      expect((await change(deck, { file: SUMMARY, op: "layout", value: "封面" })).status).toBe(200);
      expect(raw(deck.dir, SUMMARY)).toEqual({ layout: "封面", ...rest });
      expect((await change(deck, { file: SUMMARY, op: "layout", value: null })).status).toBe(200);
      expect(raw(deck.dir, SUMMARY)).toEqual(rest);
      const listed = (await deck.call("GET", "/api/changes")).body.changes;
      expect(listed.map((c: Record<string, string>) => [c.what, c.label, c.page])).toEqual([["换版式", "「内页」→「封面」", "summary"], ["换版式", "「封面」→「无」", "summary"]]);
      expect(text(deck.dir, "review/changes.md")).toContain("- [换版式] 「封面」→「无」（编号");
      expect((await deck.call("POST", "/api/undo")).status).toBe(200);
      expect((await deck.call("POST", "/api/undo")).status).toBe(200);
      expect(text(deck.dir, SUMMARY)).toBe(before);
    }));

  test("换成没有的版式是 409，列出有哪些；写在 deck.forge 上是 400；和现在一样不记", () =>
    withDeck(async deck => {
      const none = await change(deck, { file: SUMMARY, op: "layout", value: "尾页" });
      expect([none.status, none.body.error]).toEqual([409, "deck.forge 里没有叫「尾页」的版式。有的是：内页、封面"]);
      expect((await change(deck, { file: "deck.forge", op: "layout", value: "内页" })).status).toBe(400);
      const same = await change(deck, { file: SUMMARY, op: "layout", value: "内页" });
      expect([same.status, same.body.change]).toEqual([200, null]);
    }));

  test("重做、撤销「换版式」时那个版式已经被改名：409，说没有这个版式、有哪些，文件和改动记录一字不动", () =>
    withDeck(async deck => {
      const rename = (from: string, to: string) => {
        const now = raw(deck.dir, "deck.forge");
        now.layouts = Object.fromEntries(Object.entries(now.layouts).map(([k, v]) => [k === from ? to : k, v]));
        writeFileSync(join(deck.dir, "deck.forge"), JSON.stringify(now, null, 2) + "\n");
      };
      const untouched = async (path: string, body: unknown, error: string) => {
        const before = files(deck.dir), history = text(deck.dir, "review/changes.json");
        const got = await deck.call("POST", path, body);
        expect([got.status, got.body.error]).toEqual([409, error]);
        expect(files(deck.dir)).toEqual(before);
        expect(text(deck.dir, "review/changes.json")).toBe(history);
      };
      expect((await change(deck, { file: SUMMARY, op: "layout", value: "封面" })).status).toBe(200);
      expect((await deck.call("POST", "/api/undo")).status).toBe(200);
      rename("封面", "首页");
      await untouched("/api/redo", undefined, "deck.forge 里没有叫「封面」的版式。有的是：内页、首页");
      rename("首页", "封面");
      const id = (await deck.call("POST", "/api/redo")).body.change.id;
      rename("内页", "正文");
      await untouched("/api/undo", undefined, "deck.forge 里没有叫「内页」的版式。有的是：正文、封面");
      await untouched("/api/undo", { id }, "deck.forge 里没有叫「内页」的版式。有的是：正文、封面");
      expect(raw(deck.dir, SUMMARY).layout).toBe("封面");
      expect((await deck.call("GET", `/api/page?file=${encodeURIComponent(SUMMARY)}`)).status).toBe(200);
    }));

  test("预览换版式：文件不动，画出来的页垫着新版式", () =>
    withDeck(async deck => {
      const before = text(deck.dir, SUMMARY);
      const seen = await deck.call("POST", "/api/preview", { file: SUMMARY, ops: [{ lang: "zh", op: "layout", value: "封面" }] });
      expect([seen.status, seen.body.failed]).toEqual([200, null]);
      expect(text(deck.dir, SUMMARY)).toBe(before);
      expect(seen.body.secs[0]).toContain('data-id="hero" data-master data-layout="封面"');
      expect(seen.body.secs[0]).not.toContain('data-id="band"');
    }));

  test("预览时带上别的文件没保存的改动：页面垫着改后的母版和版式，母版那份带着改后的页面；改字的只画不进 raw；文件不动", () =>
    withDeck(async deck => {
      const before = files(deck.dir);
      const master = { file: "deck.forge", lang: "zh", id: "foot", op: "bbox", value: [56, 454, 400, 18] };
      const gone = { file: "deck.forge", layout: "内页", lang: "zh", id: "band", op: "delete" };
      const title = { file: SUMMARY, lang: "zh", id: "title", op: "bbox", value: [100, 52, 800, 36] };
      const texts = [{ file: "deck.forge", lang: "zh", id: "foot", op: "text", value: "没保存的页脚" }];
      const page = await deck.call("POST", "/api/preview", { file: SUMMARY, ops: [master, gone, title], texts });
      expect([page.status, page.body.failed]).toEqual([200, null]);
      const zh = page.body.secs[0];
      expect(zh).toMatch(/data-id="foot" data-master style="left:112px;top:908px;/);
      expect(zh).toContain("没保存的页脚");
      expect(zh).not.toContain('data-id="band"');
      expect(zh).toMatch(/data-id="title" style="left:200px;/);
      expect(page.body.raw.zh.blocks[0].bbox).toEqual([100, 52, 800, 36]);
      const whole = await deck.call("POST", "/api/preview", { file: "deck.forge", ops: [master, title], texts });
      const summary = whole.body.secs.find((s: string) => s.includes(`data-file="${SUMMARY}"`) && s.includes('lang="zh"'));
      expect(summary).toMatch(/data-id="title" style="left:200px;/);
      expect(summary).toContain("没保存的页脚");
      expect(whole.body.raw.master.zh.find((b: { id: string }) => b.id === "foot")).toMatchObject({ tbox: "云杉咖啡  2027 年开店计划", bbox: [56, 454, 400, 18] });
      const bad = await deck.call("POST", "/api/preview", { file: SUMMARY, ops: [master, { ...gone, id: "nope" }, title] });
      expect(bad.body.failed.at).toBe(1);
      expect(files(deck.dir)).toEqual(before);
    }));

  test("重画 deck.forge：带回每一页和母版视图的每一张", () =>
    withDeck(async deck => {
      const { body } = await deck.call("GET", "/api/page?file=deck.forge");
      const heads = body.secs.map((s: string) => /^<section [^>]*>/.exec(s)![0]);
      expect(heads.filter((h: string) => h.includes('data-layer')).length).toBe(6);
      expect(heads.filter((h: string) => h.includes('data-file="pages/')).length).toBe(10);
      expect(body.raw.layouts.内页.zh[0].id).toBe("band");
    }));
});
