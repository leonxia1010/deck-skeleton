import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { asUri } from "../../src/deck/chrome.ts";
import { loadDeck } from "../../src/forge/deck.ts";
import { sectionsOf } from "../../src/forge/sections.ts";
import { ForgeService } from "../../src/forge/serve.ts";
import { cleanUp, hasChrome, REPO, spawn, tempDir, until } from "../harness.ts";
import { Hands, META, type Point, SHIFT } from "./hands.ts";
import { layDeck, pages, text } from "./sections-deck.ts";
import { midReload } from "./ui.ts";

let hands: Hands;
const FOUR = { 0: "开场", 3: "市场", 11: "打法", 21: "预算" };
const SIX = { 1: "市场", 4: "打法" };
type Setup = {
  count?: number;
  starts?: Record<number, string>;
  titles?: Record<number, string>;
  ip?: string;
};

const files = (dir: string) =>
  Object.fromEntries(["deck.forge", ...pages(dir)].map(f => [f, text(dir, f)]));
const onDisk = (dir: string) =>
  sectionsOf(loadDeck(dir).pages).map(
    s => `${s.name ?? "无"} ${s.pages.map(p => Number(p.name.slice(1))).join(" ")}`,
  );
const inRail = (): Promise<string[]> =>
  hands.run(
    `(() => { const list = window.DECK.list(); let k = 0; return [...document.querySelectorAll('#fe-ths > :is(.fe-section, .fe-th)')].map(n => [n, n.matches('.fe-th') ? list[k++].dataset.page : n.querySelector('b').textContent + (n.classList.contains('shut') ? '（收着）' : '')]).filter(([n]) => n.getClientRects().length).map(([, word]) => word); })()`,
  );
const compact = async () =>
  (await inRail()).map(word => (/^p\d/.test(word) ? `${Number(word.slice(1))}` : word)).join(" ");
const order = (): Promise<string> =>
  hands.run(`window.DECK.list().map(s => +s.dataset.page.slice(1)).join(' ')`);
const spot = (js: string, fy = 0.5): Promise<Point> =>
  hands.run(
    `(() => { const n = ${js}; n.scrollIntoView({ block: 'nearest' }); const r = n.getBoundingClientRect(); return [r.left + r.width * 0.4, r.top + r.height * ${fy}]; })()`,
  );
const headJs = (name: string) =>
  `[...document.querySelectorAll('#fe-ths .fe-section')].find(n => n.querySelector('b').textContent === '${name}')`;
const rowJs = (page: string) =>
  `document.querySelectorAll('#fe-ths .fe-th')[window.DECK.list().findIndex(s => s.dataset.page === '${page}')]`;
const tapHead = async (name: string, times = 1) => hands.clickAt(await spot(headJs(name)), times);
const tapPage = async (page: string) => hands.clickAt(await spot(rowJs(page)));
const said = () => hands.ui.toast();
async function drag(from: string, to: string, fy: number): Promise<void> {
  const [x, y] = await spot(from);
  await hands.mouse("mousePressed", [x, y]);
  await hands.mouse("mouseMoved", [x + 3, y + 8]);
  const [, end] = await hands.run(
    `(() => { const r = ${to}.getBoundingClientRect(); return [0, r.top + r.height * ${fy}]; })()`,
  );
  await hands.mouse("mouseMoved", [x, end]);
  await hands.mouse("mouseReleased", [x, end]);
  await hands.settled();
}
async function choose(opener: () => Promise<any>, label: string): Promise<void> {
  await opener();
  await hands.run(
    `[...document.querySelectorAll('#fe-pop.open .fe-mi')].find(b => (b.title || b.querySelector('.fe-ml').textContent) === '${label}').click()`,
  );
}
const sectionMenu = (name: string, label: string) =>
  choose(
    () => hands.run(`${headJs(name)}.querySelector('[data-cmd=section-context-menu]').click()`),
    label,
  );
const write = (words: string) =>
  hands.run(
    `(document.activeElement.select(), document.execCommand('insertText', false, ${JSON.stringify(words)}))`,
  );
const save = async () => {
  await hands.ui.command("save");
  await hands.saved();
};
async function undoSaved(what: string): Promise<void> {
  await hands.ui.command("history-open");
  await until("历史列出来", () => hands.ui.historyHas(what));
  await hands.ui.command("history-undo-one", what);
  await until(
    "撤完",
    async () =>
      (await said()).startsWith("撤掉了 1 处") &&
      (await hands.run(`!window.DECK.ed.waiting() && !window.DECK.busy()`)),
  );
  await hands.run(`window.DECK.toast('')`);
}
async function shown(url: string): Promise<void> {
  await hands.marked();
  await hands.chrome.call("Page.navigate", { url }, hands.session);
  await until("页面开好", () =>
    hands
      .run(`!window.oldPage && !!window.DECK?.current && document.readyState === 'complete'`)
      .catch(midReload),
  );
}
const inOverview = (): Promise<string> =>
  hands.run(
    `[...document.querySelectorAll('#fe-over > *, #ov.open > *:not(.hint)')].map(n => (n.matches('h3') ? n.firstChild.textContent + '(' + n.querySelector('span').textContent + ')' : n.querySelector('.slide').dataset.page)).join(' ')`,
  );
