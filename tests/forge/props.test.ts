import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Chrome, evaluate, openPage } from "../../src/deck/chrome.ts";
import { ForgeService } from "../../src/forge/serve.ts";
import { cleanUp, copyDemo, hasChrome, tempDir, until } from "../harness.ts";
import { editing, midReload, Ui } from "./ui.ts";

const KEYS: Record<string, [string, number]> = {
  Escape: ["Escape", 27],
  Enter: ["Enter", 13],
  ArrowUp: ["ArrowUp", 38],
};
const SHIFT = 8,
  META = 4;
const FORMAT = ["text-bold", "text-italic", "text-underline", "text-more-menu", "text-color-menu"],
  STYLED = ["text-style-menu", ...FORMAT],
  PLACED = ["text-list-menu", "text-align-menu", "align-menu", "text-link-add"],
  END = ["comment-new", "view-right-toggle"];

let chrome: Chrome, session: string;
const run = (js: string) => evaluate(chrome, session, js);
const ui = new Ui(run);
const settled = () => until("画完", () => run(`!window.DECK.ed.waiting() && !window.DECK.busy()`));
const go = (page: string) =>
  run(`window.DECK.show(window.DECK.list().findIndex(s => s.dataset.page === '${page}'))`);

async function key(k: string, modifiers = 0, wait = true): Promise<void> {
  const [code, vk] = KEYS[k] ?? [`Key${k.toUpperCase()}`, k.toUpperCase().charCodeAt(0)];
  for (const type of ["rawKeyDown", "keyUp"])
    await chrome.call(
      "Input.dispatchKeyEvent",
      { type, key: k, code, windowsVirtualKeyCode: vk, modifiers },
      session,
    );
  if (wait) await settled();
}
async function flipPanel(): Promise<void> {
  const was = await ui.pageWidth();
  await ui.command("view-right-toggle");
  await until("页面让好位置", async () => (await ui.pageWidth()) !== was);
  await until("选框跟上页面", () =>
    run(
      `(() => { const block = window.DECK.shell.sel(); return !block || Math.abs(block.getBoundingClientRect().left - document.querySelector('#sh-box').getBoundingClientRect().left) < 1; })()`,
    ),
  );
}
const type = (text: string) => chrome.call("Input.insertText", { text }, session);
const mouse = (type: string, x: number, y: number, modifiers = 0, clickCount = 1) =>
  chrome.call(
    "Input.dispatchMouseEvent",
    {
      type,
      x,
      y,
      button: "left",
      buttons: type === "mouseReleased" ? 0 : 1,
      clickCount,
      modifiers,
    },
    session,
  );
async function click(id: string, fx = 0.5, fy = 0.5, modifiers = 0, times = 1): Promise<void> {
  const [x, y] = await at(id, fx, fy);
  for (let count = 1; count <= times; count++)
    for (const type of ["mousePressed", "mouseReleased"]) await mouse(type, x, y, modifiers, count);
}
async function drag(from: readonly number[], dx: number, dy: number): Promise<void> {
  await mouse("mousePressed", from[0]!, from[1]!);
  for (let k = 1; k <= 5; k++)
    await mouse("mouseMoved", from[0]! + (dx * k) / 5, from[1]! + (dy * k) / 5);
  await mouse("mouseReleased", from[0]! + dx, from[1]! + dy);
  await settled();
}
const at = (id: string, fx = 0.5, fy = 0.5) =>
  run(
    `(() => { const r = window.DECK.current().el.querySelector('.b[data-id="${id}"]').getBoundingClientRect(); return [r.left + r.width * ${fx}, r.top + r.height * ${fy}]; })()`,
  ) as Promise<[number, number]>;
const left = (id: string) =>
  run(
    `parseFloat(window.DECK.current().el.querySelector('.b[data-id="${id}"]').style.left) / 2`,
  ) as Promise<number>;
const scale = () =>
  run(`window.DECK.current().el.getBoundingClientRect().width / 960`) as Promise<number>;
const selectWords = (id: string, from: number, to: number) =>
  run(
    `(() => { const n = document.createTreeWalker(window.DECK.current().el.querySelector('.b[data-id="${id}"] .tb'), 4).nextNode(); getSelection().setBaseAndExtent(n, ${from}, n, ${to}); })()`,
  );

