import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ForgeService } from "../../src/forge/serve.ts";
import { cleanUp, copyDemo, tempDir, until } from "../harness.ts";

afterAll(cleanUp);

const PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

type Reply = { status: number; body: Record<string, any> };
type Deck = {
  dir: string;
  base: string;
  call: (method: string, path: string, body?: unknown) => Promise<Reply>;
  stop: () => void;
};

async function open(ip = "127.0.0.1"): Promise<Deck> {
  const dir = tempDir("forge-edit-");
  copyDemo(dir);
  const service = new ForgeService(dir);
  await service.start();
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: req => service.handle(req, ip),
  });
  const base = `http://127.0.0.1:${server.port}`;
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, {
      method,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as Record<string, any> };
  };
  return { dir, base, call, stop: () => server.stop(true) };
}

const text = (dir: string, file: string) => readFileSync(join(dir, file), "utf8");
const raw = (dir: string, file: string) => JSON.parse(text(dir, file));
const block = (dir: string, file: string, lang: string, id: string) => {
  const r = raw(dir, file);
  return (file === "deck.forge" ? r.master[lang] : r[lang].blocks).find(
    (b: { id: string }) => b.id === id,
  );
};
const changedLines = (before: string, after: string) => {
  const a = before.split("\n"),
    b = after.split("\n");
  return b.map((line, k) => (line === a[k] ? null : line)).filter(x => x !== null);
};

async function change(
  deck: Deck,
  file: string,
  lang: string,
  id: string,
  op: string,
  more: Record<string, unknown> = {},
): Promise<Reply> {
  const { body } = await deck.call("GET", "/api/edit");
  return deck.call("POST", "/api/edit", { file, rev: body.revs[file], lang, id, op, ...more });
}

async function withDeck(run: (deck: Deck) => Promise<void>, ip?: string): Promise<void> {
  const deck = await open(ip);
  try {
    await run(deck);
  } finally {
    deck.stop();
  }
}

const SUMMARY = "pages/02-summary.forge";

