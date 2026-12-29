import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ForgeService } from "../../src/forge/serve.ts";
import { cleanUp, copyDemo, tempDir } from "../harness.ts";

afterAll(cleanUp);

const PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const SUMMARY = "pages/02-summary.forge";
const STORES = "pages/03-stores.forge";
const NEXT = "pages/05-next.forge";

type Reply = { status: number; body: Record<string, any> };
type Deck = {
  dir: string;
  call: (method: string, path: string, body?: unknown) => Promise<Reply>;
  stop: () => void;
};

async function withDeck(run: (deck: Deck) => Promise<void>, ip = "127.0.0.1"): Promise<void> {
  const dir = tempDir("forge-move-");
  copyDemo(dir);
  const service = new ForgeService(dir);
  await service.start();
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: req => service.handle(req, ip),
  });
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`http://127.0.0.1:${server.port}${path}`, {
      method,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as Record<string, any> };
  };
  try {
    await run({ dir, call, stop: () => server.stop(true) });
  } finally {
    void server.stop(true);
  }
}

const text = (dir: string, file: string) => readFileSync(join(dir, file), "utf8");
const raw = (dir: string, file: string) => JSON.parse(text(dir, file));
const block = (dir: string, file: string, lang: string, id: string) =>
  raw(dir, file)[lang].blocks.find((b: { id: string }) => b.id === id);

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

function addBlocks(dir: string, file: string, blocks: (lang: string) => object[]): void {
  const r = raw(dir, file);
  for (const lang of ["zh", "en"]) r[lang].blocks.push(...blocks(lang));
  writeFileSync(join(dir, file), JSON.stringify(r, null, 2));
}

describe("forge 版调顺序", () => {
  test("挪一段：只动这种语言，记成「挪一段」，撤销回到原样", () =>
    withDeck(async deck => {
      const before = text(deck.dir, NEXT);
      const done = await change(deck, NEXT, "zh", "steps", "para-move", { at: 0, to: 2 });
      expect(done.status).toBe(200);
      expect(
        block(deck.dir, NEXT, "zh", "steps").tbox.map((p: { text: string }) => p.text),
      ).toEqual([
        "二月签下上海四个铺位，深圳三个进入谈判",
        "三月上海第一家店开业，开业后两周复盘",
        "一月底前定下 12 家店的预算",
      ]);
      expect(block(deck.dir, NEXT, "zh", "steps").tbox[2]).toEqual({
        text: "一月底前定下 12 家店的预算",
        list: "ol",
        space_after: 10,
      });
      expect(raw(deck.dir, NEXT).en).toEqual(JSON.parse(before).en);
      const listed = (await deck.call("GET", "/api/changes")).body.changes.at(-1);
      expect([listed.op, listed.what, listed.sync]).toEqual(["para-move", "挪一段", ["en"]]);
      expect((await deck.call("POST", "/api/undo")).status).toBe(200);
      expect(text(deck.dir, NEXT)).toBe(before);
    }));

  test("挪一行：两种语言一起挪，行高跟着挪；不写 to 是 400，挪出表格是 400", () =>
    withDeck(async deck => {
      const r = raw(deck.dir, STORES);
      r.zh.blocks.find((b: { id: string }) => b.id === "stores").row_heights[1] = 50;
      writeFileSync(join(deck.dir, STORES), JSON.stringify(r));
      const before = text(deck.dir, STORES);
      expect(
        (await change(deck, STORES, "en", "stores", "row-move", { at: 1, to: 3 })).status,
      ).toBe(200);
      expect(
        block(deck.dir, STORES, "zh", "stores").table.map((x: { tr: string[] }) => x.tr[0]),
      ).toEqual(["城市", "深圳", "杭州", "上海", "苏州", "广州", "合计"]);
      expect(
        block(deck.dir, STORES, "en", "stores").table.map((x: { tr: string[] }) => x.tr[0]),
      ).toEqual(["City", "Shenzhen", "Hangzhou", "Shanghai", "Suzhou", "Guangzhou", "Total"]);
      expect(block(deck.dir, STORES, "zh", "stores").row_heights[3]).toBe(50);
      expect(block(deck.dir, STORES, "zh", "stores").bbox).toEqual(
        JSON.parse(before).zh.blocks.find((b: { id: string }) => b.id === "stores").bbox,
      );
      expect((await change(deck, STORES, "zh", "stores", "row-move", { at: 1 })).status).toBe(400);
      expect(
        (await change(deck, STORES, "zh", "stores", "row-move", { at: 1, to: 9 })).status,
      ).toBe(400);
      expect((await deck.call("POST", "/api/undo")).status).toBe(200);
      expect(text(deck.dir, STORES)).toBe(before);
    }));
});

