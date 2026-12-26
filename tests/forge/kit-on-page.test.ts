import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { cpSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanUp, hasChrome, REPO, spawn, until } from "../harness.ts";
import { block, Hands, META, type Point, read, SHIFT } from "./hands.ts";
import { imported } from "./imported.ts";
import { DECK } from "./service.ts";

const COMPONENTS = ["文字盒", "数字卡", "时间线", "流程", "报价表", "引语"], PAGE = "02-summary";
const CLEAN = "版面查完：没有字超出框、叠住、超出画布的";

let hands: Hands;
const sources = (dir: string) => Object.fromEntries([DECK, "deck.json", ...readdirSync(join(dir, "pages")).sort().map(f => `pages/${f}`)].map(f => [f, readFileSync(join(dir, f), "utf8")]));
const boxes = (dir: string, lang: string): number[][] => block(dir, PAGE, "number-card", lang).group.map((b: any) => b.bbox);
const drawn = (id: string): Promise<boolean> => hands.run(`!!window.DECK.current().el.querySelector('.b[data-id="${id}"]')`);

async function put(component: string, id: string): Promise<void> {
  await hands.ui.command("insert-component-menu");
  await until("菜单开了", async () => (await hands.ui.menuRows()).length > 0);
  expect((await hands.ui.menuRows()).map(row => row.label)).toEqual(COMPONENTS);
  await hands.run(`[...document.querySelectorAll('#fe-pop.open .fe-mi')].find(b => b.textContent === ${JSON.stringify(component)}).click()`);
  await until(`放上了${component}`, async () => (await hands.ui.picked()) === id);
  await hands.settled();
}
async function save(): Promise<void> {
  await hands.run(`window.DECK.ed.save()`);
  await hands.saved();
}
async function drag([x, y]: Point, dx: number, dy: number): Promise<void> {
  await hands.mouse("mousePressed", [x, y]);
  for (let k = 1; k <= 5; k++) await hands.mouse("mouseMoved", [x + (dx * k) / 5, y + (dy * k) / 5]);
  await hands.mouse("mouseReleased", [x + dx, y + dy]);
  await hands.settled();
}
async function undoSaved(what: string): Promise<void> {
  await hands.ui.command("history-open");
  await until("历史列出来", () => hands.ui.historyHas(what));
  await hands.ui.command("history-undo-one", what);
}