describe("forge 版按块 id 改稿", () => {
  test("改字只改这种语言，整块换成段落和 runs；文件里只有那一行变", () =>
    withDeck(async deck => {
      const before = text(deck.dir, SUMMARY);
      const value = [
        { text: "华东 8 家", list: "ul" },
        { runs: [{ text: "华南 ", st: "bold" }, { text: "4 家" }] },
      ];
      const done = await change(deck, SUMMARY, "zh", "c1-body", "text", { value });
      expect(done.status).toBe(200);
      expect(block(deck.dir, SUMMARY, "zh", "c1-body").tbox).toEqual(value);
      expect(block(deck.dir, SUMMARY, "en", "c1-body").tbox).toBe(
        "8 in East China, 4 in South China. Shanghai and Shenzhen open first.",
      );
      expect(changedLines(before, text(deck.dir, SUMMARY))).toHaveLength(1);
      expect(done.body.change).toMatchObject({
        op: "text",
        file: SUMMARY,
        lang: "zh",
        block: "c1-body",
        steps: [
          {
            lang: "zh",
            key: "tbox",
            old: "华东 8 家，华南 4 家。上半年先开上海和深圳。",
            new: value,
          },
        ],
      });

      const shape = await change(deck, "pages/04-sales.forge", "en", "check", "text", {
        value: "Pending finance",
      });
      expect(shape.status).toBe(200);
      expect(block(deck.dir, "pages/04-sales.forge", "en", "check").rect).toBe("Pending finance");

      const master = await change(deck, "deck.forge", "zh", "foot", "text", {
        value: "云杉咖啡  2027 年计划",
      });
      expect(master.status).toBe(200);
      expect(block(deck.dir, "deck.forge", "zh", "foot").tbox).toBe("云杉咖啡  2027 年计划");
      expect(block(deck.dir, "deck.forge", "en", "foot").tbox).toBe(
        "Spruce Coffee  2027 store plan",
      );
    }));

  test("改位置大小：两种语言原来一样就一起动，原来不一样只动这一种", () =>
    withDeck(async deck => {
      expect(
        (await change(deck, SUMMARY, "zh", "c1", "bbox", { value: [60, 150, 260, 290] })).status,
      ).toBe(200);
      expect(block(deck.dir, SUMMARY, "zh", "c1").bbox).toEqual([60, 150, 260, 290]);
      expect(block(deck.dir, SUMMARY, "en", "c1").bbox).toEqual([60, 150, 260, 290]);

      const r = raw(deck.dir, SUMMARY);
      r.en.blocks.find((b: { id: string }) => b.id === "c1").bbox = [60, 150, 300, 290];
      writeFileSync(join(deck.dir, SUMMARY), JSON.stringify(r));
      expect(
        (await change(deck, SUMMARY, "zh", "c1", "bbox", { value: [70, 150, 260, 290] })).status,
      ).toBe(200);
      expect(block(deck.dir, SUMMARY, "zh", "c1").bbox).toEqual([70, 150, 260, 290]);
      expect(block(deck.dir, SUMMARY, "en", "c1").bbox).toEqual([60, 150, 300, 290]);

      expect(
        (await change(deck, SUMMARY, "zh", "c1", "bbox", { value: [1, 2, -3, 4] })).status,
      ).toBe(400);
    }));

  test("删块两种语言一起删", () =>
    withDeck(async deck => {
      const done = await change(deck, SUMMARY, "en", "c3-body", "delete");
      expect(done.status).toBe(200);
      expect(block(deck.dir, SUMMARY, "zh", "c3-body")).toBeUndefined();
      expect(block(deck.dir, SUMMARY, "en", "c3-body")).toBeUndefined();
      expect(done.body.change.steps.map((s: { lang: string }) => s.lang)).toEqual(["en", "zh"]);
      expect((await change(deck, SUMMARY, "zh", "c3-body", "text", { value: "x" })).status).toBe(
        409,
      );
    }));

  test("加删段落：新段照着前一段的写法，只剩一段不让删", () =>
    withDeck(async deck => {
      const file = "pages/05-next.forge";
      expect((await change(deck, file, "zh", "steps", "para-add", { at: 1 })).status).toBe(200);
      const steps = block(deck.dir, file, "zh", "steps").tbox;
      expect(steps).toHaveLength(4);
      expect(steps[1]).toEqual({ list: "ol", space_after: 10, text: "" });
      expect(block(deck.dir, file, "en", "steps").tbox).toHaveLength(3);

      expect((await change(deck, file, "zh", "steps", "para-del", { at: 0 })).status).toBe(200);
      expect(
        block(deck.dir, file, "zh", "steps").tbox.map((p: { text: string }) => p.text),
      ).toEqual([
        "",
        "二月签下上海四个铺位，深圳三个进入谈判",
        "三月上海第一家店开业，开业后两周复盘",
      ]);

      expect(
        (await change(deck, SUMMARY, "zh", "title", "para-add", { at: 1, value: "第二段" })).status,
      ).toBe(200);
      expect(block(deck.dir, SUMMARY, "zh", "title").tbox).toEqual([
        { text: "2027 年开 12 家店，重心放在华东" },
        { text: "第二段" },
      ]);
      expect((await change(deck, SUMMARY, "zh", "sub", "para-del", { at: 0 })).status).toBe(409);
      expect((await change(deck, SUMMARY, "zh", "title", "para-del", { at: 5 })).status).toBe(400);
    }));

  test("加删表格行：两种语言按行号一起加删，新内容只放这一种语言，行高和表格框两边各自跟着变；撤销两边一起回", () =>
    withDeck(async deck => {
      const file = "pages/03-stores.forge";
      const before = text(deck.dir, file);
      const added = await change(deck, file, "zh", "stores", "row-add", {
        at: 6,
        value: { tr: ["南京", "1", "11 月起", "社区街铺"] },
      });
      expect(added.status).toBe(200);
      const zh = block(deck.dir, file, "zh", "stores"),
        en = block(deck.dir, file, "en", "stores");
      expect(zh.table[6]).toEqual({ tr: ["南京", "1", "11 月起", "社区街铺"] });
      expect(en.table[6]).toEqual({ tr: ["", "", "", ""] });
      expect([
        zh.table.length,
        en.table.length,
        zh.row_heights.length,
        en.row_heights.length,
      ]).toEqual([8, 8, 8, 8]);
      expect([zh.bbox, en.bbox]).toEqual([
        [56, 136, 848, 288],
        [56, 136, 848, 288],
      ]);
      expect(changedLines(before, text(deck.dir, file))).toHaveLength(2);
      expect((await deck.call("POST", "/api/undo")).status).toBe(200);
      expect(text(deck.dir, file)).toBe(before);

      expect((await change(deck, file, "en", "stores", "row-add", { at: 1 })).status).toBe(200);
      for (const lang of ["zh", "en"])
        expect(block(deck.dir, file, lang, "stores").table[1]).toEqual({
          tr: ["", "", "", ""],
          fill: "#accent1",
          st: "bold, #bg1",
        });
      expect((await change(deck, file, "en", "stores", "row-del", { at: 1 })).status).toBe(200);
      expect((await change(deck, file, "zh", "stores", "row-del", { at: 6 })).status).toBe(200);
      expect(
        block(deck.dir, file, "zh", "stores").table.map((r: { tr: string[] }) => r.tr[0]),
      ).toEqual(["城市", "上海", "深圳", "杭州", "苏州", "广州"]);
      expect(
        block(deck.dir, file, "en", "stores").table.map((r: { tr: string[] }) => r.tr[0]),
      ).toEqual(["City", "Shanghai", "Shenzhen", "Hangzhou", "Suzhou", "Guangzhou"]);
      expect(block(deck.dir, file, "en", "stores").bbox).toEqual([56, 136, 848, 216]);
    }));

  test("加删表格行：两种语言的行数原来就不一样，拒绝，文件不动", () =>
    withDeck(async deck => {
      const file = "pages/03-stores.forge";
      const r = raw(deck.dir, file);
      r.en.blocks.find((b: { id: string }) => b.id === "stores").table.pop();
      writeFileSync(join(deck.dir, file), JSON.stringify(r));
      const now = text(deck.dir, file);
      const done = await change(deck, file, "zh", "stores", "row-del", { at: 1 });
      expect(done.status).toBe(409);
      expect(done.body.error).toBe(
        "块 stores 的表格行数两种语言不一样（zh 7 行、en 6 行），没删。先把两边改成一样多的行",
      );
      expect(text(deck.dir, file)).toBe(now);
    }));

  test("加表格行：行写成 [格, 格] 的表格也能加，新行照这个写法", () =>
    withDeck(async deck => {
      const file = "pages/03-stores.forge";
      const r = raw(deck.dir, file);
      for (const lang of ["zh", "en"]) {
        const table = r[lang].blocks.find((b: { id: string }) => b.id === "stores");
        table.table = table.table.map((row: { tr: string[] }) => row.tr);
      }
      writeFileSync(join(deck.dir, file), JSON.stringify(r));
      expect((await change(deck, file, "zh", "stores", "row-add", { at: 2 })).status).toBe(200);
      expect(block(deck.dir, file, "zh", "stores").table[2]).toEqual(["", "", "", ""]);
      expect(block(deck.dir, file, "en", "stores").table[2]).toEqual(["", "", "", ""]);
      expect(
        (
          await change(deck, file, "zh", "stores", "row-add", {
            at: 1,
            value: ["南京", "1", "11 月起", "社区街铺"],
          })
        ).status,
      ).toBe(200);
      expect(block(deck.dir, file, "zh", "stores").table[1]).toEqual([
        "南京",
        "1",
        "11 月起",
        "社区街铺",
      ]);
      expect(
        (await change(deck, file, "zh", "stores", "row-add", { at: 1, value: "南京" })).status,
      ).toBe(400);
    }));

  test("换图：传上来的图存进 assets/，两种语言原来是同一张就一起换", () =>
    withDeck(async deck => {
      const file = "pages/01-cover.forge";
      const done = await change(deck, file, "zh", "mark", "image", {
        data: PNG,
        name: "新标志.png",
      });
      expect(done.status).toBe(200);
      expect(block(deck.dir, file, "zh", "mark").image).toBe("assets/新标志.png");
      expect(block(deck.dir, file, "en", "mark").image).toBe("assets/新标志.png");
      expect(existsSync(join(deck.dir, "assets", "新标志.png"))).toBe(true);

      expect(
        (await change(deck, file, "en", "mark", "image", { src: "assets/logo.svg" })).status,
      ).toBe(200);
      expect(block(deck.dir, file, "en", "mark").image).toBe("assets/logo.svg");
      expect((await change(deck, file, "zh", "mark", "image", { src: "../x.png" })).status).toBe(
        400,
      );
      expect(
        (await change(deck, file, "zh", "title", "image", { src: "assets/logo.svg" })).status,
      ).toBe(409);
    }));

  test("换填充：两种语言一起换，写 null 是不填色", () =>
    withDeck(async deck => {
      expect((await change(deck, SUMMARY, "zh", "c2", "fill", { value: "#accent2" })).status).toBe(
        200,
      );
      expect(block(deck.dir, SUMMARY, "zh", "c2").fill).toBe("#accent2");
      expect(block(deck.dir, SUMMARY, "en", "c2").fill).toBe("#accent2");
      expect((await change(deck, SUMMARY, "zh", "c2", "fill", { value: null })).status).toBe(200);
      expect(block(deck.dir, SUMMARY, "en", "c2").fill).toBe("none");
    }));
});

