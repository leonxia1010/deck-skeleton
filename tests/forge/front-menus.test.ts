import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { cleanUp, hasChrome, until } from "../harness.ts";
import { block, Hands, META, type Point } from "./hands.ts";

let hands: Hands;
const button = (id: string): Promise<Point> =>
  hands.run(
    `(() => { const r = [...document.querySelectorAll('[data-cmd=${id}]')].filter(n => !n.closest('.fe-th:not(.cur)')).map(n => n.getBoundingClientRect()).find(r => r.width && r.top >= 0 && r.bottom <= innerHeight); return [r.left + r.width / 2, r.top + r.height / 2]; })()`,
  );
const menuShown = (): Promise<boolean> =>
  hands.run(`document.querySelector('#fe-pop').classList.contains('open')`);
const chosenRow = (): Promise<string | null> =>
  hands.run(
    `(() => { const n = document.activeElement; return n.closest('#fe-pop, #fe-sub') ? n.querySelector('.fe-ml')?.textContent ?? n.title : null; })()`,
  );
const colours = (id: string): Promise<string[]> =>
  hands.run(
    `[...window.DECK.current().el.querySelectorAll('.b[data-id="${id}"] [data-c]')].map(n => n.textContent)`,
  );

describe.skipIf(!hasChrome())("菜单开着时按键归菜单（真浏览器）", () => {
  beforeAll(async () => {
    hands = await Hands.open();
  });
  afterAll(async () => {
    await hands?.close();
    cleanUp();
  });
  const state = async (id: string) => ({
    box: await hands.at(id),
    unsaved: await hands.unsaved(),
    lang: await hands.lang(),
    page: await hands.here(),
    picked: await hands.ui.picked(),
    picking: await hands.run(`document.body.classList.contains('rv-pick')`),
    over: await hands.run(
      `document.body.classList.contains('fe-overview') || document.querySelector('#fe-modal').classList.contains('open')`,
    ),
    menu: await menuShown(),
  });

  test.each([
    ["形状", "insert-shape-menu"],
    ["文本样式", "text-style-menu"],
    ["缩放", "menu-zoom"],
    ["缩略图上的", "page-context-menu"],
    ["视图", "menu-view"],
  ])("%s菜单：块的快捷键、翻页、撤销、换语言、写批注都不动后面的页面；Esc 只关菜单", (_, opener) =>
    hands.withDeck(async () => {
      await hands.go("summary");
      await hands.pick("c1-fig");
      await hands.key("ArrowRight");
      await hands.clickAt(await button(opener));
      expect(await menuShown()).toBe(true);
      const before = await state("c1-fig");
      expect([before.unsaved, before.menu, before.picking]).toEqual([1, true, false]);
      for (const [key, modifiers] of [
        ["ArrowRight", 0],
        ["ArrowLeft", 0],
        ["Delete", 0],
        ["Backspace", 0],
        ["c", 0],
        ["l", 0],
        ["m", 0],
        ["n", 0],
        ["z", META],
        ["d", META],
        ["f", META],
        ["/", 0],
      ] as const) {
        await hands.key(key, modifiers);
        expect([key, await state("c1-fig")]).toEqual([key, before]);
      }
      await hands.key("Escape");
      expect(await state("c1-fig")).toEqual({ ...before, menu: false });
      if (!before.picked) return;
      await hands.key("ArrowRight");
      expect((await hands.at("c1-fig"))[0]).toBeGreaterThan(before.box[0]);
    }),
  );

  test("上下键在菜单里走，回车就选中那一项，菜单收起，后面的块没被当成要改字", () =>
    hands.withDeck(async () => {
      await hands.go("summary");
      await hands.pick("c1");
      await hands.clickAt(await button("insert-shape-menu"));
      const rows = (await hands.ui.menuRows()).map(row => row.label),
        first = await chosenRow();
      await hands.key("ArrowDown");
      expect([await chosenRow(), rows.length > 2]).toEqual([rows[first === null ? 0 : 1]!, true]);
      await hands.key("Enter");
      await until("加出一个形状", async () => (await hands.unsaved()) === 1);
      expect(await menuShown()).toBe(false);
    }));

  test("打字时开颜色菜单：打字母不会换掉选中的字，方向键走到颜色上回车就上色，之后还能接着打", () =>
    hands.withDeck(async dir => {
      await hands.go("next");
      await hands.pick("title", 0.1, 0.5, 2);
      await hands.key("End");
      await hands.run(
        `(() => { const s = getSelection(), n = s.focusNode; s.setBaseAndExtent(n, n.data.length - 2, n, n.data.length); })()`,
      );
      const said = await hands.words("title");
      await hands.clickAt(await button("text-color-menu"));
      await hands.key("q");
      await hands.key("Backspace");
      await hands.key("z", META);
      expect([
        await hands.words("title"),
        await menuShown(),
        await hands.run(`!window.DECK.ed.cur()`),
      ]).toEqual([said, true, false]);
      await hands.key("ArrowDown");
      await hands.key("ArrowDown");
      await hands.key("Enter");
      expect([await menuShown(), await colours("title")]).toEqual([false, [said.slice(-2)]]);
      await hands.key("ArrowRight");
      await hands.key("y");
      expect(await hands.words("title")).toBe(`${said}y`);
      await hands.key("s", META);
      await until("存进文件", async () =>
        JSON.stringify(block(dir, "05-next", "title").tbox).includes("y"),
      );
    }));

  test("快捷键说明开着时，回车不会再按一次后面的按钮；Esc 关掉它，选中的还在", () =>
    hands.withDeck(async () => {
      await hands.go("summary");
      await hands.pick("c1-fig");
      const shown = () =>
        hands.run(`document.querySelector('#fe-modal').classList.contains('open')`);
      await hands.key("?");
      expect(await shown()).toBe(true);
      const before = await state("c1-fig");
      for (const key of ["ArrowRight", "Delete", "l", "c", "Enter"]) await hands.key(key);
      expect(await state("c1-fig")).toEqual(before);
      await hands.key("Escape");
      expect([await shown(), await hands.ui.picked()]).toEqual([false, "c1-fig"]);
    }));
});