async function save(): Promise<void> {
  await run(`window.DECK.ed.save()`);
  await until("保存完", () => run(`!window.DECK.busy() && window.DECK.unsaved() === 0`));
}
const pageFile = (dir: string, file: string) => join(dir, "pages", file);
const block = (dir: string, file: string, lang: string, id: string) => {
  const find = (blocks: any[]): any =>
    blocks.map(b => (b.id === id ? b : b.group ? find(b.group) : null)).find(Boolean) ?? null;
  return find(JSON.parse(readFileSync(pageFile(dir, file), "utf8"))[lang].blocks);
};
function regroup(dir: string): void {
  const file = pageFile(dir, "02-summary.forge"),
    page = JSON.parse(readFileSync(file, "utf8"));
  for (const lang of ["zh", "en"]) {
    const inCard = (b: { id: string }) => /^c1(-|$)/.test(b.id),
      blocks = page[lang].blocks;
    page[lang].blocks = [
      ...blocks.filter((b: any) => !inCard(b)),
      { id: "card", group: blocks.filter(inCard) },
    ];
  }
  writeFileSync(file, JSON.stringify(page));
}

async function withDeck(
  body: (dir: string) => Promise<void>,
  prep: (dir: string) => void = () => {},
): Promise<void> {
  const dir = tempDir("forge-props-");
  copyDemo(dir);
  prep(dir);
  const service = new ForgeService(dir);
  await service.start();
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: req => service.handle(req, "127.0.0.1"),
  });
  await run(`window.oldPage = true`);
  await chrome.call("Page.navigate", { url: `http://127.0.0.1:${server.port}/` }, session);
  await until("页面开好", () =>
    run(
      `!window.oldPage && !!window.DECK && !!window.DECK.ed && document.readyState === 'complete' && ${editing}`,
    ).catch(midReload),
  );
  try {
    await body(dir);
  } finally {
    await run(`window.DECK.ed.discard()`);
    void server.stop(true);
  }
}

