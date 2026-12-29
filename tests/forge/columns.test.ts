import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Chrome } from "../../src/deck/chrome.ts";
import { cleanUp, hasChrome, REPO, tempDir } from "../harness.ts";
import { Desk, Tab } from "./desk.ts";
import { largeDeck, longText } from "./large.ts";

type Letter = { char: string; left: number; right: number; top: number; bottom: number };
type Line = { top: number; left: number; right: number };
type Raw = Record<string, unknown>;

const BOX = [100, 60, 400, 160] as const,
  INSET = [7.2, 3.6] as const,
  SIZE = 11,
  PITCH = SIZE * 1.2;
const HANGING = /[，。、；：！？）」』”’,.\s]/,
  ROUND = 0.6;
const ARABIC = "مرحبا بالعالم هذا نص عربي طويل للاختبار في عمودين مع بعض الكلمات الأخرى ".repeat(4);
const box = (more: Raw): Raw => ({ id: "text", bbox: BOX, st: `${SIZE}pt, #tx1`, ...more });

const LETTERS = `(() => {
  const page = window.DECK.current().el, zero = page.getBoundingClientRect(), pt = zero.width / 960, range = document.createRange(), out = [];
  const walk = document.createTreeWalker(page.querySelector('.b[data-id="text"]'), NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) for (let k = 0; k < walk.currentNode.data.length; k++) {
    range.setStart(walk.currentNode, k);
    range.setEnd(walk.currentNode, k + 1);
    const r = range.getBoundingClientRect();
    if (r.width && r.height) out.push({ char: walk.currentNode.data[k], left: (r.left - zero.left) / pt, right: (r.right - zero.left) / pt, top: (r.top - zero.top) / pt, bottom: (r.bottom - zero.top) / pt });
  }
  return out;
})()`;

function strips(count: number, gap: number): [left: number, right: number][] {
  const [left, , width] = BOX,
    inner = width - 2 * INSET[0],
    each = (inner - gap * (count - 1)) / count;
  return Array.from({ length: count }, (_, k) => [
    left + INSET[0] + k * (each + gap),
    left + INSET[0] + k * (each + gap) + each,
  ]);
}

function linesIn(letters: readonly Letter[], [left, right]: readonly [number, number]): Line[] {
  const lines = new Map<number, Line>();
  for (const one of letters.filter(
    one =>
      !HANGING.test(one.char) &&
      (one.left + one.right) / 2 > left &&
      (one.left + one.right) / 2 < right,
  )) {
    const middle = Math.round(((one.top + one.bottom) / 2 / PITCH) * 2),
      near = [middle, middle - 1, middle + 1].find(k => lines.has(k)) ?? middle,
      line = lines.get(near);
    lines.set(near, {
      top: Math.min(line?.top ?? Infinity, one.top),
      left: Math.min(line?.left ?? Infinity, one.left),
      right: Math.max(line?.right ?? -Infinity, one.right),
    });
  }
  return [...lines.values()].sort((a, b) => a.top - b.top);
}

