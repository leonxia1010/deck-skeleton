import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanUp, hasChrome, until } from "../harness.ts";
import { block, Hands, META, outside, read } from "./hands.ts";

let hands: Hands;
const PAGE = "03-stores", SECOND = "stores~2", FIRST = "stores~1";
const at = (dir: string, page: string) => join(dir, "pages", `${page}.forge`);
const file = (dir: string, page: string) => readFileSync(at(dir, page), "utf8");
const click = (css: string, text?: string) => hands.run(`[...document.querySelectorAll(${JSON.stringify(css)})].find(n => ${text === undefined ? "true" : `n.textContent === ${JSON.stringify(text)}`}).click()`);
const texts = (css: string): Promise<string[]> => hands.run(`[...document.querySelectorAll(${JSON.stringify(css)})].map(n => n.textContent)`);
const words = (dir: string, page: string, id = "title") => block(dir, page, id).tbox;
const marks = () => texts("#fe-ths .fe-takes");
const sides = () => texts("#fe-banner.open .fe-sides .fe-b");
const looking = (): Promise<string | null> => hands.run(`document.querySelector('#fe-banner.open .fe-sides .fe-b.on')?.textContent ?? null`);
const sees = (name: string, id: string, text: string) => until(`看到${name}`, async () => (await looking()) === name && (await hands.words(id)) === text);
const railWords = (page: string, id: string): Promise<string> => hands.run(`[...document.querySelectorAll('#fe-ths .fe-fr .slide')].find(s => s.dataset.page === '${page}').querySelector('.b[data-id="${id}"]').textContent.replace(/[\\u200b\\n]/g, "")`);
const told = (said: string) => until(said, async () => (await hands.ui.toast()).startsWith(said));
const retype = async (id: string, text: string) => {
  await hands.run(`(() => { const u = window.DECK.current().el.querySelector('.b[data-id="${id}"] > .tb'); window.DECK.ed.start(u); getSelection().selectAllChildren(u); document.execCommand('insertText', false, ${JSON.stringify(text)}); window.DECK.ed.commit(); })()`);
  await hands.settled();
};
const beside = (change: (raw: any) => void, page = SECOND) => (dir: string) => {
  const raw = read(dir, PAGE);
  change(raw);
  writeFileSync(at(dir, page), JSON.stringify(raw, null, 2) + "\n");
};
const titled = (text: string) => (raw: any) => void (raw.zh.blocks.find((b: any) => b.id === "title").tbox = text);
const menu = async (label: string) => {
  await hands.run(`document.querySelector('#fe-ths .fe-th.cur').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 60, clientY: 300 }))`);
  await hands.run(`[...document.querySelectorAll('#fe-pop.open .fe-mi')].find(n => n.querySelector('.fe-ml').textContent === ${JSON.stringify(label)}).click()`);
};
const tiles = () => hands.run(`[...document.querySelectorAll('#fe-over .fe-take')].map(n => [n.querySelector('.fe-tile-name').textContent, n.querySelector('.b[data-id="title"]')?.textContent.replace(/[\\u200b\\n]/g, "") ?? null, [...n.querySelectorAll('.fe-b, .fe-using')].map(b => b.textContent).join()])`) as Promise<[string, string | null, string][]>;
const board = async (rows: [string, string, string][]) => {
  let seen: unknown;
  await until("并排都画好", async () => JSON.stringify((seen = await tiles())) === JSON.stringify(rows)).catch(() => expect(seen).toEqual(rows));
};
const onTile = (n: number, css: string, text?: string) => click(`#fe-over .fe-take[data-n="${n}"] ${css}`, text);

describe.skipIf(!hasChrome())("网页上的方案（真浏览器）", () => {
  beforeAll(async () => {
    hands = await Hands.open();
  });
  afterAll(async () => {
    await hands?.close();
    cleanUp();
  });

  test("从页的菜单加两个方案，改第二个的字存好，用这个：页面文件换成它；换回来，页面文件一个字节都不差；每一步都能撤", () =>
    hands.withDeck(async dir => {
      const before = file(dir, PAGE), old = words(dir, PAGE);
      await hands.go("stores");
      expect([await marks(), await sides()]).toEqual([[], []]);
      await menu("加一个方案");
      await sees("方案 2", "title", old);
      expect([await marks(), await sides()]).toEqual([["1/2"], ["方案 1", "方案 2"]]);
      await retype("title", "第二版的标题");
      expect([await hands.unsaved(), await railWords("stores", "title")]).toEqual([1, old]);
      await hands.key("s", META);
      await hands.saved();
      expect([words(dir, SECOND), file(dir, PAGE)]).toEqual(["第二版的标题", before]);
      await click("#fe-banner .fe-b", "用这个");
      await told("第 3 页换成了方案 2");
      expect([words(dir, PAGE), words(dir, FIRST), await looking(), await marks()]).toEqual(["第二版的标题", old, "方案 2", ["2/2"]]);
      await until("缩略图换成它", async () => (await railWords("stores", "title")) === "第二版的标题");
      await click("#fe-banner .fe-sides .fe-b", "方案 1");
      await sees("方案 1", "title", old);
      await click("#fe-banner .fe-b", "用这个");
      await until("换回原来的", async () => file(dir, PAGE) === before);
      await told("第 3 页换成了方案 1");
      await click("#toast .fe-way", "撤销");
      await told("撤掉了");
      expect([words(dir, PAGE), words(dir, FIRST)]).toEqual(["第二版的标题", old]);
      expect((await hands.run(`fetch('api/changes').then(r => r.json()).then(j => j.changes.map(c => c.op))`))).toEqual(["variant-add", "text", "variant-use"]);
    }), 60_000);
});
