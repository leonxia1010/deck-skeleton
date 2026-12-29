import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { cleanUp, hasChrome, until } from "../harness.ts";
import { block, Hands, META } from "./hands.ts";

let hands: Hands;
const choose = (id: string) =>
  hands.run(
    `window.DECK.shell.select(window.DECK.current().el.querySelector('.b[data-id="${id}"]'))`,
  );
const askBox = (): Promise<{ open: boolean; words: string; about: string[] }> =>
  hands.run(
    `(() => { const n = document.querySelector('.fe-ask'); return { open: n.classList.contains('open'), words: n.querySelector('textarea')?.value ?? "", about: [...n.querySelectorAll('.fe-ref > span')].map(x => x.textContent) }; })()`,
  );
const type = async (text: string) => {
  for (const letter of text) await hands.key(letter);
};

describe.skipIf(!hasChrome())("面板、浮动条、查找和问 AI（真浏览器）", () => {
  beforeAll(async () => {
    hands = await Hands.open();
  });
  afterAll(async () => {
    await hands?.close();
    cleanUp();
  });

  test.each([
    [1280, 900],
    [1280, 720],
    [1000, 700],
    [860, 640],
  ])("%d×%d 的窗口，开着批注：选中哪块字，浮动条都不盖住它", (width, height) =>
    hands.withDeck(async () => {
      try {
        await hands.size(width, height);
        await hands.ui.openPanel("comments");
        await Bun.sleep(500);
        const hidden: string[] = [];
        for (const page of ["summary", "next", "stores"]) {
          await hands.go(page);
          const ids: string[] = await hands.run(
            `[...window.DECK.current().el.querySelectorAll('.b[data-id]:not([data-master])')].filter(n => n.querySelector(':scope > .tb') && n.textContent.trim()).map(n => n.dataset.id)`,
          );
          for (const id of ids) {
            await choose(id);
            await Bun.sleep(30);
            if ((await hands.ui.floating()) && (await hands.ui.floatingCovers(id)).words)
              hidden.push(`${page} ${id}`);
          }
        }
        expect(hidden).toEqual([]);
      } finally {
        await hands.size(1280, 900);
      }
    }),
  );

  test("收起、打开左栏和右边的面板，隔多久都行：停下来以后，缩放写的就是真的缩放", () =>
    hands.withDeck(async () => {
      await hands.chrome.call(
        "Emulation.setEmulatedMedia",
        { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] },
        hands.session,
      );
      await hands.go("summary");
      const zoom = () =>
        hands.run(
          `(() => { const n = window.DECK.current().el; return [document.querySelector('[data-cmd=menu-zoom]').textContent, Math.round(n.getBoundingClientRect().width / n.offsetWidth * 100) + '%']; })()`,
        );
      const seen = new Set<string>();
      const steps = ["view-rail-toggle", "view-right-toggle"];
      for (const gap of [0, 60, 150, 600]) {
        for (const id of [...steps, ...steps]) {
          await hands.click(`#fe [data-cmd=${id}]`);
          await Bun.sleep(gap);
          if (gap !== 600) continue;
          const [said, real] = await zoom();
          expect(said).toBe(real);
          seen.add(real);
        }
        await Bun.sleep(700);
        const [said, real] = await zoom();
        expect([gap, said]).toEqual([gap, real]);
      }
      expect(seen.size).toBeGreaterThan(1);
      await hands.chrome.call("Emulation.setEmulatedMedia", { features: [] }, hands.session);
    }));

  test("问 AI 写到一半按 Esc：提示这句没发出去，点「接着写」原样回来；去问别的块，框是空的", () =>
    hands.withDeck(async () => {
      await hands.go("summary");
      await choose("title");
      await hands.key("/");
      await type("abc");
      const { about } = await askBox();
      expect((await askBox()).words).toBe("abc");
      await hands.key("Escape");
      expect([(await askBox()).open, await hands.ui.toast()]).toEqual([
        false,
        "这句没发出去接着写",
      ]);
      await hands.go("next");
      await choose("steps");
      await hands.key("/");
      expect(await askBox()).toMatchObject({ open: true, words: "" });
      await hands.key("Escape");
      await hands.go("summary");
      await choose("title");
      await hands.key("/");
      await type("abc");
      await hands.key("Escape");
      await hands.go("next");
      await hands.click("#toast .fe-way");
      expect([await hands.here(), await askBox()]).toEqual([
        "summary",
        { open: true, words: "abc", about },
      ]);
      await type("d");
      expect((await askBox()).words).toBe("abcd");
      await hands.key("Escape");
    }));

  test("查找卡片里按 Tab：从「查找」到「替换为」", () =>
    hands.withDeck(async () => {
      await hands.key("f", META);
      await type("12");
      await hands.key("Tab");
      await type("7");
      expect(
        await hands.run(
          `[document.activeElement.placeholder, ...[...document.querySelectorAll('#fe-find input[type=text]')].map(n => n.value)]`,
        ),
      ).toEqual(["替换为", "12", "7"]);
    }));

  test("「换这一处」：亮着的那处在别的页，画布先翻过去，换的就是画布上选着的那块", () =>
    hands.withDeck(async dir => {
      await hands.go("next");
      await hands.key("f", META);
      await type("12");
      await until("查到", async () => (await hands.ui.findHits()).length > 1);
      const lit = (): Promise<string> =>
        hands.run(`document.querySelector('#fe-find .fe-hit.on').textContent`);
      await hands.key("Tab");
      await type("77");
      for (let round = 0; round < 2; round++) {
        const page = Number(/^第 (\d+) 页/.exec(await lit())![1]);
        const left = (await hands.ui.findHits()).length;
        await hands.click("#fe-find [data-cmd=find-replace-one]");
        await until("少了一处", async () => (await hands.ui.findHits()).length === left - 1);
        await hands.settled();
        expect(await hands.run(`window.DECK.current().index + 1`)).toBe(page);
        expect(await hands.words((await hands.ui.picked())!)).toContain("77");
        await hands.go("next");
      }
      await hands.key("s", META);
      await hands.saved();
      expect(
        JSON.stringify([block(dir, "02-summary", "title"), block(dir, "02-summary", "c1-fig")]),
      ).toContain("77");
    }));
});
