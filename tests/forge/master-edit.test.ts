import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ForgeService } from "../../src/forge/serve.ts";
import { cleanUp, copyDemo, tempDir } from "../harness.ts";
import { replaceAll } from "./replacing.ts";

afterAll(cleanUp);

const SUMMARY = "pages/02-summary.forge";
const side = (lang: string) => [
  { id: "band", rect: "", bbox: [0, 60, 20, 420], fill: "#accent1" },
  { id: "tag", tbox: lang === "zh" ? "内页角标" : "Inner tag", bbox: [800, 20, 100, 20] },
  { id: "kept", keep: 7, name: "原件 7", bbox: [600, 60, 120, 60] },
];
const LAYOUTS = {
  内页: { zh: side("zh"), en: side("en") },
  封面: {
    master: false,
    zh: [{ id: "hero", rect: "", bbox: [0, 0, 960, 120] }],
    en: [{ id: "hero", rect: "", bbox: [0, 0, 960, 120] }],
  },
};

type Reply = { status: number; body: Record<string, any> };
type Deck = { dir: string; call: (method: string, path: string, body?: unknown) => Promise<Reply> };

const text = (dir: string, file: string) => readFileSync(join(dir, file), "utf8");
const raw = (dir: string, file: string) => JSON.parse(text(dir, file));
const files = (dir: string) =>
  Object.fromEntries(
    ["deck.forge", ...readdirSync(join(dir, "pages")).map(f => `pages/${f}`)].map(f => [
      f,
      text(dir, f),
    ]),
  );
const inLayout = (dir: string, name: string, lang: string, id: string) =>
  raw(dir, "deck.forge").layouts[name][lang].find((b: { id: string }) => b.id === id);

async function withDeck(run: (deck: Deck) => Promise<void>): Promise<void> {
  const dir = tempDir("forge-master-edit-");
  copyDemo(dir);
  writeFileSync(
    join(dir, "deck.forge"),
    JSON.stringify({ ...raw(dir, "deck.forge"), layouts: LAYOUTS }, null, 2) + "\n",
  );
  writeFileSync(
    join(dir, SUMMARY),
    JSON.stringify({ layout: "内页", ...raw(dir, SUMMARY) }, null, 2) + "\n",
  );
  const service = new ForgeService(dir);
  await service.start();
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: req => service.handle(req, "127.0.0.1"),
  });
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`http://127.0.0.1:${server.port}${path}`, {
      method,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as Record<string, any> };
  };
  try {
    await run({ dir, call });
  } finally {
    void server.stop(true);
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
      const done = await change(deck, {
        file: "deck.forge",
        layout: "内页",
        lang: "zh",
        id: "tag",
        op: "text",
        value: "改过的角标",
      });
      expect(done.status).toBe(200);
      expect(inLayout(deck.dir, "内页", "zh", "tag").tbox).toBe("改过的角标");
      expect(inLayout(deck.dir, "内页", "en", "tag").tbox).toBe("Inner tag");
      const now = raw(deck.dir, "deck.forge"),
        was = JSON.parse(before["deck.forge"]!);
      expect([now.master, now.layouts.封面]).toEqual([was.master, was.layouts.封面]);
      for (const [file, body] of Object.entries(before))
        if (file !== "deck.forge") expect(text(deck.dir, file)).toBe(body);
      const listed = (await deck.call("GET", "/api/changes")).body.changes;
      expect(
        listed.map((c: Record<string, unknown>) => [c.file, c.layout, c.page, c.what, c.sync]),
      ).toEqual([["deck.forge", "内页", "版式 内页", "改字", ["en"]]]);
      expect(text(deck.dir, "review/changes.md")).toContain(
        "### 版式 内页（deck.forge）\n\n- [改字] zh 块 tag「内页角标」→「改过的角标」",
      );
      expect((await deck.call("POST", "/api/undo")).status).toBe(200);
      expect(text(deck.dir, "deck.forge")).toBe(before["deck.forge"]!);
      expect((await deck.call("POST", "/api/redo")).status).toBe(200);
      expect(inLayout(deck.dir, "内页", "zh", "tag").tbox).toBe("改过的角标");
    }));

  test("拖版式里的一块：两种语言原来一样就一起动；没写 layout 的改母版", () =>
    withDeck(async deck => {
      expect(
        (
          await change(deck, {
            file: "deck.forge",
            layout: "内页",
            lang: "en",
            id: "band",
            op: "bbox",
            value: [30, 60, 20, 420],
          })
        ).status,
      ).toBe(200);
      expect([
        inLayout(deck.dir, "内页", "zh", "band").bbox,
        inLayout(deck.dir, "内页", "en", "band").bbox,
      ]).toEqual([
        [30, 60, 20, 420],
        [30, 60, 20, 420],
      ]);
      expect(
        (
          await change(deck, {
            file: "deck.forge",
            lang: "zh",
            id: "foot",
            op: "bbox",
            value: [56, 480, 400, 18],
          })
        ).status,
      ).toBe(200);
      expect(
        raw(deck.dir, "deck.forge").master.zh.find((b: { id: string }) => b.id === "foot").bbox,
      ).toEqual([56, 480, 400, 18]);
      expect(
        (await deck.call("GET", "/api/changes")).body.changes.map((c: { page: string }) => c.page),
      ).toEqual(["版式 内页", "母版"]);
    }));

  test("地址不对：页面文件写 layout 是 400；没有的版式说块不在了", () =>
    withDeck(async deck => {
      expect(
        (
          await change(deck, {
            file: SUMMARY,
            layout: "内页",
            lang: "zh",
            id: "title",
            op: "text",
            value: "x",
          })
        ).status,
      ).toBe(400);
      const gone = await change(deck, {
        file: "deck.forge",
        layout: "尾页",
        lang: "zh",
        id: "band",
        op: "delete",
      });
      expect([gone.status, gone.body.error]).toEqual([
        409,
        "deck.forge 的版式「尾页」 的 zh 里的块 band 不在了，等页面换上新内容再改",
      ]);
    }));

  test("AI 在外面同时改了 deck.forge：改的不是同一块就都留下，是同一块就不写", () =>
    withDeck(async deck => {
      const revs = (await deck.call("GET", "/api/edit")).body.revs;
      const outside = raw(deck.dir, "deck.forge");
      outside.layouts.封面.zh[0].fill = "#accent2";
      writeFileSync(join(deck.dir, "deck.forge"), JSON.stringify(outside, null, 2) + "\n");
      const ok = await deck.call("POST", "/api/edit", {
        file: "deck.forge",
        rev: revs["deck.forge"],
        layout: "内页",
        lang: "zh",
        id: "band",
        op: "fill",
        value: "#accent4",
      });
      expect(ok.status).toBe(200);
      expect([
        inLayout(deck.dir, "封面", "zh", "hero").fill,
        inLayout(deck.dir, "内页", "zh", "band").fill,
      ]).toEqual(["#accent2", "#accent4"]);
      const again = raw(deck.dir, "deck.forge");
      again.layouts.内页.zh[0].bbox = [5, 60, 20, 420];
      writeFileSync(join(deck.dir, "deck.forge"), JSON.stringify(again, null, 2) + "\n");
      const clash = await deck.call("POST", "/api/edit", {
        file: "deck.forge",
        rev: ok.body.rev,
        layout: "内页",
        lang: "zh",
        id: "band",
        op: "bbox",
        value: [40, 60, 20, 420],
      });
      expect([clash.status, clash.body.error]).toEqual([
        409,
        "deck.forge 的版式「内页」 的 zh 里的块 band 在外面改过了，没写。等页面换上新内容再改",
      ]);
      expect(inLayout(deck.dir, "内页", "zh", "band").bbox).toEqual([5, 60, 20, 420]);
    }));

  test("原件只能删：挪、改字是 409，删两种语言一起删", () =>
    withDeck(async deck => {
      const moved = await change(deck, {
        file: "deck.forge",
        layout: "内页",
        lang: "zh",
        id: "kept",
        op: "bbox",
        value: [610, 60, 120, 60],
      });
      expect([moved.status, moved.body.error]).toEqual([
        409,
        "这是原件（模板里搬不过来的东西），只能删，不能挪、不能改",
      ]);
      expect(
        (
          await change(deck, {
            file: "deck.forge",
            layout: "内页",
            lang: "zh",
            id: "kept",
            op: "delete",
          })
        ).status,
      ).toBe(200);
      expect([
        inLayout(deck.dir, "内页", "zh", "kept"),
        inLayout(deck.dir, "内页", "en", "kept"),
      ]).toEqual([undefined, undefined]);
    }));

  test("全部替换也找版式里的字，列成「版式 内页」，整批撤掉回去", () =>
    withDeck(async deck => {
      const before = text(deck.dir, "deck.forge");
      const dry = await deck.call("POST", "/api/find", { find: "角标", to: "标记" });
      expect(
        dry.body.hits.map((h: Record<string, string>) => [h.file, h.layout, h.page, h.lang, h.id]),
      ).toEqual([["deck.forge", "内页", "版式 内页", "zh", "tag"]]);
      const done = await replaceAll(deck, {
        find: "角标",
        to: "标记",
      });
      expect(inLayout(deck.dir, "内页", "zh", "tag").tbox).toBe("内页标记");
      expect((await deck.call("POST", "/api/undo", { batch: done.body.batch })).status).toBe(200);
      expect(text(deck.dir, "deck.forge")).toBe(before);
    }));
});

