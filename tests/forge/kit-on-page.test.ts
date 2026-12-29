import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { cpSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanUp, hasChrome, REPO, spawn, until } from "../harness.ts";
import { block, Hands, META, type Point, read, SHIFT } from "./hands.ts";
import { imported } from "./imported.ts";
import { DECK, rewrite } from "./service.ts";

const COMPONENTS = ["文字盒", "数字卡", "时间线", "流程", "报价表", "引语"],
  PAGE = "02-summary";

let hands: Hands;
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
const boxes = (dir: string, lang: string): number[][] =>
  block(dir, PAGE, "number-card", lang).group.map((b: any) => b.bbox);
const drawn = (id: string): Promise<boolean> =>
  hands.run(`!!window.DECK.current().el.querySelector('.b[data-id="${id}"]')`);

async function put(component: string, id: string): Promise<void> {
  await hands.ui.command("insert-component-menu");
  await until("菜单开了", async () => (await hands.ui.menuRows()).length > 0);
  expect((await hands.ui.menuRows()).map(row => row.label)).toEqual(COMPONENTS);
  await hands.run(
    `[...document.querySelectorAll('#fe-pop.open .fe-mi')].find(b => b.textContent === ${JSON.stringify(component)}).click()`,
  );
  await until(`放上了${component}`, async () => (await hands.ui.picked()) === id);
  await hands.settled();
}
async function save(): Promise<void> {
  await hands.run(`window.DECK.ed.save()`);
  await hands.saved();
}
async function drag([x, y]: Point, dx: number, dy: number): Promise<void> {
  await hands.mouse("mousePressed", [x, y]);
  for (let k = 1; k <= 5; k++)
    await hands.mouse("mouseMoved", [x + (dx * k) / 5, y + (dy * k) / 5]);
  await hands.mouse("mouseReleased", [x + dx, y + dy]);
  await hands.settled();
}
async function undoSaved(what: string): Promise<void> {
  await hands.ui.command("history-open");
  await until("历史列出来", () => hands.ui.historyHas(what));
  await hands.ui.command("history-undo-one", what);
}
const accents = (): Promise<string[]> =>
  hands.run(
    `[...new Set([...document.querySelectorAll('.slide:not(.old)')].map(n => getComputedStyle(n).getPropertyValue('--accent1').trim().toUpperCase()))]`,
  );
const inkOf = (id: string): Promise<string> =>
  hands.run(
    `getComputedStyle(window.DECK.current().el.querySelector('.b[data-id="${id}"] [data-r]')).color`,
  );

