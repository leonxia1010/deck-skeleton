import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { Chrome } from "../../src/deck/chrome.ts";
import { cleanUp, hasChrome, REPO, tempDir } from "../harness.ts";
import { Desk, Tab } from "./desk.ts";
import { largeDeck } from "./large.ts";

type Raw = Record<string, unknown>;
type Box = readonly [left: number, top: number, width: number, height: number];
type Line = { words: string; left: number; right: number; top: number; bottom: number };

const LONG = 150,
  WIDE = 300,
  SIZE = 12,
  ROUND = 0.6;
const FLAT: Box = [100, 60, LONG, WIDE],
  TALL: Box = [100, 60, WIDE, LONG];
const ZH =
  "开店的钱要在今年第三季度之前到位，否则华东这四家店的装修赶不上双十一；预算（含税）先按 800 万算，不够再从 marketing budget 里挪。";
const EN =
  "The money for new stores has to arrive before the third quarter, or the four stores will miss the season.";
const ARABIC =
  "مرحبا بالعالم هذا نص عربي طويل للاختبار مع بعض الكلمات الأخرى، ثم جملة ثانية تنتهي هنا.";
const HEBREW = "שלום עולם, זהו טקסט ארוך בעברית לבדיקת שבירת שורות בתוך תיבה צרה למדי.";
const MIXED = "في عام 2027 نفتح Starbucks وعددها 12 متجرا جديدا في الشرق، ثم نتوقف.";
const listed = (...texts: string[]) => texts.map(text => ({ text, list: "ul" }));

const LINES = (id: string) => `(() => {
  const page = window.DECK.current().el, zero = page.getBoundingClientRect(), pt = zero.width / 960, range = document.createRange(), box = page.querySelector('.b[data-id="${id}"] .tb');
  const down = getComputedStyle(box).writingMode !== 'horizontal-tb', lines = [];
  for (const p of box.querySelectorAll('.p')) {
    let line = null, was = null;
    const walk = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) for (const { segment, index } of new Intl.Segmenter('zh').segment(walk.currentNode.data)) {
      if (walk.currentNode.parentElement.closest('.bu')) continue;
      range.setStart(walk.currentNode, index);
      range.setEnd(walk.currentNode, index + segment.length);
      const r = range.getBoundingClientRect(), at = (down ? r.left + r.right : r.top + r.bottom) / 2 / pt;
      if (!line || Math.abs(at - was) > ${SIZE} * 0.7) lines.push(line = { words: '', left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity });
      was = at;
      line.words += segment;
      if (/[\\s，。、；：！？）」』”’,.]/.test(segment)) continue;
      Object.assign(line, { left: Math.min(line.left, (r.left - zero.left) / pt), right: Math.max(line.right, (r.right - zero.left) / pt), top: Math.min(line.top, (r.top - zero.top) / pt), bottom: Math.max(line.bottom, (r.bottom - zero.top) / pt) });
    }
  }
  return lines;
})()`;
const LEAN = `Promise.all([...window.DECK.current().el.querySelectorAll('.b[data-id]:not([data-master]) .tb')].map(async box => {
  const image = new Image(), side = 200, pen = Object.assign(document.createElement('canvas'), { width: side, height: side }).getContext('2d');
  image.src = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="' + side + '" height="' + side + '"><foreignObject width="100%" height="100%">' + new XMLSerializer().serializeToString(box) + '</foreignObject></svg>');
  await image.decode();
  pen.drawImage(image, 0, 0);
  const { data } = pen.getImageData(0, 0, side, side), inked = [...Array(side * side).keys()].filter(at => data[at * 4 + 3] > 128);
  const span = of => Math.max(...inked.map(of)) - Math.min(...inked.map(of)), wide = span(at => at % side), tall = span(at => Math.floor(at / side));
  return wide > 2 * tall ? '横着' : tall > 2 * wide ? '竖着' : '看不出';
}))`;
const words = (lines: readonly Line[]) => lines.map(line => line.words.trim());
const outside = (lines: readonly Line[], [left, top, width, height]: Box) =>
  lines.filter(
    one =>
      one.left < left - ROUND ||
      one.top < top - ROUND ||
      one.right > left + width + ROUND ||
      one.bottom > top + height + ROUND,
  );