describe("forge 版按框挪各种块", () => {
  test("文字块：只挪位置记「挪位置」，改了宽高记「改大小」", () =>
    withDeck(async deck => {
      expect(
        (await change(deck, SUMMARY, "zh", "title", "bbox", { value: [60, 52, 800, 36] })).status,
      ).toBe(200);
      expect(
        (await change(deck, SUMMARY, "zh", "title", "bbox", { value: [60, 52, 700, 40] })).status,
      ).toBe(200);
      const list = (await deck.call("GET", "/api/changes")).body.changes;
      expect(list.map((c: { what: string }) => c.what)).toEqual(["挪位置", "改大小"]);
    }));

  test("线：没有 bbox 的挪端点，有 bbox 的端点相对 bbox 写；拉长按比例", () =>
    withDeck(async deck => {
      addBlocks(deck.dir, SUMMARY, () => [
        { id: "rule", line: "100,460->300,460", line_ends: ["none", "triangle"] },
        { id: "rule2", line: "0,0->100,50", bbox: [500, 450, 0, 0] },
      ]);
      expect(
        (await change(deck, SUMMARY, "zh", "rule", "bbox", { value: [120, 470, 400, 0] })).status,
      ).toBe(200);
      expect(block(deck.dir, SUMMARY, "zh", "rule").line).toBe("120,470->520,470");
      expect(block(deck.dir, SUMMARY, "en", "rule").line).toBe("120,470->520,470");
      expect(block(deck.dir, SUMMARY, "zh", "rule").bbox).toBeUndefined();
      expect(
        (await change(deck, SUMMARY, "zh", "rule2", "bbox", { value: [510, 440, 50, 50] })).status,
      ).toBe(200);
      expect(block(deck.dir, SUMMARY, "zh", "rule2")).toMatchObject({
        line: "0,0->50,50",
        bbox: [510, 440, 0, 0],
      });
    }));

  test("拖线头：两头写成页面上的点，有 bbox 的照样相对 bbox 写；两种语言原来一样就一起改", () =>
    withDeck(async deck => {
      addBlocks(deck.dir, SUMMARY, () => [
        { id: "rule", line: "100,460->300,460" },
        { id: "rule2", line: "0,0->100,0", bbox: [500, 450, 0, 0] },
      ]);
      const done = await change(deck, SUMMARY, "zh", "rule", "line", {
        value: [100, 460, 300, 400],
      });
      expect(done.status).toBe(200);
      expect(block(deck.dir, SUMMARY, "en", "rule").line).toBe("100,460->300,400");
      expect((await deck.call("GET", "/api/changes")).body.changes.at(-1).what).toBe("改线");
      expect(
        (await change(deck, SUMMARY, "en", "rule2", "line", { value: [500, 450, 520, 500] }))
          .status,
      ).toBe(200);
      expect(block(deck.dir, SUMMARY, "en", "rule2")).toMatchObject({
        line: "0,0->20,50",
        bbox: [500, 450, 0, 0],
      });
      expect(
        (await change(deck, SUMMARY, "zh", "title", "line", { value: [0, 0, 1, 1] })).status,
      ).toBe(409);
    }));

  test("组：没有自己坐标的组挪的是里面每一块，拉大按比例；有自己坐标的组只改它的框，里面按比例缩放", () =>
    withDeck(async deck => {
      addBlocks(deck.dir, SUMMARY, () => [
        {
          id: "pair",
          group: [
            { id: "left", rect: "", bbox: [100, 450, 40, 20] },
            { id: "right", rect: "", bbox: [160, 450, 40, 20] },
          ],
        },
        {
          id: "box",
          local_coord: true,
          bbox: [300, 450, 100, 40],
          group: [{ id: "inner", rect: "", bbox: [0, 0, 50, 40] }],
        },
      ]);
      expect(
        (await change(deck, SUMMARY, "zh", "pair", "bbox", { value: [110, 460, 200, 40] })).status,
      ).toBe(200);
      expect(
        block(deck.dir, SUMMARY, "zh", "pair").group.map((b: { bbox: number[] }) => b.bbox),
      ).toEqual([
        [110, 460, 80, 40],
        [230, 460, 80, 40],
      ]);
      expect(
        block(deck.dir, SUMMARY, "en", "pair").group.map((b: { bbox: number[] }) => b.bbox),
      ).toEqual([
        [110, 460, 80, 40],
        [230, 460, 80, 40],
      ]);
      expect(
        (await change(deck, SUMMARY, "zh", "left", "bbox", { value: [0, 0, 80, 40] })).status,
      ).toBe(200);
      expect(block(deck.dir, SUMMARY, "zh", "pair").group[0].bbox).toEqual([0, 0, 80, 40]);
      expect(
        (await change(deck, SUMMARY, "zh", "box", "bbox", { value: [320, 450, 200, 40] })).status,
      ).toBe(200);
      expect(block(deck.dir, SUMMARY, "zh", "box")).toMatchObject({
        bbox: [320, 450, 200, 40],
        group: [{ id: "inner", bbox: [0, 0, 100, 40] }],
      });
    }));

  test("表格拉大：列宽行高按比例跟着变", () =>
    withDeck(async deck => {
      expect(
        (await change(deck, STORES, "zh", "stores", "bbox", { value: [56, 136, 424, 504] })).status,
      ).toBe(200);
      const t = block(deck.dir, STORES, "zh", "stores");
      expect(t.col_widths).toEqual([100, 60, 100, 164]);
      expect(t.row_heights).toEqual([72, 72, 72, 72, 72, 72, 72]);
    }));

  test("折线和路径：没写 bbox 的挪了以后补上 bbox，点按比例缩放", () =>
    withDeck(async deck => {
      addBlocks(deck.dir, SUMMARY, () => [
        { id: "zig", lines: "0,0 50,20 100,0" },
        { id: "blob", path: "M0,0 L40,0 L40,20 Z", bbox: [600, 450, 40, 20] },
      ]);
      expect(
        (await change(deck, SUMMARY, "zh", "zig", "bbox", { value: [10, 400, 200, 40] })).status,
      ).toBe(200);
      expect(block(deck.dir, SUMMARY, "zh", "zig")).toMatchObject({
        lines: "0,0 100,40 200,0",
        bbox: [10, 400, 200, 40],
      });
      expect(
        (await change(deck, SUMMARY, "zh", "blob", "bbox", { value: [600, 450, 80, 20] })).status,
      ).toBe(200);
      expect(block(deck.dir, SUMMARY, "zh", "blob")).toMatchObject({
        path: "M0,0 L80,0 L80,20 Z",
        bbox: [600, 450, 80, 20],
      });
    }));

  test("没写 bbox、不从 0 开始的折线和路径：框是画出来的范围，挪了只平移，不被拉大", () =>
    withDeck(async deck => {
      addBlocks(deck.dir, SUMMARY, () => [
        { id: "tri", path: "M600,100 L640,60 L680,100 Z" },
        { id: "zag", lines: "100,60 200,110 150,140" },
      ]);
      expect(
        (await change(deck, SUMMARY, "zh", "tri", "bbox", { value: [610, 70, 80, 40] })).status,
      ).toBe(200);
      expect(block(deck.dir, SUMMARY, "zh", "tri")).toMatchObject({
        path: "M0,40 L40,0 L80,40 Z",
        bbox: [610, 70, 80, 40],
      });
      expect(
        (await change(deck, SUMMARY, "en", "zag", "bbox", { value: [110, 70, 100, 80] })).status,
      ).toBe(200);
      expect(block(deck.dir, SUMMARY, "en", "zag")).toMatchObject({
        lines: "0,0 100,50 50,80",
        bbox: [110, 70, 100, 80],
      });
    }));

  test("转过和翻过的块：只改框，转角和翻转留着", () =>
    withDeck(async deck => {
      addBlocks(deck.dir, SUMMARY, () => [
        { id: "tilt", rect: "", bbox: [700, 450, 60, 30], rot: 30, flip: "h" },
      ]);
      expect(
        (await change(deck, SUMMARY, "zh", "tilt", "bbox", { value: [710, 440, 80, 30] })).status,
      ).toBe(200);
      expect(block(deck.dir, SUMMARY, "zh", "tilt")).toEqual({
        id: "tilt",
        rect: "",
        bbox: [710, 440, 80, 30],
        rot: 30,
        flip: "h",
      });
    }));

  test("线两种语言原来不一样，只挪这一种", () =>
    withDeck(async deck => {
      addBlocks(deck.dir, SUMMARY, lang => [
        { id: "rule", line: lang === "zh" ? "100,460->300,460" : "100,460->320,460" },
      ]);
      expect(
        (await change(deck, SUMMARY, "zh", "rule", "bbox", { value: [110, 460, 200, 0] })).status,
      ).toBe(200);
      expect(block(deck.dir, SUMMARY, "zh", "rule").line).toBe("110,460->310,460");
      expect(block(deck.dir, SUMMARY, "en", "rule").line).toBe("100,460->320,460");
    }));
});

