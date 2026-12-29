import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { asUri, Chrome, evaluate, openPage } from "../src/deck/chrome.ts";
import { cleanUp, hasChrome, newDeck, tempDir, until } from "./harness.ts";

afterAll(cleanUp);

describe.skipIf(!hasChrome())("旧骨架的稿子翻页和讲者视图同步不变（真浏览器）", () => {
  let chrome: Chrome, session: string;
  const run = (js: string) => evaluate(chrome, session, js);

  beforeAll(async () => {
    chrome = Chrome.open(tempDir("deck-nav-chrome-"));
    session = await openPage(chrome);
  });
  afterAll(async () => {
    await chrome?.close();
  });

  test("方向键、空格、下一页按钮一下翻一页；讲者视图发来的页号照跳", async () => {
    await using deck = newDeck();
    deck.run("build");
    await chrome.call("Page.navigate", { url: asUri(deck.path("index.html")) }, session);
    await until("页面拼好", () =>
      run(`document.readyState === 'complete' && !!window.DECK && !!window.DECK.current`),
    );
    const key = (k: string) =>
      run(
        `(document.body.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, bubbles: true, cancelable: true })), window.DECK.current().index)`,
      );
    expect(
      await run(
        `[window.DECK.current().index, typeof window.DECK.step, typeof window.DECK.stepAt]`,
      ),
    ).toEqual([0, "undefined", "undefined"]);
    expect(await key("ArrowRight")).toBe(1);
    expect(await key(" ")).toBe(2);
    expect(
      await run(`(document.getElementById('next').click(), window.DECK.current().index)`),
    ).toBe(3);
    expect(await key("ArrowLeft")).toBe(2);
    expect(
      await run(`(document.getElementById('prev').click(), window.DECK.current().index)`),
    ).toBe(1);
    const go = (index: number) =>
      `(dispatchEvent(new MessageEvent('message', { source: window, data: { kind: 'deck-pv', deck: window.DECK.id, type: 'go', index: ${index}, lang: window.DECK.current().lang } })), window.DECK.current().index)`;
    expect(await run(go(3))).toBe(3);
    expect(await run(go(0))).toBe(0);
  });
});