describe.skipIf(!hasChrome())("分栏的字：每行只占自己那一栏（真浏览器）", () => {
  const browser = process.env.CHROME;
  let chrome: Chrome, tab: Tab;
  beforeAll(async () => {
    chrome = Chrome.open(tempDir("forge-columns-chrome-"));
    tab = await Tab.open(chrome);
    process.env.CHROME = join(REPO, "tests", "fake-browser.ts");
  });
  afterAll(async () => {
    if (browser === undefined) delete process.env.CHROME;
    else process.env.CHROME = browser;
    await chrome?.close();
    cleanUp();
  });
  const shown = async (
    block: Raw,
    look: () => Promise<void> = async () => {},
  ): Promise<Letter[]> => {
    let letters: Letter[] = [];
    await Desk.use(
      async desk => {
        await tab.visit(desk.url);
        await tab.settled();
        letters = await tab.run(LETTERS);
        try {
          await look();
        } finally {
          await tab.run("window.DECK.ed.discard()");
        }
      },
      dir => {
        largeDeck(dir, { pages: 1, blocks: 1 });
        writeFileSync(
          join(dir, "pages", "001-p1.forge"),
          JSON.stringify({ zh: { blocks: [block] }, en: { blocks: [block] } }),
        );
      },
    );
    return letters;
  };
  const seenIn = (letters: readonly Letter[], count: number, gap: number): number[] => {
    const all = strips(count, gap),
      columns = all.map(strip => linesIn(letters, strip));
    const printed = letters.filter(one => !HANGING.test(one.char));
    expect(
      printed.filter(
        one => !all.some(([left, right]) => one.left >= left - ROUND && one.right <= right + ROUND),
      ),
    ).toEqual([]);
    for (const lines of columns)
      for (const [k, line] of lines.entries())
        if (k) expect(line.top - lines[k - 1]!.top).toBeGreaterThan(PITCH - ROUND);
    return columns.map(lines => lines.length);
  };
  const HOLDS = Math.floor((BOX[3] - 2 * INSET[1]) / PITCH);

  test.each([
    [2, 20, "zh", 330, "top"],
    [3, 12, "zh", 290, "top"],
    [2, undefined, "zh", 330, "top"],
    [3, undefined, "zh", 290, "top"],
    [2, 20, "en", 560, "top"],
    [3, 12, "en", 600, "top"],
    [2, 20, "zh", 206, "middle"],
    [2, 20, "zh", 206, "bottom"],
  ] as const)(
    "%i 栏、栏距 %p、%s、%i 个字、靠 %s：先填满前一栏，再到下一栏",
    async (columns, column_gap, lang, length, v_alignment) => {
      const lines = seenIn(
        await shown(
          box({
            tbox: longText(lang, length),
            columns,
            ...(column_gap === undefined ? {} : { column_gap }),
            v_alignment,
          }),
        ),
        columns,
        column_gap ?? 0,
      );
      expect(lines.slice(0, -1)).toEqual(Array(columns - 1).fill(HOLDS));
      expect(lines.at(-1)!).toBeGreaterThan(0);
      expect(lines.at(-1)!).toBeLessThanOrEqual(HOLDS);
    },
    30_000,
  );

  test("字少，只占第一栏；几段有项目符号的字，也各在自己那一栏", async () => {
    expect(
      seenIn(await shown(box({ tbox: longText("zh", 40), columns: 2, column_gap: 20 })), 2, 20),
    ).toEqual([3, 0]);
    const [first, second] = seenIn(
      await shown(
        box({
          tbox: ["zh", "en", "zh", "en"].map(lang => ({
            text: longText(lang as "zh", 90),
            list: "ul",
          })),
          columns: 2,
          column_gap: 20,
        }),
      ),
      2,
      20,
    );
    expect(first).toBe(HOLDS);
    expect(second!).toBeGreaterThan(0);
  }, 30_000);

  test("字太多，两栏都放不下：两栏一起往下超，不跑到框的右边", async () => {
    const [first, second] = seenIn(
      await shown(box({ tbox: longText("zh", 800), columns: 2, column_gap: 20 })),
      2,
      20,
    );
    expect(first!).toBeGreaterThan(HOLDS);
    expect(Math.abs(first! - second!)).toBeLessThanOrEqual(1);
  }, 30_000);

  test("从右往左的字也在自己那一栏里换行", async () => {
    const [first, second] = seenIn(
      await shown(box({ tbox: ARABIC, columns: 2, column_gap: 20 })),
      2,
      20,
    );
    expect(first!).toBeGreaterThan(1);
    expect(first! + second!).toBeGreaterThan(4);
  }, 30_000);

  test("竖排的字分成上下两栏，都在框里，不叠", async () => {
    const letters = (
        await shown(
          box({ tbox: longText("zh", 45).repeat(4), columns: 2, column_gap: 20, text_dir: "vert" }),
        )
      ).filter(one => !HANGING.test(one.char)),
      [left, top, width, height] = BOX;
    expect(
      letters.filter(
        one =>
          one.left < left - 1 ||
          one.right > left + width + 1 ||
          one.top < top - 1 ||
          one.bottom > top + height + 1,
      ),
    ).toEqual([]);
    const middle = (one: Letter) =>
        [(one.left + one.right) / 2, (one.top + one.bottom) / 2] as const,
      near = (a: Letter, b: Letter) =>
        Math.hypot(middle(a)[0] - middle(b)[0], middle(a)[1] - middle(b)[1]) < SIZE * 0.7;
    expect(
      letters.filter((one, k) => letters.slice(k + 1).some(other => near(one, other))),
    ).toEqual([]);
    const half = top + height / 2;
    expect([letters.some(one => one.bottom < half), letters.some(one => one.top > half)]).toEqual([
      true,
      true,
    ]);
  }, 30_000);

  test("版式里的分栏框和页面里的一样断行", async () => {
    const block = box({ tbox: longText("zh", 330), columns: 2, column_gap: 20 }),
      onPage = await shown(block);
    let onLayout: Letter[] = [];
    await Desk.use(
      async desk => {
        await tab.visit(desk.url);
        await tab.settled();
        onLayout = await tab.run(LETTERS);
      },
      dir => {
        largeDeck(dir, { pages: 1, blocks: 1 });
        const file = join(dir, "deck.forge"),
          deck = JSON.parse(readFileSync(file, "utf8")),
          page = join(dir, "pages", "001-p1.forge");
        writeFileSync(
          file,
          JSON.stringify({ ...deck, layouts: { split: { zh: [block], en: [block] } } }),
        );
        writeFileSync(
          page,
          JSON.stringify({ layout: "split", zh: { blocks: [] }, en: { blocks: [] } }),
        );
      },
    );
    expect(onLayout).toEqual(onPage);
  }, 30_000);

  test("挪动分栏的框，字的断行不变；字放不下的框也一样", async () => {
    for (const length of [330, 800]) {
      let moved: Letter[] = [];
      const before = await shown(
        box({ tbox: longText("zh", length), columns: 2, column_gap: 20 }),
        async () => {
          await tab.pick("text");
          await tab.key("ArrowRight");
          moved = await tab.run(LETTERS);
        },
      );
      const rows = (letters: readonly Letter[]) =>
        letters.map(({ char, top }) => [char, Math.round(top)]);
      expect(moved[0]!.left).toBeGreaterThan(before[0]!.left);
      expect(rows(moved)).toEqual(rows(before));
    }
  }, 30_000);
});
