import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { cpSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Chrome, evaluate, openPage } from "../../src/deck/chrome.ts";
import { ForgeService } from "../../src/forge/serve.ts";
import { cleanUp, copyDemo, hasChrome, tempDir, until } from "../harness.ts";
import { editing, midReload, Ui } from "./ui.ts";

const SUMMARY = "02-summary.forge",
  STORES = "03-stores.forge";
const FIRST = "先说结论：明年开 12 家，八家在华东。",
  SECOND = "回本月数是估算，被问到就说按 2026 年数据算的。";
const KEYS: Record<string, [string, number]> = { Escape: ["Escape", 27], Tab: ["Tab", 9] };
const SHIFT = 8,
  META = 4;

let chrome: Chrome, session: string;
const run = (js: string) => evaluate(chrome, session, js);
const ui = new Ui(run);
const settled = () => until("画完", () => run(`!window.DECK.ed.waiting() && !window.DECK.busy()`));
const go = (page: string) =>
  run(`window.DECK.show(window.DECK.list().findIndex(s => s.dataset.page === '${page}'))`);
const pick = (...ids: string[]) =>
  run(
    `window.DECK.shell.select(${JSON.stringify(ids)}.map(id => window.DECK.current().el.querySelector('.b[data-id="' + id + '"]')))`,
  );
const version = (id: string) => run(`window.DECK.setVersion('${id}')`);
const seen = (id: string) =>
  run(`window.DECK.current().el.querySelector('.b[data-id="${id}"]').getClientRects().length > 0`);
const unsaved = () => run(`window.DECK.unsaved()`);

async function key(k: string, modifiers = 0): Promise<void> {
  const [code, vk] = KEYS[k] ?? [`Key${k.toUpperCase()}`, k.toUpperCase().charCodeAt(0)];
  for (const type of ["rawKeyDown", "keyUp"])
    await chrome.call(
      "Input.dispatchKeyEvent",
      { type, key: k, code, windowsVirtualKeyCode: vk, modifiers },
      session,
    );
  await settled();
}
async function clickAt([x, y]: readonly [number, number]): Promise<void> {
  for (const type of ["mousePressed", "mouseReleased"])
    await chrome.call(
      "Input.dispatchMouseEvent",
      { type, x, y, button: "left", clickCount: 1 },
      session,
    );
}
const type = (text: string) => chrome.call("Input.insertText", { text }, session);
async function rewriteNote(row: number, text: string): Promise<void> {
  await clickAt(await ui.noteCentre(row));
  await ui.selectNote();
  await type(text);
}
async function leave(): Promise<void> {
  await key("Escape");
}
async function save(): Promise<void> {
  await run(`window.DECK.ed.save()`);
  await until(
    "保存完",
    async () =>
      !(await run(`window.DECK.busy()`)) && ((await unsaved()) === 0 || (await ui.clashShown())),
  );
}
const inField = () => run(`document.activeElement.dataset.field ?? null`);
const read = (dir: string, file: string) =>
  JSON.parse(readFileSync(join(dir, "pages", file), "utf8"));
const write = (dir: string, file: string, page: object) =>
  writeFileSync(join(dir, "pages", file), JSON.stringify(page, null, 1));
const marked = (dir: string, file: string, lang: string, id: string) =>
  read(dir, file)[lang].blocks.find((b: { id: string }) => b.id === id).for;