describe("forge 版改稿的撤销和重做", () => {
  test("按顺序撤销，撤完文件和改之前一个字节不差", () =>
    withDeck(async deck => {
      const before = text(deck.dir, SUMMARY);
      await change(deck, SUMMARY, "zh", "c1-body", "text", { value: "第一次" });
      await change(deck, SUMMARY, "zh", "c1", "fill", { value: null });
      await change(deck, SUMMARY, "zh", "c2", "delete");
      const first = await deck.call("POST", "/api/undo");
      expect(first.status).toBe(200);
      expect(first.body.change.op).toBe("delete");
      expect(block(deck.dir, SUMMARY, "en", "c2")).toEqual({
        id: "c2",
        rect: "",
        bbox: [344, 140, 272, 300],
        fill: "#bg2",
      });
      expect((await deck.call("POST", "/api/undo")).body.change.op).toBe("fill");
      expect((await deck.call("POST", "/api/undo")).body.change.op).toBe("text");
      expect(text(deck.dir, SUMMARY)).toBe(before);
      expect((await deck.call("POST", "/api/undo")).status).toBe(409);
      expect(JSON.parse(text(deck.dir, "review/changes.json")).undone).toHaveLength(3);
    }));

  test("重做把撤掉的按顺序改回来；撤了以后再改一处，就不能再重做", () =>
    withDeck(async deck => {
      await change(deck, SUMMARY, "zh", "c1-body", "text", { value: "第一次" });
      await change(deck, SUMMARY, "zh", "c1-body", "text", { value: "第二次" });
      const after = text(deck.dir, SUMMARY);
      await deck.call("POST", "/api/undo");
      await deck.call("POST", "/api/undo");
      expect((await deck.call("POST", "/api/redo")).body.change.steps[0].new).toBe("第一次");
      const redone = await deck.call("POST", "/api/redo");
      expect(redone.body.redo).toBeNull();
      expect(text(deck.dir, SUMMARY)).toBe(after);

      await deck.call("POST", "/api/undo");
      await change(deck, SUMMARY, "zh", "c2-body", "text", { value: "别的" });
      expect((await deck.call("POST", "/api/redo")).status).toBe(409);
      expect((await deck.call("GET", "/api/edit")).body.undo.block).toBe("c2-body");
    }));

  test("组里的块删了，撤销放回组里原来的位置", () =>
    withDeck(async deck => {
      const r = raw(deck.dir, SUMMARY);
      for (const lang of ["zh", "en"])
        r[lang].blocks.push({
          id: "pair",
          group: [
            { id: "left", rect: "", bbox: [0, 0, 10, 10] },
            { id: "right", rect: "", bbox: [20, 0, 10, 10] },
          ],
        });
      writeFileSync(join(deck.dir, SUMMARY), JSON.stringify(r));
      const before = text(deck.dir, SUMMARY);
      expect((await change(deck, SUMMARY, "zh", "left", "delete")).status).toBe(200);
      expect(block(deck.dir, SUMMARY, "en", "pair").group.map((b: { id: string }) => b.id)).toEqual(
        ["right"],
      );
      expect((await deck.call("POST", "/api/undo")).status).toBe(200);
      expect(raw(deck.dir, SUMMARY)).toEqual(JSON.parse(before));
    }));

  test("删了几块再不按顺序撤：放回原来的叠放位置；外面在最前面加了一块也不乱", () =>
    withDeck(async deck => {
      const ids = () => raw(deck.dir, SUMMARY).zh.blocks.map((b: { id: string }) => b.id);
      const before = ids();
      const title = await change(deck, SUMMARY, "zh", "title", "delete");
      const bar = await change(deck, SUMMARY, "zh", "c1-bar", "delete");
      expect((await deck.call("POST", "/api/undo", { id: title.body.change.id })).status).toBe(200);
      expect((await deck.call("POST", "/api/undo", { id: bar.body.change.id })).status).toBe(200);
      expect(ids()).toEqual(before);

      expect((await change(deck, SUMMARY, "zh", "c1-bar", "delete")).status).toBe(200);
      const r = raw(deck.dir, SUMMARY);
      r.zh.blocks.unshift({ id: "note", tbox: "外面加的一块", bbox: [56, 20, 200, 20] });
      writeFileSync(join(deck.dir, SUMMARY), JSON.stringify(r, null, 2));
      expect((await deck.call("POST", "/api/undo")).status).toBe(200);
      expect(ids()).toEqual(["note", ...before]);
    }));

  test("撤销的那一块在外面又改过了，撤不了，文件不动", () =>
    withDeck(async deck => {
      await change(deck, SUMMARY, "zh", "c1-body", "text", { value: "页面上改的" });
      const r = raw(deck.dir, SUMMARY);
      r.zh.blocks.find((b: { id: string }) => b.id === "c1-body").tbox = "AI 又改的";
      writeFileSync(join(deck.dir, SUMMARY), JSON.stringify(r));
      const now = text(deck.dir, SUMMARY);
      const done = await deck.call("POST", "/api/undo");
      expect(done.status).toBe(409);
      expect(done.body.error).toContain("c1-body");
      expect(text(deck.dir, SUMMARY)).toBe(now);
    }));
});

