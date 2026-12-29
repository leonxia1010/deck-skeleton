import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { asUri } from "../../src/deck/chrome.ts";
import { cleanUp, copyDemo, hasChrome, spawn, tempDir, until } from "../harness.ts";
import { FORGE_CLI } from "../roundtrip.ts";
import { Hands, type Point, SHIFT } from "./hands.ts";
import { midReload } from "./ui.ts";

type Spot = { at: Point; says: string };
type Tip = { text: string; box: [left: number, top: number, right: number, bottom: number] } | null;

let hands: Hands;
const hover = ([x, y]: Point) =>
  hands.chrome.call(
    "Input.dispatchMouseEvent",
    { type: "mouseMoved", x, y, button: "none", buttons: 0 },
    hands.session,
  );
const tip = (): Promise<Tip> =>
  hands.run(
    `(() => { const t = document.getElementById('fe-tip'); if (!t || t.hidden) return null; const r = t.getBoundingClientRect(); return { text: t.textContent, box: [r.left, r.top, r.right, r.bottom] }; })()`,
  );
const says = (text: string) =>
  until(`提示写着「${text}」`, async () => (await tip())?.text === text, 3);
const gone = () => until("提示收起", async () => (await tip()) === null, 3);
const spots = (css: string): Promise<Spot[]> =>
  hands.run(
    `[...document.querySelectorAll(${JSON.stringify(css)})].filter(n => n.title && n.getClientRects().length).map(n => { const r = n.getBoundingClientRect(); return { at: [r.left + r.width / 2, r.top + r.height / 2], says: n.title }; }).filter(s => document.elementFromPoint(s.at[0], s.at[1])?.closest('[title]')?.title === s.says)`,
  );
const spot = async (css: string): Promise<Spot> => (await spots(css))[0]!;
const titleOf = (css: string): Promise<string | null> =>
  hands.run(`document.querySelector(${JSON.stringify(css)}).getAttribute('title')`);
const nameOf = (css: string): Promise<string | null> =>
  hands.run(`document.querySelector(${JSON.stringify(css)}).getAttribute('aria-label')`);
const AWAY: Point = [640, 450],
  PLAY = '.fe-b[data-cmd="show-from-current"]',
  PROPS = '.fe-b[data-cmd="view-right-toggle"]';

describe.skipIf(!hasChrome())("按钮的悬停说明（真浏览器）", () => {
  beforeAll(async () => {
    hands = await Hands.open();
  });
  afterAll(async () => {
    await hands?.close();
    cleanUp();
  });

  test("鼠标停在按钮上，不到一秒就出说明，带快捷键，贴着按钮、不出窗口；挪开就收起", () =>
    hands.withDeck(async () => {
      const play = await spot(PLAY);
      expect(play.says).toBe("从这一页放映（⌘↩）");
      await hover(AWAY);
      expect(await tip()).toBeNull();
      const began = performance.now();
      await hover(play.at);
      await says(play.says);
      expect(performance.now() - began).toBeLessThan(1000);
      const {
        box: [left, top, right, bottom],
      } = (await tip())!;
      expect([left >= 0, top >= 0, right <= 1280, bottom <= 900]).toEqual([true, true, true, true]);
      expect(Math.abs((left + right) / 2 - play.at[0])).toBeLessThan(40);
      expect(top - play.at[1]).toBeGreaterThan(0);
      expect(top - play.at[1]).toBeLessThan(60);
      await hover(AWAY);
      await gone();
    }));

  test("页面自己出说明的时候，浏览器自带的那个不再重出一遍；挪开以后按钮还是原样，读屏的名字一直在", () =>
    hands.withDeck(async () => {
      const play = await spot(PLAY);
      await hover(play.at);
      await says(play.says);
      expect([await titleOf(PLAY), await nameOf(PLAY)]).toEqual([null, play.says]);
      await hover(AWAY);
      await gone();
      expect([await titleOf(PLAY), await nameOf(PLAY)]).toEqual([play.says, play.says]);
    }));

  test("从一个按钮挪到旁边的按钮，说明马上换，不用再等", () =>
    hands.withDeck(async () => {
      const play = await spot(PLAY),
        props = await spot(PROPS);
      await hover(play.at);
      await says(play.says);
      await hover(props.at);
      await Bun.sleep(120);
      expect((await tip())?.text).toBe(props.says);
    }));

  test("按下去就收起，手不挪开不再出；挪开再回来又出", () =>
    hands.withDeck(async () => {
      const props = await spot(PROPS);
      await hover(props.at);
      await says(props.says);
      await hands.clickAt(props.at);
      expect(await tip()).toBeNull();
      await hover([props.at[0] + 2, props.at[1] + 1]);
      await Bun.sleep(700);
      expect(await tip()).toBeNull();
      await hover(AWAY);
      const again = await spot(PROPS);
      await hover(again.at);
      await says(again.says);
    }));

  test("页面上每个带说明的按钮，停上去都出它自己的那一句，都在窗口里面", () =>
    hands.withDeck(async () => {
      const all = await spots("#fe-top [title], #fe [title], #fe-bar [title], #bar [title]");
      expect(all.length).toBeGreaterThan(20);
      const missed: string[] = [];
      for (const { at, says: text } of all) {
        await hover(AWAY);
        await hover(at);
        const shown = await until(
          `「${text}」`,
          async () => ((await tip())?.text === text ? tip() : false),
          3,
        ).catch(() => null);
        if (!shown) missed.push(text);
        else
          expect([
            text,
            shown.box[0] >= 0,
            shown.box[1] >= 0,
            shown.box[2] <= 1280,
            shown.box[3] <= 900,
          ]).toEqual([text, true, true, true, true]);
      }
      expect(missed).toEqual([]);
    }));

  test("菜单里带说明的一行，停上去说明出在菜单旁边，不盖住菜单；这一行读屏的名字还是它自己的字", () =>
    hands.withDeck(async () => {
      const boxOf = (css: string): Promise<[number, number, number, number]> =>
        hands.run(
          `(r => [r.left, r.top, r.right, r.bottom])(document.querySelector(${JSON.stringify(css)}).getBoundingClientRect())`,
        );
      for (const [menu, row, name, text] of [
        [
          "menu-more",
          "receive-open",
          "收稿",
          "收别人发来的 .deck 文件：同事改过的稿子、对方写的批注、别的稿子里的页",
        ],
        [
          "menu-export",
          "export-review",
          "导出能写批注的网页",
          "对方只要有浏览器，就能在上面写批注，再发回来",
        ],
      ] as const) {
        const css = `#fe-pop.open .fe-mi[data-cmd="${row}"]`;
        await hover(AWAY);
        await hands.click(`#fe [data-cmd=${menu}]`);
        const line = await until(`「${name}」这一行带着说明`, async () => (await spots(css))[0]);
        expect(line.says).toBe(text);
        await hover(line.at);
        await says(text);
        const [left, top, right, bottom] = (await tip())!.box,
          [menuLeft, , menuRight] = await boxOf("#fe-pop"),
          [, rowTop, , rowBottom] = await boxOf(css);
        expect([left >= 0, top >= 0, right <= 1280, bottom <= 900]).toEqual([
          true,
          true,
          true,
          true,
        ]);
        expect(right <= menuLeft || left >= menuRight, "说明在菜单的左边或右边").toBe(true);
        expect(top < rowBottom && bottom > rowTop, "和这一行一样高的地方").toBe(true);
        expect(await nameOf(css)).toBe(name);
        await hands.key("Escape");
        await gone();
      }
    }));

  test("用 Tab 键走到按钮上也出说明，走开就收起", () =>
    hands.withDeck(async () => {
      await hover(AWAY);
      await hands.run(`document.querySelector(${JSON.stringify(PLAY)}).focus()`);
      await hands.key("Tab", SHIFT);
      await hands.key("Tab");
      expect(
        await hands.run(
          `document.activeElement === document.querySelector(${JSON.stringify(PLAY)})`,
        ),
      ).toBe(true);
      await says("从这一页放映（⌘↩）");
      await hands.run(`document.activeElement.blur()`);
      await gone();
    }));
});

