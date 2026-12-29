import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanUp, hasChrome, until } from "../harness.ts";
import { block, blockIn, Hands, META, outside, read, SHIFT } from "./hands.ts";

let hands: Hands;
const POLLS = 3200;
const aiEdits = (dir: string, words = "外面改的") =>
  outside(dir, "03-stores", raw => {
    blockIn(raw.zh.blocks, "sub").tbox = words;
  });
const storesSub = (): Promise<string> =>
  hands.run(
    `window.DECK.list().find(s => s.dataset.page === 'stores').querySelector('.b[data-id="sub"]').textContent`,
  );
const swapped = (words = "外面改的") =>
  until("那一页换上", async () => (await storesSub()) === words);
const field = (name: string) => `#rv [data-field="${name}"]`;
const focused = (): Promise<{ field: string | null; value: string | null }> =>
  hands.run(
    `(() => { const n = document.activeElement; return { field: n.dataset?.field ?? n.placeholder ?? null, value: n.value ?? null }; })()`,
  );
const find = () =>
  hands.run(
    `(() => { const card = document.querySelector('#fe-find'); return card.classList.contains('open') ? { words: [...card.querySelectorAll('input[type=text]')].map(n => n.value), hits: card.querySelectorAll('.fe-hit').length } : null; })()`,
  );
const place = async () => ({
  page: await hands.here(),
  lang: await hands.lang(),
  panel: await hands.ui.tabOn(),
  picked: await hands.ui.picked(),
});
const open = (css: string) => (): Promise<boolean> =>
  hands.run(`!!document.querySelector(${JSON.stringify(css)})?.classList.contains('open')`);

