import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Chrome, evaluate, openPage } from "../../src/deck/chrome.ts";
import { ForgeService } from "../../src/forge/serve.ts";
import { cleanUp, copyDemo, hasChrome, REPO, spawn, tempDir, until } from "../harness.ts";
import { type ButtonId, editing, midReload, overviewSlides, Ui } from "./ui.ts";
import { readPptx } from "../pptx.ts";
import { ownRepo } from "./service.ts";

const HELPERS = `(() => {
  const D = window.DECK;
  const own = id => [...D.current().el.querySelectorAll('.b[data-id="' + id + '"]')].find(n => !n.closest('[data-master]')) || null;
  window.T = {
    go(page) { D.show(D.list().findIndex(s => s.dataset.page === page)); },
    here() { return D.current().name; },
    list() { return D.list().map(s => s.dataset.page + (s.hasAttribute('data-hidden') ? '（隐藏）' : '')); },
    idle() { return !D.ed.waiting() && !D.busy(); },
    text(id) { const n = own(id); return n && n.querySelector(':scope > .tb').textContent; },
    under(id) { return !!D.current().el.querySelector('[data-master] .b[data-id="' + id + '"], .b[data-master][data-id="' + id + '"]'); },
    type(id, text) { const u = own(id).querySelector(':scope > .tb'); D.ed.start(u); getSelection().selectAllChildren(u); document.execCommand('insertText', false, text); D.ed.commit(); },
    page() { const n = D.current().el.querySelector('[data-field="page"]'); return n && n.textContent; },
  };
})()`;

const LAYOUTS = {
  内页: {
    zh: [{ id: "band", rect: "", bbox: [0, 60, 20, 420], fill: "#accent1" }],
    en: [{ id: "band", rect: "", bbox: [0, 60, 20, 420], fill: "#accent1" }],
  },
  封面: {
    zh: [{ id: "hero", rect: "", bbox: [0, 0, 960, 120], fill: "#accent3" }],
    en: [{ id: "hero", rect: "", bbox: [0, 0, 960, 120], fill: "#accent3" }],
  },
};
const FIVE = ["cover", "summary", "stores", "sales", "next"];

let chrome: Chrome, session: string;
const run = (js: string) => evaluate(chrome, session, js);
const ui = new Ui(run);
const text = (dir: string, file: string) => readFileSync(join(dir, file), "utf8");
const raw = (dir: string, file: string) => JSON.parse(text(dir, file));
const put = (dir: string, file: string, value: unknown) =>
  writeFileSync(join(dir, file), JSON.stringify(value, null, 2) + "\n");
const names = (dir: string) =>
  readdirSync(join(dir, "pages"))
    .sort()
    .map(f => f.replace(".forge", ""));
const files = (dir: string) =>
  Object.fromEntries(
    ["deck.forge", ...names(dir).map(f => `pages/${f}.forge`)].map(f => [f, text(dir, f)]),
  );
const kinds = (dir: string) =>
  raw(dir, "review/changes.json").applied.map((c: { op: string }) => c.op);

type Deck = { dir: string; base: string; stop: () => void };

function layered(dir: string): void {
  put(dir, "deck.forge", { ...raw(dir, "deck.forge"), layouts: LAYOUTS });
  put(dir, "pages/02-summary.forge", { layout: "内页", ...raw(dir, "pages/02-summary.forge") });
}

async function open(prep: (dir: string) => void): Promise<Deck> {
  const dir = tempDir("forge-page-view-");
  copyDemo(dir);
  layered(dir);
  ownRepo(dir);
  prep(dir);
  const service = new ForgeService(dir);
  await service.start();
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: req => service.handle(req, "127.0.0.1"),
  });
  const base = `http://127.0.0.1:${server.port}/`;
  await fresh(() => chrome.call("Page.navigate", { url: base }, session));
  return { dir, base, stop: () => server.stop(true) };
}

async function fresh(load: () => Promise<unknown>): Promise<void> {
  await run(`window.oldPage = true`);
  await load();
  await until("新页面拿到改稿状态", () =>
    run(
      `!window.oldPage && !!window.DECK && !!window.DECK.ed && document.readyState === 'complete' && ${editing}`,
    ).catch(midReload),
  );
  await run(HELPERS);
}

async function withDeck(
  body: (deck: Deck) => Promise<void>,
  prep: (dir: string) => void = () => {},
): Promise<void> {
  const deck = await open(prep);
  try {
    await body(deck);
  } finally {
    await run(`window.DECK.ed.discard()`);
    deck.stop();
  }
}

type Mods = { shift?: boolean; meta?: boolean };
const settled = () => until("预览画完", () => run(`T.idle()`));
const mouse = (type: string, x: number, y: number, how: Mods & { right?: boolean } = {}) =>
  chrome.call(
    "Input.dispatchMouseEvent",
    {
      type,
      x,
      y,
      button: how.right ? "right" : "left",
      buttons: type === "mouseReleased" ? 0 : how.right ? 2 : 1,
      clickCount: 1,
      modifiers: (how.meta ? 4 : 0) + (how.shift ? 8 : 0),
    },
    session,
  );
