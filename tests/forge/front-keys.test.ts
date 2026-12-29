import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { cleanUp, hasChrome, until } from "../harness.ts";
import { block, blockIn, Hands, META, outside, read } from "./hands.ts";

let hands: Hands;
const TITLE = "三月前签下上海四个铺位";

describe.skipIf(!hasChrome())("按键只给眼前的东西（真浏览器）", () => {
  beforeAll(async () => {
    hands = await Hands.open();
  });
  afterAll(async () => {
    await hands?.close();
    cleanUp();
  });
  const withDeck: Hands["withDeck"] = (body, prep) => hands.withDeck(body, prep);
  const typeAtEnd = async (page: string, id: string) => {
    await hands.go(page);
    await hands.pick(id, 0.1, 0.5, 2);
    await hands.key("End");
  };

  test("打字时按 ⌘S：存好了，光标还在原来的字里；接着按退格只删一个字，按 l 打出 l，不换语言", () =>
    withDeck(async dir => {
      await typeAtEnd("next", "title");
      await hands.key("x");
      await hands.key("s", META);
      await hands.key("Backspace");
      expect(await hands.words("title")).toBe(TITLE);
      await hands.key("y");
      await hands.key("s", META);
      await hands.key("l");
      expect([await hands.words("title"), await hands.lang()]).toEqual([`${TITLE}yl`, "zh"]);
      await until("存进文件", async () => block(dir, "05-next", "title").tbox !== TITLE);
      await Bun.sleep(1500);
      await hands.key("m");
      expect([await hands.words("title"), await hands.ui.inMaster()]).toEqual([
        `${TITLE}ylm`,
        false,
      ]);
      await hands.key("s", META);
      await until("都存进文件", async () => block(dir, "05-next", "title").tbox === `${TITLE}ylm`);
      await hands.key("Escape");
      await hands.saved();
      expect([await hands.words("title"), await hands.ui.picked()]).toEqual([
        `${TITLE}ylm`,
        "title",
      ]);
    }));

  test("正在存的时候接着打字：存进去的是按 ⌘S 那一刻的，后打的还算没保存，再存一次也进文件", () =>
    withDeck(async dir => {
      await typeAtEnd("next", "title");
      await hands.run(
        `(() => { const send = window.fetch; window.fetch = (url, how) => new Promise(go => setTimeout(go, how && url === "api/edit" ? 1200 : 0)).then(() => send(url, how)); })()`,
      );
      await hands.key("x");
      await hands.key("s", META);
      await hands.key("y");
      await hands.key("Escape");
      await until("第一次存完", () => hands.run(`!window.DECK.busy()`));
      await hands.settled();
      expect([
        block(dir, "05-next", "title").tbox,
        await hands.words("title"),
        await hands.unsaved(),
      ]).toEqual([`${TITLE}x`, `${TITLE}xy`, 1]);
      await hands.key("s", META);
      await hands.saved();
      expect(block(dir, "05-next", "title").tbox).toBe(`${TITLE}xy`);
    }));

  test("上一次还没存完又按了 ⌘S：存完接着存，不会漏掉后打的，光标也还在字里", () =>
    withDeck(async dir => {
      await typeAtEnd("next", "title");
      await hands.run(
        `(() => { const send = window.fetch; window.fetch = (url, how) => new Promise(go => setTimeout(go, how && url === "api/edit" ? 800 : 0)).then(() => send(url, how)); })()`,
      );
      await hands.key("x");
      await hands.key("s", META);
      await hands.key("y");
      await hands.key("s", META);
      await until(
        "两次都存进文件",
        async () => block(dir, "05-next", "title").tbox === `${TITLE}xy`,
      );
      await hands.key("z");
      expect(await hands.words("title")).toBe(`${TITLE}xyz`);
    }));

  test("一段里有几种样子的字：存完接着改，各自的样子不串；⌘Z 能退回存之前打的字", () =>
    withDeck(
      async dir => {
        await typeAtEnd("next", "title");
        await hands.run(
          `(() => { const n = document.createTreeWalker(window.DECK.current().el.querySelector('.b[data-id="title"] .tb'), 4).nextNode(); getSelection().setBaseAndExtent(n, 0, n, 2); })()`,
        );
        await hands.key("i", META);
        await hands.key("s", META);
        await until("存进文件", async () =>
          Array.isArray(block(dir, "05-next", "title").tbox.runs),
        );
        await hands.key("End");
        await hands.key("x");
        await hands.key("s", META);
        await until("又存进文件", async () =>
          JSON.stringify(block(dir, "05-next", "title")).includes("铺位x"),
        );
        expect(block(dir, "05-next", "title").tbox).toEqual({
          runs: [
            { text: "三月", st: "underline, italic" },
            { text: "前", st: "underline" },
            { text: "签下上海" },
            { text: "四个铺位x", st: "bold" },
          ],
        });
        await hands.key("z", META);
        expect(await hands.words("title")).toBe(TITLE);
        await hands.key("Escape");
        await hands.key("s", META);
        await hands.saved();
        expect(
          block(dir, "05-next", "title")
            .tbox.runs.map((run: { text: string }) => run.text)
            .join(""),
        ).toBe(TITLE);
      },
      dir =>
        outside(dir, "05-next", raw => {
          blockIn(raw.zh.blocks, "title").tbox = {
            runs: [
              { text: "三月前", st: "underline" },
              { text: "签下上海" },
              { text: "四个铺位", st: "bold" },
            ],
          };
        }),
    ));

  test("上一次存完的重读还在路上，又写了讲稿、又存了：晚到的旧内容不会冲掉刚打的字", () =>
    withDeck(async dir => {
      await typeAtEnd("summary", "sub");
      await hands.run(
        `(() => { const send = window.fetch; let waits = [1800, 3000]; window.fetch = async (url, how) => { const answer = await send(url, how); if (String(url).startsWith("api/page")) await new Promise(go => setTimeout(go, waits.shift() ?? 0)); return answer; }; })()`,
      );
      await hands.key("x");
      await hands.key("s", META);
      await until("字存进文件", async () => block(dir, "02-summary", "sub").tbox.endsWith("x"));
      await hands.key("Escape");
      await hands.key("Escape");
      await hands.clickAt(await hands.ui.noteCentre(0));
      await hands.key("End");
      await hands.key("x");
      await hands.key("s", META);
      await until("讲稿存进文件", async () =>
        read(dir, "02-summary").zh.notes[0].text.endsWith("。x"),
      );
      await Bun.sleep(1800);
      await hands.key("l");
      expect(await hands.run(`document.activeElement.value`)).toBe(
        "先说结论：明年开 12 家，八家在华东。xl",
      );
      await Bun.sleep(1800);
      await hands.key("s", META);
      await until("后打的也存进文件", async () =>
        read(dir, "02-summary").zh.notes[0].text.endsWith("。xl"),
      );
    }));

  test("往没有字的形状里打字、写讲稿时按 ⌘S：也都留在原处接着打", () =>
    withDeck(async dir => {
      await hands.go("summary");
      await hands.pick("c1", 0.02, 0.98);
      await hands.key("Enter");
      await until("光标进了形状", () =>
        hands.run(`!!document.activeElement.closest('[data-id="c1"]')`),
      );
      await hands.key("s", META);
      await hands.key("l");
      await hands.key("s", META);
      await hands.key("b");
      expect([await hands.words("c1"), await hands.lang()]).toEqual(["lb", "zh"]);
      await hands.key("s", META);
      await until("形状里的字存进文件", async () => block(dir, "02-summary", "c1").rect === "lb");
      await hands.key("Escape");
      await hands.key("Escape");
      await hands.clickAt(await hands.ui.noteCentre(0));
      await hands.key("End");
      await hands.key("x");
      await hands.key("s", META);
      await hands.key("l");
      expect([await hands.run(`document.activeElement.value`), await hands.lang()]).toEqual([
        "先说结论：明年开 12 家，八家在华东。xl",
        "zh",
      ]);
      await until("讲稿存进文件", async () =>
        /。xl?$/.test(read(dir, "02-summary").zh.notes[0].text),
      );
      await hands.key("s", META);
      await until("后打的也存进文件", async () =>
        read(dir, "02-summary").zh.notes[0].text.endsWith("。xl"),
      );
    }));
});
