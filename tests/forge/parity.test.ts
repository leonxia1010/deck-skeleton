import { afterAll, describe, expect, test } from "bun:test";
import { readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { asUri, Chrome, evaluate, openPage } from "../../src/deck/chrome.ts";
import { cleanUp, copyDemo, hasChrome, REPO, spawn, tempDir } from "../harness.ts";

afterAll(cleanUp);

async function inBrowser<T>(blocks: object[], script: string): Promise<T> {
  const dir = tempDir("forge-parity-");
  copyDemo(dir);
  for (const file of readdirSync(join(dir, "pages"))) rmSync(join(dir, "pages", file));
  writeFileSync(
    join(dir, "pages", "01-only.forge"),
    JSON.stringify({ master: false, zh: { title: "页", blocks }, en: { title: "页", blocks } }),
  );
  const done = spawn([process.execPath, join(REPO, "src", "forge", "cli.ts"), "build", dir], dir);
  expect([done.code, done.err]).toEqual([0, ""]);
  const chrome = Chrome.open(tempDir("forge-parity-chrome-"));
  try {
    const s = await openPage(chrome);
    await chrome.call("Page.navigate", { url: asUri(join(dir, "index.html")) }, s);
    await chrome.wait("Page.loadEventFired", s);
    await evaluate(chrome, s, "document.fonts.ready");
    return await evaluate(chrome, s, script);
  } finally {
    await chrome.close();
  }
}

describe.skipIf(!hasChrome())("forge 网页和 PowerPoint 一样", () => {
  test("翻过、转过的形状里的字和没翻没转的折在一样的地方", async () => {
    const text = "上下翻的箭头里一段要折好几行的字";
    const S = { fill: "#accent1", st: "11pt, #bg1", alignment: "center", v_alignment: "center" };
    const lines = await inBrowser<Record<string, number>>(
      [
        { id: "plain", arrow: text, direction: "up", bbox: [40, 40, 90, 160], ...S },
        { id: "flip", arrow: text, direction: "down", flip: "v", bbox: [160, 40, 90, 160], ...S },
        { id: "turn", arrow: text, direction: "up", rot: 30, bbox: [280, 40, 90, 160], ...S },
        {
          id: "group",
          group: [{ id: "inner", arrow: text, direction: "up", bbox: [0, 0, 90, 160], ...S }],
          local_coord: true,
          flip: "h",
          bbox: [400, 40, 90, 160],
        },
      ],
      `Object.fromEntries([...document.querySelectorAll('.slide[lang="zh"] .b[data-kind="arrow"]')].map(b => [b.dataset.id, b.querySelectorAll('.p br').length]))`,
    );
    expect(lines.plain).toBeGreaterThan(1);
    expect(lines).toEqual({
      plain: lines.plain!,
      flip: lines.plain!,
      turn: lines.plain!,
      inner: lines.plain!,
    });
  }, 60_000);
});
