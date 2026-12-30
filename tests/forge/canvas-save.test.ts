import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { cleanUp, hasChrome, until } from "../harness.ts";
import { Desk } from "./desk.ts";
import { Hands, META, type Point } from "./hands.ts";
import { rewrite } from "./service.ts";

let hands: Hands;
const NEXT = "pages/05-next.forge",
  SAVING = "title";
const PIECES = [
  { id: "box", rect: "", bbox: [60, 350, 90, 40], fill: "#accent1" },
  { id: "turned", rect: "", bbox: [470, 440, 80, 30], fill: "#accent2", rot: 30 },
  { id: "arrow", line: "200,360->300,400", stroke: "#accent2", line_width: 3 },
  {
    id: "loose",
    group: [
      { id: "in-a", rect: "", bbox: [340, 350, 40, 40], fill: "#accent3" },
      { id: "in-b", rect: "", bbox: [400, 380, 40, 40], fill: "#accent3" },
    ],
  },
  {
    id: "boxed",
    local_coord: true,
    bbox: [640, 340, 160, 120],
    group: [
      { id: "in-c", rect: "", bbox: [10, 10, 40, 40], fill: "#accent1" },
      { id: "in-d", rect: "", bbox: [90, 60, 50, 40], fill: "#accent1" },
    ],
  },
  { id: "curve", path: "M 80 440 L 160 440 L 120 500 Z", fill: "#accent2" },
];
const withPieces = (dir: string) =>
  rewrite(dir, NEXT, raw => ["zh", "en"].forEach(lang => raw[lang].blocks.push(...PIECES)));

