import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Chrome } from "../../src/deck/chrome.ts";
import { cleanUp, hasChrome, REPO, tempDir, until } from "../harness.ts";
import { PNG_BASE64 } from "../template.ts";
import { Desk, META, Tab } from "./desk.ts";
import { rewrite } from "./service.ts";

const PICTURE = "assets/pic.png", WEB = "assets/web/demo.html", STILL = "assets/web/demo.png";
const withFiles = (dir: string) => {
  mkdirSync(join(dir, "assets", "web"), { recursive: true });
  writeFileSync(join(dir, WEB), "<!doctype html><p>一</p>");
  for (const file of [PICTURE, STILL]) writeFileSync(join(dir, file), Buffer.from(PNG_BASE64, "base64"));
};
const MINE = "用户的标题", THEIRS = "别处的标题";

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
  test.each(Object.keys(BETWEEN))("改了标题没存，别处也改了同一个标题，中间%s：保存时问用哪一份，文件里别处的字还在", between =>
    withDesk(async desk => {
      await tab.retype("summary", "title", MINE);
      desk.outsideWords("summary", "title", THEIRS);
      await BETWEEN[between]!(desk);
      await tab.save();
      const said = await clash();
      expect([said, desk.words("summary", "title")]).toEqual([expect.stringContaining(`别处也改了同一块字`), THEIRS]);
      expect(said).toContain(`文件里的${THEIRS}你改的${MINE}`);
      await tab.ui.command("clash-mine");
      await tab.saved();
      expect(desk.words("summary", "title")).toBe(MINE);
    }));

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
      await until("换成文件里的", async () => (await tab.words("summary", "title")) === THEIRS && (await tab.unsaved()) === 0);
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
      await tab.run(`(() => { document.activeElement.select(); document.execCommand('insertText', false, '33'); })()`);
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
      expect([desk.words("summary", "sub"), desk.blocks("summary").find(b => b.id === "sub")!.st]).toEqual([THEIRS, expect.stringContaining("33pt")]);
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
      expect(await until("说撤不撤得了", async () => (await tab.ui.toast())?.includes("改动历史") && tab.ui.toast())).toContain("没保存的都撤完了，存过的在改动历史里撤");
      expect(now).not.toEqual(was);
      expect(await tab.frame("summary", "c1")).toEqual(now);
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
      expect([desk.words("summary", "title"), await tab.words("summary", "title"), await tab.words("summary", "sub"), await tab.unsaved()]).toEqual(["存到一半再改标题", "存到一半再改标题", "存到一半又改的", 0]);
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
        await until(`第 ${count} 张粘上`, async () => (await tab.unsaved()) === count);
        await tab.settled();
      }
      await tab.key("d", META);
      await tab.settled();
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
    withDesk(async () => {
      await tab.go("sales");
      await tab.pick("web");
      await tab.key("d", META);
      await tab.settled();
      expect(await tab.unsaved()).toBe(1);
      await allDrawn("sales", 1 + 5);
    }, dir => {
      withFiles(dir);
      rewrite(dir, "deck.forge", raw => raw.master.zh.push({ id: "badge", image: PICTURE, bbox: [10, 10, 30, 30] }));
      rewrite(dir, "pages/04-sales.forge", raw => raw.zh.blocks.push({ id: "pic", image: PICTURE, bbox: [100, 300, 60, 40] }, { id: "pic2", image: PICTURE, bbox: [200, 300, 60, 40] }, { id: "web", html: WEB, poster: STILL, bbox: [300, 300, 100, 60] }));
    }));
});
