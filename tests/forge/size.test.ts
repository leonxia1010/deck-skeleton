import { afterAll, describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { asUri, Chrome, evaluate, openPage } from "../../src/deck/chrome.ts";
import {
  builtConfig,
  cleanUp,
  copyDemo,
  hasChrome,
  newDeck,
  REPO,
  spawn,
  tempDir,
} from "../harness.ts";
import { overviewThumbs, Ui } from "./ui.ts";

afterAll(cleanUp);

const CLI = join(REPO, "src", "forge", "cli.ts");
const POPPLER = !!Bun.which("pdftotext");

function forgeDeck(width: number, height: number): string {
  const dir = tempDir("forge-size-");
  copyDemo(dir);
  const file = join(dir, "deck.forge");
  writeFileSync(
    file,
    readFileSync(file, "utf8")
      .replace('"width": 960', `"width": ${width}`)
      .replace('"height": 540', `"height": ${height}`),
  );
  return dir;
}

function cli(dir: string, ...args: string[]): string {
  const done = spawn([process.execPath, CLI, ...args, dir], dir);
  expect([done.code, done.err]).toEqual([0, ""]);
  return done.out;
}

async function placed(
  html: string,
  window: readonly [number, number],
): Promise<{ slide: number[]; thumb: number }> {
  const chrome = Chrome.open(tempDir("forge-size-chrome-"));
  try {
    const s = await openPage(chrome);
    await chrome.call(
      "Emulation.setDeviceMetricsOverride",
      { width: window[0], height: window[1], deviceScaleFactor: 1, mobile: false },
      s,
    );
    await chrome.call("Page.navigate", { url: asUri(html) }, s);
    await chrome.wait("Page.loadEventFired", s);
    const run = (js: string) => evaluate(chrome, s, js);
    const slide = await run(
      `(() => { window.DECK.fit(); const r = window.DECK.current().el.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round); })()`,
    );
    await new Ui(run).command("show-bar-overview");
    const thumb = await run(
      `(() => { const t = ${overviewThumbs}[0].getBoundingClientRect(); return Math.round(t.height / t.width * 1000) / 1000; })()`,
    );
    return { slide, thumb };
  } finally {
    await chrome.close();
  }
}

describe.skipIf(!hasChrome())("页面不是 960×540 时放映和 PDF 照稿子的尺寸", () => {
  test("720×540 的稿子在 1600×900 的窗口里居中放，总览的缩略图也是 4:3", async () => {
    const dir = forgeDeck(720, 540);
    cli(dir, "build");
    expect(builtConfig(readFileSync(join(dir, "index.html"), "utf8")).size).toEqual([1440, 1080]);
    expect(await placed(join(dir, "index.html"), [1600, 900])).toEqual({
      slide: [200, 0, 1200, 900],
      thumb: 0.75,
    });
  }, 60_000);

  test("1280×720 的稿子整页放进窗口，不超出", async () => {
    const dir = forgeDeck(1280, 720);
    cli(dir, "build");
    expect((await placed(join(dir, "index.html"), [1600, 900])).slide).toEqual([0, 0, 1600, 900]);
  }, 60_000);

  test("旧骨架的稿子不写尺寸，照旧按 1920×1080 放", async () => {
    await using deck = newDeck();
    deck.runOk("build");
    const html = deck.path("index.html");
    expect(builtConfig(deck.read("index.html")).size).toBeUndefined();
    expect(await placed(html, [1000, 1000])).toEqual({ slide: [0, 219, 1000, 563], thumb: 0.563 });
  }, 60_000);

  test.skipIf(!POPPLER)(
    "PDF 的纸张照稿子的尺寸，页上的字在稿子写的位置，没有被缩小",
    () => {
      const dir = forgeDeck(720, 540);
      cli(dir, "pdf", "--lang", "zh");
      const pdf = join(
        dir,
        readdirSync(dir).find(f => f.endsWith(".pdf"))!,
      );
      const bytes = readFileSync(pdf, "latin1");
      expect([...new Set(bytes.match(/\/MediaBox\s*\[[^\]]*\]/g))]).toEqual([
        "/MediaBox [0 0 720 540]",
      ]);
      const words = spawn(["pdftotext", "-f", "1", "-l", "1", "-bbox", pdf, "-"], dir).out;
      const title = JSON.parse(
        readFileSync(join(dir, "pages", "01-cover.forge"), "utf8"),
      ).zh.blocks.find((b: { id: string }) => b.id === "title");
      const x = Number(/<word xMin="([\d.]+)"[^>]*>2027</.exec(words)![1]);
      expect(Math.abs(x - title.bbox[0] - 7.2)).toBeLessThan(2);
    },
    120_000,
  );
});
