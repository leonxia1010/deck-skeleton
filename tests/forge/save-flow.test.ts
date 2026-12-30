import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Chrome } from "../../src/deck/chrome.ts";
import { cleanUp, hasChrome, REPO, tempDir, until } from "../harness.ts";
import { PNG_BASE64 } from "../template.ts";
import { Desk, META, Tab } from "./desk.ts";
import { ownRepo, rewrite } from "./service.ts";

const ADDED = { zh: { blocks: [] }, en: { blocks: [] } };
const PICTURE = "assets/pic.png",
  WEB = "assets/web/demo.html",
  STILL = "assets/web/demo.png";
const withFiles = (dir: string) => {
  mkdirSync(join(dir, "assets", "web"), { recursive: true });
  writeFileSync(join(dir, WEB), "<!doctype html><p>一</p>");
  for (const file of [PICTURE, STILL])
    writeFileSync(join(dir, file), Buffer.from(PNG_BASE64, "base64"));
};
const drawing = (name: string) =>
  Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="90" height="60"><desc>${name}</desc></svg>`,
  ).toString("base64");
const MINE = "用户的标题",
  THEIRS = "别处的标题";

describe.skipIf(!hasChrome())("forge 版的粘贴、保存和撤销（真浏览器）", () => {
  const browser = process.env.CHROME;
  let chrome: Chrome, tab: Tab;
  beforeAll(async () => {
    chrome = Chrome.open(tempDir("forge-save-chrome-"));
    tab = await Tab.open(chrome);
    process.env.CHROME = join(REPO, "tests", "fake-browser.ts");
  });
  afterAll(async () => {
    if (browser === undefined) delete process.env.CHROME;
    else process.env.CHROME = browser;
    await chrome?.close();
    cleanUp();
  });
  const withDesk = (body: (desk: Desk) => Promise<void>, prepare?: (dir: string) => void) =>
    Desk.use(async desk => {
      await tab.visit(desk.url);
      try {
        await body(desk);
      } finally {
        await tab.run(`window.DECK.ed.discard()`);
      }
    }, prepare);
  const clash = () => until("撞车的对话框", () => tab.ui.clashText());

  const BETWEEN: Record<string, (desk: Desk) => Promise<void>> = {
    "什么都没做": async () => {},
    "挪了别的块又撤掉": async () => {
      await tab.nudge("summary", "c1");
      await tab.undo();
      await tab.settled();
    },
    "挪了别的块，撤掉，重做，再撤掉": async () => {
      await tab.nudge("summary", "c1");
      for (const turn of [tab.undo, tab.redo, tab.undo]) {
        await turn();
        await tab.settled();
      }
    },
    "切到英文挪了一下又撤掉": async () => {
      await tab.speak("en");
      await tab.nudge("summary", "c1");
      await tab.undo();
      await tab.settled();
      await tab.speak("zh");
    },
    "挪了别的块，留着": () => tab.nudge("summary", "c1"),
  };
  test.each(Object.keys(BETWEEN))(
    "改了标题没存，别处也改了同一个标题，中间%s：保存时问用哪一份，文件里别处的字还在",
    between =>
      withDesk(async desk => {
        await tab.retype("summary", "title", MINE);
        desk.outsideWords("summary", "title", THEIRS);
        await BETWEEN[between]!(desk);
        await tab.save();
        const said = await clash();
        expect([said, desk.words("summary", "title")]).toEqual([
          expect.stringContaining(`别处也改了同一块字`),
          THEIRS,
        ]);
        expect(said).toContain(`文件里的${THEIRS}你改的${MINE}`);
        await tab.ui.command("clash-mine");
        await tab.saved();
        expect(desk.words("summary", "title")).toBe(MINE);
      }),
  );

  test("改字撤掉以后，别处改了它、页面也换上了：再重做、保存，一样问", () =>
    withDesk(async desk => {
      await tab.nudge("summary", "c1");
      await tab.retype("summary", "title", MINE);
      await tab.undo();
      desk.outsideWords("summary", "title", THEIRS);
      await tab.undo();
      await tab.settled();
      expect(await tab.words("summary", "title")).toBe(THEIRS);
      await tab.redo();
      await tab.redo();
      await tab.settled();
      expect(await tab.words("summary", "title")).toBe(MINE);
      await tab.save();
      expect(await clash()).toContain(`文件里的${THEIRS}你改的${MINE}`);
      expect(desk.words("summary", "title")).toBe(THEIRS);
      await tab.ui.command("clash-theirs");
      await until(
        "换成文件里的",
        async () => (await tab.words("summary", "title")) === THEIRS && (await tab.unsaved()) === 0,
      );
    }));

  test("改了标题没存，别处也改了，再改回原来的字：页面上换成别处的字，不留一处假的没保存", () =>
    withDesk(async desk => {
      await tab.retype("summary", "title", MINE);
      desk.outsideWords("summary", "title", THEIRS);
      await tab.nudge("summary", "c1");
      await tab.undo();
      await tab.settled();
      await tab.undo();
      await until("换成别处的字", async () => (await tab.words("summary", "title")) === THEIRS);
      expect(await tab.unsaved()).toBe(0);
    }));

  test("改字以后又改了它的字号，别处也改了它：一样问，不会「再存一次」就盖掉；用文件里的字，字号还是用户的", () =>
    withDesk(async desk => {
      await tab.retype("summary", "sub", MINE);
      await tab.pick("sub");
      await tab.ui.openPanel("format");
      await tab.ui.focusField("font_size");
      await tab.run(
        `(() => { document.activeElement.select(); document.execCommand('insertText', false, '33'); })()`,
      );
      await tab.key("Enter");
      expect(await tab.unsaved()).toBe(2);
      await tab.settled();
      desk.outsideWords("summary", "sub", THEIRS);
      await tab.nudge("summary", "c1");
      await tab.undo();
      await tab.settled();
      await tab.save();
      expect(await clash()).toContain(`文件里的${THEIRS}你改的${MINE}`);
      expect(desk.words("summary", "sub")).toBe(THEIRS);
      await tab.ui.command("clash-theirs");
      await until("字换成文件里的", async () => (await tab.words("summary", "sub")) === THEIRS);
      await tab.settled();
      expect(await tab.unsaved()).toBe(1);
      await tab.save();
      await tab.saved();
      expect([
        desk.words("summary", "sub"),
        desk.blocks("summary").find(b => b.id === "sub")!.st,
      ]).toEqual([THEIRS, expect.stringContaining("33pt")]);
    }));

  test("没存的删除：别处改了那一块的字，中间挪一下又撤掉，保存不会连别处的字一起删掉", () =>
    withDesk(async desk => {
      await tab.go("summary");
      await tab.pick("sub");
      await tab.key("Backspace");
      desk.outsideWords("summary", "sub", THEIRS);
      await tab.nudge("summary", "c1");
      await tab.undo();
      await tab.settled();
      await tab.save();
      expect(await until("说没存上", () => tab.ui.warning())).toContain("在外面改过了，没写");
      expect(desk.words("summary", "sub")).toBe(THEIRS);
    }));

  test("保存还没完就按撤销：存进去的留着，页面和文件一样，说去改动历史里撤", () =>
    withDesk(async desk => {
      const was = desk.blocks("summary").find(b => b.id === "c1")!.bbox;
      await tab.nudge("summary", "c1");
      const open = desk.shut("/api/edit");
      await tab.save();
      await tab.press("z", META);
      open();
      await tab.saved();
      const now = desk.blocks("summary").find(b => b.id === "c1")!.bbox;
      expect(
        await until(
          "说撤不撤得了",
          async () => (await tab.ui.toast())?.includes("改动历史") && tab.ui.toast(),
        ),
      ).toContain("没保存的都撤完了，存过的在改动历史里撤");
      expect(now).not.toEqual(was);
      expect(await tab.frame("summary", "c1")).toEqual(now);
    }));

  test.each([
    ["中文", "zh", "没放弃：改动已经存好了，要撤就到改动历史里撤", "改动历史"],
    [
      "英文",
      "en",
      "Nothing discarded: the changes are already saved. Undo them in History",
      "History",
    ],
  ])(
    "保存还没完就点放弃（%s页）：存好以后说没放弃、已经存好了，点一下就到改动历史，里面有这一处",
    (_, lang, said, history) =>
      withDesk(async desk => {
        await tab.run(`window.DECK.show(window.DECK.current().index, ${JSON.stringify(lang)})`);
        await tab.nudge("summary", "c1");
        const open = desk.shut("/api/edit");
        await tab.save();
        await tab.ui.command("save-discard");
        await tab.ui.command("save-discard");
        open();
        await tab.saved();
        const now = desk.blocks("summary").find(b => b.id === "c1")!.bbox;
        const told = await until("说放弃的事", async () => {
          const words = await tab.ui.toast();
          return words && /放弃|discard/i.test(words) && words;
        });
        expect(told).toBe(said + history);
        expect(await tab.frame("summary", "c1")).toEqual(now);
        await tab.run(`document.querySelector('#toast .fe-way').click()`);
        await until("改动历史里有这一处", () =>
          tab.run(`document.querySelectorAll('#rv .fe-changes > .fe-change').length === 1`),
        );
      }),
  );

  test("保存还没完又改了一处，再点放弃：存进去的留着，后改的放弃掉，说放弃了 1 处", () =>
    withDesk(async desk => {
      const was = await tab.words("summary", "sub");
      await tab.retype("summary", "title", MINE);
      const open = desk.shut("/api/edit");
      await tab.save();
      await tab.retype("summary", "sub", "存到一半改的");
      await tab.ui.command("save-discard");
      await tab.ui.command("save-discard");
      open();
      await until("说放弃了 1 处", async () => (await tab.ui.toast()) === "放弃了 1 处改动");
      expect([
        desk.words("summary", "title"),
        await tab.words("summary", "title"),
        await tab.words("summary", "sub"),
        await tab.unsaved(),
      ]).toEqual([MINE, MINE, was, 0]);
    }));

  test("保存还没完又改了一处，放弃了又去放弃一次：后改的放弃掉，说的一直是放弃了 1 处，不说它已经存好了", () =>
    withDesk(async desk => {
      const was = await tab.words("summary", "sub");
      await tab.retype("summary", "title", MINE);
      const open = desk.shut("/api/edit");
      await tab.save();
      await tab.retype("summary", "sub", "存到一半改的");
      for (let times = 0; times < 2; times++) {
        await tab.ui.command("save-discard");
        await tab.ui.command("save-discard");
      }
      open();
      await until("说放弃了 1 处", async () => (await tab.ui.toast()) === "放弃了 1 处改动");
      await Bun.sleep(1000);
      expect([
        await tab.ui.toast(),
        desk.words("summary", "title"),
        await tab.words("summary", "sub"),
        await tab.unsaved(),
      ]).toEqual(["放弃了 1 处改动", MINE, was, 0]);
    }));

  test("保存还没完又改了一处再撤掉：撤的是新改的那处，不动正在存的；中间又按的保存也算数", () =>
    withDesk(async desk => {
      await tab.retype("summary", "title", MINE);
      const open = desk.shut("/api/edit", "after");
      await tab.save();
      await tab.retype("summary", "sub", "存到一半改的");
      await tab.undo();
      await tab.retype("summary", "sub", "存到一半又改的");
      await tab.save();
      await tab.retype("summary", "title", "存到一半再改标题");
      open();
      await until("两次都存完", async () => desk.words("summary", "sub") === "存到一半又改的");
      await tab.settled();
      expect([
        desk.words("summary", "title"),
        await tab.words("summary", "title"),
        await tab.words("summary", "sub"),
        await tab.unsaved(),
      ]).toEqual(["存到一半再改标题", "存到一半再改标题", "存到一半又改的", 0]);
    }));

  test("刚存完就在「切换」里选「跟整份稿」：算一处没保存的改动，存得上", () =>
    withDesk(async desk => {
      await tab.go("summary");
      await tab.ui.setTransition("无");
      await tab.settled();
      const open = desk.shut("/api/page");
      await tab.save();
      await until("存进文件", () => tab.run(`!window.DECK.busy()`));
      expect(desk.raw("summary").transition).toBe("none");
      await tab.ui.setTransition("跟整份稿（淡入）");
      expect(await tab.unsaved()).toBe(1);
      open();
      await tab.settled();
      await tab.save();
      await tab.saved();
      expect(desk.raw("summary").transition).toBeUndefined();
    }));

  const allDrawn = async (page: string, count: number, lang = "zh") => {
    const widths = await tab.pictures(page, lang);
    expect(widths).toHaveLength(count);
    expect(widths.every(width => width > 0)).toBe(true);
  };
  test("剪贴板里的图粘两次，再按 ⌘D：三张马上都看得到，进放映、存完也一样", () =>
    withDesk(async desk => {
      await tab.go("sales");
      await tab.holdPicture("截图.png", PNG_BASE64);
      for (const count of [1, 2]) {
        await tab.paste();
        await until(
          `第 ${count} 张粘上`,
          async () => (await tab.pictures("sales")).length === 1 + count,
        );
        await tab.settled();
      }
      await tab.key("d", META);
      for (const lang of ["zh", "en"]) await allDrawn("sales", 1 + 3, lang);
      await tab.run(`window.DECK.shell.set('show')`);
      await allDrawn("sales", 1 + 3);
      await tab.run(`window.DECK.shell.set('edit')`);
      await tab.save();
      await tab.saved();
      await tab.settled();
      await allDrawn("sales", 1 + 3);
      expect(desk.blocks("sales").filter(b => b.image)).toHaveLength(3);
    }));

  test("自己挑了静止图的网页块再复制一份，母版上也有的图页面上再放一张：都马上看得到", () =>
    withDesk(
      async () => {
        await tab.go("sales");
        await tab.pick("web");
        await tab.key("d", META);
        await tab.settled();
        expect(await tab.unsaved()).toBe(1);
        await allDrawn("sales", 1 + 5);
      },
      dir => {
        withFiles(dir);
        rewrite(dir, "deck.forge", raw =>
          raw.master.zh.push({ id: "badge", image: PICTURE, bbox: [10, 10, 30, 30] }),
        );
        rewrite(dir, "pages/04-sales.forge", raw =>
          raw.zh.blocks.push(
            { id: "pic", image: PICTURE, bbox: [100, 300, 60, 40] },
            { id: "pic2", image: PICTURE, bbox: [200, 300, 60, 40] },
            { id: "web", html: WEB, poster: STILL, bbox: [300, 300, 100, 60] },
          ),
        );
      },
    ));

  const count = async (page: string, lang = "zh") => (await tab.on(page, lang)).length;
  const copied = async (page: string, ...ids: string[]) => {
    await tab.go(page);
    await tab.pick(...ids);
    return await tab.copy();
  };
  const HAD = { summary: 17, stores: 4, next: 5 };

  test("别的稿子里复制的块，按完 ⌘V 马上翻页：落在按的时候那一页", () =>
    Desk.use(async other => {
      await tab.visit(other.url);
      const card = await copied("summary", "c1");
      await withDesk(async desk => {
        await tab.go("next");
        const open = desk.shut("/api/bring");
        await tab.hold(card);
        await tab.paste();
        await tab.go("stores");
        open();
        await tab.settled();
        await until("粘上", async () => (await count("next")) === HAD.next + 1);
        expect([await count("stores"), await tab.unsaved()]).toEqual([HAD.stores, 1]);
        await tab.save();
        await tab.saved();
        expect([desk.blocks("next").length, desk.blocks("stores").length]).toEqual([
          HAD.next + 1,
          HAD.stores,
        ]);
      });
    }));

  test("剪贴板里的图还在存，人已经翻页、撤销、重做：图落在按 ⌘V 的那一页，撤了就不来，重做又回来；这时按的保存等图到了一起存", () =>
    withDesk(async desk => {
      await tab.go("next");
      await tab.holdPicture("a.png", PNG_BASE64);
      const open = desk.shut("/api/asset");
      await tab.paste();
      expect(await tab.unsaved()).toBe(1);
      await tab.go("stores");
      await tab.undo();
      expect(await tab.unsaved()).toBe(0);
      await tab.go("stores");
      open();
      await Bun.sleep(300);
      expect([await count("next"), await count("stores")]).toEqual([HAD.next, HAD.stores]);
      const again = desk.shut("/api/asset");
      await tab.redo();
      await until("重做回来", async () => (await count("next")) === HAD.next + 1);
      await tab.holdPicture("b.png", PNG_BASE64);
      await tab.go("stores");
      await tab.paste();
      await tab.go("summary");
      await tab.save();
      again();
      await until("一起存完", async () => desk.blocks("stores").length === HAD.stores + 1);
      await tab.saved();
      expect([desk.blocks("next").length, desk.blocks("summary").length]).toEqual([
        HAD.next + 1,
        HAD.summary,
      ]);
    }));

  test("图还在存，人在另一块里打字按 ⌘S：字马上存、光标还在，图等离开那块字再放上，跟着存好", () =>
    withDesk(async desk => {
      await tab.go("next");
      const open = desk.shut("/api/asset", "after");
      await tab.holdPicture("截图.png", PNG_BASE64);
      await tab.paste();
      await tab.run(
        `(() => { const u = window.DECK.current().el.querySelector('.b[data-id="title"]:not([data-master]) > .tb'); window.DECK.ed.start(u); getSelection().selectAllChildren(u); document.execCommand('insertText', false, ${JSON.stringify(MINE)}); })()`,
      );
      await tab.press("s", META);
      await until("字存进文件", async () => desk.words("next", "title") === MINE);
      open();
      await Bun.sleep(300);
      expect([
        await tab.run(`document.activeElement.isContentEditable`),
        desk.blocks("next").length,
      ]).toEqual([true, HAD.next]);
      await tab.press("Escape");
      await tab.saved();
      expect([desk.blocks("next").length, desk.words("next", "title")]).toEqual([
        HAD.next + 1,
        MINE,
      ]);
    }));

  test("图还在存，那一页就删了：说一声，不落到别的页", () =>
    withDesk(async desk => {
      await tab.go("next");
      await tab.holdPicture("a.png", PNG_BASE64);
      const open = desk.shut("/api/asset");
      await tab.paste();
      await tab.ui.command("page-delete");
      open();
      await until("说那一页删了", async () => (await tab.ui.toast()).includes("那一页就删了"));
      expect([await count("summary"), await count("stores"), await tab.unsaved()]).toEqual([
        HAD.summary,
        HAD.stores,
        1,
      ]);
    }, ownRepo));

  const pictured = (dir: string) => {
    withFiles(dir);
    rewrite(dir, "pages/05-next.forge", raw =>
      ["zh", "en"].forEach(lang =>
        raw[lang].blocks.push({ id: "pic", image: PICTURE, bbox: [600, 300, 100, 100] }),
      ),
    );
  };
  const picture = (desk: Desk) => desk.blocks("next").find(b => b.id === "pic");

  test("拖一张图换掉页上的图，还在上传，别处改了页面大小、稿子名这类要重开页面的：等图到了再重开，换的图还在，存得进去", () =>
    withDesk(async desk => {
      await tab.go("next");
      await tab.run(`window.stayed = true`);
      await tab.holdPicture("新图.png", PNG_BASE64);
      const open = desk.shut("/api/asset");
      await tab.dropOn("pic");
      rewrite(desk.dir, "deck.json", config => void (config.title = "别处改的名字"));
      await Bun.sleep(4000);
      expect(await tab.run(`window.stayed === true`)).toBe(true);
      open();
      await until(
        "换上了",
        async () =>
          (await tab.unsaved()) === 1 && (await tab.run(`window.DECK.ed.waiting()`)) === false,
      );
      await tab.save();
      await until("存进去了", async () => picture(desk)?.image === "assets/新图.png");
    }, pictured));

  test("拖一张图换掉页上的图，还在上传，别处挪了这张图：按挪过的位置换", () =>
    withDesk(async desk => {
      await tab.go("next");
      await tab.holdPicture(
        "新图.svg",
        Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>`).toString(
          "base64",
        ),
        "image/svg+xml",
      );
      const open = desk.shut("/api/asset");
      await tab.dropOn("pic");
      desk.outside("next", raw =>
        ["zh", "en"].forEach(
          lang =>
            (raw[lang].blocks.find((b: Record<string, unknown>) => b.id === "pic").bbox = [
              40, 60, 200, 100,
            ]),
        ),
      );
      await until("页上跟着挪了", async () =>
        Bun.deepEquals(await tab.frame("next", "pic"), [40, 60, 200, 100]),
      );
      open();
      await until(
        "换上了",
        async () =>
          (await tab.unsaved()) > 0 && (await tab.run(`window.DECK.ed.waiting()`)) === false,
      );
      await tab.save();
      await tab.saved();
      expect(picture(desk)).toMatchObject({ image: "assets/新图.svg", bbox: [90, 60, 100, 100] });
    }, pictured));

  test("粘 5 次、撤 3 次、重做 2 次、再粘 1 次，一口气按完：正好 5 份，谁也不压着谁", () =>
    withDesk(async desk => {
      await tab.hold(await copied("summary", "c1"));
      await tab.go("next");
      await tab.run(
        `(() => { const paste = () => document.body.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: window.clip })), { undo, redo } = window.DECK.ed; for (const run of [paste, paste, paste, paste, paste, undo, undo, undo, redo, redo, paste]) run(); })()`,
      );
      await until(
        "都粘完",
        async () => (await tab.unsaved()) === 5 && (await count("next")) === HAD.next + 5,
      );
      await tab.settled();
      await tab.save();
      await tab.saved();
      const places = desk
        .blocks("next")
        .slice(HAD.next)
        .map(b => `${b.bbox}`);
      expect([places.length, new Set(places).size]).toEqual([5, 5]);
    }));

  test("粘一段长字以后马上翻页：框照样按字的高度撑开", () =>
    withDesk(async desk => {
      await tab.go("next");
      await tab.run(
        `(() => { window.clip = new DataTransfer(); window.clip.setData('text/plain', ${JSON.stringify("一段很长的话。".repeat(60))}); })()`,
      );
      await tab.paste();
      await tab.go("stores");
      await until("粘上", async () => (await count("next")) === HAD.next + 1);
      await tab.settled();
      await tab.save();
      await tab.saved();
      expect(desk.blocks("next").at(-1)!.bbox[3]).toBeGreaterThan(60);
    }));

  test("中文里复制，切到英文粘两次：两份错开；只有中文里有的块，在英文里粘回同一页也不压着原件", () =>
    withDesk(
      async desk => {
        const at = (page: string, lang: string, id: string) =>
          desk.blocks(page, lang).find(b => b.id === id)!.bbox;
        await tab.hold(await copied("summary", "c1"));
        await tab.go("next");
        await tab.speak("en");
        for (const _ of [1, 2]) await tab.paste();
        await tab.settled();
        await tab.speak("zh");
        await tab.hold(await copied("next", "only"));
        await tab.speak("en");
        await tab.paste();
        await until("粘上", async () => (await tab.unsaved()) === 3);
        await tab.settled();
        await tab.save();
        await tab.saved();
        for (const lang of ["zh", "en"]) {
          const [first, second, third] = desk
            .blocks("next", lang)
            .slice(-3)
            .map(b => b.bbox);
          expect(second).not.toEqual(first);
          expect(third).not.toEqual(at("next", "zh", "only"));
        }
        await tab.speak("zh");
      },
      dir =>
        rewrite(dir, "pages/05-next.forge", raw =>
          raw.zh.blocks.push({ id: "only", rect: "", fill: "#accent1", bbox: [400, 300, 80, 40] }),
        ),
    ));

  test("看着对外版粘一个只给对内看的块：说粘上了、这个版本不显示、按 V 去哪看", () =>
    withDesk(async () => {
      const before = await tab.on("sales");
      await tab.hold(await copied("sales", "check"));
      await tab.run(`window.DECK.setVersion('external')`);
      await tab.paste();
      await until("说看不到", async () =>
        (await tab.ui.toast()).includes("粘上了，现在看的这个版本不显示，按 V 切到"),
      );
      expect((await tab.on("sales")).length).toBe(before.length + 1);
    }));

  const withTwo = (body: (desk: Desk, other: Tab) => Promise<void>) =>
    withDesk(async desk => {
      const other = await Tab.open(chrome);
      await other.visit(desk.url);
      try {
        await body(desk, other);
      } finally {
        await other.run(`window.DECK.ed.discard()`);
      }
    }, ownRepo);
  const NAMES = ["cover", "summary", "stores", "sales", "next"];
  const names = (desk: Desk) => desk.pages().map(file => file.replace(/^\d+-|\.forge$/g, ""));
  const shownNames = () => tab.run(`window.DECK.list('zh').map(s => s.dataset.page)`);

  test("另一个标签页加了一页：这边没存的字、挪动、隐藏、新加的页都跟着页走，一次存上", () =>
    withTwo(async (desk, other) => {
      await tab.retype("sales", "title", MINE);
      await tab.nudge("next", "contact");
      await tab.go("stores");
      await tab.ui.command("page-hide");
      await tab.settled();
      await tab.go("summary");
      await tab.ui.command("page-duplicate");
      await tab.settled();
      const was = desk.blocks("next").find(b => b.id === "contact")!.bbox;
      await other.go("summary");
      await other.ui.command("page-duplicate");
      await other.save();
      await other.saved();
      expect(names(desk)).toEqual(["cover", "summary", "summary-2", "stores", "sales", "next"]);
      await tab.save();
      await tab.saved();
      expect(names(desk)).toEqual([
        "cover",
        "summary",
        "summary-3",
        "summary-2",
        "stores",
        "sales",
        "next",
      ]);
      expect([desk.words("sales", "title"), desk.raw("stores").hidden]).toEqual([MINE, true]);
      expect(desk.blocks("next").find(b => b.id === "contact")!.bbox).not.toEqual(was);
      expect(await tab.ui.toast()).toContain("保存了 4 处");
    }));

  test("另一个标签页删了两页：这边没存的字和排的新顺序都存得上，那边的也留着", () =>
    withTwo(async (desk, other) => {
      await tab.retype("sales", "title", MINE);
      await tab.go("next");
      await tab.run(`document.getElementById('fe-ths').focus()`);
      await tab.press("ArrowUp", META);
      await tab.settled();
      for (const page of ["cover", "summary"]) {
        await other.go(page);
        await other.ui.command("page-delete");
      }
      await other.save();
      await other.saved();
      expect(names(desk)).toEqual(["stores", "sales", "next"]);
      await tab.save();
      await tab.saved();
      expect([names(desk), desk.words("sales", "title")]).toEqual([
        ["stores", "next", "sales"],
        MINE,
      ]);
    }));

  test("改着字的那一页在别处删掉了：说清楚，别的改动照样存上；放弃那一处以后那一页也收走", () =>
    withTwo(async (desk, other) => {
      await tab.retype("stores", "title", "没地方放的字");
      await tab.nudge("stores", "sub");
      await tab.retype("sales", "title", MINE);
      await other.go("stores");
      await other.ui.command("page-delete");
      await other.save();
      await other.saved();
      await tab.save();
      await until("说那一页不在了", async () =>
        (await tab.ui.warning())?.includes("pages/03-stores.forge 不在了"),
      );
      expect([names(desk), desk.words("sales", "title")]).toEqual([
        NAMES.filter(n => n !== "stores"),
        MINE,
      ]);
      await tab.undo();
      await until("只剩一处", async () => (await tab.unsaved()) === 1);
      await tab.save();
      expect(await clash()).toContain("你改的没地方放的字");
      await tab.ui.command("clash-drop");
      await until("那一页收走", async () => !(await shownNames()).includes("stores"));
    }));

  test("页面以外的程序加一页、同时改了别的块：没存的字照样存上，不当成撞车", () =>
    withDesk(async desk => {
      await tab.retype("sales", "title", MINE);
      const files = desk.pages();
      renameSync(join(desk.dir, "pages", files[4]!), join(desk.dir, "pages", "06-next.forge"));
      renameSync(join(desk.dir, "pages", files[3]!), join(desk.dir, "pages", "05-sales.forge"));
      writeFileSync(join(desk.dir, "pages", "04-fresh.forge"), JSON.stringify(ADDED));
      desk.outsideWords("sales", "sub", THEIRS);
      await tab.nudge("sales", "fig");
      await until("看得到新的那一页", async () => (await shownNames()).includes("fresh"));
      await tab.save();
      await tab.saved();
      expect([desk.words("sales", "title"), desk.words("sales", "sub")]).toEqual([MINE, THEIRS]);
    }));

  const swapped = async (on: Tab, first: string, ...rest: string[]) => {
    await on.go("next");
    const had = await on.ui.picked();
    await on.holdPicture(first, drawing(first), "image/svg+xml");
    await on.paste();
    await until(
      "图加上了",
      async () => (await on.unsaved()) === 1 && ![null, had].includes(await on.ui.picked()),
    );
    await on.settled();
    const id = (await on.ui.picked())!;
    for (const name of rest) {
      const before = await on.unsaved();
      await on.holdPicture(name, drawing(name), "image/svg+xml");
      await on.dropOn(id);
      await until("图换上了", async () => (await on.unsaved()) > before);
      await on.settled();
    }
  };
  const kept = (desk: Desk, ...names: string[]) =>
    names.filter(name => existsSync(join(desk.dir, "assets", name)));

  test("加一张图，没保存就换了两次：只有最后那张进 assets/，也只提醒补它的来源", () =>
    withDesk(async desk => {
      await swapped(tab, "first.svg", "second.svg", "third.svg");
      await tab.save();
      await tab.saved();
      expect(await tab.ui.toast()).toBe(
        "保存了 1 处。新图存成了 assets/third.svg，记得在 assets/来源.md 补上它的来源",
      );
      await until("用不上的收走", async () => kept(desk, "first.svg", "second.svg").length === 0);
      expect(kept(desk, "third.svg")).toEqual(["third.svg"]);
      expect(["zh", "en"].map(lang => desk.blocks("next", lang).at(-1)!.image)).toEqual([
        "assets/third.svg",
        "assets/third.svg",
      ]);
      expect((await desk.post("undo", {})).status).toBe(200);
      expect(desk.blocks("next").length).toBe(HAD.next);
    }));

  test("没保存的图复制了再撤掉、再存别的：图还在剪贴板上，粘回来照样有图", () =>
    withDesk(async desk => {
      await swapped(tab, "copied.svg");
      const picture = await tab.copy();
      await tab.undo();
      await until("撤掉了", async () => (await tab.unsaved()) === 0);
      await tab.nudge("next", "contact");
      await tab.save();
      await tab.saved();
      await Bun.sleep(500);
      await tab.hold(picture);
      await tab.paste();
      await until(
        "粘上",
        async () => (await tab.unsaved()) === 1 && (await tab.ui.picked()) !== null,
      );
      await tab.settled();
      await tab.save();
      await tab.saved();
      expect(kept(desk, "copied.svg")).toEqual(["copied.svg"]);
      expect(desk.blocks("next").at(-1)!.image).toBe("assets/copied.svg");
    }));

  test("换掉的那张图别处还用得着：本来就在 assets/ 里的、另一个标签页正要用的，都留着", () =>
    withTwo(async (desk, other) => {
      writeFileSync(
        join(desk.dir, "assets", "mine.svg"),
        Buffer.from(drawing("mine.svg"), "base64"),
      );
      await swapped(tab, "mine.svg", "new.svg");
      await tab.save();
      await tab.saved();
      await other.visit(desk.url);
      await swapped(other, "both.svg");
      await swapped(tab, "both.svg", "last.svg");
      await tab.save();
      await tab.saved();
      await Bun.sleep(500);
      expect(kept(desk, "mine.svg", "new.svg", "both.svg", "last.svg")).toEqual([
        "mine.svg",
        "new.svg",
        "both.svg",
        "last.svg",
      ]);
      await other.save();
      await other.saved();
      expect(
        desk
          .blocks("next")
          .slice(HAD.next)
          .map(b => b.image),
      ).toEqual(["assets/new.svg", "assets/last.svg", "assets/both.svg"]);
    }));

  test.each(["马上存", "又挪了别的块再存"])(
    "两个标签页把同一个复制来的块粘到同一页，一个先存了，另一个%s：后存的那份也留下，它上面改的字、挪的位置都在，先存的那份不动",
    then =>
      withTwo(async (desk, other) => {
        const card = await copied("summary", "c1-head");
        for (const on of [tab, other]) {
          await on.go("next");
          await on.hold(card);
          await on.paste();
          await until("粘上", async () => (await on.ui.picked()) !== null);
          await on.settled();
        }
        const id = (await tab.ui.picked())!;
        await tab.key("ArrowRight");
        await tab.retype("next", id, MINE);
        await other.save();
        await other.saved();
        const theirs = desk.blocks("next").at(-1)!;
        if (then !== "马上存") await tab.nudge("next", "contact");
        await tab.save();
        await tab.saved();
        const [first, second] = desk.blocks("next").slice(HAD.next);
        expect(desk.blocks("next").length).toBe(HAD.next + 2);
        expect(first).toEqual(theirs);
        expect(second!.id).not.toBe(first!.id);
        expect([second!.tbox, second!.bbox[0]]).toEqual([MINE, first!.bbox[0] + 1]);
      }),
  );

  const bringing = (ids: readonly string[], act: (desk: Desk, made: string[]) => Promise<void>) =>
    Desk.use(
      async other => {
        await tab.visit(other.url);
        const cards: string[] = [];
        for (const id of ids) cards.push(await copied("next", id));
        await withDesk(async desk => {
          await tab.go("next");
          const made: string[] = [];
          for (const card of cards) {
            const before = await tab.on("next"),
              fresh = async () => (await tab.on("next")).filter(id => !before.includes(id));
            await tab.hold(card);
            await tab.paste();
            await until("粘上", async () => (await fresh()).length === 1);
            await tab.settled();
            made.push(...(await fresh()));
          }
          await act(desk, made);
        });
      },
      dir => {
        mkdirSync(join(dir, "assets/web"), { recursive: true });
        for (const name of ["theirs.svg", "stay.svg"])
          writeFileSync(join(dir, "assets", name), Buffer.from(drawing(name), "base64"));
        writeFileSync(
          join(dir, "assets/web/theirs.html"),
          '<!doctype html><p>一</p><script src="theirs.js"></script>',
        );
        writeFileSync(join(dir, "assets/web/theirs.js"), "1");
        rewrite(dir, "pages/05-next.forge", raw =>
          ["zh", "en"].forEach(lang =>
            raw[lang].blocks.push(
              { id: "pic", image: "assets/theirs.svg", bbox: [100, 300, 90, 60] },
              { id: "web", html: "assets/web/theirs.html", bbox: [300, 300, 100, 60] },
              { id: "own", image: "assets/stay.svg", bbox: [500, 300, 90, 60] },
            ),
          ),
        );
      },
    );

  test("从别的稿子粘来的图和网页，没保存就撤掉：assets/ 里不留它们，留下的那张和本来就有的在", () =>
    bringing(["own", "pic", "web"], async desk => {
      expect(
        kept(desk, "theirs.svg", "web/theirs.html", "web/theirs.js", "logo.svg", "stay.svg"),
      ).toHaveLength(5);
      await tab.undo();
      await tab.undo();
      await tab.save();
      await tab.saved();
      await until("用不上的收走", async () => kept(desk, "theirs.svg", "web").length === 0);
      expect(kept(desk, "stay.svg", "logo.svg")).toEqual(["stay.svg", "logo.svg"]);
      expect(
        desk
          .blocks("next")
          .slice(HAD.next)
          .map(b => b.image),
      ).toEqual(["assets/stay.svg"]);
    }));

  test("从别的稿子粘来的图，没保存就拖一张新图换掉它：assets/ 里只留新的那张", () =>
    bringing(["pic"], async (desk, [id]) => {
      expect(kept(desk, "theirs.svg")).toEqual(["theirs.svg"]);
      const before = await tab.unsaved();
      await tab.holdPicture("mine.svg", drawing("mine.svg"), "image/svg+xml");
      await tab.dropOn(id!);
      await until("图换上了", async () => (await tab.unsaved()) > before);
      await tab.settled();
      await tab.save();
      await tab.saved();
      await until("用不上的收走", async () => kept(desk, "theirs.svg").length === 0);
      expect(kept(desk, "mine.svg", "logo.svg")).toEqual(["mine.svg", "logo.svg"]);
      expect(
        desk
          .blocks("next")
          .slice(HAD.next)
          .map(b => b.image),
      ).toEqual(["assets/mine.svg"]);
    }));

  test("服务说改名做不成、页面还在核对有哪些页：这一步不算完；一完就说得出为什么", () =>
    withDesk(
      async desk => {
        await tab.key("m");
        await tab.ui.pressThumb(1);
        await tab.ui.command("layout-rename");
        const list = desk.shut("/api/edit"),
          asked = desk.shut("/api/preview", "after");
        await tab.run(`(() => { const name = document.activeElement; name.value = '   '; })()`);
        await tab.press("Enter");
        asked();
        await Bun.sleep(300);
        expect(await tab.run(`!!window.DECK.ed.waiting()`)).toBe(true);
        list();
        await tab.settled();
        expect(await tab.ui.toast()).toBe("版式的新名字是空的，写一个名字");
      },
      dir => rewrite(dir, "deck.forge", raw => (raw.layouts = { 内页: { zh: [], en: [] } })),
    ));
});