const records = async (base: string): Promise<string[]> =>
  (
    (await (await fetch(`${base}api/changes`)).json()) as { changes: { label: string }[] }
  ).changes.map(c => c.label);

async function withDeck(
  { count = 6, starts = SIX, titles = {}, ip = "127.0.0.1" }: Setup,
  body: (dir: string, base: string) => Promise<void>,
): Promise<void> {
  const dir = tempDir("forge-sections-view-");
  layDeck(dir, count, starts, titles);
  const service = new ForgeService(dir);
  await service.start();
  const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: req => service.handle(req, ip),
    }),
    base = `http://127.0.0.1:${server.port}/`;
  try {
    if (ip === "127.0.0.1") await hands.load(base);
    else await shown(base);
    await body(dir, base);
  } finally {
    await until("放弃改动", () =>
      hands
        .run(
          `window.DECK.ed.discard().then(() => (sessionStorage.removeItem('deck-forge-sections:/'), true))`,
        )
        .catch(() => false),
    );
    void server.stop(true);
  }
}

describe.skipIf(!hasChrome())("缩略图栏里的节（真浏览器）", () => {
  beforeAll(async () => {
    hands = await Hands.open();
  });
  afterAll(async () => {
    await hands?.close();
    cleanUp();
  });

  test("三十页分四节，收起三节只剩一节的页；刷新还收着，稿子一个字节不动", () =>
    withDeck({ count: 30, starts: FOUR }, async (dir, base) => {
      const before = files(dir);
      for (const name of ["市场", "打法", "预算"]) await tapHead(name);
      expect(await compact()).toBe("开场 1 2 3 市场（收着） 打法（收着） 预算（收着）");
      await hands.load(base);
      expect(await compact()).toBe("开场 1 2 3 市场（收着） 打法（收着） 预算（收着）");
      await tapHead("打法");
      expect(await compact()).toBe(
        "开场 1 2 3 市场（收着） 打法 12 13 14 15 16 17 18 19 20 21 预算（收着）",
      );
      expect([files(dir), await hands.unsaved(), await records(base)]).toEqual([before, 0, []]);
    }));

  test("翻页翻进收着的一节，这一节自己打开；收起正看的这一节，页不跳走", () =>
    withDeck({}, async () => {
      await tapHead("市场");
      expect(await compact()).toBe("1 市场（收着） 打法 5 6");
      await hands.go("p03");
      expect(await compact()).toBe("1 市场 2 3 4 打法 5 6");
      await tapHead("市场");
      expect([await compact(), await hands.here()]).toEqual(["1 市场（收着） 打法 5 6", "p03"]);
    }));

  test("只看一节：别的都不显示，全选只选看得见的，拖到最上面也不出这一节；显示全部就都回来", () =>
    withDeck({}, async () => {
      await sectionMenu("打法", "只看这一节");
      expect([await compact(), await hands.here()]).toEqual(["打法 5 6", "p05"]);
      await hands.key("a", META);
      expect(await hands.ui.pickedPages()).toEqual([5, 6]);
      await tapPage("p06");
      await drag(rowJs("p06"), headJs("打法"), 0.1);
      expect(await compact()).toBe("打法 6 5");
      await hands.click(".fe-section-all");
      expect(await compact()).toBe("1 市场 2 3 4 打法 6 5");
    }));

  test("整节拖到另一节后面：页跟着走，记一条，撤销后每个文件一字不差", () =>
    withDeck({ count: 30, starts: FOUR }, async (dir, base) => {
      const before = files(dir);
      for (const name of ["开场", "市场", "打法", "预算"]) await tapHead(name);
      await drag(headJs("市场"), headJs("打法"), 0.9);
      expect(await order()).toBe(
        "1 2 3 12 13 14 15 16 17 18 19 20 21 4 5 6 7 8 9 10 11 22 23 24 25 26 27 28 29 30",
      );
      expect(await compact()).toBe("开场（收着） 打法（收着） 市场（收着） 预算（收着）");
      expect(await hands.unsaved()).toBe(1);
      await hands.key("z", META);
      expect([await order(), await hands.unsaved()]).toEqual([
        Array.from({ length: 30 }, (_, k) => k + 1).join(" "),
        0,
      ]);
      await hands.key("z", META | SHIFT);
      await hands.settled();
      await save();
      expect(await records(base)).toEqual(["调了顺序：挪了「市场」这一节"]);
      expect(onDisk(dir)).toEqual([
        "开场 1 2 3",
        "打法 12 13 14 15 16 17 18 19 20 21",
        "市场 4 5 6 7 8 9 10 11",
        "预算 22 23 24 25 26 27 28 29 30",
      ]);
      await undoSaved("市场");
      expect(files(dir)).toEqual(before);
    }));

  test("页拖过界就归落下的那一节：节名下面归这一节，节名上面归上一节", () =>
    withDeck({}, async dir => {
      await drag(rowJs("p06"), headJs("市场"), 0.9);
      expect(await compact()).toBe("1 市场 6 2 3 4 打法 5");
      await drag(rowJs("p02"), headJs("市场"), 0.1);
      expect(await compact()).toBe("1 2 市场 6 3 4 打法 5");
      await drag(rowJs("p04"), headJs("打法"), 0.9);
      expect(await compact()).toBe("1 2 市场 6 3 打法 4 5");
      await save();
      expect(onDisk(dir)).toEqual(["无 1 2", "市场 6 3", "打法 4 5"]);
    }));

  test("一节最后一页拖走，这一节就没了，屏幕上说一声", () =>
    withDeck({ starts: { 1: "市场", 5: "打法" } }, async () => {
      await drag(rowJs("p06"), rowJs("p03"), 0.1);
      expect(await compact()).toBe("1 市场 2 6 3 4 5");
      expect(await said()).toContain("「打法」没有页了");
    }));

  test("⌘↑ ⌘↓ 一步过一条界；选中一整节就整节挪", () =>
    withDeck({}, async () => {
      await tapPage("p04");
      await hands.key("ArrowDown", META);
      expect(await compact()).toBe("1 市场 2 3 打法 4 5 6");
      await hands.key("ArrowDown", META);
      expect(await compact()).toBe("1 市场 2 3 打法 5 4 6");
      await hands.key("ArrowUp", META);
      expect(await compact()).toBe("1 市场 2 3 打法 4 5 6");
      await hands.key("ArrowUp", META);
      expect(await compact()).toBe("1 市场 2 3 4 打法 5 6");
      await tapPage("p05");
      await hands.run(
        `${rowJs("p06")}.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, shiftKey: true }))`,
      );
      await hands.key("ArrowUp", META);
      expect(await compact()).toBe("1 打法 5 6 市场 2 3 4");
      await hands.key("ArrowUp", META);
      expect([await compact(), await said()]).toEqual([
        "1 打法 5 6 市场 2 3 4",
        "这一节已经在最前面了",
      ]);
    }));

  test("新开、改名、删节各记一条，页都留着，从历史里撤三次回到原样", () =>
    withDeck({}, async (dir, base) => {
      const before = files(dir);
      await tapPage("p03");
      await choose(() => hands.ui.command("page-context-menu"), "从这一页起新开一节");
      await write("竞品");
      await hands.key("Enter");
      await tapHead("打法", 2);
      await write("方案");
      await hands.key("Enter");
      expect(await compact()).toBe("1 市场 2 竞品 3 4 方案 5 6");
      await sectionMenu("市场", "删掉这一节，页留着");
      expect(await compact()).toBe("1 2 竞品 3 4 方案 5 6");
      await save();
      expect(onDisk(dir)).toEqual(["无 1 2", "竞品 3 4", "方案 5 6"]);
      expect((await records(base)).length).toBe(3);
      for (const what of ["删节", "节改名", "新建节"]) await undoSaved(what);
      expect(files(dir)).toEqual(before);
    }));

  test("新开一节时按 Esc，什么都没加；已经是一节的头一页就点不动", () =>
    withDeck({}, async () => {
      await tapPage("p03");
      await choose(() => hands.ui.command("page-context-menu"), "从这一页起新开一节");
      await hands.key("Escape");
      expect([await compact(), await hands.unsaved()]).toEqual(["1 市场 2 3 4 打法 5 6", 0]);
      await tapPage("p05");
      expect(await hands.ui.isOff("section-new")).toBe(true);
    }));

  test("总览按节隔开，收起的节在总览里照样全", () =>
    withDeck({}, async () => {
      await tapHead("打法");
      await hands.ui.command("view-overview");
      expect(
        await hands.run(
          `[...document.querySelector('#fe-over').children].map(n => n.matches('.fe-over-section') ? n.firstChild.textContent : '页').join(' ')`,
        ),
      ).toBe("页 市场 页 页 页 打法 页 页");
    }));

  test("放映里开总览、别的电脑打开开总览，也按节隔开", async () => {
    const all = "p01 市场(3) p02 p03 p04 打法(2) p05 p06";
    await withDeck({}, async () => {
      await hands.ui.command("view-show");
      await until("在放映", async () => !(await hands.ui.editing()));
      await hands.key("o");
      expect(await inOverview()).toBe(all);
    });
    await withDeck({ ip: "192.168.1.9" }, async () => {
      await hands.key("o");
      await until("总览开着", async () => (await inOverview()) !== "");
      expect(await inOverview()).toBe(all);
    });
  });

  test("发出去的网页开总览，按节隔开：头一页没进这一版，节还在；一页都没进的节，网页里没有它的名字", async () => {
    const dir = tempDir("forge-sections-out-");
    layDeck(dir, 7, { 1: "市场", 4: "底价", 6: "打法" });
    for (const page of ["02-p02", "05-p05", "06-p06"]) {
      const file = `pages/${page}.forge`;
      writeFileSync(
        join(dir, file),
        JSON.stringify({ ...JSON.parse(text(dir, file)), for: ["internal"] }),
      );
    }
    const build = (...args: string[]) => {
      const done = spawn(
        [process.execPath, join(REPO, "src", "forge", "cli.ts"), "build", dir, ...args],
        dir,
      );
      expect([done.code, done.err]).toEqual([0, ""]);
      return /已拼好 (\S+)：/.exec(done.out)![1]!;
    };
    const out = build("--final");
    expect(text(dir, out)).not.toContain("底价");
    await shown(asUri(join(dir, out)));
    await hands.key("o");
    expect(await inOverview()).toBe("p01 市场(2) p03 p04 打法(1) p07");
    const [head, first, second] = await hands.run(
      `[...document.querySelectorAll('#ov h3, #ov .thumb')].slice(1, 4).map(n => n.getBoundingClientRect()).map(r => [r.left, r.top, r.bottom].map(Math.round))`,
    );
    expect([head[2] <= first[1], first[1] === second[1], head[0] === first[0]]).toEqual([
      true,
      true,
      true,
    ]);
    await hands.click("#ov .thumb:nth-of-type(3)");
    expect(await hands.here()).toBe("p04");
    build();
    await shown(asUri(join(dir, "index.html")));
    await hands.key("o");
    expect(await inOverview()).toBe("p01 市场(3) p02 p03 p04 底价(2) p05 p06 打法(1) p07");
  });

  test("⇧⌘F 打一部分标题，列出对得上的页，选中第二条再存一次也不跳回第一条，回车就过去；页名也能找", () =>
    withDeck({ titles: { 2: "市场规模 Size", 5: "预算规模" } }, async () => {
      const hits = (): Promise<string[]> =>
        hands.run(
          `[...document.querySelectorAll('#fe-goto.open .fe-hits > *')].map(n => n.textContent.replace(/\\s+/g, ' '))`,
        );
      await hands.ui.command("page-hide");
      await tapHead("打法");
      await hands.key("f", META | SHIFT);
      await write("规模");
      expect(await hits()).toEqual(["市场", "第 3 页 市场规模 Size", "打法", "第 6 页 预算规模"]);
      await hands.key("ArrowDown");
      await hands.key("s", META);
      await hands.saved();
      await hands.key("Enter");
      expect([await hands.here(), await compact(), await hits()]).toEqual([
        "p06",
        "1 市场 2 3 4 打法 5 6",
        [],
      ]);
      await hands.key("f", META | SHIFT);
      await write("size");
      expect(await hits()).toEqual(["市场", "第 3 页 市场规模 Size"]);
      await write("P02");
      await hands.key("Enter");
      expect(await hands.here()).toBe("p02");
      await hands.key("f", META | SHIFT);
      await write("没有这一页");
      expect(
        await hands.run(`document.querySelector('#fe-goto .fe-none:not([hidden])').textContent`),
      ).toBe("没找到");
      await hands.key("Escape");
      expect(await hands.run(`!!document.querySelector('#fe-goto.open')`)).toBe(false);
    }));

  test("装着会在输入框里接管方向键的密码管理器：⇧⌘F 的向下键照样到结果列表", () =>
    withDeck({ titles: { 2: "市场规模", 5: "预算规模" } }, async () => {
      await hands.run(
        `addEventListener('keydown', e => { const at = document.activeElement; if (/^Arrow/.test(e.key) && at.matches('input') && at.autocomplete !== 'off' && !at.matches('[data-1p-ignore]')) { e.preventDefault(); e.stopImmediatePropagation(); } }, true)`,
      );
      for (let again = 0; again < 5; again++) {
        await hands.key("f", META | SHIFT);
        await write("规模");
        await hands.key("ArrowDown");
        expect(
          await hands.run(`document.querySelector('#fe-goto .fe-hit.on').textContent`),
        ).toContain("预算规模");
        await hands.key("Escape");
      }
    }));
});