describe.skipIf(!hasChrome())("发出去的网页：放映工具条的悬停说明（真浏览器）", () => {
  beforeAll(async () => {
    hands = await Hands.open();
    const dir = tempDir("forge-tips-");
    copyDemo(dir);
    const done = spawn([process.execPath, FORGE_CLI, "build", dir, "--with-notes"], dir);
    expect([done.code, done.err]).toEqual([0, ""]);
    await hands.chrome.call(
      "Page.navigate",
      { url: asUri(join(dir, /已拼好 (\S+)：/.exec(done.out)![1]!)) },
      hands.session,
    );
    await until("页面拼好", () =>
      hands.run(`document.readyState === 'complete' && !!window.DECK?.stepAt`).catch(midReload),
    );
  });
  afterAll(async () => {
    await hands?.close();
    cleanUp();
  });

  test("停在每个按钮上，页面自己出那个按钮的一句，和改稿页面一样，不出窗口；挪开就收起", async () => {
    const all = await spots("#bar [title]");
    expect(all.map(s => s.says)).toEqual([
      "总览（Esc）",
      "切换语言（L）",
      "全屏（F）",
      "讲稿（N）",
      "快捷键（?）",
    ]);
    for (const { at, says: text } of all) {
      await hover(AWAY);
      await gone();
      await hover(at);
      await says(text);
      const {
        box: [left, top, right, bottom],
      } = (await tip())!;
      expect([left >= 0, top >= 0, right <= 1280, bottom <= 900, bottom < at[1]]).toEqual([
        true,
        true,
        true,
        true,
        true,
      ]);
      expect(await hands.run(`document.querySelectorAll('#bar [title="${text}"]').length`)).toBe(0);
    }
    await hover(AWAY);
    await gone();
    expect((await spots("#bar [title]")).map(s => s.says)).toEqual(all.map(s => s.says));
  });

  test("鼠标停在工具条上用键盘翻页，说明收起，不留在画面上；挪开再回来又出", async () => {
    const full = await spot("#fs");
    await hover(full.at);
    await says(full.says);
    await hands.key("ArrowRight");
    await gone();
    await hover([full.at[0] + 2, full.at[1] + 1]);
    await Bun.sleep(700);
    expect(await tip()).toBeNull();
    await hover(AWAY);
    await hover(full.at);
    await says(full.says);
    await hover(AWAY);
    await gone();
  });
});