describe.skipIf(!hasChrome())("forge 版的属性面板、浮动工具条和选中框（真浏览器）", () => {
  beforeAll(async () => {
    chrome = Chrome.open(tempDir("forge-props-chrome-"));
    session = await openPage(chrome);
    await chrome.call(
      "Emulation.setDeviceMetricsOverride",
      { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false },
      session,
    );
  });
  afterAll(async () => {
    await chrome?.close();
    cleanUp();
  });

  test("选中标题：旁边出现浮动工具条，不盖标题的字，也不压着选框；什么都不选就没有", () =>
    withDeck(async () => {
      await go("summary");
      expect(await ui.floating()).toBe(null);
      await click("title", 0.1);
      expect(await ui.floating()).toEqual([STYLED, PLACED, END]);
      expect(await ui.floatingCovers("title")).toEqual({ words: false, frame: false });
      expect(await ui.floatingCovers("sub")).toMatchObject({ words: false });
      await key("Escape");
      expect(await ui.floating()).toBe(null);
    }));

  test("工具条里有什么跟着选中的东西走：图片、表格、清单、色块、几样东西、正在改的字和格子；母版视图里没有写批注", () =>
    withDeck(async () => {
      const cases = [
        ["cover", "mark", [["image-replace-button", "corner-menu"], ["align-menu"], END]],
        [
          "stores",
          "stores",
          [["table-row-add-typing", "table-row-del-typing"], ["align-menu"], END],
        ],
        [
          "next",
          "steps",
          [STYLED, ["text-add-paragraph-button", "text-del-paragraph-button"], PLACED, END],
        ],
        ["sales", "chart", [["align-menu"], END]],
        ["sales", "check", [["fill-menu", "corner-menu"], STYLED, PLACED, END]],
        ["summary", "c1", [["fill-menu", "corner-menu"], ["align-menu"], END]],
      ] satisfies [page: string, id: string, commands: string[][]][];
      for (const [page, id, commands] of cases) {
        await go(page);
        await click(id, 0.02, 0.98);
        expect({ picked: await ui.picked(), commands: await ui.floating() }).toEqual({
          picked: id,
          commands,
        });
      }
      await click("c2", 0.02, 0.98, SHIFT);
      expect(await ui.floating()).toEqual([["fill-menu", "align-menu"], END]);
      await click("title", 0.1, 0.5, SHIFT);
      expect(await ui.floating()).toEqual([["align-menu"], END]);
      await click("title", 0.1, 0.5, 0, 2);
      expect(await ui.floating()).toEqual([
        FORMAT,
        ["text-add-paragraph-button", "text-del-paragraph-button", "text-link-add"],
        END,
      ]);
      await key("Escape");
      await go("stores");
      await click("stores", 0.05, 0.3, 0, 2);
      expect(await ui.floating()).toEqual([
        FORMAT,
        ["table-row-add-typing", "table-row-del-typing", "text-link-add"],
        END,
      ]);
      await key("Escape");
      await key("Escape");
      await key("m");
      await click("foot", 0.1);
      expect(await ui.floating()).toEqual([STYLED, PLACED, ["view-right-toggle"]]);
    }));

  test("在面板里改横向位置：页面跟着动，⌘Z 撤回；上下箭头一磅一磅地挪；按 Esc 不要这个数", () =>
    withDeck(async dir => {
      await go("summary");
      await click("title", 0.1);
      await flipPanel();
      expect([await ui.sections(), await ui.fieldValue("x")]).toEqual([
        ["文本", "段落", "填充和外观", "位置和大小", "给谁看"],
        "56",
      ]);
      await ui.focusField("x");
      await type("120");
      await key("Enter");
      expect([await left("title"), await ui.fieldValue("x")]).toEqual([120, "120"]);
      await key("z", META);
      expect([await left("title"), await ui.fieldValue("x")]).toEqual([56, "56"]);
      await ui.focusField("x");
      await key("ArrowUp");
      await key("ArrowUp", SHIFT);
      expect([await left("title"), await ui.fieldValue("x")]).toEqual([67, "67"]);
      await key("z", META);
      expect(await left("title")).toBe(57);
      await type("300");
      await key("Escape");
      expect([await left("title"), await ui.fieldValue("x"), await ui.picked()]).toEqual([
        57,
        "57",
        "title",
      ]);
      await save();
      expect(
        ["zh", "en"].map(lang => block(dir, "02-summary.forge", lang, "title").bbox[0]),
      ).toEqual([57, 57]);
    }));

  test("母版来的东西：旁边的小卡和面板都说改不了，点「去母版里改」就到母版视图选中它", () =>
    withDeck(async () => {
      await go("stores");
      await click("foot", 0.1);
      expect([await ui.picked(), await ui.floating(), await ui.fixedCard()]).toEqual([
        null,
        null,
        "每一页都有去母版里改",
      ]);
      await flipPanel();
      await until("小卡让给面板", async () => (await ui.fixedCard()) === null);
      expect([await ui.sections(), await ui.facts()]).toEqual([
        [],
        "这是母版里的，每一页都有去母版里改",
      ]);
      await key("Delete");
      expect(await run(`window.DECK.unsaved()`)).toBe(0);
      await run(`document.querySelector('#rv [data-cmd=master-edit-this]').click()`);
      expect([await ui.inMaster(), await ui.picked(), await ui.sections()]).toEqual([
        true,
        "foot",
        ["文本", "段落", "填充和外观", "位置和大小", "给谁看"],
      ]);
      await key("Escape");
      expect(await ui.sections()).toEqual(["母版"]);
    }));

  test("什么都没选：面板列出图层、母版、这一页、讲稿、整份稿；点图层选中那一块", () =>
    withDeck(async () => {
      await go("stores");
      expect(await ui.layerNames()).toEqual([
        "图层",
        "上半年先开 7 家，上海和深圳打头",
        "按城市列出新店数、开业时间和选址类型",
        "表格",
        "开业时间按签约进度估；选址类型取 2026 年回本最快的三类。",
        "母版",
        "图片",
        "云杉咖啡 2027 年开店计划",
        "页码",
      ]);
      expect(await ui.sections()).toEqual(["这一页", "讲稿", "整份稿"]);
      await ui.pickLayer("stores");
      expect([await ui.picked(), await ui.sections(), (await ui.items()).length]).toEqual([
        "stores",
        ["表格", "行", "位置和大小", "给谁看"],
        7,
      ]);
      await ui.pickLayer("logo");
      expect([await ui.picked(), await ui.facts()]).toEqual([
        null,
        "这是母版里的，每一页都有去母版里改",
      ]);
    }));

  test("组里的东西一下就选中里面那一样；没选中时拖它整组动，选中了再拖只动它；要选整组，在图层里点", () =>
    withDeck(async dir => {
      await go("summary");
      await click("c1-fig", 0.1);
      expect(await ui.picked()).toBe("c1-fig");
      expect(await ui.layerNames()).toContain("家新店");
      await ui.pickLayer("card");
      expect(await ui.picked()).toBe("card");
      await key("Escape");
      await flipPanel();
      await drag(await at("c1-body", 0.2, 0.8), 40 * (await scale()), 0);
      expect(await ui.picked()).toBe("card");
      await save();
      const x = (id: string) => block(dir, "02-summary.forge", "zh", id).bbox[0];
      expect([x("c1-bar") - x("c1"), x("c1-body") - x("c1"), Math.abs(x("c1") - 96) <= 4]).toEqual([
        0,
        20,
        true,
      ]);
      await key("Escape");
      await click("c1-body", 0.2);
      expect(await ui.picked()).toBe("c1-body");
      await drag(await at("c1-body", 0.2, 0.8), 40 * (await scale()), 0);
      expect(await ui.picked()).toBe("c1-body");
      await save();
      expect([
        x("c1-bar") - x("c1"),
        Math.abs(x("c1-body") - x("c1") - 60) <= 4,
        Math.abs(x("c1") - 96) <= 4,
      ]).toEqual([0, true, true]);
    }, regroup));

  test("选中框只有四个角有方块；拖四条边一样改宽高", () =>
    withDeck(async () => {
      await go("summary");
      await click("c1", 0.02, 0.98);
      expect(await run(`document.querySelectorAll('#sh-box > i').length`)).toBe(4);
      const frame = await run(
        `(() => { const b = document.querySelector('#sh-box').getBoundingClientRect(), r = window.DECK.current().el.querySelector('.b[data-id="c1"]').getBoundingClientRect(); return ['left', 'top', 'width', 'height'].map(k => Math.round(b[k] - r[k])); })()`,
      );
      expect(frame).toEqual([0, 0, 0, 0]);
      await flipPanel();
      const k = await scale();
      await drag(await at("c1", 0, 0.8), -20 * k, 0);
      const [x, w] = [Number(await ui.fieldValue("x")), Number(await ui.fieldValue("w"))];
      expect([Math.abs(x - 36) <= 1, x + w]).toEqual([true, 328]);
      await drag(await at("c1", 0.6, 1), 0, 30 * k);
      expect(Math.abs(Number(await ui.fieldValue("h")) - 330) <= 1).toBe(true);
    }));

  test("不进去改字也能给整块字加粗、上色、加链接；清单上完色还是三条，打字时改的只是选中的那几个字", () =>
    withDeck(async dir => {
      await go("next");
      await click("steps", 0.02, 0.9);
      await ui.command("text-bold");
      expect([await ui.isOn("text-bold"), await ui.picked()]).toEqual([true, "steps"]);
      await run(`document.querySelector('#fe-float [data-cmd=text-color-menu]').click()`);
      await run(`document.querySelector('#fe-pop.open .fe-swatch[title=accent4]').click()`);
      await settled();
      await ui.command("text-add-paragraph-button");
      await flipPanel();
      expect(await ui.items()).toHaveLength(4);
      await ui.command("text-del-paragraph-button");
      await save();
      const steps = block(dir, "05-next.forge", "zh", "steps").tbox;
      expect(
        steps.map((p: any) => [
          p.list,
          JSON.stringify(p).includes("#accent4"),
          JSON.stringify(p).includes("bold"),
        ]),
      ).toEqual(Array(3).fill(["ol", true, true]));
      await go("summary");
      await click("title", 0.1, 0.5, 0, 2);
      await selectWords("title", 0, 4);
      await ui.command("text-link-add");
      await type("example.com");
      await key("Enter", 0, false);
      await key("Escape");
      await save();
      const runs = block(dir, "02-summary.forge", "zh", "title").tbox.runs;
      expect(runs[0]).toMatchObject({ text: "2027", href: "https://example.com" });
      expect(runs.slice(1).some((r: any) => r.href)).toBe(false);
    }));
});