describe.skipIf(!hasChrome())("在页面上放组件、换风格（真浏览器）", () => {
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
      const now = boxes(dir, "zh"),
        [dx, dy] = [now[0]![0]! - was[0]![0]!, now[0]![1]! - was[0]![1]!];
      expect([dx > 20, dy > 20]).toEqual([true, true]);
      now.forEach(([x, y, w, h], k) => {
        expect([x! - dx, y! - dy].map(n => Math.round(n * 10) / 10)).toEqual(was[k]!.slice(0, 2));
        expect([w, h]).toEqual(was[k]!.slice(2));
      });
      expect([
        boxes(dir, "en"),
        ["zh", "en"].map(lang => block(dir, PAGE, "number-card-fig", lang).tbox),
      ]).toEqual([now, ["38", "12"]]);
      expect({ ...sources(dir), [`pages/${PAGE}.forge`]: "" }).toEqual({
        ...before,
        [`pages/${PAGE}.forge`]: "",
      });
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
      await hands.run(
        `[...document.querySelectorAll('#fe-pop.open .fe-mi')].find(b => b.textContent === '数字卡').click()`,
      );
      await until(
        "第二张也放上了",
        async () => ![null, "number-card"].includes(await hands.ui.picked()),
      );
      await hands.settled();
      await save();
      const cards = ["zh", "en"].map(lang => read(dir, PAGE)[lang].blocks.slice(-2));
      expect(cards[0].map((c: any) => c.group[0].bbox)).toEqual([
        [344, 180, 272, 180],
        [356, 192, 272, 180],
      ]);
      const ids = (c: any) => [c.id, ...c.group.map((b: any) => b.id)];
      expect([new Set(cards[0].flatMap(ids)).size, cards[1].map(ids)]).toEqual([
        12,
        cards[0].map(ids),
      ]);
    }));

  test("从 720×405 的 PPTX 导入的稿子：6 个组件在页面上各放一个，存完 check 没有字超出框", async () => {
    const small = imported(720, 405, "zh"),
      ids = ["text-box", "number-card", "timeline", "process", "price-table", "quote"];
    await hands.withDeck(
      async dir => {
        for (const [k, component] of COMPONENTS.entries()) {
          await hands.go(ids[k]!);
          await put(component, ids[k]!);
        }
        await save();
        for (const [k, id] of ids.entries())
          expect(read(dir, `0${k + 1}-${id}`).zh.blocks.map((b: any) => b.id)).toEqual([id]);
        const done = spawn(
          [process.execPath, join(REPO, "src", "forge", "cli.ts"), "check", dir],
          dir,
        );
        expect(
          done.out
            .split("\n")
            .filter(line => line.startsWith("注意，") && !line.endsWith("是占位的字，还没换")),
        ).toEqual([]);
      },
      dir => {
        for (const name of readdirSync(dir)) rmSync(join(dir, name), { recursive: true });
        cpSync(small, dir, { recursive: true });
        for (const name of readdirSync(join(dir, "pages"))) rmSync(join(dir, "pages", name));
        ids.forEach((id, k) =>
          writeFileSync(
            join(dir, "pages", `0${k + 1}-${id}.forge`),
            JSON.stringify({ zh: { blocks: [] } }),
          ),
        );
      },
    );
  });

  test("换风格：点了马上换颜色，还在这一页，没存时文件不动；⌘Z 换回来；存下只有 deck.forge 变，不刷新，也不说外面改了；在历史里撤掉一个字节不差", () =>
    hands.withDeck(async dir => {
      const before = sources(dir);
      await hands.go("summary");
      await until("风格列出来", async () => (await hands.ui.styleSets()).length > 0);
      expect(await hands.ui.styleSets()).toEqual(["墨绿 ✓", "深蓝", "黑白"]);
      const ink = await inkOf("c1-fig");
      await hands.ui.putStyleSet("深蓝");
      await until("换成深蓝", async () => (await accents()).join() === "#1F4E79");
      await hands.settled();
      expect([
        await hands.ui.styleSets(),
        await hands.unsaved(),
        await hands.here(),
        await hands.ui.inMaster(),
      ]).toEqual([["墨绿", "深蓝 ✓", "黑白"], 1, "summary", false]);
      expect(sources(dir)).toEqual(before);
      await hands.key("z", META);
      await until("换回墨绿", async () => (await accents()).join() === "#2F6B4F");
      await hands.settled();
      expect([
        await hands.ui.styleSets(),
        await hands.unsaved(),
        await hands.here(),
        await hands.ui.inMaster(),
      ]).toEqual([["墨绿 ✓", "深蓝", "黑白"], 0, "summary", false]);
      await hands.ui.putStyleSet("黑白");
      await until("数字用了红色", async () => (await inkOf("c1-fig")) === "rgb(200, 55, 45)");
      await hands.settled();
      await hands.run(
        `(() => { window.heard = []; new MutationObserver(() => window.heard.push(document.querySelector('#toast').textContent)).observe(document.querySelector('#toast'), { childList: true, characterData: true, subtree: true }); })()`,
      );
      await save();
      const after = sources(dir);
      expect(Object.keys(after).filter(file => after[file] !== before[file])).toEqual([DECK]);
      expect(await hands.run(`window.oldPage`)).toBe(true);
      expect(await accents()).toEqual(["#262626"]);
      await Bun.sleep(3200);
      expect(await hands.run(`window.heard.filter(said => said.startsWith('外面'))`)).toEqual([]);
      await undoSaved("换成「黑白」风格");
      await until("文件回到原样", async () => Bun.deepEquals(sources(dir), before));
      await until(
        "页面也换回来",
        async () => (await accents()).join() === "#2F6B4F" && (await inkOf("c1-fig")) === ink,
      );
      expect([await hands.here(), await hands.ui.inMaster(), await hands.ui.styleSets()]).toEqual([
        "summary",
        false,
        ["墨绿 ✓", "深蓝", "黑白"],
      ]);
    }));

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

  test("手动改过一个主题色，三套都不标；放弃没存的改动，颜色回到文件里的", () =>
    hands.withDeck(
      async () => {
        await until("风格列出来", async () => (await hands.ui.styleSets()).length > 0);
        expect([await hands.ui.styleSets(), await accents()]).toEqual([
          ["墨绿", "深蓝", "黑白"],
          ["#7A1FA2"],
        ]);
        await hands.ui.putStyleSet("墨绿");
        await until("换成墨绿", async () => (await accents()).join() === "#2F6B4F");
        await hands.settled();
        expect(await hands.ui.styleSets()).toEqual(["墨绿 ✓", "深蓝", "黑白"]);
        await hands.run(`window.DECK.ed.discard()`);
        await until("颜色回来", async () => (await accents()).join() === "#7A1FA2");
        expect(await hands.ui.styleSets()).toEqual(["墨绿", "深蓝", "黑白"]);
      },
      dir => rewrite(dir, DECK, d => (d.theme.colors.accent1 = "#7A1FA2")),
    ));
});
