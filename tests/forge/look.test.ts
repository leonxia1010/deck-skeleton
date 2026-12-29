import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanUp } from "../harness.ts";
import { DECK, idsOf, rewrite, Service, SUMMARY } from "./service.ts";

afterAll(cleanUp);

const NAVY = { tx1: "#1B2430", accent1: "#1F4E79", accent2: "#E08A3C", hlink: "#1F4E79" };

type Raw = Record<string, any>;

const sources = (dir: string) =>
  Object.fromEntries(
    [
      DECK,
      "deck.json",
      ...readdirSync(join(dir, "pages"))
        .sort()
        .map(f => `pages/${f}`),
    ].map(f => [f, readFileSync(join(dir, f), "utf8")]),
  );
const raw = (deck: Service): Raw => JSON.parse(deck.text(DECK));
const wear = async (deck: Service, value: unknown, more: Raw = {}) =>
  deck.post("/api/edit", {
    file: DECK,
    rev: await deck.rev(DECK),
    op: "look",
    value,
    by: "小王",
    ...more,
  });
const history = async (deck: Service): Promise<Raw[]> =>
  (await deck.call("GET", "/api/changes")).body.changes;

describe("换风格写进文件", () => {
  test("只有 deck.forge 变：换 12 个主题色和每种文字用哪个色，字体、字号、别的键照旧；撤销逐字节回去，重做又回来", () =>
    Service.use(
      async deck => {
        const before = sources(deck.dir),
          was = raw(deck),
          done = await wear(deck, "mono");
        expect([done.status, done.body.file]).toEqual([200, DECK]);
        const now = raw(deck),
          after = sources(deck.dir);
        expect({ ...after, [DECK]: "" }).toEqual({ ...before, [DECK]: "" });
        expect(Object.keys(now.theme.colors)).toEqual(Object.keys(was.theme.colors));
        expect([now.theme.colors.accent1, now.theme.colors.accent2, now.theme.colors.tx1]).toEqual([
          "#262626",
          "#C8372D",
          "#1A1A1A",
        ]);
        expect([now.styles.title, now.styles.figure, now.styles.mine]).toEqual([
          "36pt, italic, #tx1",
          "30pt, bold, #accent2",
          "13pt, #accent3",
        ]);
        expect({ ...now, theme: now.theme.fonts, styles: 0 }).toEqual({
          ...was,
          theme: was.theme.fonts,
          styles: 0,
        });
        expect((await deck.post("/api/undo")).status).toBe(200);
        expect(sources(deck.dir)).toEqual(before);
        expect((await deck.post("/api/redo")).status).toBe(200);
        expect(sources(deck.dir)).toEqual(after);
      },
      dir => {
        rewrite(dir, DECK, d => {
          d.theme.fonts = { minor: { latin: "Arial", ea: "PingFang SC" } };
          Object.assign(d.styles, { title: "36pt, #accent3, italic", mine: "13pt, #accent3" });
        });
        writeFileSync(
          join(dir, DECK),
          readFileSync(join(dir, DECK), "utf8").replace('"accent1":', '"accent1"   :').trimEnd(),
        );
      },
    ));

  test("后来又改了字体，撤销只把颜色放回去；后来又改过颜色，就不撤、说原因、文件不动", () =>
    Service.use(async deck => {
      const was = raw(deck);
      await wear(deck, "navy");
      deck.outside(DECK, d => (d.theme.fonts = { major: { latin: "Georgia" } }));
      expect((await deck.post("/api/undo")).status).toBe(200);
      expect(raw(deck).theme).toEqual({ ...was.theme, fonts: { major: { latin: "Georgia" } } });
      await wear(deck, "navy");
      deck.outside(DECK, d => (d.theme.colors.accent1 = "#7A1FA2"));
      const kept = deck.text(DECK),
        refused = await deck.post("/api/undo");
      expect([refused.status, refused.body.error]).toEqual([
        409,
        expect.stringContaining("deck.forge 的主题色和文字样式 在这之后又改过了，撤销不了"),
      ]);
      expect(deck.text(DECK)).toBe(kept);
    }));

  test("稿子里没写过主题色和文字样式，也换得了；撤销逐字节回去", () =>
    Service.use(
      async deck => {
        const before = deck.text(DECK);
        expect((await wear(deck, "navy")).status).toBe(200);
        expect(raw(deck).theme.colors).toMatchObject(NAVY);
        expect("styles" in raw(deck)).toBe(false);
        expect((await deck.call("GET", "/api/mtime")).body.error).toBe("");
        await deck.post("/api/undo");
        expect(deck.text(DECK)).toBe(before);
      },
      dir => {
        rewrite(dir, DECK, d => {
          delete d.theme;
          delete d.styles;
        });
        for (const file of [DECK, ...readdirSync(join(dir, "pages")).map(f => `pages/${f}`)])
          writeFileSync(
            join(dir, file),
            readFileSync(join(dir, file), "utf8")
              .replace(/@\w+(, )?/g, "")
              .replace(/"st": ""/g, '"st": "12pt"'),
          );
      },
    ));

  test("一次存下连着换的几套，记录里只有最后一套；换一圈回到原来，就没有记录", () =>
    Service.use(async deck => {
      const before = deck.text(DECK),
        first = await wear(deck, "navy"),
        second = await wear(deck, "mono", { join: first.body.change.id });
      expect((await history(deck)).map(c => [c.op, c.what, c.page, c.lang, c.by])).toEqual([
        ["look", "换成「黑白」风格", "整份稿子", "", "小王"],
      ]);
      expect(deck.text("review/changes.md")).toContain(
        "### 整份稿子\n\n- [换成「黑白」风格] 主题色和文字样式的颜色（编号 ",
      );
      await deck.post("/api/undo", { id: second.body.change.id });
      expect(deck.text(DECK)).toBe(before);
      const navy = await wear(deck, "navy");
      await wear(deck, "green", { join: navy.body.change.id });
      expect([deck.text(DECK), await history(deck)]).toEqual([before, []]);
    }));

  test("还没存时先画给人看：带着新的 12 个颜色，文字样式也换了，文件不动", () =>
    Service.use(async deck => {
      const before = sources(deck.dir),
        page = (await deck.call("GET", `/api/page?file=${DECK}`)).body;
      expect(page.look).toContain("--accent1:#2F6B4F");
      const { body } = await deck.post("/api/preview", {
        file: DECK,
        ops: [{ op: "look", file: DECK, value: "navy" }],
      });
      expect([body.failed, body.raw.theme.colors.accent1]).toEqual([null, NAVY.accent1]);
      for (const [name, value] of Object.entries(NAVY))
        expect(body.look).toContain(`--${name}:${value}`);
      expect(sources(deck.dir)).toEqual(before);
    }));

  test("没有的风格、写在页面文件上，都不收，说有哪些，文件不动", () =>
    Service.use(async deck => {
      const before = sources(deck.dir);
      for (const [file, value] of [
        [DECK, "深蓝"],
        [DECK, null],
        [SUMMARY, "navy"],
      ] as const) {
        const wrong = await deck.post("/api/edit", {
          file,
          rev: await deck.rev(file),
          op: "look",
          value,
        });
        expect([wrong.status, wrong.body.error]).toEqual([
          400,
          expect.stringContaining("有 green、navy、mono"),
        ]);
      }
      expect(sources(deck.dir)).toEqual(before);
    }));
});