describe("forge 版保存前的预览和存图", () => {
  test("预览照顺序把几步改在内存里，文件不动，画出来的页面是改过的样子", () =>
    withDeck(async deck => {
      const before = text(deck.dir, SUMMARY);
      const done = await deck.call("POST", "/api/preview", {
        file: SUMMARY,
        ops: [
          { lang: "zh", id: "c1", op: "bbox", value: [70, 150, 272, 300] },
          { lang: "zh", id: "c2", op: "fill", value: "#accent2" },
          { lang: "en", id: "c3-body", op: "delete" },
        ],
      });
      expect(done.status).toBe(200);
      expect(text(deck.dir, SUMMARY)).toBe(before);
      expect(done.body.failed).toBeNull();
      expect(done.body.raw.en.blocks.find((b: { id: string }) => b.id === "c1").bbox).toEqual([
        70, 150, 272, 300,
      ]);
      expect(done.body.raw.zh.blocks.some((b: { id: string }) => b.id === "c3-body")).toBe(false);
      expect(/<[^>]*\bdata-id="c1"[^>]*>/.exec(done.body.secs[0])?.[0]).toContain(
        'style="left:140px;top:300px;',
      );
      expect(done.body.secs[1]).not.toContain('data-id="c3-body"');
      expect((await deck.call("GET", "/api/changes")).body.changes).toEqual([]);
    }));

  test("预览里有一步做不了：报出是第几步，前面的照样画", () =>
    withDeck(async deck => {
      const done = await deck.call("POST", "/api/preview", {
        file: SUMMARY,
        ops: [
          { lang: "zh", id: "c1", op: "delete" },
          { lang: "zh", id: "c1", op: "fill", value: "#accent2" },
        ],
      });
      expect(done.status).toBe(200);
      expect(done.body.failed.at).toBe(1);
      expect(done.body.raw.zh.blocks.some((b: { id: string }) => b.id === "c1")).toBe(false);
    }));

  test("存图：存进 assets/，同样的图不重复存；拿到的路径能直接用来换图", () =>
    withDeck(async deck => {
      const first = await deck.call("POST", "/api/asset", {
        data: PNG,
        name: "新图.png",
        near: "assets/logo.svg",
      });
      expect(first.status).toBe(200);
      expect(first.body.src).toBe("assets/新图.png");
      expect(existsSync(join(deck.dir, "assets", "新图.png"))).toBe(true);
      expect(
        (await deck.call("POST", "/api/asset", { data: PNG, name: "新图.png" })).body.src,
      ).toBe("assets/新图.png");
      expect(
        (await deck.call("POST", "/api/asset", { data: "data:text/plain;base64,aGk=" })).status,
      ).toBe(400);
      expect(
        (await change(deck, "pages/01-cover.forge", "zh", "mark", "image", { src: first.body.src }))
          .status,
      ).toBe(200);
      expect(block(deck.dir, "pages/01-cover.forge", "en", "mark").image).toBe("assets/新图.png");
    }));

  test("预览和存图只给本机用", () =>
    withDeck(async deck => {
      expect((await deck.call("POST", "/api/preview", { file: SUMMARY, ops: [] })).status).toBe(
        403,
      );
      expect((await deck.call("POST", "/api/asset", { data: PNG })).status).toBe(403);
    }, "192.168.1.20"));
});