describe("forge 版给页面换版式", () => {
  test("换成别的版式、不用版式、撤销：只动页面文件的 layout，记成「换版式」", () =>
    withDeck(async deck => {
      const before = text(deck.dir, SUMMARY),
        { layout, ...rest } = raw(deck.dir, SUMMARY);
      expect(layout).toBe("内页");
      expect((await change(deck, { file: SUMMARY, op: "layout", value: "封面" })).status).toBe(200);
      expect(raw(deck.dir, SUMMARY)).toEqual({ layout: "封面", ...rest });
      expect((await change(deck, { file: SUMMARY, op: "layout", value: null })).status).toBe(200);
      expect(raw(deck.dir, SUMMARY)).toEqual(rest);
      const listed = (await deck.call("GET", "/api/changes")).body.changes;
      expect(listed.map((c: Record<string, string>) => [c.what, c.label, c.page])).toEqual([
        ["换版式", "「内页」→「封面」", "summary"],
        ["换版式", "「封面」→「无」", "summary"],
      ]);
      expect(text(deck.dir, "review/changes.md")).toContain("- [换版式] 「封面」→「无」（编号");
      expect((await deck.call("POST", "/api/undo")).status).toBe(200);
      expect((await deck.call("POST", "/api/undo")).status).toBe(200);
      expect(text(deck.dir, SUMMARY)).toBe(before);
    }));

  test("换成没有的版式是 409，列出有哪些；写在 deck.forge 上是 400；和现在一样不记", () =>
    withDeck(async deck => {
      const none = await change(deck, { file: SUMMARY, op: "layout", value: "尾页" });
      expect([none.status, none.body.error]).toEqual([
        409,
        "deck.forge 里没有叫「尾页」的版式。有的是：内页、封面",
      ]);
      expect((await change(deck, { file: "deck.forge", op: "layout", value: "内页" })).status).toBe(
        400,
      );
      const same = await change(deck, { file: SUMMARY, op: "layout", value: "内页" });
      expect([same.status, same.body.change]).toEqual([200, null]);
    }));

  test("重做、撤销「换版式」时那个版式已经被改名：409，说没有这个版式、有哪些，文件和改动记录一字不动", () =>
    withDeck(async deck => {
      const rename = (from: string, to: string) => {
        const now = raw(deck.dir, "deck.forge");
        now.layouts = Object.fromEntries(
          Object.entries(now.layouts).map(([k, v]) => [k === from ? to : k, v]),
        );
        writeFileSync(join(deck.dir, "deck.forge"), JSON.stringify(now, null, 2) + "\n");
      };
      const untouched = async (path: string, body: unknown, error: string) => {
        const before = files(deck.dir),
          history = text(deck.dir, "review/changes.json");
        const got = await deck.call("POST", path, body);
        expect([got.status, got.body.error]).toEqual([409, error]);
        expect(files(deck.dir)).toEqual(before);
        expect(text(deck.dir, "review/changes.json")).toBe(history);
      };
      expect((await change(deck, { file: SUMMARY, op: "layout", value: "封面" })).status).toBe(200);
      expect((await deck.call("POST", "/api/undo")).status).toBe(200);
      rename("封面", "首页");
      await untouched(
        "/api/redo",
        undefined,
        "deck.forge 里没有叫「封面」的版式。有的是：内页、首页",
      );
      rename("首页", "封面");
      const id = (await deck.call("POST", "/api/redo")).body.change.id;
      rename("内页", "正文");
      await untouched(
        "/api/undo",
        undefined,
        "deck.forge 里没有叫「内页」的版式。有的是：正文、封面",
      );
      await untouched("/api/undo", { id }, "deck.forge 里没有叫「内页」的版式。有的是：正文、封面");
      expect(raw(deck.dir, SUMMARY).layout).toBe("封面");
      expect((await deck.call("GET", `/api/page?file=${encodeURIComponent(SUMMARY)}`)).status).toBe(
        200,
      );
    }));

  test("预览换版式：文件不动，画出来的页垫着新版式", () =>
    withDeck(async deck => {
      const before = text(deck.dir, SUMMARY);
      const seen = await deck.call("POST", "/api/preview", {
        file: SUMMARY,
        ops: [{ lang: "zh", op: "layout", value: "封面" }],
      });
      expect([seen.status, seen.body.failed]).toEqual([200, null]);
      expect(text(deck.dir, SUMMARY)).toBe(before);
      expect(seen.body.secs[0]).toContain('data-id="hero" data-master data-layout="封面"');
      expect(seen.body.secs[0]).not.toContain('data-id="band"');
    }));

  test("预览时带上别的文件没保存的改动：页面垫着改后的母版和版式，母版那份带着改后的页面；改字的只画不进 raw；文件不动", () =>
    withDeck(async deck => {
      const before = files(deck.dir);
      const master = {
        file: "deck.forge",
        lang: "zh",
        id: "foot",
        op: "bbox",
        value: [56, 454, 400, 18],
      };
      const gone = { file: "deck.forge", layout: "内页", lang: "zh", id: "band", op: "delete" };
      const title = {
        file: SUMMARY,
        lang: "zh",
        id: "title",
        op: "bbox",
        value: [100, 52, 800, 36],
      };
      const texts = [
        { file: "deck.forge", lang: "zh", id: "foot", op: "text", value: "没保存的页脚" },
      ];
      const page = await deck.call("POST", "/api/preview", {
        file: SUMMARY,
        ops: [master, gone, title],
        texts,
      });
      expect([page.status, page.body.failed]).toEqual([200, null]);
      const zh = page.body.secs[0];
      expect(zh).toMatch(/data-id="foot" data-master style="left:112px;top:908px;/);
      expect(zh).toContain("没保存的页脚");
      expect(zh).not.toContain('data-id="band"');
      expect(zh).toMatch(/data-id="title" style="left:200px;/);
      expect(page.body.raw.zh.blocks[0].bbox).toEqual([100, 52, 800, 36]);
      const whole = await deck.call("POST", "/api/preview", {
        file: "deck.forge",
        ops: [master, title],
        texts,
      });
      const summary = whole.body.secs.find(
        (s: string) => s.includes(`data-file="${SUMMARY}"`) && s.includes('lang="zh"'),
      );
      expect(summary).toMatch(/data-id="title" style="left:200px;/);
      expect(summary).toContain("没保存的页脚");
      expect(whole.body.raw.master.zh.find((b: { id: string }) => b.id === "foot")).toMatchObject({
        tbox: "云杉咖啡  2027 年开店计划",
        bbox: [56, 454, 400, 18],
      });
      const bad = await deck.call("POST", "/api/preview", {
        file: SUMMARY,
        ops: [master, { ...gone, id: "nope" }, title],
      });
      expect(bad.body.failed.at).toBe(1);
      expect(files(deck.dir)).toEqual(before);
    }));

  test("重画 deck.forge：带回每一页和母版视图的每一张", () =>
    withDeck(async deck => {
      const { body } = await deck.call("GET", "/api/page?file=deck.forge");
      const heads = body.secs.map((s: string) => /^<section [^>]*>/.exec(s)![0]);
      expect(heads.filter((h: string) => h.includes("data-layer")).length).toBe(6);
      expect(heads.filter((h: string) => h.includes('data-file="pages/')).length).toBe(10);
      expect(body.raw.layouts.内页.zh[0].id).toBe("band");
    }));
});

describe("forge 版给版式改名", () => {
  const STORES = "pages/03-stores.forge";
  const rename = (deck: Deck, layout: string, value: string) =>
    change(deck, { file: "deck.forge", layout, op: "rename", value });
  const useInner = (dir: string, file: string) =>
    writeFileSync(
      join(dir, file),
      JSON.stringify({ layout: "内页", ...raw(dir, file) }, null, 2) + "\n",
    );
  const imported = (dir: string, cover: Record<string, unknown>) => {
    const deck = raw(dir, "deck.forge");
    deck.imported = "0123456789abcdef";
    Object.assign(deck.layouts.封面, cover);
    writeFileSync(join(dir, "deck.forge"), JSON.stringify(deck, null, 2) + "\n");
  };

  test("改名：deck.forge 里只换这个版式的名字，顺序和别的字一个不变；用它的页面一起换；记成「版式改名」；撤销逐字节回到原样，重做再改过去", () =>
    withDeck(async deck => {
      useInner(deck.dir, STORES);
      const before = files(deck.dir);
      const done = await rename(deck, "内页", "正文页");
      expect(done.status).toBe(200);
      expect(done.body.files.sort()).toEqual(["deck.forge", SUMMARY, STORES].sort());
      const renamed = {
        ...before,
        "deck.forge": before["deck.forge"]!.replace('"内页": {', '"正文页": {'),
        [SUMMARY]: before[SUMMARY]!.replace('"layout": "内页"', '"layout": "正文页"'),
        [STORES]: before[STORES]!.replace('"layout": "内页"', '"layout": "正文页"'),
      };
      expect(files(deck.dir)).toEqual(renamed);
      expect(Object.keys(raw(deck.dir, "deck.forge").layouts)).toEqual(["正文页", "封面"]);
      expect((await deck.call("GET", "/api/changes")).body.changes.at(-1)).toMatchObject({
        what: "版式改名",
        label: "「内页」→「正文页」",
        page: "版式 正文页",
        file: "deck.forge",
        layout: "正文页",
      });
      expect(text(deck.dir, "review/changes.md")).toMatch(
        /### 版式 正文页（deck\.forge）\n\n- \[版式改名\] 「内页」→「正文页」（编号 /,
      );
      const undone = await deck.call("POST", "/api/undo");
      expect([undone.status, undone.body.files.sort()]).toEqual([
        200,
        ["deck.forge", SUMMARY, STORES].sort(),
      ]);
      expect(files(deck.dir)).toEqual(before);
      expect((await deck.call("POST", "/api/redo")).status).toBe(200);
      expect(files(deck.dir)).toEqual(renamed);
      expect(
        (await deck.call("GET", `/api/page?file=${encodeURIComponent(SUMMARY)}`)).body.secs[0],
      ).toContain('data-master data-layout="正文页"');
    }));

  test("导入过模板、版式没写 from：写上 from 记着原来的名字；再改名、已经写了 from 的都不动它；撤销拿掉写上的 from", () =>
    withDeck(async deck => {
      imported(deck.dir, { from: "Title Slide" });
      const before = text(deck.dir, "deck.forge");
      expect((await rename(deck, "内页", "正文页")).status).toBe(200);
      expect(Object.entries(raw(deck.dir, "deck.forge").layouts.正文页)[0]).toEqual([
        "from",
        "内页",
      ]);
      expect((await rename(deck, "正文页", "主页")).status).toBe(200);
      expect((await rename(deck, "封面", "首页")).status).toBe(200);
      const layouts = raw(deck.dir, "deck.forge").layouts;
      expect([layouts.主页.from, layouts.首页.from]).toEqual(["内页", "Title Slide"]);
      for (let k = 0; k < 3; k++) expect((await deck.call("POST", "/api/undo")).status).toBe(200);
      expect(text(deck.dir, "deck.forge")).toBe(before);
    }));

  test("没导入过模板的稿子改名不写 from", () =>
    withDeck(async deck => {
      expect((await rename(deck, "内页", "正文页")).status).toBe(200);
      expect(raw(deck.dir, "deck.forge").layouts.正文页.from).toBeUndefined();
    }));

  test("不改的情况：新名字空的、只有空格、和别的版式重名、原来的版式已经不在了，都是 409 说清楚，文件和改动记录一字不动；和原名一样什么都不做；名字前后的空格去掉", () =>
    withDeck(async deck => {
      const before = files(deck.dir);
      const said = async (layout: string, value: string) => {
        const got = await rename(deck, layout, value);
        return [got.status, got.body.error];
      };
      expect(await said("内页", "")).toEqual([409, "版式的新名字是空的，写一个名字"]);
      expect(await said("内页", "   ")).toEqual([409, "版式的新名字是空的，写一个名字"]);
      expect(await said("内页", "封面")).toEqual([409, "已经有叫「封面」的版式了，换一个名字"]);
      expect(await said("尾页", "结尾")).toEqual([
        409,
        "deck.forge 里没有叫「尾页」的版式了，等页面换上新内容再改。有的是：内页、封面",
      ]);
      const same = await rename(deck, "内页", "内页");
      expect([same.status, same.body.change]).toEqual([200, null]);
      expect(files(deck.dir)).toEqual(before);
      expect(existsSync(join(deck.dir, "review/changes.json"))).toBe(false);
      expect(
        (await change(deck, { file: SUMMARY, op: "rename", layout: "内页", value: "x" })).status,
      ).toBe(400);
      expect((await change(deck, { file: "deck.forge", op: "rename", value: "x" })).status).toBe(
        400,
      );
      expect((await rename(deck, "内页", "  正文页 ")).status).toBe(200);
      expect(Object.keys(raw(deck.dir, "deck.forge").layouts)).toEqual(["正文页", "封面"]);
    }));

  test("撤销、重做时名字对不上：原来的名字被别的版式占了、改后的版式不在了，409 说清楚，文件和改动记录一字不动", () =>
    withDeck(async deck => {
      const outside = (edit: (layouts: Record<string, unknown>) => Record<string, unknown>) => {
        const now = raw(deck.dir, "deck.forge");
        now.layouts = edit(now.layouts);
        writeFileSync(join(deck.dir, "deck.forge"), JSON.stringify(now, null, 2) + "\n");
      };
      const untouched = async (path: string, error: string) => {
        const before = files(deck.dir),
          history = text(deck.dir, "review/changes.json");
        const got = await deck.call("POST", path);
        expect([got.status, got.body.error]).toEqual([409, error]);
        expect(files(deck.dir)).toEqual(before);
        expect(text(deck.dir, "review/changes.json")).toBe(history);
      };
      expect((await rename(deck, "内页", "正文页")).status).toBe(200);
      outside(l => ({ ...l, 内页: { zh: [], en: [] } }));
      await untouched("/api/undo", "已经有叫「内页」的版式了，撤销不了。先把那个版式改个名");
      outside(({ 内页: _, 正文页: body, ...rest }) => ({ 主页: body, ...rest }));
      await untouched(
        "/api/undo",
        "deck.forge 里没有叫「正文页」的版式了，撤销不了。有的是：主页、封面",
      );
      outside(({ 主页: body, ...rest }) => ({ 正文页: body, ...rest }));
      expect((await deck.call("POST", "/api/undo")).status).toBe(200);
      outside(({ 内页: body, ...rest }) => ({ 首页: body, ...rest }));
      await untouched(
        "/api/redo",
        "deck.forge 里没有叫「内页」的版式了，重做不了。有的是：首页、封面",
      );
    }));

  test("改名前在这个版式里改过的、给页面换成这个版式的，改名后还能从改动历史里一条一条撤掉", () =>
    withDeck(async deck => {
      const before = files(deck.dir);
      const tag = (
        await change(deck, {
          file: "deck.forge",
          layout: "内页",
          lang: "zh",
          id: "tag",
          op: "text",
          value: "改过的角标",
        })
      ).body.change.id;
      const moved = (await change(deck, { file: STORES, op: "layout", value: "内页" })).body.change
        .id;
      expect((await rename(deck, "内页", "正文页")).status).toBe(200);
      const listed = (await deck.call("GET", "/api/changes")).body;
      expect(listed.changes.map((c: Record<string, string>) => [c.what, c.page, c.label])).toEqual([
        ["改字", "版式 正文页", ""],
        ["换版式", "stores", "「无」→「正文页」"],
        ["版式改名", "版式 正文页", "「内页」→「正文页」"],
      ]);
      expect(listed.gone).toEqual([]);
      expect((await deck.call("POST", "/api/undo", { id: tag })).status).toBe(200);
      expect(inLayout(deck.dir, "正文页", "zh", "tag").tbox).toBe("内页角标");
      expect((await deck.call("POST", "/api/undo", { id: moved })).status).toBe(200);
      expect(raw(deck.dir, STORES).layout).toBeUndefined();
      expect((await deck.call("POST", "/api/undo")).status).toBe(200);
      expect(files(deck.dir)).toEqual(before);
    }));

  test("预览改名：文件不动；画出来的母版视图、页面都是新名字；带回改了名的页面；名字里的 <、&、引号不当成网页标签", () =>
    withDeck(async deck => {
      const before = files(deck.dir);
      const name = `<b>"甲&乙"</b>`;
      const seen = await deck.call("POST", "/api/preview", {
        file: "deck.forge",
        ops: [{ file: "deck.forge", layout: "内页", op: "rename", value: name }],
      });
      expect([seen.status, seen.body.failed]).toEqual([200, null]);
      expect(files(deck.dir)).toEqual(before);
      const escaped = "&lt;b&gt;&quot;甲&amp;乙&quot;&lt;/b&gt;";
      expect(
        seen.body.secs.filter((s: string) =>
          s.includes(`data-layer="layout" data-name="${escaped}"`),
        ).length,
      ).toBe(2);
      expect(seen.body.secs.find((s: string) => s.includes(`data-file="${SUMMARY}"`))).toContain(
        `data-master data-layout="${escaped}"`,
      );
      expect(seen.body.secs.join("")).not.toContain("<b>");
      expect(Object.keys(seen.body.raw.layouts)).toEqual([name, "封面"]);
      expect(seen.body.raws[SUMMARY].layout).toBe(name);
      const taken = await deck.call("POST", "/api/preview", {
        file: "deck.forge",
        ops: [{ file: "deck.forge", layout: "内页", op: "rename", value: "封面" }],
      });
      expect(taken.body.failed).toEqual({ at: 0, error: "已经有叫「封面」的版式了，换一个名字" });
    }));

  test("AI 在外面同时改了 deck.forge 别处、页面里的字：改名照样写，外面改的都留着；带回的版本号接着能给改了名的页面换版式", () =>
    withDeck(async deck => {
      useInner(deck.dir, STORES);
      const revs = (await deck.call("GET", "/api/edit")).body.revs;
      const outside = raw(deck.dir, "deck.forge");
      outside.layouts.封面.zh[0].fill = "#accent2";
      writeFileSync(join(deck.dir, "deck.forge"), JSON.stringify(outside, null, 2) + "\n");
      const page = raw(deck.dir, STORES);
      page.zh.blocks[0].tbox = "AI 改的";
      writeFileSync(join(deck.dir, STORES), JSON.stringify(page, null, 2) + "\n");
      const done = await deck.call("POST", "/api/edit", {
        file: "deck.forge",
        rev: revs["deck.forge"],
        layout: "内页",
        op: "rename",
        value: "正文页",
        revs,
      });
      expect(done.status).toBe(200);
      expect(inLayout(deck.dir, "封面", "zh", "hero").fill).toBe("#accent2");
      expect([raw(deck.dir, STORES).layout, raw(deck.dir, STORES).zh.blocks[0].tbox]).toEqual([
        "正文页",
        "AI 改的",
      ]);
      expect(Object.keys(done.body.revs).sort()).toEqual(["deck.forge", SUMMARY].sort());
      expect(
        (
          await deck.call("POST", "/api/edit", {
            file: SUMMARY,
            rev: done.body.revs[SUMMARY],
            op: "layout",
            value: "封面",
          })
        ).status,
      ).toBe(200);
      expect(
        (
          await deck.call("POST", "/api/edit", {
            file: STORES,
            rev: revs[STORES],
            op: "layout",
            value: "封面",
          })
        ).status,
      ).toBe(409);
      const clash = await deck.call("POST", "/api/edit", {
        file: "deck.forge",
        rev: done.body.rev,
        layout: "封面",
        lang: "zh",
        id: "hero",
        op: "fill",
        value: "#accent4",
      });
      expect(clash.status).toBe(409);
      expect(inLayout(deck.dir, "封面", "zh", "hero").fill).toBe("#accent2");
    }));
});

describe("forge 版新建、复制、删除版式", () => {
  const DECK = "deck.forge";
  const STORES = "pages/03-stores.forge";
  const op = (deck: Deck, body: Record<string, unknown>) => change(deck, { file: DECK, ...body });
  const names = (dir: string) => Object.keys(raw(dir, DECK).layouts);
  const rewrite = (dir: string, file: string, edit: (body: Record<string, any>) => void) => {
    const body = raw(dir, file);
    edit(body);
    writeFileSync(join(dir, file), JSON.stringify(body, null, 2) + "\n");
  };
  const listed = async (deck: Deck) => (await deck.call("GET", "/api/changes")).body;
  const refused = async (deck: Deck, call: () => Promise<Reply>) => {
    const before = files(deck.dir),
      log = existsSync(join(deck.dir, "review/changes.json"))
        ? text(deck.dir, "review/changes.json")
        : null;
    const got = await call();
    expect(files(deck.dir)).toEqual(before);
    expect(
      existsSync(join(deck.dir, "review/changes.json"))
        ? text(deck.dir, "review/changes.json")
        : null,
    ).toBe(log);
    return [got.status, got.body.error];
  };
  const undo = (deck: Deck, body?: unknown) => deck.call("POST", "/api/undo", body);
  const redo = (deck: Deck) => deck.call("POST", "/api/redo");
  const shownLayers = async (deck: Deck) =>
    (await deck.call("GET", `/api/page?file=${DECK}`)).body.secs.filter(
      (s: string) => s.includes("data-layer=") && s.includes('lang="zh"'),
    ) as string[];

  test("新建：空版式排在选中的那个后面，别的字一个不变，显示母版；记成「新建版式」；撤销逐字节回到原样，重做再加上", () =>
    withDeck(async deck => {
      const before = files(deck.dir);
      const done = await op(deck, { op: "layout-add", layout: "内页", value: "版式 1" });
      expect([done.status, done.body.files]).toEqual([200, [DECK]]);
      expect(names(deck.dir)).toEqual(["内页", "版式 1", "封面"]);
      const after = files(deck.dir);
      expect(after).toEqual({
        ...before,
        [DECK]: before[DECK]!.replace(
          '    "封面": {',
          '    "版式 1": {\n      "zh": [],\n      "en": []\n    },\n    "封面": {',
        ),
      });
      const fresh = (await shownLayers(deck)).find(s => s.includes('data-name="版式 1"'))!;
      expect(fresh).toContain('data-id="logo" data-master');
      expect((await listed(deck)).changes.at(-1)).toMatchObject({
        what: "新建版式",
        label: "「版式 1」",
        page: "版式 版式 1",
        file: DECK,
        layout: "版式 1",
      });
      expect(text(deck.dir, "review/changes.md")).toContain("- [新建版式] 「版式 1」（编号 ");
      expect((await undo(deck)).status).toBe(200);
      expect(files(deck.dir)).toEqual(before);
      expect((await redo(deck)).status).toBe(200);
      expect(files(deck.dir)).toEqual(after);
    }));

  test("新建时没选中版式（在母版上）排在最后；稿子原来一个版式都没有也能建，撤销后连 layouts 都不留", () =>
    withDeck(async deck => {
      expect((await op(deck, { op: "layout-add", value: "尾页" })).status).toBe(200);
      expect(names(deck.dir)).toEqual(["内页", "封面", "尾页"]);
      rewrite(deck.dir, SUMMARY, page => delete page.layout);
      rewrite(deck.dir, DECK, body => delete body.layouts);
      const before = files(deck.dir);
      expect((await op(deck, { op: "layout-add", value: "版式 1" })).status).toBe(200);
      expect(raw(deck.dir, DECK).layouts).toEqual({ "版式 1": { zh: [], en: [] } });
      expect((await undo(deck)).status).toBe(200);
      expect(files(deck.dir)).toEqual(before);
    }));

  test("复制：排在原版式后面，底色、底图、显不显示母版、两种语言的块都一样；块换成没人用的新 id，两种语言里还是同一个，组里的也换；from、keep 不动；记成「复制版式」", () =>
    withDeck(async deck => {
      rewrite(deck.dir, DECK, body => {
        const group = {
          id: "pair",
          group: [
            { id: "left", rect: "", bbox: [0, 0, 10, 10], from: 12 },
            { id: "inner", group: [{ id: "deep", rect: "", bbox: [20, 0, 10, 10] }] },
          ],
        };
        body.layouts.封面 = {
          bg_color: "#222222",
          bg_image: "assets/logo.svg",
          master: false,
          zh: [...body.layouts.封面.zh, group],
          en: [group, ...body.layouts.封面.en],
        };
        body.layouts.内页.zh.push({ id: "hero_2", rect: "", bbox: [0, 0, 1, 1] });
      });
      rewrite(deck.dir, STORES, page =>
        page.zh.blocks.push({ id: "left_2", rect: "", bbox: [0, 0, 1, 1] }),
      );
      const before = files(deck.dir);
      const done = await op(deck, { op: "layout-copy", layout: "封面", value: "封面 副本" });
      expect(done.status).toBe(200);
      expect(names(deck.dir)).toEqual(["内页", "封面", "封面 副本"]);
      const { 封面: was, "封面 副本": twin, 内页: inner } = raw(deck.dir, DECK).layouts;
      const ids = (list: Record<string, any>[]): string[] =>
        list.flatMap(b => [b.id, ...(b.group ? ids(b.group) : [])]);
      const bare = (v: unknown) =>
        JSON.parse(JSON.stringify(v, (k, x) => (k === "id" ? undefined : x)));
      expect(bare(twin)).toEqual(bare(was));
      const [zh, en] = [ids(twin.zh), ids(twin.en)];
      expect(new Set(zh)).toEqual(new Set(en));
      expect(ids(was.zh).map((id, k) => [id, zh[k]])).toEqual(
        ids(was.zh).map(id => [id, en[ids(was.en).indexOf(id)]]),
      );
      const others = [
        raw(deck.dir, DECK).master.zh,
        inner.zh,
        was.zh,
        raw(deck.dir, STORES).zh.blocks,
      ].flatMap(ids);
      expect(zh.filter(id => others.includes(id))).toEqual([]);
      expect((await shownLayers(deck)).map(s => /data-name="([^"]*)"/.exec(s)?.[1])).toEqual([
        undefined,
        "内页",
        "封面",
        "封面 副本",
      ]);
      expect((await listed(deck)).changes.at(-1)).toMatchObject({
        what: "复制版式",
        label: "「封面」→「封面 副本」",
      });
      expect(text(deck.dir, "review/changes.md")).toContain(
        "- [复制版式] 「封面」→「封面 副本」（编号 ",
      );
      const after = files(deck.dir);
      expect((await undo(deck)).status).toBe(200);
      expect(files(deck.dir)).toEqual(before);
      expect((await redo(deck)).status).toBe(200);
      expect(files(deck.dir)).toEqual(after);
    }));

  test("复制出来的版式认回模板：原版式有 from 就照抄；没有而稿子导入过模板，写原名；没导入过的不写", () =>
    withDeck(async deck => {
      expect(
        (await op(deck, { op: "layout-copy", layout: "内页", value: "内页 副本" })).status,
      ).toBe(200);
      expect(raw(deck.dir, DECK).layouts["内页 副本"].from).toBeUndefined();
      rewrite(deck.dir, DECK, body => {
        body.imported = "0123456789abcdef";
        body.layouts.封面.from = { name: "Title Slide", nth: 2 };
      });
      expect(
        (await op(deck, { op: "layout-copy", layout: "内页", value: "内页 副本 2" })).status,
      ).toBe(200);
      expect(
        (await op(deck, { op: "layout-copy", layout: "封面", value: "封面 副本" })).status,
      ).toBe(200);
      const layouts = raw(deck.dir, DECK).layouts;
      expect([layouts["内页 副本 2"].from, layouts.内页.from, layouts["封面 副本"].from]).toEqual([
        "内页",
        undefined,
        { name: "Title Slide", nth: 2 },
      ]);
    }));

  test("删除：没页面用的拿掉，记成「删除版式」；撤销逐字节回到原样，顺序也回来；有页面用的删不掉，说第几页在用，文件和记录一字不动", () =>
    withDeck(async deck => {
      rewrite(deck.dir, STORES, page => (page.layout = "内页"));
      const before = files(deck.dir);
      expect(await refused(deck, () => op(deck, { op: "layout-del", layout: "内页" }))).toEqual([
        409,
        "第 2、3 页在用「内页」，删不了。先给它们换版式",
      ]);
      const moved = [SUMMARY, STORES];
      for (const file of moved)
        expect((await change(deck, { file, op: "layout", value: "封面" })).status).toBe(200);
      const free = files(deck.dir);
      expect((await op(deck, { op: "layout-del", layout: "内页" })).status).toBe(200);
      expect(names(deck.dir)).toEqual(["封面"]);
      expect((await shownLayers(deck)).length).toBe(2);
      expect((await listed(deck)).changes.at(-1)).toMatchObject({
        what: "删除版式",
        label: "「内页」",
      });
      expect(text(deck.dir, "review/changes.md")).toContain(
        "### 现在稿子里没有的版式 内页（deck.forge）\n\n- [删除版式] 「内页」（编号 ",
      );
      expect((await undo(deck)).status).toBe(200);
      expect(files(deck.dir)).toEqual(free);
      for (const _ of moved) expect((await undo(deck)).status).toBe(200);
      expect(files(deck.dir)).toEqual(before);
    }));

  test("deck.forge 不是照 fmt 的样子排的：新建、复制、删除撤销后还是逐字节回到原样", () =>
    withDeck(async deck => {
      const tight = JSON.stringify(raw(deck.dir, DECK));
      const loose = JSON.stringify(raw(deck.dir, DECK), null, 5).replaceAll('": ', '"  :   ');
      for (const body of [tight, loose]) {
        writeFileSync(join(deck.dir, DECK), body);
        for (const todo of [
          { op: "layout-add", layout: "内页", value: "x" },
          { op: "layout-copy", layout: "内页", value: "y" },
          { op: "layout-del", layout: "封面" },
        ]) {
          expect((await op(deck, todo)).status).toBe(200);
          expect((await undo(deck)).status).toBe(200);
          expect(text(deck.dir, DECK)).toBe(body);
        }
      }
    }));

  test("新建、改名、给页面换上它，再一步步撤销、重做，每一步文件都和当时一样", () =>
    withDeck(async deck => {
      const steps = [
        () => op(deck, { op: "layout-add", layout: "内页", value: "版式 1" }),
        () => op(deck, { op: "rename", layout: "版式 1", value: "过渡页" }),
        () => change(deck, { file: STORES, op: "layout", value: "过渡页" }),
        () => op(deck, { op: "layout-copy", layout: "内页", value: "内页 副本" }),
        () => op(deck, { op: "layout-del", layout: "封面" }),
        () => op(deck, { op: "rename", layout: "内页", value: "正文页" }),
      ];
      const seen = [files(deck.dir)];
      for (const step of steps) {
        expect((await step()).status).toBe(200);
        seen.push(files(deck.dir));
      }
      for (let k = steps.length - 1; k >= 0; k--) {
        expect((await undo(deck)).status).toBe(200);
        expect(files(deck.dir)).toEqual(seen[k]!);
      }
      for (let k = 1; k <= steps.length; k++) {
        expect((await redo(deck)).status).toBe(200);
        expect(files(deck.dir)).toEqual(seen[k]!);
      }
    }));

  test("做不了的说清楚，文件和记录一字不动：名字空、名字占了、版式不在了、没写该写的", () =>
    withDeck(async deck => {
      expect(await refused(deck, () => op(deck, { op: "layout-add", value: " " }))).toEqual([
        409,
        "版式的新名字是空的，写一个名字",
      ]);
      expect(await refused(deck, () => op(deck, { op: "layout-add", value: "封面" }))).toEqual([
        409,
        "已经有叫「封面」的版式了，换一个名字",
      ]);
      expect(
        await refused(deck, () => op(deck, { op: "layout-copy", layout: "内页", value: "封面" })),
      ).toEqual([409, "已经有叫「封面」的版式了，换一个名字"]);
      for (const todo of [{ op: "layout-copy", value: "x" }, { op: "layout-del" }]) {
        expect(await refused(deck, () => op(deck, { ...todo, layout: "尾页" }))).toEqual([
          409,
          "deck.forge 里没有叫「尾页」的版式了，等页面换上新内容再改。有的是：内页、封面",
        ]);
        expect((await refused(deck, () => op(deck, todo)))[0]).toBe(400);
      }
      expect((await refused(deck, () => op(deck, { op: "layout-add" })))[0]).toBe(400);
      expect(
        (
          await refused(deck, () => change(deck, { file: SUMMARY, op: "layout-add", value: "x" }))
        )[0],
      ).toBe(400);
    }));

  test("撤销、重做时对不上：版式有页面用了、里面又改过了、名字被占了、块 id 和别处重名了、版式不在了，都拒掉说清楚", () =>
    withDeck(async deck => {
      expect((await op(deck, { op: "layout-add", layout: "内页", value: "版式 1" })).status).toBe(
        200,
      );
      rewrite(deck.dir, STORES, page => (page.layout = "版式 1"));
      expect(await refused(deck, () => undo(deck))).toEqual([
        409,
        "第 3 页在用「版式 1」，撤销不了。先给它换版式",
      ]);
      rewrite(deck.dir, STORES, page => delete page.layout);
      rewrite(deck.dir, DECK, body =>
        body.layouts["版式 1"].zh.push({ id: "mine", rect: "", bbox: [0, 0, 1, 1] }),
      );
      expect(await refused(deck, () => undo(deck))).toEqual([
        409,
        "版式「版式 1」在这之后又改过了，撤销不了。先把它改回去，或者不撤销这一条",
      ]);
      rewrite(deck.dir, DECK, body => delete body.layouts["版式 1"]);
      expect(await refused(deck, () => undo(deck))).toEqual([
        409,
        "deck.forge 里没有叫「版式 1」的版式了，撤销不了。有的是：内页、封面",
      ]);

      expect((await op(deck, { op: "layout-del", layout: "封面" })).status).toBe(200);
      rewrite(deck.dir, DECK, body => (body.layouts.封面 = { zh: [], en: [] }));
      expect(await refused(deck, () => undo(deck))).toEqual([
        409,
        "已经有叫「封面」的版式了，撤销不了。先把那个版式改个名",
      ]);
      rewrite(deck.dir, DECK, body => {
        delete body.layouts.封面;
        body.master.zh.push({ id: "hero", rect: "", bbox: [0, 0, 1, 1] });
      });
      expect(await refused(deck, () => undo(deck))).toEqual([
        409,
        "版式「封面」里的块 hero 和母版里的重名了，撤销不了。先把那一块的 id 改掉",
      ]);
      rewrite(deck.dir, DECK, body => body.master.zh.pop());
      expect((await undo(deck)).status).toBe(200);
      rewrite(deck.dir, STORES, page => (page.layout = "封面"));
      expect(await refused(deck, () => redo(deck))).toEqual([
        409,
        "第 3 页在用「封面」，重做不了。先给它换版式",
      ]);
    }));

  test("删掉的版式和后来新建的同名版式不混：新的改了名，删除那一条撤回来还是原来的名字", () =>
    withDeck(async deck => {
      const gone = (await op(deck, { op: "layout-del", layout: "封面" })).body.change.id;
      expect((await op(deck, { op: "layout-add", value: "封面" })).status).toBe(200);
      expect((await op(deck, { op: "rename", layout: "封面", value: "尾页" })).status).toBe(200);
      expect((await undo(deck, { id: gone })).status).toBe(200);
      expect(names(deck.dir).sort()).toEqual(["内页", "尾页", "封面"].sort());
      expect(inLayout(deck.dir, "封面", "zh", "hero")).toBeTruthy();
    }));

  test("预览：文件不动；新建再改名、复制、删除连起来画出来的就是最后的样子；页面能马上换上新版式", () =>
    withDeck(async deck => {
      const before = files(deck.dir);
      const seen = await deck.call("POST", "/api/preview", {
        file: DECK,
        ops: [
          { file: DECK, op: "layout-add", layout: "内页", value: "版式 1" },
          { file: DECK, op: "rename", layout: "版式 1", value: "过渡页" },
          { file: DECK, op: "layout-copy", layout: "内页", value: "内页 副本" },
          { file: SUMMARY, op: "layout", value: "过渡页" },
          { file: DECK, op: "layout-del", layout: "内页" },
        ],
      });
      expect([seen.status, seen.body.failed]).toEqual([200, null]);
      expect(files(deck.dir)).toEqual(before);
      expect(Object.keys(seen.body.raw.layouts)).toEqual(["内页 副本", "过渡页", "封面"]);
      expect(
        seen.body.secs
          .filter((s: string) => s.includes('data-layer="layout"') && s.includes('lang="zh"'))
          .map((s: string) => /data-name="([^"]*)"/.exec(s)![1]),
      ).toEqual(["内页 副本", "过渡页", "封面"]);
      const used = await deck.call("POST", "/api/preview", {
        file: DECK,
        ops: [{ file: DECK, op: "layout-del", layout: "内页" }],
      });
      expect(used.body.failed).toEqual({
        at: 0,
        error: "第 2 页在用「内页」，删不了。先给它换版式",
      });
    }));

  test("别的程序同时改了 deck.forge：改的是别处就照样写、都留着；改的正是要删的那个版式就不删，说一声", () =>
    withDeck(async deck => {
      const rev = (await deck.call("GET", "/api/edit")).body.revs[DECK];
      rewrite(deck.dir, DECK, body => (body.layouts.封面.zh[0].fill = "#accent2"));
      const added = await deck.call("POST", "/api/edit", {
        file: DECK,
        rev,
        op: "layout-add",
        layout: "内页",
        value: "版式 1",
      });
      expect(added.status).toBe(200);
      expect(names(deck.dir)).toEqual(["内页", "版式 1", "封面"]);
      expect(
        await refused(deck, () =>
          deck.call("POST", "/api/edit", {
            file: DECK,
            rev: added.body.rev,
            op: "layout-del",
            layout: "封面",
          }),
        ),
      ).toEqual([409, "版式「封面」在外面改过了，没删。等页面换上新内容再改"]);
      expect(inLayout(deck.dir, "封面", "zh", "hero").fill).toBe("#accent2");
      expect(
        (
          await deck.call("POST", "/api/edit", {
            file: DECK,
            rev: added.body.rev,
            op: "layout-del",
            layout: "版式 1",
          })
        ).status,
      ).toBe(200);
    }));
});