async function withDeck(
  body: (dir: string) => Promise<void>,
  prep: (dir: string) => void = () => {},
): Promise<void> {
  const dir = tempDir("forge-for-notes-");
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

describe.skipIf(!hasChrome())("标给谁看、改讲稿（真浏览器）", () => {
  beforeAll(async () => {
    chrome = Chrome.open(tempDir("forge-for-notes-chrome-"));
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

  test("一页上除了页码每一块都只给同一版：页角只标一次「对内单独一套」，不一块一个；有一块改成都能看，就回到一块一个", () =>
    withDeck(
      async dir => {
        const others = read(dir, SUMMARY).zh.blocks.length - 1;
        await go("summary");
        await settled();
        expect(others).toBeGreaterThan(1);
        expect(await ui.readerTags()).toEqual(["对内单独一套"]);
        await pick("c1-body");
        await ui.setReaders("都能看");
        await settled();
        expect(await ui.readerTags()).toEqual(Array(others).fill("对内"));
      },
      dir => {
        const page = read(dir, SUMMARY);
        for (const lang of ["zh", "en"])
          for (const block of page[lang].blocks) block.for = ["internal"];
        write(dir, SUMMARY, page);
      },
    ));

  test("选中一样东西标给谁看：按钮写当前值，页面上出小标签，切到别的版本就没有它；存进两种语言，能撤能重做", () =>
    withDeck(async dir => {
      await go("summary");
      await pick("c1-body");
      expect([await ui.readers(), await ui.readerChoices(), await ui.readerTags()]).toEqual([
        "都能看",
        ["✓ 都能看", "只给对内看", "只给对外看"],
        [],
      ]);
      await ui.setReaders("只给对内看");
      await settled();
      expect([
        await ui.readers(),
        await ui.picked(),
        await ui.readerTags(),
        await ui.toast(),
      ]).toEqual(["只给对内看", "c1-body", ["对内"], "已标成只给对内看，⌘Z 能撤销"]);
      await key("z", META);
      expect([await ui.readers(), await ui.readerTags()]).toEqual(["都能看", []]);
      await key("z", META | SHIFT);
      expect(await ui.readerTags()).toEqual(["对内"]);
      await version("external");
      expect([await seen("c1-body"), await ui.readerTags()]).toEqual([false, []]);
      await version("internal");
      await save();
      expect(["zh", "en"].map(lang => marked(dir, SUMMARY, lang, "c1-body"))).toEqual([
        ["internal"],
        ["internal"],
      ]);
      await ui.command("show-from-current");
      expect(await ui.readerTags()).toEqual([]);
    }));

  test("标成这一版看不到的：取消选中，说切到哪一版能看到；几样东西一起标，值不一样就写各不一样", () =>
    withDeck(async dir => {
      await go("summary");
      await pick("c1-body");
      await ui.setReaders("只给对外看");
      await settled();
      expect([await ui.picked(), await seen("c1-body"), await ui.toast()]).toEqual([
        null,
        false,
        "已标成只给对外看，按 V 切到对外能看到",
      ]);
      await version("external");
      await pick("c1-body", "c2-body");
      expect(await ui.readers()).toBe("各不一样");
      await ui.setReaders("都能看");
      await settled();
      expect([await ui.readers(), await ui.readerTags()]).toEqual(["都能看", []]);
      await save();
      expect(marked(dir, SUMMARY, "zh", "c1-body")).toBeUndefined();
    }));

  test("整页标给谁看：缩略图写给谁，别的版本里变灰；右键能标，选了几页一起标；存进文件", () =>
    withDeck(async dir => {
      await go("stores");
      await ui.command("view-right-toggle");
      await ui.setReaders("只给对内看");
      expect([await ui.readers(), await ui.thumbReaders(), await ui.toast()]).toEqual([
        "只给对内看",
        [null, null, "对内", null, null],
        "整页标成只给对内看，⌘Z 能撤销",
      ]);
      await version("external");
      expect(await ui.hiddenPages()).toEqual([3]);
      await version("internal");
      expect(await ui.hiddenPages()).toEqual([]);
      await key("z", META);
      expect(await ui.thumbReaders()).toEqual([null, null, null, null, null]);
      await ui.pressThumb(1);
      await run(`document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))`);
      await run(
        `document.querySelectorAll('#fe-rail .fe-th')[2].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, shiftKey: true })), document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))`,
      );
      expect(await ui.pickedPages()).toEqual([2, 3]);
      await ui.setReaders("只给对外看");
      expect([await ui.thumbReaders(), await ui.hiddenPages(), await ui.toast()]).toEqual([
        [null, "对外", "对外", null, null],
        [2, 3],
        "整页标成只给对外看，在这一版里变灰，按 V 切到对外能看到",
      ]);
      await save();
      expect([SUMMARY, STORES].map(file => read(dir, file).for)).toEqual([
        ["external"],
        ["external"],
      ]);
    }));

  test("标了哪个版本都看不到、或者哪一版一页不剩，都不让标，说原因；母版里的东西不分版本", () =>
    withDeck(async () => {
      await go("summary");
      await pick("title");
      await ui.setReaders("只给对内看");
      await settled();
      await key("Escape");
      await ui.setReaders("只给对外看");
      expect([await ui.toast(), await ui.thumbReaders()]).toEqual([
        expect.stringContaining("第 2 页"),
        [null, null, null, null, null],
      ]);
      await key("z", META);
      await ui.pressThumb(1);
      await run(`document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))`);
      await key("a", META);
      await ui.setReaders("只给对内看");
      expect(await ui.toast()).toBe("这样「对外」就一页都不剩了，没做");
      expect(await unsaved()).toBe(0);
      await key("m");
      await run(
        `window.DECK.shell.select(window.DECK.current().el.querySelector('.b[data-id="foot"]'))`,
      );
      await ui.setReaders("只给对内看");
      expect([await ui.toast(), await unsaved()]).toEqual([
        "母版里的东西不分版本，每一版都一样",
        0,
      ]);
    }));

  test("讲稿逐条改、加、删、标给谁看：存进这一种语言，另一种不动；讲稿栏跟着变；一步一步能撤", () =>
    withDeck(async dir => {
      await go("summary");
      const en = read(dir, SUMMARY).en.notes;
      expect([await ui.noteTexts(), await ui.noteReaders(), await ui.noteReaderChoices(0)]).toEqual(
        [
          [FIRST, SECOND],
          ["都能看", "只给对内看"],
          ["都能看", "只给对内看"],
        ],
      );
      await rewriteNote(0, "先说结论");
      await leave();
      await ui.setNoteReaders(1, "都能看");
      await ui.addNote();
      await type("最后问一句预算");
      await leave();
      expect([await ui.noteTexts(), await ui.noteReaders()]).toEqual([
        ["先说结论", SECOND, "最后问一句预算"],
        ["都能看", "都能看", "都能看"],
      ]);
      await ui.dropNote(1);
      expect(await ui.noteTexts()).toEqual(["先说结论", "最后问一句预算"]);
      await key("z", META);
      expect(await ui.noteTexts()).toEqual(["先说结论", SECOND, "最后问一句预算"]);
      await ui.dropNote(1);
      await save();
      expect([read(dir, SUMMARY).zh.notes, read(dir, SUMMARY).en.notes]).toEqual([
        [{ text: "先说结论" }, { text: "最后问一句预算" }],
        en,
      ]);
      await ui.showNotes();
      expect(await ui.notes()).toBe("先说结论最后问一句预算");
    }));

  test("把字删光就是删掉这一条；全删了留一个空框，讲稿栏也空了，放弃以后都回来", () =>
    withDeck(async dir => {
      await go("summary");
      expect(await ui.noteTexts()).toHaveLength(2);
      await ui.dropNote(1);
      await rewriteNote(0, " ");
      await leave();
      expect([await ui.noteTexts(), await ui.noteReaders()]).toEqual([[""], []]);
      await until(
        "讲稿栏空了",
        async () => (await ui.showNotes(), (await ui.notes()) === "这一页没写讲稿"),
      );
      await save();
      expect(read(dir, SUMMARY).zh.notes).toBeUndefined();
      await rewriteNote(0, "重新写");
      await leave();
      await run(`window.DECK.ed.discard()`);
      expect(await ui.noteTexts()).toEqual([""]);
    }));

  test("还在打的讲稿不会丢：算没保存的，翻页、保存都先收下；不带讲稿的版本没有这一节", () =>
    withDeck(async dir => {
      await go("summary");
      await rewriteNote(0, "打到一半");
      expect(await unsaved()).toBe(1);
      await go("stores");
      await go("summary");
      expect((await ui.noteTexts())[0]).toBe("打到一半");
      await rewriteNote(0, "又改了一句");
      await key("s", META);
      await save();
      expect(read(dir, SUMMARY).zh.notes[0]).toEqual({ text: "又改了一句" });
      await version("external");
      expect(await ui.sections()).toEqual(["这一页", "整份稿"]);
    }));

  test("改完一条讲稿直接点下一条，光标就在下一条里：接着打的字进讲稿，不当快捷键", () =>
    withDeck(async dir => {
      await go("summary");
      await rewriteNote(0, "改完第一条");
      await clickAt(await ui.noteCentre(1));
      await settled();
      expect(await inField()).toBe("note-1");
      await key("v");
      expect(await run(`window.DECK.version()`)).toBe("internal");
      await ui.selectNote();
      await type("改完第二条");
      await key("Tab", SHIFT);
      await save();
      expect(read(dir, SUMMARY).zh.notes.map((note: { text: string }) => note.text)).toEqual([
        "改完第一条",
        "改完第二条",
      ]);
    }));

  test("改完横坐标直接点竖坐标、按 Tab 去宽，光标都进得去，三个数都改得成", () =>
    withDeck(async () => {
      const centre = (field: string) =>
        run(
          `(() => { const n = document.querySelector('#rv [data-field=${field}]'); n.scrollIntoView({ block: 'nearest' }); const r = n.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`,
        );
      await go("summary");
      await pick("c2-head");
      await ui.openPanel("format");
      await until("面板滑到位", () => run(`!document.body.classList.contains('fe-sliding')`));
      await clickAt(await centre("x"));
      await type("400");
      expect(await inField()).toBe("x");
      await clickAt(await centre("y"));
      await settled();
      expect(await inField()).toBe("y");
      await type("222");
      await key("Tab");
      expect(await inField()).toBe("w");
      await type("150");
      await key("Tab");
      expect([
        await inField(),
        await ui.fieldValue("x"),
        await ui.fieldValue("y"),
        await ui.fieldValue("w"),
      ]).toEqual(["h", "400", "222", "150"]);
      expect(await unsaved()).toBe(3);
      const back = async () => {
        await run(`document.activeElement.blur()`);
        await key("z", META);
        await settled();
        return [
          (await ui.fieldValue("x")) === "400",
          (await ui.fieldValue("y")) === "222",
          (await ui.fieldValue("w")) === "150",
        ];
      };
      expect([await back(), await back(), await back()]).toEqual([
        [true, true, false],
        [true, false, false],
        [false, false, false],
      ]);
    }));

  test("讲稿打到一半换一版看：打的字先收下，切回来还在，能撤销、能存", () =>
    withDeck(async dir => {
      await go("summary");
      const ways = [
        () =>
          run(
            `[...document.querySelectorAll('#rv .fe-choice')].find(b => b.textContent === '对外').click()`,
          ),
        () => ui.command("audience", "对外"),
        () => version("external"),
      ];
      for (const switches of ways) {
        await rewriteNote(0, "打到一半");
        await switches();
        expect([await ui.noteTexts(), await unsaved()]).toEqual([[], 1]);
        await version("internal");
        await settled();
        expect((await ui.noteTexts())[0]).toBe("打到一半");
        await key("z", META);
        expect([(await ui.noteTexts())[0], await unsaved()]).toEqual([FIRST, 0]);
      }
      await rewriteNote(0, "打到一半");
      await version("external");
      await save();
      expect(read(dir, SUMMARY).zh.notes[0]).toEqual({ text: "打到一半" });
    }));

  test("讲稿打到一半标整页、点隐藏：先收下打的字，⌘Z 先撤标记和隐藏，再撤打的字", () =>
    withDeck(async () => {
      await go("summary");
      await rewriteNote(0, "打到一半");
      await ui.setReaders("只给对内看");
      expect([await ui.readers(), await ui.toast()]).toEqual([
        "只给对内看",
        "整页标成只给对内看，⌘Z 能撤销",
      ]);
      await key("z", META);
      expect([await ui.readers(), (await ui.noteTexts())[0], await unsaved()]).toEqual([
        "都能看",
        "打到一半",
        1,
      ]);
      await key("z", META);
      expect([(await ui.noteTexts())[0], await unsaved()]).toEqual([FIRST, 0]);
      await rewriteNote(0, "又打到一半");
      await ui.command("page-hide-panel");
      expect(await ui.isOn("page-hide-panel")).toBe(true);
      await key("z", META);
      expect([await ui.isOn("page-hide-panel"), (await ui.noteTexts())[0]]).toEqual([
        false,
        "又打到一半",
      ]);
    }));

  test("讲稿改到一半，外面插了一页让文件改了名：点保存或离开输入框再保存，字都存进改了名的那一页", () => {
    const shift = (dir: string) => {
      for (const [from, to] of [
        ["05-next", "06-next"],
        ["04-sales", "05-sales"],
        ["03-stores", "04-stores"],
        ["02-summary", "03-summary"],
      ])
        renameSync(join(dir, "pages", `${from}.forge`), join(dir, "pages", `${to}.forge`));
      cpSync(join(dir, "pages", "01-cover.forge"), join(dir, "pages", "02-new.forge"));
    };
    return withDeck(async dir => {
      await go("summary");
      await rewriteNote(0, "打到一半");
      shift(dir);
      await save();
      await until("存好", async () => (await unsaved()) === 0);
      expect([(await ui.noteTexts())[0], read(dir, "03-summary.forge").zh.notes[0].text]).toEqual([
        "打到一半",
        "打到一半",
      ]);
    }).then(() =>
      withDeck(async dir => {
        await go("summary");
        await rewriteNote(0, "打到一半");
        shift(dir);
        await leave();
        expect([(await ui.noteTexts())[0], await unsaved()]).toEqual(["打到一半", 1]);
        await save();
        await until("存好", async () => (await unsaved()) === 0);
        expect([(await ui.noteTexts())[0], read(dir, "03-summary.forge").zh.notes[0].text]).toEqual(
          ["打到一半", "打到一半"],
        );
      }),
    );
  });

  test("别处同时改了这一页的讲稿：保存时停下来问，选文件里的就用文件里的，选我的就写我的", () =>
    withDeck(async dir => {
      const elsewhere = (text: string) => {
        const page = read(dir, SUMMARY);
        page.zh.notes[0].text = text;
        write(dir, SUMMARY, page);
      };
      await go("summary");
      await rewriteNote(0, "我改的一版");
      await leave();
      await rewriteNote(0, "我改的");
      elsewhere("别处改的");
      await save();
      expect(await until("冲突框", () => ui.clashText())).toContain("别处也改了这一页的讲稿");
      await ui.command("clash-theirs");
      await until("换成文件里的", async () => (await ui.noteTexts())[0] === "别处改的");
      expect([await ui.noteTexts(), await ui.clashShown()]).toEqual([["别处改的", SECOND], false]);
      await rewriteNote(0, "还是用我的");
      elsewhere("别处又改了");
      await save();
      await until("冲突框", () => ui.clashText());
      await ui.command("clash-mine");
      await until(
        "存好了",
        async () => (await unsaved()) === 0 && !(await run(`window.DECK.busy()`)),
      );
      expect(read(dir, SUMMARY).zh.notes).toEqual([
        { text: "还是用我的" },
        { for: ["internal"], text: SECOND },
      ]);
    }));

  test("放映按 V 轮到哪几版，照现在的稿子算：标了第一处就分开，撤掉又并回去，不用刷新", () => {
    const unmarked = (dir: string) => {
      for (const file of readdirSync(join(dir, "pages")))
        write(
          dir,
          file,
          JSON.parse(readFileSync(join(dir, "pages", file), "utf8"), (name, value) =>
            name === "for" ? undefined : value,
          ),
        );
      const path = join(dir, "deck.json"),
        config = JSON.parse(readFileSync(path, "utf8"));
      config.versions = {
        internal: { name: "对内", audience: "internal", notes: "internal" },
        external: { name: "对外", audience: "external", notes: false },
        presenter: { name: "讲者", audience: "external", notes: "internal" },
      };
      writeFileSync(path, JSON.stringify(config));
    };
    const turns = async () => {
      await ui.setView("show");
      const shown: [string, boolean][] = [];
      for (let k = 0; k < 3; k++) {
        await key("v");
        shown.push([(await ui.toast()).split("｜")[0]!, (await seen("c2-head")) as boolean]);
      }
      await ui.setView("edit");
      await version("internal");
      return shown;
    };
    return withDeck(async () => {
      const together: [string, boolean][] = [
          ["对外", true],
          ["对内、讲者", true],
          ["对外", true],
        ],
        apart: [string, boolean][] = [
          ["对外", false],
          ["讲者", false],
          ["对内", true],
        ];
      await go("summary");
      expect(await turns()).toEqual(together);
      await pick("c2-head");
      await ui.setReaders("只给对内看");
      await settled();
      expect(await turns()).toEqual(apart);
      await save();
      expect(await turns()).toEqual(apart);
      await pick("c2-head");
      await ui.setReaders("都能看");
      await settled();
      expect(await turns()).toEqual(together);
    }, unmarked);
  });

  test("标记和讲稿都进改动历史，存过的在那里撤", () =>
    withDeck(async dir => {
      await go("summary");
      await pick("c1-body");
      await ui.setReaders("只给对内看");
      await key("Escape");
      await rewriteNote(0, "先说结论");
      await save();
      await ui.openPanel("history");
      await until("列出两处", async () => (await ui.historyTexts()).length === 2);
      await ui.command("history-undo-one", "先说结论");
      await until("讲稿撤回", async () => read(dir, SUMMARY).zh.notes[0].text === FIRST);
      await settled();
      await ui.command("history-undo-one", "只给对内看");
      await until(
        "标记撤回",
        async () =>
          marked(dir, SUMMARY, "zh", "c1-body") === undefined &&
          marked(dir, SUMMARY, "en", "c1-body") === undefined,
      );
    }));
});