describe.skipIf(!hasChrome())("保存还没完就在画布上动手（真浏览器）", () => {
  beforeAll(async () => {
    hands = await Hands.open();
    await hands.size(1440, 900);
  });
  afterAll(async () => {
    await hands?.close();
    cleanUp();
  });

  const withDesk = (body: (desk: Desk) => Promise<void>, prepare?: (dir: string) => void) =>
    Desk.use(async desk => {
      await hands.load(desk.url);
      await hands.go("next");
      try {
        await body(desk);
      } finally {
        await hands.run(`window.DECK.ed.discard()`);
      }
    }, prepare);
  const stored = (desk: Desk, id: string): Record<string, any> => {
    const find = (list: Record<string, any>[]): Record<string, any> | undefined =>
      list.map(b => (b.id === id ? b : find(b.group ?? []))).find(Boolean);
    return find(desk.blocks("next"))!;
  };
  const place = (id: string): Promise<number[]> =>
    hands.run(
      `(() => { const page = window.DECK.current().el, s = page.getBoundingClientRect(), b = page.querySelector('.b[data-id="${id}"]'), r = (b.querySelector(':scope > svg > line') || b).getBoundingClientRect(), k = s.width / page.offsetWidth * 2; return [(r.left - s.left) / k, (r.top - s.top) / k, r.width / k, r.height / k].map(v => Math.round(v * 10) / 10); })()`,
    );
  const places = async (): Promise<number[][]> => {
    const all: number[][] = [];
    for (const id of PIECES.flatMap(b => [
      ...(b.id === "loose" ? [] : [b.id]),
      ...(b.group ?? []).map(x => x.id),
    ]))
      all.push(await place(id));
    return all;
  };
  const perPoint = (): Promise<number> =>
    hands.run(
      `window.DECK.current().el.getBoundingClientRect().width / window.DECK.current().el.offsetWidth * 2`,
    );
  const pull = async (from: Point, [dx, dy]: Point, drop = true): Promise<Point> => {
    const k = await perPoint(),
      to: Point = [from[0] + dx * k, from[1] + dy * k];
    await hands.mouse("mousePressed", from);
    for (const part of [0.3, 0.7, 1])
      await hands.mouse("mouseMoved", [
        from[0] + (to[0] - from[0]) * part,
        from[1] + (to[1] - from[1]) * part,
      ]);
    if (drop) await hands.mouse("mouseReleased", to);
    return to;
  };
  const drag = async (id: string, by: Point) => void (await pull(await hands.at(id), by));
  const saving = async (desk: Desk, when: "before" | "after" = "after") => {
    await hands.pick(SAVING);
    await hands.key("ArrowRight");
    await hands.settled();
    const open = desk.shut("/api/edit", when);
    await hands.key("s", META);
    expect(await hands.run(`window.DECK.busy()`)).toBe(true);
    return open;
  };
  const stopped = () =>
    until("存完、画完", () => hands.run(`!window.DECK.busy() && !window.DECK.ed.waiting()`));
  const saveAgain = async () => {
    await hands.key("s", META);
    await hands.saved();
    await stopped();
  };

  test.each(["before", "after"] as const)(
    "改动还没进文件、已经进了文件（%s）：点一下选中，拖一下挪动，拉边改大小；存完还在原地，再存一次进文件",
    when =>
      withDesk(async desk => {
        const was = stored(desk, SAVING).bbox,
          open = await saving(desk, when);
        await hands.pick("contact");
        expect(await hands.ui.picked()).toBe("contact");
        const [left, top] = await place("contact");
        await drag("contact", [-200, 120]);
        const [x, y, w, h] = await place("contact");
        expect([x! - left!, y! - top!].map(Math.abs).every(moved => moved > 100)).toBe(true);
        await pull(await hands.on("#sh-box .sh-h-se"), [40, 30]);
        const now = await place("contact");
        expect([now[0], now[1], now[2]! > w!, now[3]! > h!]).toEqual([x, y, true, true]);
        open();
        await stopped();
        expect([await place("contact"), await hands.ui.picked(), await hands.unsaved()]).toEqual([
          now,
          "contact",
          2,
        ]);
        expect([stored(desk, "contact").bbox, stored(desk, SAVING).bbox[0]]).toEqual([
          [652, 184, 232, 22],
          was[0] + 1,
        ]);
        await saveAgain();
        expect([stored(desk, "contact").bbox, stored(desk, SAVING).bbox[0]]).toEqual([
          now,
          was[0] + 1,
        ]);
      }),
  );

  test("挪的就是正在存的那一块，存完接着挪：两次都算数", () =>
    withDesk(async desk => {
      const open = await saving(desk);
      await drag(SAVING, [-120, 100]);
      const now = await place(SAVING);
      open();
      await stopped();
      expect([await place(SAVING), await hands.unsaved()]).toEqual([now, 1]);
      await saveAgain();
      expect(stored(desk, SAVING).bbox).toEqual(now);
      expect(await hands.ui.warning()).toBeNull();
    }));

  test("按住的时候存完了，或者按住的时候按 ⌘S：松手的地方就是它的位置", () =>
    withDesk(async desk => {
      const open = await saving(desk);
      const end = await pull(await hands.at("contact"), [-200, 120], false);
      open();
      await until("存进文件", () => hands.run(`!window.DECK.busy()`));
      await Bun.sleep(300);
      await hands.mouse("mouseReleased", end);
      const first = await place("contact");
      await stopped();
      expect([await place("contact"), await hands.unsaved()]).toEqual([first, 1]);
      const again = await pull(await hands.at("contact"), [60, -40], false);
      await hands.key("s", META);
      await until("存进文件", () => hands.run(`!window.DECK.busy()`));
      await hands.mouse("mouseReleased", again);
      const second = await place("contact");
      expect(second).not.toEqual(first);
      await stopped();
      expect([stored(desk, "contact").bbox, await place("contact"), await hands.unsaved()]).toEqual(
        [first, second, 1],
      );
      await saveAgain();
      expect(stored(desk, "contact").bbox).toEqual(second);
    }));

  test("刚存完、页面还没重画，又挪了一下：不跳回原地，接着再挪也从看到的地方算起", () =>
    withDesk(async desk => {
      const open = await saving(desk),
        draw = desk.shut("/api/preview"),
        page = desk.shut("/api/page"),
        start = await place("contact");
      await drag("contact", [-200, 120]);
      const first = await place("contact");
      expect(first).not.toEqual(start);
      await hands.run(
        `(() => { const seen = window.seen = new Set(), look = () => { const n = window.DECK.current().el.querySelector('.b[data-id="contact"]'); seen.add(Math.round(n.getBoundingClientRect().left)); window.looking = requestAnimationFrame(look); }; look(); })()`,
      );
      open();
      await until("存进文件", () => hands.run(`!window.DECK.busy()`));
      page();
      await Bun.sleep(400);
      expect([await place("contact"), await hands.run(`window.seen.size`)]).toEqual([first, 1]);
      await hands.run(`cancelAnimationFrame(window.looking)`);
      await drag("contact", [30, -60]);
      const second = await place("contact");
      draw();
      await stopped();
      expect(await place("contact")).toEqual(second);
      await saveAgain();
      expect(stored(desk, "contact").bbox).toEqual(second);
    }));

  test.each(["存完再松手", "一直没存完"])("双击一块字，%s：光标进到字里，打的字留得住", when =>
    withDesk(async desk => {
      const open = await saving(desk),
        at = await hands.at("contact-head", 0.1);
      await hands.clickAt(at);
      await hands.mouse("mousePressed", at, 2);
      if (when === "存完再松手") {
        open();
        await until("存进文件", () => hands.run(`!window.DECK.busy()`));
        await Bun.sleep(300);
      }
      await hands.mouse("mouseReleased", at, 2);
      await until("光标进到字里", () => hands.run(`document.activeElement.isContentEditable`));
      await hands.key("End");
      await hands.key("x");
      open();
      await Bun.sleep(400);
      expect(await hands.run(`document.activeElement.isContentEditable`)).toBe(true);
      await hands.key("y");
      const said = await hands.words("contact-head");
      expect(said).toEndWith("xy");
      await hands.pick("contact");
      expect(await hands.ui.picked()).toBe("contact");
      await stopped();
      expect([await hands.words("contact-head"), await hands.unsaved()]).toEqual([said, 1]);
      await saveAgain();
      expect(desk.words("next", "contact-head")).toBe(said);
    }),
  );

  test("双击一个还没有字的形状：存完就能打字", () =>
    withDesk(async desk => {
      const open = await saving(desk);
      await hands.pick("box", 0.5, 0.5, 2);
      open();
      await until("光标进到字里", () => hands.run(`document.activeElement.isContentEditable`));
      await hands.key("x");
      await hands.key("Escape");
      await stopped();
      await saveAgain();
      expect(stored(desk, "box").rect).toBe("x");
    }, withPieces));

  test("拉框选几块、按着 Shift 加一块、点空白处取消，保存中都照常", () =>
    withDesk(async desk => {
      const open = await saving(desk),
        marks = () => hands.run(`document.querySelectorAll('#sh-marks > i').length`);
      const [left, top] = await hands.at("contact-bg", 0, 0),
        [right, bottom] = await hands.at("contact-bg", 1, 1),
        k = await perPoint();
      await pull([left - 8, top - 8], [(right - left + 16) / k, (bottom - top + 16) / k]);
      expect(await marks()).toBe(3);
      open();
      await stopped();
      expect(await marks()).toBe(3);
      const again = await saving(desk);
      await hands.clickAt([left - 20, bottom + 60]);
      expect([await hands.ui.picked(), await marks()]).toEqual([null, 0]);
      again();
      await stopped();
      expect(await hands.ui.picked()).toBeNull();
    }));

  test("没存上的时候挪的也在：服务拒绝了那一处，别的挪动还在页面上，算没保存", () =>
    withDesk(async desk => {
      await hands.pick(SAVING);
      await hands.key("ArrowRight");
      await hands.settled();
      desk.outside(
        "next",
        raw =>
          (raw.zh.blocks.find((b: { id: string }) => b.id === SAVING).bbox = [600, 20, 232, 20]),
      );
      const open = desk.shut("/api/edit");
      await hands.key("s", META);
      await drag("contact", [-200, 120]);
      const now = await place("contact");
      open();
      await until("说没存上", () => hands.ui.warning());
      await stopped();
      expect([await place("contact"), await hands.unsaved()]).toEqual([now, 2]);
    }));

  test("刚粘上的一块换了编号才存得上，这中间挪它：挪的是它，不会挪到别处那一块", () =>
    withDesk(async desk => {
      await hands.go("summary");
      await hands.pick("c1-head");
      await hands.run(
        `(window.clip = new DataTransfer(), document.body.dispatchEvent(new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData: window.clip })))`,
      );
      await hands.go("next");
      await hands.run(
        `document.body.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: window.clip }))`,
      );
      await until(
        "粘上",
        async () => (await hands.unsaved()) === 1 && (await hands.ui.picked()) !== null,
      );
      await hands.settled();
      const id = (await hands.ui.picked())!;
      desk.outside("next", raw =>
        ["zh", "en"].forEach(lang =>
          raw[lang].blocks.push({ id, tbox: "别处先粘的", bbox: [80, 440, 120, 20] }),
        ),
      );
      const theirs = desk.blocks("next").at(-1)!,
        renumber = desk.shut("/api/preview"),
        previews = desk.times("/api/preview");
      await hands.key("s", META);
      await until("来要新编号", async () => desk.times("/api/preview") > previews);
      const second = desk.shut("/api/edit", "after");
      renumber();
      await until("第二次存进文件", async () => desk.blocks("next").length === 7);
      const fresh = desk.blocks("next").at(-1)!.id;
      const from: Point = await hands.run(
        `(() => { const all = [...window.DECK.current().el.querySelectorAll(':scope > .b[data-id]:not([data-master])')], r = all.at(-1).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`,
      );
      await pull(from, [100, 60]);
      expect(await hands.ui.picked()).toBe(fresh);
      const now = await place(fresh);
      second();
      await until("存完、画完", () =>
        hands.run(`!window.DECK.busy() && !window.DECK.ed.waiting()`),
      );
      expect([await place(fresh), await hands.ui.picked()]).toEqual([now, fresh]);
      await saveAgain();
      expect([
        desk.blocks("next").find(b => b.id === fresh)!.bbox,
        desk.blocks("next").find(b => b.id === id),
      ]).toEqual([now, theirs]);
    }));

  type Move = readonly [what: string, by: Point];
  const RUNS: Record<string, readonly Move[]> = {
    "挪了再拉大小，再挪": [
      ["box", [30, 40]],
      ["box .sh-h-se", [50, 20]],
      ["box", [-20, 10]],
      ["box .sh-h-nw", [-10, -10]],
    ],
    "转过的形状挪了再拉大小": [
      ["turned", [-60, -30]],
      ["turned .sh-h-se", [30, 20]],
      ["turned", [20, 10]],
    ],
    "线挪了，再拉两头，再挪": [
      ["arrow", [20, 60]],
      ["arrow i:first-child", [-40, 10]],
      ["arrow i:last-child", [60, -90]],
      ["arrow", [30, 20]],
      ["arrow i:last-child", [10, 40]],
    ],
    "整组挪了，再挪里面一块，再挪整组": [
      ["loose", [-20, 60]],
      ["loose>in-a", [-30, 30]],
      ["loose", [60, -20]],
      ["loose>in-b", [25, 15]],
    ],
    "先挪组里一块，再拉它的大小，再挪整组": [
      ["loose>in-b", [30, 25]],
      ["in-b .sh-h-se", [20, 20]],
      ["loose", [-30, 10]],
    ],
    "带框的组挪了，再挪、再拉里面一块": [
      ["boxed", [-30, 40]],
      ["boxed>in-c", [15, 20]],
      ["in-c .sh-h-se", [12, 14]],
      ["boxed", [40, -50]],
    ],
    "自由画的形状挪了，拉大小，再挪": [
      ["curve", [30, -20]],
      ["curve .sh-h-se", [30, 20]],
      ["curve", [10, 10]],
    ],
  };
  const DEEP: Record<string, string> = { loose: "in-a", boxed: "in-c" };
  async function perform([what, by]: Move): Promise<void> {
    const [id, handle] = what.split(" ") as [string, string?];
    if (handle) return void (await pull(await hands.on(`#sh-box ${handle}`), by));
    const [group, child] = id.split(">") as [string, string?],
      grip = await hands.at(child ?? DEEP[group] ?? group);
    if (child) await hands.clickAt(grip);
    else await hands.clickAt(await hands.at("contact-bg", 0.5, 0.95));
    await pull(grip, by);
  }
  test.each(Object.keys(RUNS))(
    "保存中一连几下（%s）：和存完再一下一下做，进文件的一个样，页面上也一个样",
    async name => {
      const outcome = async (held: boolean) => {
        let out: unknown;
        await withDesk(async desk => {
          const open = await saving(desk);
          if (!held) {
            open();
            await stopped();
          }
          for (const move of RUNS[name]!) {
            await perform(move);
            if (!held) await stopped();
          }
          const shown = await places();
          open();
          await stopped();
          const settled = await places();
          await saveAgain();
          out = { blocks: desk.blocks("next"), shown, settled };
        }, withPieces);
        return out as { blocks: unknown[]; shown: number[][]; settled: number[][] };
      };
      const calm = await outcome(false),
        held = await outcome(true);
      expect(held.blocks).toEqual(calm.blocks);
      expect(held.settled).toEqual(calm.settled);
      expect(
        held.shown.flat().filter((v, k) => Math.abs(v - held.settled.flat()[k]!) > 0.5),
      ).toEqual([]);
    },
  );

  test("按住的时候画面有新的要画：松手以后画好才算完", () =>
    withDesk(async desk => {
      const draw = desk.shut("/api/preview", "after");
      await hands.pick("contact");
      await hands.key("ArrowRight");
      const at = await hands.at("steps");
      await hands.mouse("mousePressed", at);
      draw();
      await Bun.sleep(300);
      await hands.run(
        `(window.stale = () => window.DECK.current().el.querySelector('.b[data-id="contact"]').hasAttribute("data-stale"), window.DECK.current().el.querySelector('.b[data-id="contact"]').setAttribute("data-stale", ""), document.addEventListener('mouseup', () => queueMicrotask(() => (window.early = !window.DECK.ed.waiting() && window.stale())), { once: true }))`,
      );
      await hands.mouse("mouseReleased", at);
      await hands.settled();
      expect(await hands.run(`[window.early, window.stale()]`)).toEqual([false, false]);
    }));

  test("选中写了 rot 的表格和图表：框是正的，正好围住它；拉右下角只改大小；页面上哪里都没有转它的手柄、按钮和说明", () =>
    withDesk(
      async desk => {
        const frame = () =>
          hands.run(
            `(() => { const n = document.querySelector('#sh-box'), page = window.DECK.current().el, s = page.getBoundingClientRect(), r = n.getBoundingClientRect(), k = s.width / page.offsetWidth * 2; return { turn: getComputedStyle(n).transform, box: [(r.left - s.left) / k, (r.top - s.top) / k, r.width / k, r.height / k].map(Math.round) }; })()`,
          );
        for (const [id, bbox] of [
          ["grid", [60, 350, 200, 60]],
          ["bars", [320, 330, 200, 140]],
        ] as const) {
          await hands.pick(id);
          expect(await hands.ui.picked()).toBe(id);
          expect(await frame()).toEqual({ turn: "none", box: [...bbox] });
          expect(
            await hands.run(
              `[...document.querySelectorAll('#fe *, #rv *, #sh-box *')].filter(n => n.checkVisibility() && /旋转|角度|转角|rotate/i.test([n.title, n.dataset.cmd, n.getAttribute('aria-label'), n.children.length ? '' : n.textContent].join(' '))).length`,
            ),
          ).toBe(0);
        }
        await pull(await hands.on("#sh-box .sh-h-se"), [40, 30]);
        await hands.settled();
        const { box: now } = await frame();
        expect([now[0], now[1], now[2] > 230, now[3] > 160]).toEqual([320, 330, true, true]);
        await saveAgain();
        expect(stored(desk, "bars").bbox.map(Math.round)).toEqual(now);
      },
      dir =>
        rewrite(dir, NEXT, raw =>
          ["zh", "en"].forEach(lang =>
            raw[lang].blocks.push(
              {
                id: "grid",
                table: [
                  ["甲", "乙"],
                  ["1", "2"],
                ],
                row_heights: [30, 30],
                bbox: [60, 350, 200, 60],
                rot: 20,
              },
              {
                id: "bars",
                chart: {
                  type: "bar",
                  data: {
                    table: [
                      ["", "一"],
                      ["甲", 1],
                    ],
                  },
                },
                bbox: [320, 330, 200, 140],
                rot: 200,
              },
            ),
          ),
        ),
    ));
});
