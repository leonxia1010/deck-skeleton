import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanUp, hasChrome, until } from "../harness.ts";
import { Desk } from "./desk.ts";
import { Hands, META } from "./hands.ts";
import { rewrite } from "./service.ts";

let hands: Hands;
const NEXT = "pages/05-next.forge";
const ON_STORES = "重点讲上海四家，三月第一家开业。",
  ON_NEXT = "如果预算定不下，退一步先批上海四家。";

describe.skipIf(!hasChrome())("查找替换也管讲稿（真浏览器）", () => {
  beforeAll(async () => {
    hands = await Hands.open();
    await hands.size(1440, 900);
  });
  afterAll(async () => {
    await hands?.close();
    cleanUp();
  });

  const withDesk = (body: (desk: Desk) => Promise<void>, prepare?: (dir: string) => void) =>
    Desk.use(async desk => {
      await hands.load(desk.url);
      try {
        await body(desk);
      } finally {
        await hands.run(`window.DECK.ed.discard()`);
      }
    }, prepare);
  const search = async (find: string, to: string): Promise<string[]> => {
    await hands.ui.command("find-open");
    await until("查找卡打开", () => hands.ui.findShown());
    await hands.ui.fillFind(find, to);
    return until("查到", async () => {
      const hits = await hands.ui.findHits();
      return hits.length > 0 && hits.every(hit => hit.includes(find)) && hits;
    });
  };
  const hit = (start: string) =>
    hands.run(
      `(() => { const row = [...document.querySelectorAll('#fe-find .fe-hit')].find(n => n.textContent.startsWith(${JSON.stringify(start)})); row.scrollIntoView({ block: 'nearest' }); const { left, top, width, height } = row.getBoundingClientRect(); return [left + width / 2, top + height / 2]; })()`,
    );
  const noteShown = (text: string): Promise<boolean> =>
    hands.run(
      `(() => { const area = [...document.querySelectorAll('#rv [data-note]')].find(n => n.value === ${JSON.stringify(text)}); if (!area) return false; const { left, top, width, height } = area.getBoundingClientRect(); return width > 0 && document.elementFromPoint(left + width / 2, top + height / 2) === area; })()`,
    );
  const notes = (desk: Desk, page: string, lang = "zh"): Record<string, unknown>[] | undefined =>
    desk.raw(page)[lang].notes;
  const save = async () => {
    await hands.key("s", META);
    await hands.saved();
  };

  test("讲稿里的和页面上的列在一起，写明是讲稿；处数把讲稿算进去；点一下翻到那一页，讲稿露出来", () =>
    withDesk(async () => {
      const hits = await search("上海", "沪");
      expect(hits.filter(text => text.includes("讲稿"))).toEqual([
        "第 3 页讲稿　重点讲上海四家，三月第一家开业。",
        "第 5 页讲稿　算定不下，退一步先批上海四家。",
      ]);
      expect(await hands.ui.replaceAllLabel()).toBe(`换掉这 ${hits.length} 处`);
      await hands.clickAt(await hit("第 5 页讲稿"));
      await until("讲稿露出来", () => noteShown(ON_NEXT));
      expect([await hands.here(), await hands.ui.picked()]).toEqual(["next", null]);
      await hands.clickAt(await hit("第 3 页讲稿"));
      await until("换到另一页的讲稿", () => noteShown(ON_STORES));
      expect(await hands.here()).toBe("stores");
    }));

  test("只查正在看的语言；勾上所有语言，别的语言的讲稿也出来", () =>
    withDesk(async () => {
      await hands.run(`window.DECK.show(0, 'en')`);
      const own = (await search("Shanghai", "SH")).filter(text => text.includes("讲稿"));
      expect(own.map(text => text.slice(0, 8))).toEqual(["第 3 页讲稿　", "第 5 页讲稿　"]);
      await hands.run(`window.DECK.show(0, 'zh')`);
      await until("中文里没有", async () => (await hands.ui.findSaid()) === "没找到");
      await hands.ui.findEverywhere();
      await until(
        "所有语言",
        async () => (await hands.ui.findHits()).filter(text => text.includes("讲稿")).length === 2,
      );
    }));

  test("换这一处：只换选中的那一处，标给谁看的留着；存了是一次改讲稿，撤一步就回来", () =>
    withDesk(async desk => {
      const hits = await search("上海", "沪");
      await hands.clickAt(await hit("第 5 页讲稿"));
      await until("讲稿露出来", () => noteShown(ON_NEXT));
      await hands.click("#fe-find [data-cmd=find-replace-one]");
      await until("讲稿换好", () => noteShown("如果预算定不下，退一步先批沪四家。"));
      await until("少了一处", async () => (await hands.ui.findHits()).length === hits.length - 1);
      expect([await hands.ui.toast(), await hands.unsaved()]).toEqual(["换了 1 处撤销", 1]);
      await hands.run(`window.DECK.ed.undo()`);
      await until("撤一步回来", () => noteShown(ON_NEXT));
      expect(await hands.unsaved()).toBe(0);
      await hands.run(`window.DECK.ed.redo()`);
      await until("重做又换好", () => noteShown("如果预算定不下，退一步先批沪四家。"));
      await save();
      expect(notes(desk, "next")).toEqual([
        { text: "最后请大家今天就定下预算。" },
        { text: "如果预算定不下，退一步先批沪四家。", for: ["internal"] },
      ]);
      expect(readFileSync(join(desk.dir, "review", "changes.md"), "utf8")).toContain(
        `- [改讲稿] zh「${ON_NEXT}」→「如果预算定不下，退一步先批沪四家。」`,
      );
    }));

  test("一条里有两处：换这一处只换点中的那处", () =>
    withDesk(
      async desk => {
        await search("上海", "沪");
        const [first, second] = await hands.run(
          `[...document.querySelectorAll('#fe-find .fe-hit')].filter(n => n.textContent.startsWith('第 5 页讲稿')).map(n => { n.scrollIntoView({ block: 'nearest' }); const { left, top, width, height } = n.getBoundingClientRect(); return [left + width / 2, top + height / 2]; })`,
        );
        expect(first).toBeDefined();
        await hands.clickAt(second);
        await until("讲稿露出来", () => noteShown("先上海，再上海"));
        await hands.click("#fe-find [data-cmd=find-replace-one]");
        await until("换了后一处", () => noteShown("先上海，再沪"));
        await save();
        expect(notes(desk, "next")).toEqual([{ text: "先上海，再沪" }]);
      },
      dir => rewrite(dir, NEXT, raw => (raw.zh.notes = [{ text: "先上海，再上海" }])),
    ));

  test("全部替换：页面上的字和讲稿一起换，撤一步全回来；存了记成一批，写明是讲稿，整批撤掉文件回到原样", () =>
    withDesk(async desk => {
      const before = [desk.raw("stores"), desk.raw("next"), desk.raw("summary")],
        hits = await search("上海", "沪");
      await hands.click("#fe-find [data-cmd=find-replace-all]");
      await until("都换掉了", async () => (await hands.ui.findSaid()) === "没找到");
      expect(await hands.ui.toast()).toBe(`换了 ${hits.length} 处撤销`);
      await hands.run(`window.DECK.ed.undo()`);
      await until("一步撤回来", async () => (await hands.ui.findHits()).length === hits.length);
      expect(await hands.unsaved()).toBe(0);
      await hands.run(`window.DECK.ed.redo()`);
      await until("又换掉", async () => (await hands.ui.findSaid()) === "没找到");
      await hands.settled();
      await save();
      expect([
        notes(desk, "stores"),
        notes(desk, "next")![1],
        desk.words("stores", "title"),
      ]).toEqual([
        [{ text: "重点讲沪四家，三月第一家开业。" }],
        { text: "如果预算定不下，退一步先批沪四家。", for: ["internal"] },
        "上半年先开 7 家，沪和深圳打头",
      ]);
      expect(readFileSync(join(desk.dir, "review", "changes.md"), "utf8")).toContain(
        `- [全部替换：上海 → 沪] zh 讲稿「${ON_STORES}」→`,
      );
      await hands.ui.openPanel("history");
      expect(await until("记成一批", () => hands.ui.historyBatch())).toStartWith(
        "把「上海」换成「沪」，",
      );
      await hands.click("#rv .fe-batch");
      await until("展开后说是讲稿", () =>
        hands.run(
          `[...document.querySelectorAll('#rv .fe-kids .fe-at')].some(n => n.textContent.startsWith('第 3 页，中文，讲稿'))`,
        ),
      );
      await hands.ui.command("history-undo-batch");
      await until("整批撤掉", () =>
        Promise.resolve(
          JSON.stringify([desk.raw("stores"), desk.raw("next"), desk.raw("summary")]) ===
            JSON.stringify(before),
        ),
      );
    }));

  test("讲稿先手改、再全部替换：两条分开存，整批撤只撤替换，手改的留着", () =>
    withDesk(async desk => {
      await hands.go("stores");
      await hands.ui.openPanel("format");
      await hands.clickAt(await hands.ui.noteCentre(0));
      await hands.ui.selectNote();
      await hands.chrome.call("Input.insertText", { text: "手改的，还是上海" }, hands.session);
      await search("上海", "沪");
      await hands.click("#fe-find [data-cmd=find-replace-all]");
      await until("都换掉了", async () => (await hands.ui.findSaid()) === "没找到");
      await hands.settled();
      await save();
      expect(notes(desk, "stores")).toEqual([{ text: "手改的，还是沪" }]);
      await hands.ui.openPanel("history");
      await until("记成一批", () => hands.ui.historyBatch());
      await hands.ui.command("history-undo-batch");
      await until("手改的还在", () =>
        Promise.resolve(
          JSON.stringify(notes(desk, "stores")) === JSON.stringify([{ text: "手改的，还是上海" }]),
        ),
      );
    }));

  test("讲稿里的字还没离开就点「换这一处」「换掉这几处」：刚打的字算数", () =>
    withDesk(async desk => {
      await search("上海", "沪");
      await hands.clickAt(await hit("第 3 页讲稿"));
      await until("讲稿露出来", () => noteShown(ON_STORES));
      await hands.clickAt(await hands.ui.noteCentre(0));
      await hands.ui.selectNote();
      await hands.chrome.call("Input.insertText", { text: "刚打的上海" }, hands.session);
      await hands.click("#fe-find [data-cmd=find-replace-all]");
      await until("都换掉了", async () => (await hands.ui.findSaid()) === "没找到");
      await hands.settled();
      await save();
      expect(notes(desk, "stores")).toEqual([{ text: "刚打的沪" }]);
    }));

  test("现在看的版本不带讲稿：和这一版看不到的字一样照列照换，点了说切到哪一版能看到", () =>
    withDesk(async desk => {
      await hands.run(`window.DECK.setVersion('external')`);
      try {
        const hits = await search("上海", "沪");
        await hands.clickAt(await hit("第 5 页讲稿"));
        await until("翻到那一页", async () => (await hands.here()) === "next");
        expect(await hands.ui.toast()).toBe("这个版本不带讲稿，按 V 切到对内能看到");
        await hands.click("#fe-find [data-cmd=find-replace-all]");
        await until("都换掉了", async () => (await hands.ui.findSaid()) === "没找到");
        expect(await hands.ui.toast()).toBe(`换了 ${hits.length} 处撤销`);
        await hands.settled();
        await save();
        expect(notes(desk, "stores")).toEqual([{ text: "重点讲沪四家，三月第一家开业。" }]);
      } finally {
        await hands.run(`window.DECK.setVersion('internal')`);
      }
    }));
});
