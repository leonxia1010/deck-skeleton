import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { Chrome } from "../../src/deck/chrome.ts";
import { cleanUp, hasChrome, tempDir, until } from "../harness.ts";
import { readPptx } from "../pptx.ts";
import { Desk, Tab } from "./desk.ts";

let chrome: Chrome, tab: Tab;
const fileOf = (desk: Desk, end: string) => join(desk.dir, basename(desk.dir) + end);
const ended = () =>
  until(
    "导出完",
    async () => {
      const said = await tab.ui.exportEnd();
      return said.length > 0 && said;
    },
    90,
  );
const face = (words: string) =>
  until(`按钮上写着「${words}」`, async () =>
    (await tab.ui.faceOf("menu-export"))?.startsWith(words),
  );

describe.skipIf(!hasChrome())("在改稿页面上导出（真浏览器）", () => {
  beforeAll(async () => {
    chrome = Chrome.open(tempDir("forge-export-chrome-"));
    tab = await Tab.open(chrome);
  });
  afterAll(async () => {
    await chrome?.close();
    cleanUp();
  });
  const withDesk = (run: (desk: Desk) => Promise<void>, prepare?: (dir: string) => void) =>
    Desk.use(async desk => {
      await tab.visit(desk.url);
      try {
        await run(desk);
      } finally {
        await tab.run(`window.DECK.ed.discard().then(() => (window.DECK.setVersion('internal')))`);
      }
    }, prepare);

  test("导出的是正在看的版本和语言；对外版能勾带讲稿，勾了提醒只给自己人；对内版和 PDF 没有这个勾", () =>
    withDesk(async desk => {
      const plain = { notes: false, said: [], go: "导出" };
      await tab.ui.command("export-pptx");
      expect(await tab.ui.exportDialog()).toEqual({
        ...plain,
        title: "导出 PPTX",
        facts: ["版本对内", "语言中文"],
      });
      await tab.key("Escape");
      await tab.run(`window.DECK.setVersion('external')`);
      await tab.speak("en");
      await tab.ui.command("export-pdf");
      expect(await tab.ui.exportDialog()).toEqual({
        ...plain,
        title: "导出 PDF",
        facts: ["版本对外", "语言EN"],
      });
      await tab.key("Escape");
      await tab.ui.command("export-web");
      expect(await tab.ui.exportDialog()).toEqual({
        ...plain,
        title: "导出网页",
        facts: ["版本对外", "语言中文、EN"],
        notes: true,
      });
      await tab.key("Escape");
      await tab.ui.command("export-pptx");
      await tab.ui.command("export-notes");
      expect(await tab.ui.exportDialog()).toEqual({
        title: "导出 PPTX",
        facts: ["版本对外", "语言EN"],
        notes: true,
        said: ["带讲稿的文件只给自己人。发给客户的用不带讲稿的对外版"],
        go: "导出",
      });
      await tab.ui.command("export-go");
      const file = fileOf(desk, "-en-with-notes.pptx"),
        said = await ended();
      expect(said).toEqual([
        basename(file),
        `${basename(file)} 里带着讲稿，只给自己人。发给客户的用不带讲稿的对外版`,
        "在访达里显示",
      ]);
      expect(readPptx(file).slides.some(slide => slide.notes)).toBe(true);
      expect(await tab.ui.faceOf("menu-export")).toBe("导出");
    }));

  test("有没保存的改动：先说有几处，按「保存并导出」存好了再转，转出来的是新的", () =>
    withDesk(async desk => {
      await tab.retype("summary", "title", "刚改还没存");
      await tab.ui.command("export-pptx");
      expect(await tab.ui.exportDialog()).toMatchObject({
        said: ["有 1 处没保存"],
        go: "保存并导出",
      });
      expect(desk.words("summary", "title")).not.toBe("刚改还没存");
      await tab.ui.command("export-go");
      await ended();
      expect([desk.words("summary", "title"), await tab.unsaved()]).toEqual(["刚改还没存", 0]);
      expect(JSON.stringify(readPptx(fileOf(desk, "-internal.pptx")).slides)).toContain(
        "刚改还没存",
      );
    }));

  test("没存上就不导出：那一处还在页面上，没有文件出来", () =>
    withDesk(async desk => {
      await tab.retype("summary", "title", "我改的");
      const open = desk.shut("/api/since");
      desk.outsideWords("summary", "title", "外面改的");
      await tab.ui.command("export-pptx");
      await tab.ui.command("export-go");
      await until("说没导出", async () =>
        String(await tab.ui.shownToast()).includes("没存上，所以没导出"),
      );
      open();
      expect([
        await tab.unsaved(),
        await tab.ui.exportEnd(),
        existsSync(fileOf(desk, "-internal.pptx")),
      ]).toEqual([1, [], false]);
    }));

  test("导出的时候按钮上写着在导出什么，页面照样能改能存；重新打开页面还看得到进度；好了能在访达里显示", async () => {
    const bin = tempDir("forge-bin-"),
      log = join(bin, "log"),
      before = process.env.PATH;
    writeFileSync(join(bin, "open"), `#!/bin/sh\nprintf '%s\\n' "$@" >> "${log}"\n`);
    chmodSync(join(bin, "open"), 0o755);
    const go = join(bin, "go"),
      browser = join(bin, "browser"),
      chromeBefore = process.env.CHROME!;
    writeFileSync(
      browser,
      `#!/bin/sh\nwhile [ ! -e "${go}" ]; do sleep 0.1; done\nexec "${chromeBefore}" "$@"\n`,
    );
    chmodSync(browser, 0o755);
    try {
      await withDesk(async desk => {
        Object.assign(process.env, { PATH: `${bin}:${before}`, CHROME: browser });
        await tab.ui.command("export-pdf");
        await tab.ui.command("export-go");
        await face("正在导出 PDF，");
        expect(await tab.ui.exportDialog()).toBe(null);
        await tab.retype("summary", "title", "边导出边改");
        await tab.save();
        await tab.saved();
        expect(desk.words("summary", "title")).toBe("边导出边改");
        await tab.visit(desk.url);
        await face("正在导出 PDF，");
        expect(await tab.ui.isOff("export-pptx")).toBe(true);
        writeFileSync(go, "");
        const file = fileOf(desk, "-internal.pdf");
        expect(await ended()).toEqual([
          basename(file),
          "这一份带着只给对内看的内容，不要发给客户",
          "在访达里显示",
        ]);
        expect(await tab.ui.isOff("export-pptx")).toBe(false);
        await tab.ui.command("export-reveal");
        await until("访达收到了", async () => existsSync(log));
        expect(readFileSync(log, "utf8")).toBe(`-R\n${file}\n`);
      });
    } finally {
      writeFileSync(go, "");
      Object.assign(process.env, { PATH: before, CHROME: chromeBefore });
    }
  });

  test("转不出来：说清原因，能再导出一次", () =>
    withDesk(async desk => {
      const file = fileOf(desk, "-internal.pptx");
      writeFileSync(file, "");
      chmodSync(file, 0o444);
      await tab.ui.command("export-pptx");
      await tab.ui.command("export-go");
      expect(await ended()).toEqual([
        "PPTX 没导出来",
        `写不了 ${file}：没有写权限。把这个文件和它所在的文件夹改成可以写，再试一次`,
        "再导出一次",
      ]);
    }));
});