describe.skipIf(!hasChrome())("外面改了稿子，不打断手上的事（真浏览器）", () => {
  beforeAll(async () => {
    hands = await Hands.open();
  });
  afterAll(async () => {
    await hands?.close();
    cleanUp();
  });
  type Doing = {
    readonly start: () => Promise<unknown>;
    readonly still: () => Promise<unknown>;
    readonly end: () => Promise<unknown>;
  };
  const escape = () => hands.key("Escape");
  const leave = () => hands.run(`document.activeElement.blur()`);
  const DOING: Record<string, Doing> = {
    "属性里的字号打到一半": {
      start: async () => {
        await hands.pick("title");
        await hands.ui.openPanel("format");
        await hands.click(field("font_size"));
        await hands.key("3");
      },
      still: focused,
      end: escape,
    },
    "查找卡片里填了字，光标还在里面": {
      start: async () => {
        await hands.key("f", META);
        for (const letter of "12") await hands.key(letter);
        await hands.key("Tab");
        await hands.run(`document.querySelectorAll('#fe-find input[type=text]')[1].focus()`);
        await hands.key("7");
        await until("查到", async () => (await find())?.hits > 0);
      },
      still: async () => [await find(), await focused()],
      end: leave,
    },
    "光标在讲稿框里，一个字没打": {
      start: async () => {
        await hands.ui.openPanel("format");
        await hands.clickAt(await hands.ui.noteCentre(0));
      },
      still: focused,
      end: leave,
    },
    "新建页的框开着": {
      start: () => hands.ui.command("page-new-dialog"),
      still: open("#fe-modal"),
      end: escape,
    },
    "空的批注框开着": {
      start: async () => {
        await hands.pick("title");
        await hands.key("m", META | SHIFT);
      },
      still: open(".fe-cbox"),
      end: escape,
    },
    "正在挑批注放哪": {
      start: () => hands.key("c"),
      still: () => hands.run(`document.body.classList.contains('rv-pick')`),
      end: escape,
    },
    "问 AI 的框开着、还没写字": {
      start: () => hands.key("/"),
      still: open(".fe-ask"),
      end: escape,
    },
    "菜单开着": {
      start: () => hands.ui.command("insert-shape-menu"),
      still: open("#fe-pop"),
      end: escape,
    },
    "从编辑里放映": {
      start: async () => {
        await hands.run(`document.documentElement.requestFullscreen = () => Promise.resolve()`);
        await hands.ui.command("show-from-current");
      },
      still: async () => !(await hands.ui.editing()),
      end: escape,
    },
  };

  test.each(Object.entries(DOING))(
    "%s：页面先不换，做完了才换上，不重新加载",
    (_, { start, still, end }) =>
      hands.withDeck(async dir => {
        await hands.go("summary");
        await start();
        const before = await still(),
          was = await storesSub();
        expect(before).toBeTruthy();
        aiEdits(dir);
        await Bun.sleep(POLLS);
        expect([await hands.reloaded(), await still(), await storesSub()]).toEqual([
          false,
          before,
          was,
        ]);
        await end();
        await swapped();
        expect([await hands.here(), await hands.reloaded()]).toEqual(["summary", false]);
      }),
  );

  const waits = (): Promise<string | null> =>
    hands.run(`document.querySelector('#fe-banner.open .fe-said')?.textContent ?? null`);
  const LINE = "外面改过这份稿，等你停手就更新";
  test("光标停在讲稿框里，外面改了稿：说有改动在等，点「现在更新」马上换上", () =>
    hands.withDeck(async dir => {
      await hands.go("summary");
      await hands.ui.openPanel("format");
      await hands.clickAt(await hands.ui.noteCentre(0));
      expect(await waits()).toBe(null);
      aiEdits(dir);
      await until("说了一句", async () => (await waits()) === LINE);
      expect(await hands.reloaded()).toBe(false);
      await hands.key("x");
      await until("有字没存，不让一键换掉", async () => (await waits()) === null);
      await hands.key("Backspace");
      await until("又说了", async () => (await waits()) === LINE);
      await hands.clickAt(await hands.on("#fe-banner .fe-main"));
      await swapped();
      expect([await hands.here(), await waits(), await hands.reloaded()]).toEqual([
        "summary",
        null,
        false,
      ]);
    }));

  test("按着鼠标拖到一半：先不换，松手以后换上别的页，拖的那一下还在，块就在松手的地方", () =>
    hands.withDeck(async dir => {
      await hands.go("summary");
      const [x, y] = await hands.at("c2-body"),
        was = block(dir, "02-summary", "c2-body").bbox;
      await hands.mouse("mousePressed", [x, y]);
      for (const by of [4, 12, 24]) await hands.mouse("mouseMoved", [x + by, y + by]);
      const held = await hands.at("c2-body");
      expect(held[0]).toBeGreaterThan(x + 10);
      aiEdits(dir);
      await Bun.sleep(POLLS);
      expect([(await storesSub()) === "外面改的", await hands.at("c2-body")]).toEqual([
        false,
        held,
      ]);
      await hands.mouse("mouseMoved", [x + 60, y + 60]);
      await hands.mouse("mouseReleased", [x + 60, y + 60]);
      expect(await hands.unsaved()).toBe(1);
      await swapped();
      expect([await hands.unsaved(), await hands.reloaded()]).toEqual([1, false]);
      await hands.key("s", META);
      await hands.saved();
      const now = block(dir, "02-summary", "c2-body").bbox;
      expect([
        now[0] > was[0] + 20,
        now[1] > was[1] + 20,
        read(dir, "03-stores").zh.blocks.length > 0,
      ]).toEqual([true, true, true]);
      expect(await hands.ui.picked()).toBe("c2-body");
    }));

  test("一样接一样地点：点的间隙里也不换，停手以后才换上", () =>
    hands.withDeck(async dir => {
      await hands.go("summary");
      aiEdits(dir);
      for (let round = 0; round < 6; round++) {
        await hands.pick(round % 2 ? "c3-body" : "title");
        await Bun.sleep(600);
      }
      expect([
        (await storesSub()) === "外面改的",
        await hands.ui.picked(),
        await hands.unsaved(),
      ]).toEqual([false, "c3-body", 0]);
      await swapped();
      expect([await hands.ui.picked(), await hands.reloaded()]).toEqual(["c3-body", false]);
    }));

  test("块选着、属性开着：外面改了别的页、又在前面加了一页，换上以后还在原来那页，选着原来那块，右边还是属性", () =>
    hands.withDeck(async dir => {
      await hands.go("next");
      await hands.pick("title");
      await hands.ui.openPanel("format");
      const before = await place();
      expect(before).toEqual({ page: "next", lang: "zh", panel: "属性", picked: "title" });
      aiEdits(dir);
      writeFileSync(
        join(dir, "pages", "00-hello.forge"),
        JSON.stringify(read(dir, "04-sales"), null, 2),
      );
      await swapped();
      await until(
        "多了一页",
        async () => (await hands.run(`window.DECK.list()[0].dataset.page`)) === "hello",
      );
      expect(await place()).toEqual(before);
      outside(dir, "05-next", raw => {
        raw.zh.blocks = raw.zh.blocks.filter((b: { id: string }) => b.id !== "title");
      });
      await until("那块没了就什么都不选", async () =>
        Bun.deepEquals(await place(), { ...before, picked: null }),
      );
      expect(await hands.reloaded()).toBe(false);
    }));

  test.each(["手动刷新", "服务重启后刷新"])(
    "%s：英文页、属性、选中、查找卡片和里面的字都还在",
    how =>
      hands.withDeck(async (_, __, restart) => {
        await hands.go("summary");
        await hands.key("l");
        await hands.pick("sub");
        await hands.ui.openPanel("format");
        await hands.key("f", META);
        for (const letter of "to") await hands.key(letter);
        await until("查到", async () => (await find())?.hits > 0);
        await hands.pick("sub");
        const before = [await place(), await find()];
        expect(before).toEqual([
          { page: "summary", lang: "en", panel: "属性", picked: "sub" },
          { words: ["to", ""], hits: expect.any(Number) },
        ]);
        if (how === "服务重启后刷新") await restart();
        await hands.marked();
        await hands.chrome.call("Page.reload", {}, hands.session);
        await until("刷新完", hands.reloaded);
        await until("都回来了", async () => Bun.deepEquals([await place(), await find()], before));
      }),
  );
});