async function tap(k: number, how: Mods & { right?: boolean } = {}): Promise<void> {
  const { x, y } = await ui.thumbBox(k - 1);
  await mouse("mousePressed", x, y, how);
  await mouse("mouseReleased", x, y, how);
}
async function haul(k: number, to: number, drop = true): Promise<void> {
  const { x, y } = await ui.thumbBox(k - 1),
    end = await ui.thumbBox(to - 1);
  const goal = end.y + (to > k ? end.height / 3 : -end.height / 3);
  await mouse("mousePressed", x, y);
  for (let n = 1; n <= 5; n++) await mouse("mouseMoved", x, y + ((goal - y) * n) / 5);
  if (!drop) return;
  await mouse("mouseReleased", x, goal);
  await settled();
}
const KEYS: Record<string, [string, number]> = {
  Enter: ["Enter", 13],
  Delete: ["Delete", 46],
  Escape: ["Escape", 27],
  ArrowUp: ["ArrowUp", 38],
  ArrowDown: ["ArrowDown", 40],
};
async function key(k: string, how: Mods = {}): Promise<void> {
  const [code, vk] = KEYS[k] ?? [`Key${k.toUpperCase()}`, k.toUpperCase().charCodeAt(0)];
  for (const type of ["rawKeyDown", "keyUp"])
    await chrome.call(
      "Input.dispatchKeyEvent",
      {
        type,
        key: k,
        code,
        windowsVirtualKeyCode: vk,
        modifiers: (how.meta ? 4 : 0) + (how.shift ? 8 : 0),
      },
      session,
    );
  await settled();
}
const undo = () => key("z", { meta: true });
const redo = () => key("z", { meta: true, shift: true });
async function save(): Promise<void> {
  await key("s", { meta: true });
  await until("保存完", () => run(`!window.DECK.busy() && window.DECK.unsaved() === 0`));
}
const press = async (id: ButtonId) => {
  await ui.command(id);
  await settled();
};
const reload = async () => {
  await run(`fetch('api/mtime').then(r => r.json())`);
  await fresh(() => chrome.call("Page.reload", {}, session));
};
const list = () => run(`T.list()`) as Promise<string[]>;
const both = async () => [await list(), await run(`T.here()`), await ui.status()];

const PAGES = `window.DECK.list().map(s => s.dataset.page)`;
type Target = { targetId: string; type: string };
const targets = async () => (await chrome.call("Target.getTargets", {})).targetInfos as Target[];
async function withWindow(
  body: (there: {
    go: (url: string) => Promise<unknown>;
    run: (js: string) => Promise<any>;
  }) => Promise<void>,
): Promise<void> {
  const old = new Set((await targets()).map(x => x.targetId)),
    peer = await openPage(chrome);
  const mine = (await targets()).find(x => x.type === "page" && !old.has(x.targetId))!;
  try {
    await body({
      go: url => chrome.call("Page.navigate", { url }, peer),
      run: js => evaluate(chrome, peer, js),
    });
  } finally {
    await chrome.call("Target.closeTarget", { targetId: mine.targetId });
  }
}

