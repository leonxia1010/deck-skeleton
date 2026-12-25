import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { cleanUp, hasChrome } from "../harness.ts";
import { Hands } from "./hands.ts";

let hands: Hands;
const choose = (id: string) => hands.run(`window.DECK.shell.select(window.DECK.current().el.querySelector('.b[data-id="${id}"]'))`);

describe.skipIf(!hasChrome())("面板、浮动条、查找和问 AI（真浏览器）", () => {
  beforeAll(async () => {
    hands = await Hands.open();
  });
  afterAll(async () => {
    await hands?.close();
    cleanUp();
  });

  test.each([[1280, 900], [1280, 720], [1000, 700], [860, 640]])("%d×%d 的窗口，开着批注：选中哪块字，浮动条都不盖住它", (width, height) =>
    hands.withDeck(async () => {
      try {
        await hands.size(width, height);
        await hands.ui.openPanel("comments");
        await Bun.sleep(500);
        const hidden: string[] = [];
        for (const page of ["summary", "next", "stores"]) {
          await hands.go(page);
          const ids: string[] = await hands.run(`[...window.DECK.current().el.querySelectorAll('.b[data-id]:not([data-master])')].filter(n => n.querySelector(':scope > .tb') && n.textContent.trim()).map(n => n.dataset.id)`);
          for (const id of ids) {
            await choose(id);
            await Bun.sleep(30);
            if ((await hands.ui.floating()) && (await hands.ui.floatingCovers(id)).words) hidden.push(`${page} ${id}`);
          }
        }
        expect(hidden).toEqual([]);
      } finally {
        await hands.size(1280, 900);
      }
    }));
});