describe("页面跟服务要组件、风格和样页", () => {
  test("列得出 6 个组件、3 套风格、8 个样页，样页带中英两个名字；每个组件拿得到两种语言的块和一样大的框；网页里不带底稿的字", () =>
    Service.use(async deck => {
      const { components, looks, samples } = (await deck.call("GET", "/api/kit")).body;
      expect(components.map((c: Raw) => c.title)).toEqual([
        "文字盒",
        "数字卡",
        "时间线",
        "流程",
        "报价表",
        "引语",
      ]);
      expect(looks.map((l: Raw) => [l.title, l.colors.accent1])).toEqual([
        ["墨绿", "#2F6B4F"],
        ["深蓝", "#1F4E79"],
        ["黑白", "#262626"],
      ]);
      expect(samples.map((s: Raw) => s.title.zh)).toEqual([
        "封面",
        "目录",
        "章节页",
        "结论加依据",
        "两栏对比",
        "三栏",
        "图表加结论",
        "图片加说明",
      ]);
      expect(samples.find((s: Raw) => s.name === "columns")).toEqual({
        name: "columns",
        title: { zh: "三栏", en: "Three columns" },
      });
      for (const { name } of components) {
        const { blocks, size } = (await deck.call("GET", `/api/kit?component=${name}`)).body;
        expect([name, blocks.zh.length, blocks.en.length, idsOf(blocks.en)]).toEqual([
          name,
          1,
          1,
          idsOf(blocks.zh),
        ]);
        expect([size[0] > 0 && size[0] <= 960, size[1] > 0 && size[1] <= 540]).toEqual([
          true,
          true,
        ]);
      }
      expect((await deck.call("GET", "/api/kit?component=nope")).body.error).toBe(
        "没有叫「nope」的组件，重新打开组件列表再挑",
      );
      const html = await (await fetch(`${deck.base}/`)).text();
      expect(
        ["写它从哪里来", "把客户或专家说过的一句原话", "#1F4E79"].filter(words =>
          html.includes(words),
        ),
      ).toEqual([]);
      expect(existsSync(join(deck.dir, "assets", "photo-here.svg"))).toBe(false);
    }));

  test("放组件的那一条记录写着组件的名字", () =>
    Service.use(async deck => {
      const before = sources(deck.dir),
        { blocks } = (await deck.call("GET", "/api/kit?component=number-card")).body;
      expect(
        (await deck.change(SUMMARY, "paste", { value: { blocks }, what: "加组件「数字卡」" }))
          .status,
      ).toBe(200);
      expect((await history(deck)).map(c => [c.what, c.label])).toEqual([
        ["加组件「数字卡」", "块 number-card"],
      ]);
      await deck.post("/api/undo");
      expect(sources(deck.dir)).toEqual(before);
    }));
});