describe.skipIf(!hasChrome())("forge 版在网页上管页面（真浏览器）", () => {
  beforeAll(async () => {
    chrome = Chrome.open(tempDir("forge-page-view-chrome-"));
    session = await openPage(chrome);
  });
  afterAll(async () => {
    await chrome?.close();
    cleanUp();
  });

  test("新建页：「开始」里点开对话框，默认是这一页的版式，能换一个；放在后面、选中它、看得到版式上的东西；没保存不写文件，⌘Z 撤、⇧⌘Z 重做，⌘S 写进去，刷新还在", () =>
    withDeck(async deck => {
      const before = files(deck.dir);
      await run(`T.go('summary')`);
      await press("page-new-dialog");
      expect(await ui.dialogChoices()).toEqual(["复制这一页", "内页 ✓", "封面", "无"]);
      expect(await ui.dialogPicturesFit()).toBe(true);
      await ui.command("page-new-dialog-layout", "封面");
      await ui.command("page-new-dialog-create");
      await settled();
      const after = ["cover", "summary", "page", "stores", "sales", "next"];
      expect(await both()).toEqual([after, "page", "第 3 页，共 6 页"]);
      expect([
        await run(`T.under('hero')`),
        await run(`T.under('band')`),
        await run(`T.page()`),
        await ui.saveState(),
        await ui.unsavedPages(),
        await ui.tip(),
      ]).toEqual([true, false, "3", "有 1 处没保存", [3], "新建了一页空白页，⌘Z 能撤销"]);
      expect(files(deck.dir)).toEqual(before);
      await undo();
      expect([await list(), await ui.saveState()]).toEqual([FIVE, "已保存"]);
      await redo();
      expect(await both()).toEqual([after, "page", "第 3 页，共 6 页"]);
      await save();
      expect(names(deck.dir)).toEqual([
        "01-cover",
        "02-summary",
        "03-page",
        "04-stores",
        "05-sales",
        "06-next",
      ]);
      expect(raw(deck.dir, "pages/03-page.forge")).toEqual({
        layout: "封面",
        zh: { blocks: [] },
        en: { blocks: [] },
      });
      expect(await both()).toEqual([after, "page", "第 3 页，共 6 页"]);
      await reload();
      expect([await list(), await run(`T.under('hero')`)]).toEqual([after, true]);
    }));

  test("左栏按回车、右键「新建页」用当前页的版式直接新建；对话框选「无」不带版式，选「复制这一页」就是复制；Esc 关掉不做；英文那一份也有", () =>
    withDeck(async deck => {
      await tap(2);
      await key("Enter");
      await tap(1, { right: true });
      expect(await ui.menu()).toEqual([
        "从这一页放映",
        "新建页",
        "复制这一页",
        "隐藏这一页",
        "删除这一页",
      ]);
      await ui.contextCommand("page-new-quick");
      await settled();
      expect(await list()).toEqual([
        "cover",
        "page-2",
        "summary",
        "page",
        "stores",
        "sales",
        "next",
      ]);
      await run(`T.go('stores')`);
      await press("page-new-dialog");
      expect((await ui.dialogChoices()).at(-1)).toBe("无 ✓");
      await key("Escape");
      expect([await ui.dialogChoices(), (await list()).length]).toEqual([[], 7]);
      await press("page-new-dialog");
      await ui.command("page-new-dialog-copy");
      await ui.command("page-new-dialog-create");
      await settled();
      expect([await run(`T.here()`), await run(`T.text('title')`)]).toEqual([
        "stores-2",
        await run(`(T.go('stores'), T.text('title'))`),
      ]);
      await save();
      expect(names(deck.dir)).toEqual([
        "01-cover",
        "02-page-2",
        "03-summary",
        "04-page",
        "05-stores",
        "06-stores-2",
        "07-sales",
        "08-next",
      ]);
      expect([
        raw(deck.dir, "pages/04-page.forge").layout,
        raw(deck.dir, "pages/02-page-2.forge").layout,
      ]).toEqual(["内页", undefined]);
      await run(`window.DECK.show(3, 'en')`);
      expect([
        await run(`T.here()`),
        await run(`T.under('band')`),
        await run(`window.DECK.current().lang`),
      ]).toEqual(["page", true, "en"]);
      const done = spawn(
        [process.execPath, join(REPO, "src", "forge", "cli.ts"), "check"],
        deck.dir,
      );
      expect([done.code, done.err]).toEqual([0, ""]);
    }));

  test("复制页：⌘D 放在后面，字、讲稿都一样；没保存的字也带过去；在副本上改的只进副本；存好以后再改再存也对", () =>
    withDeck(async deck => {
      await run(`T.go('summary')`);
      await run(`T.type('title', '还没保存的标题')`);
      await tap(2);
      await key("d", { meta: true });
      expect(await both()).toEqual([
        ["cover", "summary", "summary-2", "stores", "sales", "next"],
        "summary-2",
        "第 3 页，共 6 页",
      ]);
      expect([await run(`T.text('title')`), await ui.tip()]).toEqual([
        "还没保存的标题",
        "复制了 1 页，⌘Z 能撤销",
      ]);
      await ui.showNotes();
      const notes = await ui.notes();
      await run(`T.go('summary')`);
      expect(notes).toBe(await ui.notes());
      expect(notes!.length).toBeGreaterThan(5);
      await run(`T.go('summary-2')`);
      await run(`T.type('title', '副本的标题')`);
      expect(await run(`(T.go('summary'), T.text('title'))`)).toBe("还没保存的标题");
      await save();
      const title = (file: string) =>
        raw(deck.dir, file).zh.blocks.find((b: { id: string }) => b.id === "title").tbox;
      expect([title("pages/02-summary.forge"), title("pages/03-summary-2.forge")]).toEqual([
        "还没保存的标题",
        "副本的标题",
      ]);
      await run(`T.go('summary-2')`);
      await run(`T.type('title', '副本又改了')`);
      await save();
      expect([title("pages/02-summary.forge"), title("pages/03-summary-2.forge")]).toEqual([
        "还没保存的标题",
        "副本又改了",
      ]);
    }));

  test("多选：⌘ 点加选、⇧ 点选一段、⌘A 全选；几页一起复制、一起隐藏、一起删；一下 ⌘Z 整批回来", () =>
    withDeck(async deck => {
      await tap(2);
      await tap(4, { meta: true });
      expect([await ui.pickedPages(), await run(`T.here()`)]).toEqual([[2, 4], "sales"]);
      await key("d", { meta: true });
      expect([await list(), await ui.pickedPages(), await run(`T.here()`)]).toEqual([
        ["cover", "summary", "stores", "sales", "summary-2", "sales-2", "next"],
        [5, 6],
        "summary-2",
      ]);
      await undo();
      expect(await list()).toEqual(FIVE);
      await tap(2);
      await tap(4, { shift: true });
      expect(await ui.pickedPages()).toEqual([2, 3, 4]);
      await tap(3, { right: true });
      expect(await ui.menu()).toEqual([
        "从这一页放映",
        "新建页",
        "复制这 3 页",
        "隐藏这 3 页",
        "删除这 3 页",
      ]);
      await ui.contextCommand("page-hide");
      await settled();
      expect([await ui.hiddenPages(), await ui.tip(), await ui.saveState()]).toEqual([
        [2, 3, 4],
        "隐藏了第 2、3、4 页，⌘Z 能撤销",
        "有 3 处没保存",
      ]);
      await undo();
      expect(await ui.hiddenPages()).toEqual([]);
      await tap(2);
      await tap(4, { shift: true });
      await key("Delete");
      expect([await list(), await ui.tip()]).toEqual([
        ["cover", "next"],
        "删掉了第 2、3、4 页，保存以后才真删；⌘Z 能撤销",
      ]);
      expect(names(deck.dir)).toHaveLength(5);
      await undo();
      expect([await list(), await ui.saveState()]).toEqual([FIVE, "已保存"]);
      await key("a", { meta: true });
      expect(await ui.pickedPages()).toEqual([1, 2, 3, 4, 5]);
      await key("Delete");
      expect([await list(), await ui.toast()]).toEqual([FIVE, "至少要留一页，最后一页不能删"]);
      await press("page-hide");
      expect([await ui.hiddenPages(), await ui.toast()]).toEqual([
        [],
        "这样「对内」「对外」就一页都不剩了，没做",
      ]);
    }));

  test("稿子留不了存档：按删除就说清楚，页还在；跑过 git init 再按就能删，不用刷新", () =>
    withDeck(
      async deck => {
        await tap(3);
        await key("Delete");
        await until(
          "说为什么没删",
          async () =>
            (await ui.toast()) ===
            "没删：稿子目录还不是 git 仓库，留不了存档。在稿子目录里跑一次 git init 就有了。删掉的页要靠存档找回，现在先用隐藏",
        );
        expect([await list(), await ui.saveState()]).toEqual([FIVE, "已保存"]);
        ownRepo(deck.dir);
        await key("Delete");
        await until("删掉了", async () => !(await list()).includes("stores"));
      },
      dir => rmSync(join(dir, ".git"), { recursive: true }),
    ));

  test("稿子留不了存档：还没保存的新页和复制出来的页按删除就没了，⌘Z 能找回，存下去只剩别的改动；存过的新页照样不让删", () =>
    withDeck(
      async deck => {
        const before = files(deck.dir),
          refused =
            "没删：稿子目录还不是 git 仓库，留不了存档。在稿子目录里跑一次 git init 就有了。删掉的页要靠存档找回，现在先用隐藏";
        await tap(3);
        await key("Enter");
        await tap(3);
        await key("d", { meta: true });
        await run(`T.go('stores-2')`);
        await run(`T.type('title', '副本门店')`);
        expect(await list()).toEqual([
          "cover",
          "summary",
          "stores",
          "stores-2",
          "page",
          "sales",
          "next",
        ]);
        await tap(4);
        await tap(5, { shift: true });
        await key("Delete");
        expect([await list(), await ui.tip()]).toEqual([
          FIVE,
          "删掉了第 4、5 页，保存以后才真删；⌘Z 能撤销",
        ]);
        await undo();
        expect(await list()).toEqual([
          "cover",
          "summary",
          "stores",
          "stores-2",
          "page",
          "sales",
          "next",
        ]);
        await redo();
        await run(`T.go('sales')`);
        await run(`T.type('title', '改过的销售')`);
        await save();
        expect([await list(), await ui.warning(), names(deck.dir)]).toEqual([
          FIVE,
          null,
          Object.keys(before)
            .slice(1)
            .map(f => f.slice("pages/".length, -".forge".length)),
        ]);
        expect(raw(deck.dir, "pages/04-sales.forge").zh.blocks[0].tbox).toBe("改过的销售");
        await tap(3);
        await key("Enter");
        await save();
        await tap(4);
        await key("Delete");
        await until("说为什么没删", async () => (await ui.toast()) === refused);
        expect([(await list()).length, names(deck.dir).length]).toEqual([6, 6]);
      },
      dir => rmSync(join(dir, ".git"), { recursive: true }),
    ));

  test("删除页：存了以后文件没了、后面的数字补上；从改动历史里撤掉，那一页回到原处并选中它，文件名和内容一字不差，不用刷新", () =>
    withDeck(async deck => {
      const before = files(deck.dir);
      await tap(3);
      await key("Delete");
      expect(await both()).toEqual([
        ["cover", "summary", "sales", "next"],
        "sales",
        "第 3 页，共 4 页",
      ]);
      await save();
      expect([names(deck.dir), existsSync(join(deck.dir, "pages/03-stores.forge"))]).toEqual([
        ["01-cover", "02-summary", "03-sales", "04-next"],
        false,
      ]);
      await run(`T.go('sales')`);
      await run(`T.type('title', '改名以后还能改')`);
      await save();
      expect(raw(deck.dir, "pages/03-sales.forge").zh.blocks[0].tbox).toBe("改名以后还能改");
      await run(`window.stayed = true`);
      const undoRow = async (what: string) => {
        await ui.command("history-open");
        await until("历史列出来", () => ui.historyHas(what));
        await ui.command("history-undo-one", what);
        await until(
          "撤完",
          async () => (await ui.toast()) === "撤掉了 1 处" && (await run(`T.idle()`)),
        );
        await run(`window.DECK.toast('')`);
      };
      await undoRow("删页");
      expect([
        await list(),
        await run(`T.here()`),
        await run(`T.text('title') !== null`),
        await run(`window.stayed`),
      ]).toEqual([FIVE, "stores", true, true]);
      await undoRow("改名以后还能改");
      expect(files(deck.dir)).toEqual(before);
    }));

  test("隐藏页：「开始」、右键、格式栏三处都行；左栏变灰、放映跳过、页码顺下来；存成 hidden: true；再点一次取消；转出的 PPTX 没有它", () =>
    withDeck(async deck => {
      const before = text(deck.dir, "pages/02-summary.forge");
      await run(`T.go('summary')`);
      await press("page-hide");
      expect([
        await ui.hiddenPages(),
        await ui.isOn("page-hide"),
        await run(`(T.go('stores'), T.page())`),
      ]).toEqual([[2], true, "2"]);
      await ui.setView("show");
      expect(await list()).toEqual(["cover", "stores", "sales", "next"]);
      await ui.setView("edit");
      await save();
      expect(text(deck.dir, "pages/02-summary.forge")).toBe(
        before.replace("{\n", '{\n  "hidden": true,\n'),
      );
      const out = join(deck.dir, "zh.pptx");
      expect(
        spawn(
          [
            process.execPath,
            join(REPO, "src", "forge", "cli.ts"),
            "pptx",
            deck.dir,
            "--lang",
            "zh",
            "-o",
            out,
          ],
          deck.dir,
        ).code,
      ).toBe(0);
      expect(readPptx(out).slides).toHaveLength(4);
      await run(`T.go('summary')`);
      await ui.openPanel("format");
      expect((await ui.hideLabel()) + (await ui.isOn("page-hide-panel"))).toBe(
        "放映和导出时跳过这一页true",
      );
      await ui.command("page-hide-panel");
      await settled();
      expect([await ui.hiddenPages(), await ui.isOn("page-hide-panel")]).toEqual([[], false]);
      await save();
      expect(text(deck.dir, "pages/02-summary.forge")).toBe(before);
    }));

  test("切换：面板里给这一页选平滑，当场生效，存盘只多 transition 这一行；撤销逐字节回去；菜单第一项写着整份稿现在是哪种", () =>
    withDeck(async deck => {
      const before = files(deck.dir),
        effect = () => run(`window.DECK.current().el.dataset.transition`);
      await run(`T.go('sales')`);
      await ui.openPanel("format");
      expect([await ui.transition(), await effect(), await ui.transitionChoices()]).toEqual([
        "跟整份稿（淡入）",
        "fade",
        ["✓ 跟整份稿（淡入）", "无", "淡入", "推入", "平滑"],
      ]);
      await ui.setTransition("平滑");
      await settled();
      expect([
        await ui.transition(),
        await effect(),
        await ui.saveState(),
        files(deck.dir),
      ]).toEqual(["平滑", "morph", "有 1 处没保存", before]);
      await save();
      expect(files(deck.dir)).toEqual({
        ...before,
        "pages/04-sales.forge": before["pages/04-sales.forge"]!.replace(
          "{\n",
          '{\n  "transition": "morph",\n',
        ),
      });
      await until(
        "存完重画",
        async () =>
          (await ui.transitionChoices()).join() === "跟整份稿（淡入）,无,淡入,推入,✓ 平滑",
      );
      await ui.openPanel("history");
      await until("历史列出来", () => ui.historyHas("「跟整份稿」→「平滑」"));
      await ui.command("history-undo-one", "「跟整份稿」→「平滑」");
      await until("撤完", async () => (await ui.toast()) === "撤掉了 1 处");
      expect(files(deck.dir)).toEqual(before);
      await settled();
      await ui.openPanel("format");
      expect([await ui.transition(), await effect()]).toEqual(["跟整份稿（淡入）", "fade"]);
      await ui.setTransition("无");
      await settled();
      expect([await ui.transition(), await effect()]).toEqual(["无", undefined]);
    }));

  test("切换：左栏选了三页，一次改三页；一下 ⌘Z 三页一起回来，⇧⌘Z 再来，存盘三页都写；各页不一样时面板写各不一样", () =>
    withDeck(async deck => {
      const before = files(deck.dir),
        chosen = ["02-summary", "03-stores", "04-sales"].map(name => `pages/${name}.forge`);
      await tap(2);
      await tap(4, { shift: true });
      await ui.openPanel("format");
      expect([await ui.sections(), await ui.transition(), await ui.transitionChoices()]).toEqual([
        ["这 3 页", "整份稿"],
        "各不一样",
        ["跟整份稿（淡入）", "无", "淡入", "推入", "平滑"],
      ]);
      await ui.setTransition("平滑");
      await settled();
      const effects = () => run(`window.DECK.list().map(s => s.dataset.transition)`);
      expect([await effects(), await ui.pickedPages(), await ui.saveState()]).toEqual([
        ["fade", "morph", "morph", "morph", "fade"],
        [2, 3, 4],
        "有 3 处没保存",
      ]);
      await undo();
      expect([await effects(), await ui.saveState()]).toEqual([
        ["fade", "fade", "push", "fade", "fade"],
        "已保存",
      ]);
      await redo();
      await save();
      const after = files(deck.dir);
      expect(after).toEqual({
        ...before,
        ...Object.fromEntries(chosen.map(file => [file, after[file]!])),
      });
      expect(chosen.map(file => JSON.parse(after[file]!).transition)).toEqual([
        "morph",
        "morph",
        "morph",
      ]);
    }));

  test("缺一种语言的隐藏页，取消隐藏时说清楚，不做", () =>
    withDeck(
      async () => {
        await tap(4);
        await press("page-hide");
        expect([await ui.toast(), await ui.hiddenPages(), await ui.saveState()]).toEqual([
          "这一页没有英文，取消隐藏以后整份稿子拼不出来，先让 AI 补上",
          [4],
          "已保存",
        ]);
      },
      dir => {
        const { en: _, ...rest } = raw(dir, "pages/04-sales.forge");
        put(dir, "pages/04-sales.forge", { hidden: true, ...rest });
      },
    ));

  test("拖缩略图调顺序：拖的时候有一条线，Esc 不挪；几页一起拖顺序不变；⌘↑ ⌘↓ 挪一格；页码跟着变；存了只改文件名开头的数字；批注还挂在那一页", () =>
    withDeck(
      async deck => {
        const before = files(deck.dir);
        await haul(4, 1, false);
        expect(await ui.dropLineShown()).toBe(true);
        await key("Escape");
        expect(await ui.dropLineShown()).toBe(false);
        const { x, y } = await ui.thumbBox(0);
        await mouse("mouseReleased", x, y);
        expect([await list(), await ui.saveState()]).toEqual([FIVE, "已保存"]);
        await haul(4, 1);
        expect([
          await list(),
          await run(`T.here()`),
          await run(`T.page()`),
          await ui.tip(),
          await ui.unsavedPages(),
        ]).toEqual([
          ["sales", "cover", "summary", "stores", "next"],
          "sales",
          "1",
          "挪到了第 1 页，⌘Z 能撤销",
          [1],
        ]);
        await undo();
        await tap(4);
        await tap(5, { meta: true });
        await haul(4, 2);
        expect([await list(), await ui.pickedPages()]).toEqual([
          ["cover", "sales", "next", "summary", "stores"],
          [2, 3],
        ]);
        await key("ArrowDown", { meta: true });
        expect(await list()).toEqual(["cover", "summary", "sales", "next", "stores"]);
        await key("ArrowUp", { meta: true });
        await key("ArrowUp", { meta: true });
        expect(await list()).toEqual(["sales", "next", "cover", "summary", "stores"]);
        await key("ArrowUp", { meta: true });
        expect(await ui.tip()).toBe("已经在最前面了");
        await save();
        expect(names(deck.dir)).toEqual([
          "01-sales",
          "02-next",
          "03-cover",
          "04-summary",
          "05-stores",
        ]);
        for (const name of FIVE)
          expect([
            name,
            text(
              deck.dir,
              names(deck.dir)
                .filter(f => f.endsWith(name))
                .map(f => `pages/${f}.forge`)[0]!,
            ),
          ]).toEqual([name, before[Object.keys(before).find(f => f.endsWith(`-${name}.forge`))!]!]);
        expect(text(deck.dir, "review/changes.md")).toContain(
          "- [调顺序] 调了顺序：挪了 sales、next",
        );
        expect(await ui.thumbWithComments(1)).toBe(0);
        await reload();
        expect(await list()).toEqual(["sales", "next", "cover", "summary", "stores"]);
        expect(await ui.thumbWithComments(1)).toBe(0);
      },
      dir => {
        mkdirSync(join(dir, "review"), { recursive: true });
        put(dir, "review/comments.json", {
          pages: {
            sales: {
              marks: [
                {
                  id: "k1",
                  type: "element",
                  tag: "fix",
                  lang: "zh",
                  note: "看这里",
                  at: { e: "title", tag: "div", text: "" },
                  quote: "",
                },
              ],
            },
          },
        });
      },
    ));

  test("和没保存的版式改动一起用：新页用着的版式删不掉、页号按现在的顺序；刚改名的版式能给新页用；删掉那页版式就能删；一起存都写对", () =>
    withDeck(async deck => {
      await tap(1);
      await press("page-new-dialog");
      await ui.command("page-new-dialog-layout", "封面");
      await ui.command("page-new-dialog-create");
      await settled();
      await haul(2, 1);
      await key("m");
      await until("进了母版视图", () => ui.inMaster());
      await ui.command("layout-delete");
      expect(await ui.toast()).toBe("第 1 页在用「封面」，删不了。先给它换版式");
      for (const id of ["page-new-dialog", "page-duplicate", "page-hide"] as const)
        expect([id, await ui.isOff(id)]).toEqual([id, true]);
      await ui.command("layout-rename");
      await ui.fillLayoutName("大图");
      await settled();
      await key("m");
      await run(`T.go('sales')`);
      await press("page-new-dialog");
      expect(await ui.dialogChoices()).toEqual(["复制这一页", "内页", "大图", "无 ✓"]);
      await ui.command("page-new-dialog-layout", "大图");
      await ui.command("page-new-dialog-create");
      await settled();
      expect([await list(), await run(`T.under('hero')`)]).toEqual([
        ["page", "cover", "summary", "stores", "sales", "page-2", "next"],
        true,
      ]);
      await save();
      expect([
        names(deck.dir),
        raw(deck.dir, "pages/01-page.forge").layout,
        raw(deck.dir, "pages/06-page-2.forge").layout,
      ]).toEqual([
        ["01-page", "02-cover", "03-summary", "04-stores", "05-sales", "06-page-2", "07-next"],
        "大图",
        "大图",
      ]);
      await tap(1);
      await tap(6, { meta: true });
      await key("Delete");
      await key("m");
      await run(`window.DECK.show(window.DECK.list().findIndex(s => s.dataset.name === '大图'))`);
      await press("layout-delete");
      await save();
      expect([names(deck.dir), Object.keys(raw(deck.dir, "deck.forge").layouts)]).toEqual([
        ["01-cover", "02-summary", "03-stores", "04-sales", "05-next"],
        ["内页"],
      ]);
    }));

  test("挪东西、改字、复制、调顺序、删页混在一起没保存，一步步撤到底再重做回来，存下去和页面上看到的一样", () =>
    withDeck(async deck => {
      const before = files(deck.dir);
      await run(`T.go('stores')`);
      await run(`T.type('title', '改过的门店')`);
      await tap(3);
      await key("d", { meta: true });
      await run(`T.type('title', '副本门店')`);
      await tap(4);
      await haul(4, 1);
      await tap(3);
      await key("Delete");
      await tap(3);
      await key("Enter");
      const seen = ["stores-2", "cover", "stores", "page", "sales", "next"];
      expect(await list()).toEqual(seen);
      for (let k = 0; k < 6; k++) await undo();
      expect([
        await list(),
        await ui.saveState(),
        await run(`(T.go('stores'), T.text('title') !== '改过的门店')`),
      ]).toEqual([FIVE, "已保存", true]);
      for (let k = 0; k < 6; k++) await redo();
      expect([
        await list(),
        await run(`(T.go('stores-2'), T.text('title'))`),
        await run(`(T.go('stores'), T.text('title'))`),
      ]).toEqual([seen, "副本门店", "改过的门店"]);
      expect(files(deck.dir)).toEqual(before);
      await save();
      expect(names(deck.dir)).toEqual([
        "01-stores-2",
        "02-cover",
        "03-stores",
        "04-page",
        "05-sales",
        "06-next",
      ]);
      expect(raw(deck.dir, "pages/01-stores-2.forge").zh.blocks[0].tbox).toBe("副本门店");
      expect([await list(), await run(`(T.go('stores-2'), T.text('title'))`)]).toEqual([
        seen,
        "副本门店",
      ]);
      expect(kinds(deck.dir).filter((op: string) => op.startsWith("page-"))).toEqual([
        "page-copy",
        "page-order",
        "page-del",
        "page-add",
      ]);
    }));

  test("删掉有没保存的字的页，⌘Z 回来时字还在、还算没保存；一处一处存进去", () =>
    withDeck(async deck => {
      await run(`T.go('summary')`);
      await run(`T.type('title', '写了一半')`);
      await tap(2);
      await key("Delete");
      expect([await list(), await ui.saveState()]).toEqual([
        ["cover", "stores", "sales", "next"],
        "有 1 处没保存",
      ]);
      await undo();
      expect([
        await list(),
        await run(`T.here()`),
        await run(`T.text('title')`),
        await ui.saveState(),
        await ui.unsavedPages(),
      ]).toEqual([FIVE, "summary", "写了一半", "有 1 处没保存", [2]]);
      await haul(2, 1);
      await save();
      expect(names(deck.dir)[0]).toBe("01-summary");
      expect(
        raw(deck.dir, "pages/01-summary.forge").zh.blocks.find(
          (b: { id: string }) => b.id === "title",
        ).tbox,
      ).toBe("写了一半");
    }));

  test("别的程序加了一页：没存的删页照样存上，外面加的那一页原样留着、页面上也出来", () =>
    withDeck(async deck => {
      await tap(2);
      await key("Delete");
      put(deck.dir, "pages/09-extra.forge", { zh: { blocks: [] }, en: { blocks: [] } });
      const extra = text(deck.dir, "pages/09-extra.forge");
      await save();
      const left = [...FIVE.filter(name => name !== "summary"), "extra"];
      expect(names(deck.dir).map(name => name.replace(/^\d+-/, ""))).toEqual(left);
      expect(text(deck.dir, `pages/${names(deck.dir).at(-1)}.forge`)).toBe(extra);
      expect(await list()).toEqual(left);
    }));

  test("总览跟着页面增删和顺序走；没保存的新页上不能写批注，存了就能；别处开着的同一份稿子保存后自己换成新的", () =>
    withDeck(async deck => {
      await haul(5, 1);
      await key("Enter");
      await ui.command("show-bar-overview");
      const seen = ["next", "page", "cover", "summary", "stores", "sales"];
      expect(await run(`${overviewSlides}.map(s => s.dataset.page)`)).toEqual(seen);
      await ui.closeOverview();
      await key("m", { meta: true, shift: true });
      expect(await ui.toast()).toBe("这一页是新的，还没保存。先保存（⌘S）再写批注");
      await run(`window.DECK.toast('')`);
      await withWindow(async there => {
        await there.go(deck.base);
        await until("另一个窗口问过一次", () =>
          there.run(`performance.getEntriesByName(location.origin + '/api/mtime').length > 0`),
        );
        expect(await there.run(PAGES)).toEqual(FIVE);
        await save();
        await until("另一个窗口自己换成新的", () =>
          there.run(`!!window.DECK && !!window.DECK.list && window.DECK.list().length === 6`),
        );
        expect(await there.run(PAGES)).toEqual(seen);
      });
      await key("m", { meta: true, shift: true });
      expect(await ui.placingComment()).toBe(true);
      await key("Escape");
    }));

  test("页面刚打开、改稿状态还没拿到就点放弃改动，页面都还在", () =>
    withDeck(async deck => {
      const { identifier } = await chrome.call(
        "Page.addScriptToEvaluateOnNewDocument",
        {
          source: `{ const get = window.fetch; window.fetch = (u, o) => String(u) === 'api/edit' && !o ? new Promise(r => { window.let = () => r(get(u, o)); }) : get(u, o); }`,
        },
        session,
      );
      await run(`window.oldPage = true`);
      await chrome.call("Page.navigate", { url: deck.base + "?slow" }, session);
      await until("新页面打开", () =>
        run(`!window.oldPage && !!window.DECK && !!window.DECK.ed && !!window.let`).catch(
          midReload,
        ),
      );
      await chrome.call("Page.removeScriptToEvaluateOnNewDocument", { identifier }, session);
      await run(`window.DECK.ed.discard()`);
      expect(await run(PAGES)).toEqual(FIVE);
      await run(`window.let()`);
      await until("拿到改稿状态", () => ui.editing());
      await run(HELPERS);
      expect(await list()).toEqual(FIVE);
    }));

  test("页面刚打开、还没来得及问有没有新的，稿子又变了：这个窗口照样换成新的", () =>
    withDeck(async deck => {
      await withWindow(async there => {
        await there.go(deck.base);
        await until("另一个窗口打开", () =>
          there.run(`!!window.DECK && !!window.DECK.list && document.readyState !== 'loading'`),
        );
        expect(
          await there.run(`performance.getEntriesByName(location.origin + '/api/mtime').length`),
        ).toBe(0);
        put(deck.dir, "pages/09-extra.forge", { zh: { blocks: [] }, en: { blocks: [] } });
        await fetch(`${deck.base}api/mtime`);
        expect(
          await there.run(`performance.getEntriesByName(location.origin + '/api/mtime').length`),
        ).toBe(0);
        await until("另一个窗口换成新的", () =>
          there.run(`!!window.DECK && !!window.DECK.list && window.DECK.list().length === 6`),
        );
      });
    }));

  test("讲者窗口开着时改页面：删了、挪了、新建了没保存，两边翻到的还是同一页，新页不会把这边带跑；保存以后讲者窗口也是新的顺序", () =>
    withDeck(async () => {
      await run(`T.go('cover')`);
      const before = new Set((await targets()).map(x => x.targetId));
      const [x, y] = await ui.commandCentre("presenter-open");
      await mouse("mousePressed", x!, y!);
      await mouse("mouseReleased", x!, y!);
      const popup = await until("讲者窗口打开", async () =>
        (await targets()).find(x => x.type === "page" && !before.has(x.targetId)),
      );
      const { sessionId: pv } = await chrome.call("Target.attachToTarget", {
        targetId: popup.targetId,
        flatten: true,
      });
      const there = (js: string) => evaluate(chrome, pv, js);
      const here = `!!window.DECK && !!window.DECK.current && window.DECK.current().name`;
      const same = (name: string) =>
        until(`讲者窗口翻到 ${name}`, async () => (await there(here)) === name);
      try {
        await until("讲者窗口画好", () => new Ui(there).presenterReady());
        await tap(2);
        await same("summary");
        await key("Delete");
        await same("stores");
        await haul(4, 1);
        await same("next");
        await there(`window.DECK.show(3)`);
        await until("这边跟着翻", async () => (await run(`T.here()`)) === "sales");
        await key("Enter");
        await Bun.sleep(2500);
        expect([await run(`T.here()`), await there(here)]).toEqual(["page", "sales"]);
        await save();
        await until(
          "讲者窗口换成新的顺序",
          async () =>
            JSON.stringify(await there(`!!window.DECK && !!window.DECK.list && ${PAGES}`)) ===
            JSON.stringify(["next", "cover", "stores", "sales", "page"]),
        );
        await same("page");
        expect(await run(`T.here()`)).toBe("page");
      } finally {
        await chrome.call("Target.closeTarget", { targetId: popup.targetId });
      }
    }));
});