describe.skipIf(!hasChrome())("网页上的字在框里折行，和 PPTX 一样（真浏览器）", () => {
  const browser = process.env.CHROME;
  let chrome: Chrome, tab: Tab;
  beforeAll(async () => {
    chrome = Chrome.open(tempDir("forge-wrapping-chrome-"));
    tab = await Tab.open(chrome);
    process.env.CHROME = join(REPO, "tests", "fake-browser.ts");
  });
  afterAll(async () => {
    if (browser === undefined) delete process.env.CHROME;
    else process.env.CHROME = browser;
    await chrome?.close();
    cleanUp();
  });
  async function shown(...given: (Raw | (() => Promise<unknown>))[]): Promise<Line[][]> {
    const all: Line[][] = [],
      blocks = given.filter(one => typeof one !== "function"),
      looks = given.filter(one => typeof one === "function");
    await Desk.use(
      async desk => {
        await tab.visit(desk.url);
        await tab.settled();
        for (const [k] of blocks.entries()) all.push(await tab.run(LINES(`b${k}`)));
        for (const look of looks) await look();
      },
      dir => {
        largeDeck(dir, { pages: 1, blocks: 1 });
        const list = blocks.map((block, k) => ({
          id: `b${k}`,
          st: `Arial, ${SIZE}pt, #tx1`,
          ...block,
        }));
        writeFileSync(
          join(dir, "pages", "001-p1.forge"),
          JSON.stringify({ zh: { blocks: list }, en: { blocks: list } }),
        );
      },
    );
    return all;
  }

  test.each([
    ["vert", -1],
    ["cw", -1],
    ["ccw", 1],
    ["stacked", 1],
  ] as const)(
    "竖排（%s）：和一样长的横排断在同样的地方，一行接一行往该去的那边排，都在框里",
    async (text_dir, way) => {
      const margin = [3, 3, 3, 3],
        texts =
          text_dir === "stacked" ? [ZH.replace(/ ?[a-z\d]+ ?/g, "")] : [ZH, EN, listed(ZH, EN)];
      const lines = await shown(
        ...texts.flatMap(tbox => [
          { tbox, margin, bbox: FLAT },
          { tbox, margin, bbox: TALL, text_dir },
        ]),
      );
      texts.forEach((_, k) => {
        const [flat, tall] = [lines[2 * k]!, lines[2 * k + 1]!];
        expect(flat.length).toBeGreaterThan(3);
        expect(words(tall)).toEqual(words(flat));
        expect([outside(flat, FLAT), outside(tall, TALL)]).toEqual([[], []]);
        for (const [n, line] of tall.entries())
          if (n) expect((line.left - tall[n - 1]!.left) * way).toBeGreaterThan(SIZE * 0.7);
      });
    },
    30_000,
  );

  test("四种竖排里字怎么转，照 PPTX 标准：vert 只转英文，cw 和 ccw 中英文一起转，stacked 都不转", async () => {
    const ways = ["vert", "cw", "ccw", "stacked"],
      texts = ["一", "I"];
    const boxes = ways.flatMap((text_dir, k) =>
      texts.map((tbox, n) => ({
        tbox,
        text_dir,
        bbox: [100 + n * 100, 100 + k * 80, 60, 60],
        margin: [10, 10, 10, 10],
        st: "Arial, 30pt, #tx1",
      })),
    );
    let seen: string[] = [];
    await shown(...boxes, async () => (seen = await tab.run(LEAN)));
    expect(Object.fromEntries(ways.map((way, k) => [way, seen.slice(2 * k, 2 * k + 2)]))).toEqual({
      vert: ["横着", "横着"],
      cw: ["竖着", "横着"],
      ccw: ["竖着", "横着"],
      stacked: ["横着", "竖着"],
    });
  }, 30_000);

  test.each(["vert", "ccw"])(
    "竖排（%s）又分两栏，字放不下：两栏一起往旁边超，不跑出上下两头",
    async text_dir => {
      const [lines] = await shown({
          tbox: ZH.repeat(6),
          bbox: TALL,
          text_dir,
          columns: 2,
          column_gap: 20,
        }),
        [, top, , height] = TALL,
        half = top + height / 2;
      expect(lines!.filter(one => one.top < top || one.bottom > top + height)).toEqual([]);
      expect(lines!.filter(one => one.top < half && one.bottom > half)).toEqual([]);
      expect([lines!.some(one => one.bottom < half), lines!.some(one => one.top > half)]).toEqual([
        true,
        true,
      ]);
    },
    30_000,
  );

  test("窄框里折行不切开一个字：表情、国旗、带音符的字母、带浊点的假名都是整个的", async () => {
    const narrow = [100, 60, 26, 400] as const,
      family = "👨‍👩‍👧‍👦",
      signs = ["😀", family, "🇨🇳", "👍🏽", "❤️", "1️⃣", "e\u0301"],
      marked = "か\u3099";
    const texts: [string, Box, string][] = [
      [signs.join(""), narrow, "20pt"],
      [`go${family.repeat(12)}`, FLAT, "20pt"],
      [marked.repeat(20), FLAT, "12pt"],
      [`${marked.repeat(5)}，`, [100, 60, 30, 400], "12pt"],
    ];
    const breaks = `[...window.DECK.current().el.querySelectorAll('.b:not([data-master]) .p')].map(p => { const lines = ['']; const walk = document.createTreeWalker(p); while (walk.nextNode()) { if (walk.currentNode.nodeName === 'BR') lines.push(''); else if (walk.currentNode.nodeType === 3) lines[lines.length - 1] += walk.currentNode.data; } return lines; })`;
    let seen: string[][] = [];
    await shown(
      ...texts.map(([tbox, bbox, size]) => ({ tbox, bbox, st: `Arial, ${size}, #tx1` })),
      async () => (seen = await tab.run(breaks)),
    );
    const cut = (text: string) =>
      [...new Intl.Segmenter("zh").segment(text)].map(({ segment }) => segment);
    texts.forEach(([text], k) => expect(seen[k]!.flatMap(cut)).toEqual(cut(text)));
    expect(seen[0]).toEqual(signs);
    for (const lines of seen) expect(lines.length).toBeGreaterThan(1);
  }, 30_000);

  test("从右到左的字：在词和词之间折行，都在框里；竖排、带项目符号也一样", async () => {
    const texts = [ARABIC, HEBREW, MIXED],
      boxes = [
        ...texts.map(tbox => ({ tbox, bbox: FLAT })),
        { tbox: ARABIC, bbox: FLAT, alignment: "right" },
        { tbox: listed(ARABIC, HEBREW), bbox: FLAT },
        { tbox: HEBREW, bbox: TALL, text_dir: "vert" },
      ];
    const lines = await shown(...boxes);
    boxes.forEach(({ tbox, bbox }, k) => {
      const whole = typeof tbox === "string" ? tbox : `${ARABIC} ${HEBREW}`;
      expect(lines[k]!.length).toBeGreaterThan(2);
      expect(words(lines[k]!).flatMap(line => line.split(" "))).toEqual(whole.split(" "));
      expect(outside(lines[k]!, bbox)).toEqual([]);
    });
  }, 30_000);
});