test("文件不是 fmt 排的：改字、删块、撤销、重做、全部替换，没动的块一个字节不变", () =>
  withDeck(async deck => {
    const quirks = (s: string) =>
      s.replaceAll('"st": "@', '"st" : "@').replace(/(\[\n\s+)(\d+),/g, "$1$2.0,");
    const r = raw(deck.dir, SUMMARY);
    const hand = quirks(JSON.stringify(r, null, 2)) + "\n";
    writeFileSync(join(deck.dir, SUMMARY), hand);
    const chunks = (["zh", "en"] as const).flatMap(lang =>
      (r[lang].blocks as { id: string }[]).map(b => ({
        key: `${lang} ${b.id}`,
        text: quirks(JSON.stringify(b, null, 2).split("\n").join("\n      ")),
      })),
    );
    const count = (s: string, part: string) => s.split(part).length - 1;
    const moved = (...touched: string[]) =>
      chunks
        .filter(
          c =>
            !touched.includes(c.key) &&
            count(text(deck.dir, SUMMARY), c.text) !== count(hand, c.text),
        )
        .map(c => c.key);
    expect(chunks.every(c => count(hand, c.text) > 0)).toBe(true);

    expect(
      (await change(deck, SUMMARY, "zh", "c1-body", "text", { value: "页面上改的" })).status,
    ).toBe(200);
    expect(moved("zh c1-body")).toEqual([]);
    expect((await change(deck, SUMMARY, "zh", "c2", "delete")).status).toBe(200);
    expect(moved("zh c1-body", "zh c2", "en c2")).toEqual([]);
    expect((await deck.call("POST", "/api/undo")).status).toBe(200);
    expect(moved("zh c1-body", "zh c2", "en c2")).toEqual([]);
    expect((await deck.call("POST", "/api/redo")).status).toBe(200);
    expect(moved("zh c1-body", "zh c2", "en c2")).toEqual([]);
    const replaced = await deck.call("POST", "/api/replace", {
      find: "华东",
      to: "东部",
      write: true,
    });
    expect(replaced.body.files).toContain(SUMMARY);
    expect(moved("zh c1-body", "zh c2", "en c2", "zh title")).toEqual([]);
    expect((await deck.call("POST", "/api/undo", { batch: replaced.body.batch })).status).toBe(200);
    expect((await deck.call("POST", "/api/undo")).status).toBe(200);
    expect((await deck.call("POST", "/api/undo")).status).toBe(200);
    expect(moved("zh c2", "en c2")).toEqual([]);
  }));

describe("外面同时改了同一个文件", () => {
  async function external(deck: Deck, id: string, value: string): Promise<string> {
    const { body } = await deck.call("GET", "/api/edit");
    const r = raw(deck.dir, SUMMARY);
    r.zh.blocks.find((b: { id: string }) => b.id === id).tbox = value;
    writeFileSync(join(deck.dir, SUMMARY), JSON.stringify(r, null, 1));
    return body.revs[SUMMARY];
  }

  test("改的是同一块：拒绝，说清楚是哪一块，外面的改动留着", () =>
    withDeck(async deck => {
      const seen = await external(deck, "c1-body", "AI 改的");
      const now = text(deck.dir, SUMMARY);
      const done = await deck.call("POST", "/api/edit", {
        file: SUMMARY,
        rev: seen,
        lang: "zh",
        id: "c1-body",
        op: "text",
        value: "页面上改的",
      });
      expect(done.status).toBe(409);
      expect(done.body.error).toBe(
        `${SUMMARY} 的 zh 里的块 c1-body 在外面改过了，没写。等页面换上新内容再改`,
      );
      expect(done.body.current).not.toBe(seen);
      expect(text(deck.dir, SUMMARY)).toBe(now);
    }));

  test("改的是别的块：照样写进去，外面的改动也在", () =>
    withDeck(async deck => {
      const seen = await external(deck, "c2-body", "AI 改的");
      const done = await deck.call("POST", "/api/edit", {
        file: SUMMARY,
        rev: seen,
        lang: "zh",
        id: "c1-body",
        op: "text",
        value: "页面上改的",
      });
      expect(done.status).toBe(200);
      expect(block(deck.dir, SUMMARY, "zh", "c2-body").tbox).toBe("AI 改的");
      expect(block(deck.dir, SUMMARY, "zh", "c1-body").tbox).toBe("页面上改的");
    }));

  test("拿改完回的版本号接着改：外面改过的那块照样拒绝，外面的改动留着；自己刚改的那块接着改照写", () =>
    withDeck(async deck => {
      const seen = await external(deck, "c2-body", "AI 改的");
      const first = await deck.call("POST", "/api/edit", {
        file: SUMMARY,
        rev: seen,
        lang: "zh",
        id: "c1-body",
        op: "text",
        value: "页面上改的",
      });
      expect(first.status).toBe(200);
      const second = await deck.call("POST", "/api/edit", {
        file: SUMMARY,
        rev: first.body.rev,
        lang: "zh",
        id: "c2-body",
        op: "text",
        value: "页面上也改了",
      });
      expect(second.status).toBe(409);
      expect(block(deck.dir, SUMMARY, "zh", "c2-body").tbox).toBe("AI 改的");
      const third = await deck.call("POST", "/api/edit", {
        file: SUMMARY,
        rev: first.body.rev,
        lang: "zh",
        id: "c1-body",
        op: "text",
        value: "又改一次",
      });
      expect(third.status).toBe(200);
      expect(block(deck.dir, SUMMARY, "zh", "c1-body").tbox).toBe("又改一次");
      const fresh = (await deck.call("GET", "/api/edit")).body.revs[SUMMARY];
      const fourth = await deck.call("POST", "/api/edit", {
        file: SUMMARY,
        rev: fresh,
        lang: "zh",
        id: "c2-body",
        op: "text",
        value: "看过以后再改",
      });
      expect(fourth.body.rev).toBe((await deck.call("GET", "/api/edit")).body.revs[SUMMARY]);
    }));

  test("页面拿的版本服务里没见过：拒绝", () =>
    withDeck(async deck => {
      const done = await deck.call("POST", "/api/edit", {
        file: SUMMARY,
        rev: "000000000000",
        lang: "zh",
        id: "c1-body",
        op: "text",
        value: "x",
      });
      expect(done.status).toBe(409);
      expect(done.body.error).toBe(
        `${SUMMARY} 在外面改过了，页面上的还是旧的。等页面换上新内容再改`,
      );
    }));
});

test("改完开着的页面拿到新内容", () =>
  withDeck(async deck => {
    expect((await deck.call("GET", "/api/edit")).body.local).toBe(true);
    const first = await deck.call("GET", "/api/mtime");
    await Bun.sleep(20);
    expect(
      (await change(deck, SUMMARY, "zh", "title", "text", { value: "页面上改的标题" })).status,
    ).toBe(200);
    await until("重拼", () =>
      deck.call("GET", "/api/mtime").then(r => r.body.mtime !== first.body.mtime),
    );
    expect(text(deck.dir, "index.html")).toContain("页面上改的标题");
  }));

test("别的电脑连进来：能看、能写批注，改稿、撤销、重做都回 403，文件不动", () =>
  withDeck(async deck => {
    const state = await deck.call("GET", "/api/edit");
    expect(state.body.local).toBe(false);
    const before = text(deck.dir, SUMMARY);
    const edit = await deck.call("POST", "/api/edit", {
      file: SUMMARY,
      rev: state.body.revs[SUMMARY],
      lang: "zh",
      id: "title",
      op: "text",
      value: "x",
    });
    expect(edit).toEqual({
      status: 403,
      body: { error: "只能在开着这个服务的那台电脑上改。这里能看、能提意见" },
    });
    expect((await deck.call("POST", "/api/undo")).status).toBe(403);
    expect((await deck.call("POST", "/api/redo")).status).toBe(403);
    expect(text(deck.dir, SUMMARY)).toBe(before);
    expect(existsSync(join(deck.dir, "review", "changes.json"))).toBe(false);
    const { body } = await deck.call("GET", "/api/review");
    expect(
      (await deck.call("PUT", "/api/review", { state: {}, md: "# 批注\n", rev: body.rev })).status,
    ).toBe(200);
    expect(text(deck.dir, "review/review.md")).toBe("# 批注\n");
  }, "192.168.1.20"));

test("别的网站在同一台电脑的浏览器里发来的改稿、撤销、重做、全部替换、写批注都回 403，文件不动；本页发的照常", () =>
  withDeck(async deck => {
    const state = await deck.call("GET", "/api/edit");
    const before = text(deck.dir, SUMMARY);
    const send = (method: string, path: string, body: unknown, headers: Record<string, string>) =>
      fetch(deck.base + path, {
        method,
        headers: { "Content-Type": "text/plain;charset=UTF-8", ...headers },
        body: JSON.stringify(body),
      }).then(r => r.status);
    const edit = {
      file: SUMMARY,
      rev: state.body.revs[SUMMARY],
      lang: "zh",
      id: "title",
      op: "text",
      value: "x",
    };
    const sites: Record<string, string>[] = [
      { Origin: "https://evil.example", "Sec-Fetch-Site": "cross-site" },
      { Origin: "https://evil.example" },
      { "Sec-Fetch-Site": "same-site" },
    ];
    for (const headers of sites) {
      expect(await send("POST", "/api/edit", edit, headers)).toBe(403);
      expect(
        await send("POST", "/api/replace", { find: "华东", to: "XX", write: true }, headers),
      ).toBe(403);
      expect(await send("POST", "/api/undo", null, headers)).toBe(403);
      expect(await send("POST", "/api/redo", null, headers)).toBe(403);
      expect(await send("PUT", "/api/review", { state: {}, md: "x" }, headers)).toBe(403);
    }
    expect(text(deck.dir, SUMMARY)).toBe(before);
    expect(existsSync(join(deck.dir, "review", "review.md"))).toBe(false);
    expect(
      await send("POST", "/api/edit", edit, { Origin: deck.base, "Sec-Fetch-Site": "same-origin" }),
    ).toBe(200);
    expect(
      await send(
        "PUT",
        "/api/review",
        { state: {}, md: "# 批注\n" },
        { Origin: deck.base, "Sec-Fetch-Site": "same-origin" },
      ),
    ).toBe(200);
  }));

test("网址不是 127.0.0.1、localhost、[::1]：改稿、撤销、重做、全部替换、写批注回 403，文件不动", () =>
  withDeck(async deck => {
    const state = await deck.call("GET", "/api/edit");
    const before = text(deck.dir, SUMMARY);
    const port = new URL(deck.base).port;
    const send = (method: string, path: string, body: unknown, host: string) =>
      fetch(deck.base + path, {
        method,
        headers: { Host: host, Origin: `http://${host}`, "Sec-Fetch-Site": "same-origin" },
        body: JSON.stringify(body),
      }).then(r => r.status);
    const edit = {
      file: SUMMARY,
      rev: state.body.revs[SUMMARY],
      lang: "zh",
      id: "title",
      op: "text",
      value: "x",
    };
    for (const host of [`evil.example:${port}`, `notes.local:${port}`, "evil.example"]) {
      expect(await send("POST", "/api/edit", edit, host)).toBe(403);
      expect(
        await send("POST", "/api/replace", { find: "华东", to: "XX", write: true }, host),
      ).toBe(403);
      expect(await send("POST", "/api/undo", null, host)).toBe(403);
      expect(await send("POST", "/api/redo", null, host)).toBe(403);
      expect(await send("PUT", "/api/review", { state: {}, md: "# 批注\n" }, host)).toBe(403);
    }
    expect(text(deck.dir, SUMMARY)).toBe(before);
    expect(existsSync(join(deck.dir, "review", "changes.json"))).toBe(false);
    expect(existsSync(join(deck.dir, "review", "review.md"))).toBe(false);
    for (const host of [`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`]) {
      const rev = (await deck.call("GET", "/api/edit")).body.revs[SUMMARY];
      expect(await send("POST", "/api/edit", { ...edit, rev, value: host }, host)).toBe(200);
    }
  }));

const STORES = "pages/03-stores.forge";
const cellOf = (dir: string, lang: string, r: number, c: number) =>
  block(dir, STORES, lang, "stores").table[r].tr[c];

describe("forge 版改表格里的一格", () => {
  test("按 [行, 格] 改一格，只改这种语言；改动记录还是改 table 这一项", () =>
    withDeck(async deck => {
      const done = await change(deck, STORES, "zh", "stores", "text", {
        cell: [1, 2],
        value: { runs: [{ text: "2 月", st: "bold" }, { text: "起" }] },
      });
      expect(done.status).toBe(200);
      expect(cellOf(deck.dir, "zh", 1, 2)).toEqual({
        runs: [{ text: "2 月", st: "bold" }, { text: "起" }],
      });
      expect(cellOf(deck.dir, "en", 1, 2)).toBe("From March");
      expect(done.body.change.steps.map((s: { key: string }) => s.key)).toEqual(["table"]);
      expect(
        (await change(deck, STORES, "zh", "stores", "text", { cell: [9, 0], value: "x" })).status,
      ).toBe(400);
      expect(
        (await change(deck, STORES, "zh", "stores", "text", { cell: [1], value: "x" })).status,
      ).toBe(400);
      expect(
        (await change(deck, STORES, "zh", "title", "text", { cell: [0, 0], value: "x" })).status,
      ).toBe(409);
    }));

  test("同一张表先后改两格，先改的那一格能单独撤，后改的留着", () =>
    withDeck(async deck => {
      const first = await change(deck, STORES, "zh", "stores", "text", {
        cell: [1, 2],
        value: "2 月起",
      });
      await change(deck, STORES, "zh", "stores", "text", { cell: [2, 0], value: "深圳市" });
      const undone = await deck.call("POST", "/api/undo", { id: first.body.change.id });
      expect(undone.status).toBe(200);
      expect(cellOf(deck.dir, "zh", 1, 2)).toBe("3 月起");
      expect(cellOf(deck.dir, "zh", 2, 0)).toBe("深圳市");
      expect((await deck.call("POST", "/api/undo", { id: first.body.change.id })).status).toBe(409);
    }));
});

describe("forge 版的改动历史", () => {
  test("历史清单：每条说改了什么、在哪页、待同步哪种语言；后来又改过的标出来", async () =>
    withDeck(async deck => {
      const first = await change(deck, SUMMARY, "zh", "c1-body", "text", { value: "第一次" });
      await change(deck, SUMMARY, "zh", "c1-body", "text", { value: "第二次" });
      await change(deck, SUMMARY, "zh", "c2", "fill", { value: "#accent2" });
      await change(deck, STORES, "en", "stores", "text", { cell: [1, 2], value: "From Feb" });
      const { status, body } = await deck.call("GET", "/api/changes");
      expect(status).toBe(200);
      expect(body.local).toBe(true);
      expect(
        body.changes.map((c: Record<string, unknown>) => [
          c.what,
          c.page,
          c.lang,
          c.block,
          c.old,
          c.new,
          c.label,
          c.sync,
        ]),
      ).toEqual([
        [
          "改字",
          "summary",
          "zh",
          "c1-body",
          "华东 8 家，华南 4 家。上半年先开上海和深圳。",
          "第一次",
          "",
          ["en"],
        ],
        ["改字", "summary", "zh", "c1-body", "第一次", "第二次", "", ["en"]],
        ["改填充", "summary", "zh", "c2", "", "", "块 c2", []],
        ["改字", "stores", "en", "stores 第 2 行第 3 格", "From March", "From Feb", "", ["zh"]],
      ]);
      expect(body.gone).toEqual([first.body.change.id]);
    }));

  test("review/changes.md 写给 AI：待同步按页列，写进 done.json 的不再列", () =>
    withDeck(async deck => {
      const one = await change(deck, SUMMARY, "zh", "c1-body", "text", {
        value: "页面上改的",
        by: "Leon",
      });
      await change(deck, SUMMARY, "zh", "c2", "fill", { value: "#accent2" });
      const md = text(deck.dir, "review/changes.md");
      expect(md).toContain("# 页面上的改动：");
      expect(md).toContain("## 待同步\n\n这些地方只改了一种语言。");
      expect(md).toContain("### 第 2 页 summary（pages/02-summary.forge）");
      expect(md).toContain(
        `- [改字] zh 块 c1-body「华东 8 家，华南 4 家。上半年先开上海和深圳。」→「页面上改的」（待同步：en，编号 ${one.body.change.id}，Leon 改，`,
      );
      expect(md).toContain("## 别的改动");
      expect(md).toContain("- [改填充] zh 块 c2（编号 ");
      writeFileSync(join(deck.dir, "review", "done.json"), JSON.stringify([one.body.change.id]));
      const listed = await deck.call("GET", "/api/changes");
      expect(listed.body.done).toEqual([one.body.change.id]);
      expect(text(deck.dir, "review/changes.md")).not.toContain("## 待同步");
    }));
});

describe("forge 版全部替换", () => {
  test("先看命中不写文件；写的时候一块记一条、记成一批；跨 run 的字也能换", () =>
    withDeck(async deck => {
      const r = raw(deck.dir, SUMMARY);
      r.zh.blocks.find((b: { id: string }) => b.id === "sub").tbox = {
        runs: [{ text: "今天要", st: "bold" }, { text: "定的三件事" }],
      };
      writeFileSync(join(deck.dir, SUMMARY), JSON.stringify(r));
      const before = text(deck.dir, SUMMARY);
      const dry = await deck.call("POST", "/api/replace", {
        find: "要定",
        to: "得定",
        langs: ["zh"],
      });
      expect(dry.status).toBe(200);
      expect(
        dry.body.hits.map((h: Record<string, string>) => [h.page, h.lang, h.id, h.old, h.new]),
      ).toEqual([
        [
          "cover",
          "zh",
          "",
          "开场一句话：今天要定明年开几家店、开在哪。",
          "开场一句话：今天得定明年开几家店、开在哪。",
        ],
        ["summary", "zh", "sub", "今天要定的三件事", "今天得定的三件事"],
      ]);
      expect(text(deck.dir, SUMMARY)).toBe(before);
      const done = await deck.call("POST", "/api/replace", {
        find: "上海",
        to: "沪",
        langs: null,
        write: true,
        by: "Leon",
      });
      expect(done.status).toBe(200);
      expect(block(deck.dir, SUMMARY, "zh", "c1-body").tbox).toBe(
        "华东 8 家，华南 4 家。上半年先开沪和深圳。",
      );
      expect(cellOf(deck.dir, "zh", 1, 0)).toBe("沪");
      const { body } = await deck.call("GET", "/api/changes");
      expect(new Set(body.changes.map((c: { batch: string }) => c.batch))).toEqual(
        new Set([done.body.batch]),
      );
      expect(body.changes.every((c: { what: string }) => c.what === "全部替换：上海 → 沪")).toBe(
        true,
      );
      expect(
        (
          await deck.call("POST", "/api/replace", {
            find: "要定",
            to: "得定",
            langs: ["zh"],
            write: true,
          })
        ).status,
      ).toBe(200);
      expect(block(deck.dir, SUMMARY, "zh", "sub").tbox).toEqual({
        runs: [{ text: "今天得定", st: "bold" }, { text: "的三件事" }],
      });
      expect((await deck.call("POST", "/api/replace", { find: "", to: "x" })).status).toBe(409);
    }));

  test("母版里的字也换，预览里列成母版；整批撤掉也回去", () =>
    withDeck(async deck => {
      const dry = await deck.call("POST", "/api/replace", { find: "咖啡  2027", to: "咖啡  2028" });
      expect(
        dry.body.hits.map((h: Record<string, string>) => [h.file, h.page, h.lang, h.id]),
      ).toEqual([["deck.forge", "母版", "zh", "foot"]]);
      const done = await deck.call("POST", "/api/replace", {
        find: "咖啡  2027",
        to: "咖啡  2028",
        write: true,
      });
      expect(done.body.files).toEqual(["deck.forge"]);
      expect(block(deck.dir, "deck.forge", "zh", "foot").tbox).toEndWith("  2028 年开店计划");
      expect((await deck.call("POST", "/api/undo", { batch: done.body.batch })).status).toBe(200);
      expect(block(deck.dir, "deck.forge", "zh", "foot").tbox).toEndWith("  2027 年开店计划");
    }));

  test("整批撤掉：一起回去；后来又改过的那一处留着，说有几处没撤", () =>
    withDeck(async deck => {
      const done = await deck.call("POST", "/api/replace", {
        find: "上海",
        to: "沪",
        langs: ["zh"],
        write: true,
      });
      await change(deck, SUMMARY, "zh", "c1-body", "text", { value: "又改了" });
      const undone = await deck.call("POST", "/api/undo", { batch: done.body.batch });
      expect(undone.status).toBe(200);
      expect(undone.body.left).toBe(1);
      expect(cellOf(deck.dir, "zh", 1, 0)).toBe("上海");
      expect(block(deck.dir, SUMMARY, "zh", "c1-body").tbox).toBe("又改了");
    }));
});

test("单页重画：给页面换掉这一页，带上文件版本和原文；块带段落和 run 的编号，母版块带标记", () =>
  withDeck(async deck => {
    const { status, body } = await deck.call(
      "GET",
      `/api/page?file=${encodeURIComponent(SUMMARY)}`,
    );
    expect(status).toBe(200);
    expect(body.rev).toBe((await deck.call("GET", "/api/edit")).body.revs[SUMMARY]);
    expect(body.raw.zh.blocks[0].id).toBe("title");
    expect(body.secs.map((s: string) => /^<section [^>]*>/.exec(s)![0])).toEqual([
      '<section data-file="pages/02-summary.forge" class="slide" data-page="summary" lang="zh" data-transition="fade">',
      '<section data-file="pages/02-summary.forge" class="slide" data-page="summary" lang="en" data-transition="fade">',
    ]);
    expect(body.secs[0]).toContain('data-id="foot" data-master');
    expect(body.secs[0]).toMatch(/<div class="p" data-k="0"[^>]*><span data-r="0:-1"/);
    expect((await deck.call("GET", "/api/page?file=pages/09-none.forge")).status).toBe(409);
  }));

test("别的电脑连进来：全部替换也回 403", () =>
  withDeck(async deck => {
    expect(
      (await deck.call("POST", "/api/replace", { find: "上海", to: "沪", write: true })).status,
    ).toBe(403);
    expect((await deck.call("GET", "/api/changes")).body.local).toBe(false);
  }, "192.168.1.20"));