describe.skipIf(!hasChrome())("在页面上放组件（真浏览器）", () => {
  beforeAll(async () => {
    hands = await Hands.open();
  });
  afterAll(async () => {
    await hands?.close();
    cleanUp();
  });

  test("放一张数字卡：放在中间、选中整张；双击改数字，拖动时整张一起走；两种语言都有", () =>
    hands.withDeck(async dir => {
      const before = sources(dir);
      await hands.go("summary");
      await put("数字卡", "number-card");
      expect([await hands.unsaved(), sources(dir)]).toEqual([1, before]);
      await save();
      const was = boxes(dir, "zh");
      expect([was[0], boxes(dir, "en")]).toEqual([[344, 180, 272, 180], was]);
      await hands.key("Escape");
      await hands.pick("number-card-fig", 0.1, 0.5, 2);
      await until("进到字里", () => hands.run(`!!document.querySelector('.ed-cur')`));
      await hands.run(`getSelection().selectAllChildren(document.querySelector('.ed-cur'))`);
      await hands.chrome.call("Input.insertText", { text: "38" }, hands.session);
      await hands.key("Escape");
      await hands.key("Escape");
      await until("字改好了", async () => (await hands.words("number-card-fig")) === "38");
      await hands.settled();
      await drag(await hands.at("number-card-bg", 0.95, 0.9), 60, 40);
      expect(await hands.ui.picked()).toBe("number-card");
      await save();
      const now = boxes(dir, "zh"), [dx, dy] = [now[0]![0]! - was[0]![0]!, now[0]![1]! - was[0]![1]!];
      expect([dx > 20, dy > 20]).toEqual([true, true]);
      now.forEach(([x, y, w, h], k) => {
        expect([x! - dx, y! - dy].map(n => Math.round(n * 10) / 10)).toEqual(was[k]!.slice(0, 2));
        expect([w, h]).toEqual(was[k]!.slice(2));
      });
      expect([boxes(dir, "en"), ["zh", "en"].map(lang => block(dir, PAGE, "number-card-fig", lang).tbox)]).toEqual([now, ["38", "12"]]);
      expect({ ...sources(dir), [`pages/${PAGE}.forge`]: "" }).toEqual({ ...before, [`pages/${PAGE}.forge`]: "" });
    }));

  test("撤销一次整张就没了，重做又回来；存过再在历史里撤掉，文件一个字节不差；连放两张不叠在一起，编号不重", () =>
    hands.withDeck(async dir => {
      const before = sources(dir);
      await hands.go("summary");
      await put("数字卡", "number-card");
      await hands.key("z", META);
      await until("整张没了", async () => !(await drawn("number-card")));
      expect(await hands.unsaved()).toBe(0);
      await hands.key("z", META | SHIFT);
      await until("又回来了", () => drawn("number-card"));
      await hands.settled();
      await save();
      await undoSaved("加组件「数字卡」");
      await until("文件回到原样", async () => Bun.deepEquals(sources(dir), before));
      await until("页面上也没有了", async () => !(await drawn("number-card")));
      await put("数字卡", "number-card");
      await hands.ui.command("insert-component-menu");
      await until("菜单开了", async () => (await hands.ui.menuRows()).length > 0);
      await hands.run(`[...document.querySelectorAll('#fe-pop.open .fe-mi')].find(b => b.textContent === '数字卡').click()`);
      await until("第二张也放上了", async () => ![null, "number-card"].includes(await hands.ui.picked()));
      await hands.settled();
      await save();
      const cards = ["zh", "en"].map(lang => read(dir, PAGE)[lang].blocks.slice(-2));
      expect(cards[0].map((c: any) => c.group[0].bbox)).toEqual([[344, 180, 272, 180], [356, 192, 272, 180]]);
      const ids = (c: any) => [c.id, ...c.group.map((b: any) => b.id)];
      expect([new Set(cards[0].flatMap(ids)).size, cards[1].map(ids)]).toEqual([12, cards[0].map(ids)]);
    }));

  test("从 720×405 的 PPTX 导入的稿子：6 个组件在页面上各放一个，存完 check 没有字超出框", async () => {
    const small = imported(720, 405, "zh"), ids = ["text-box", "number-card", "timeline", "process", "price-table", "quote"];
    await hands.withDeck(async dir => {
      for (const [k, component] of COMPONENTS.entries()) {
        await hands.go(ids[k]!);
        await put(component, ids[k]!);
      }
      await save();
      for (const [k, id] of ids.entries()) expect(read(dir, `0${k + 1}-${id}`).zh.blocks.map((b: any) => b.id)).toEqual([id]);
      const done = spawn([process.execPath, join(REPO, "src", "forge", "cli.ts"), "check", dir], dir);
      expect(done.out.trim()).toBe(CLEAN);
    }, dir => {
      for (const name of readdirSync(dir)) rmSync(join(dir, name), { recursive: true });
      cpSync(small, dir, { recursive: true });
      for (const name of readdirSync(join(dir, "pages"))) rmSync(join(dir, "pages", name));
      ids.forEach((id, k) => writeFileSync(join(dir, "pages", `0${k + 1}-${id}.forge`), JSON.stringify({ zh: { blocks: [] } })));
    });
  });

  test("右边开着属性面板，窗口窄到 1106，下面的工具条也不会压到面板底下", () =>
    hands.withDeck(async () => {
      try {
        for (const width of [1106, 1180, 1181, 1230, 1231, 1280, 1330, 1331, 1440]) {
          await hands.size(width, 900);
          await hands.settled();
          expect([width, (await hands.ui.dockSpare()) >= 0]).toEqual([width, true]);
        }
      } finally {
        await hands.size(1280, 900);
      }
    }));
});
