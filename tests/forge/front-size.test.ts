import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { type Frame, frameOf, reframe } from "../../src/forge/frame.ts";
import type { Raw } from "../../src/forge/deck.ts";
import { cleanUp, hasChrome } from "../harness.ts";
import { block, blockIn, Hands, META, outside } from "./hands.ts";

const TO: Frame = [20, 40, 300, 120];
const KINDS: Record<string, Raw> = {
  形状: { rect: "", bbox: [10, 10, 80, 60] },
  表格: {
    table: [
      ["a", "b"],
      ["c", "d"],
    ],
    bbox: [10, 10, 80, 60],
    col_widths: [30, 50],
    row_heights: [20, 40],
  },
  裁过的图: { image: "a.png", bbox: [0, 0, 160, 120], clip: { bbox: [10, 10, 80, 60] } },
  没有自己坐标的组: {
    group: [
      { rect: "", bbox: [10, 10, 80, 60] },
      { tbox: "字", bbox: [20, 20, 30, 0.2] },
    ],
  },
  有自己坐标的组: {
    local_coord: true,
    bbox: [10, 10, 80, 60],
    group: [{ rect: "", bbox: [0, 0, 80, 60] }],
  },
  线: { line: "10,10->90,70" },
  带框的线: { line: "0,0->80,60", bbox: [10, 10, 80, 60] },
  折线: { lines: "10,10 50,70 90,20" },
  路径: { path: "M0,0 L80,0 L80,60 Z", bbox: [10, 10, 80, 60] },
};
const resized = (raw: Raw, to: Frame): Raw => ({ ...raw, ...reframe(raw, frameOf(raw)!, to) });

describe("块的大小要多少给多少", () => {
  test.each(Object.entries(KINDS))("%s：宽、高或两样都压成 0 之后，再要多大就是多大", (_, raw) => {
    for (const squeezed of [
      [10, 10, 0, 60],
      [10, 10, 80, 0],
      [10, 10, 0, 0],
    ] as const) {
      const flat = resized(raw, [...squeezed]);
      expect(frameOf(flat)).toEqual([...squeezed]);
      const back = resized(flat, TO);
      expect(frameOf(back)!.map(side => Math.round(side))).toEqual([...TO]);
    }
  });
  test("组压到很小再拉回来：里面很薄的一条还看得见", () => {
    const back = resized(resized(KINDS.没有自己坐标的组!, [10, 10, 4, 4]), TO);
    for (const member of back.group as Raw[])
      for (const side of (member.bbox as number[]).slice(2)) expect(side).toBeGreaterThan(0);
  });
  test("表格的列从 0 拉开：几列平分，加起来就是整个宽", () => {
    const back = resized(resized(KINDS.表格!, [10, 10, 0, 60]), TO);
    expect([back.bbox, back.col_widths]).toEqual([[...TO], [150, 150]]);
  });
});

let hands: Hands;
const size = async (name: "w" | "h") => hands.ui.fieldValue(name);
const drawn = async (id: string): Promise<[number, number]> =>
  hands.run(
    `(() => { const n = window.DECK.current().el.querySelector('.b[data-id="${id}"]'); return [Math.round(n.offsetWidth / 2), Math.round(n.offsetHeight / 2)]; })()`,
  );

describe.skipIf(!hasChrome())("改块的大小（真浏览器）", () => {
  beforeAll(async () => {
    hands = await Hands.open();
  });
  afterAll(async () => {
    await hands?.close();
    cleanUp();
  });
  const fill = async (name: "w" | "h", value: number) => {
    await hands.click(`#rv [data-field=${name}]`);
    for (const digit of `${value}`) await hands.key(digit);
    await hands.key("Enter");
    await hands.settled();
  };
  const store = async () => {
    await hands.key("s", META);
    await hands.saved();
  };

  test("面板里宽或高填 0、填比手柄的下限还小的数：不收，块和文件都不变，也不说存了", () =>
    hands.withDeck(async dir => {
      await hands.go("summary");
      await hands.ui.openPanel("format");
      await hands.pick("c1", 0.5, 0.97);
      expect(await hands.ui.picked()).toBe("c1");
      for (const name of ["w", "h"] as const)
        for (const value of [0, 3]) {
          const was = await size(name);
          await fill(name, value);
          expect([await size(name), await hands.unsaved()]).toEqual([was, 0]);
        }
      await store();
      expect(await hands.ui.toast()).not.toContain("保存了");
      await fill("w", 4);
      await fill("h", 4);
      expect([await size("w"), await size("h")]).toEqual(["4", "4"]);
      await store();
      expect(block(dir, "02-summary", "c1").bbox).toEqual([56, 140, 4, 4]);
      await fill("w", 272);
      await fill("h", 300);
      await store();
      expect([
        block(dir, "02-summary", "c1").bbox,
        await size("w"),
        await size("h"),
        await drawn("c1"),
      ]).toEqual([[56, 140, 272, 300], "272", "300", [272, 300]]);
    }));

  test("稿子里已经有宽是 0、高是 0 的块：填一个数就能救回来，页面和文件一样", () =>
    hands.withDeck(
      async dir => {
        await hands.go("summary");
        await hands.ui.openPanel("format");
        for (const [id, name, value] of [
          ["c1", "w", 272],
          ["c2", "h", 300],
        ] as const) {
          await hands.run(
            `window.DECK.shell.select(window.DECK.current().el.querySelector('.b[data-id="${id}"]'))`,
          );
          expect(await size(name)).toBe("0");
          await fill(name, value);
          await store();
          expect([
            await size(name),
            (await drawn(id))[name === "w" ? 0 : 1],
            block(dir, "02-summary", id).bbox[name === "w" ? 2 : 3],
          ]).toEqual([`${value}`, value, value]);
        }
        expect([block(dir, "02-summary", "c1").bbox, block(dir, "02-summary", "c2").bbox]).toEqual([
          [56, 140, 272, 300],
          [344, 140, 272, 300],
        ]);
      },
      dir =>
        outside(dir, "02-summary", raw => {
          blockIn(raw.zh.blocks, "c1").bbox = [56, 140, 0, 300];
          blockIn(raw.zh.blocks, "c2").bbox = [344, 140, 272, 0];
        }),
    ));

  test("改了又改回原样再存：没有东西变，就不说「保存了 1 处」", () =>
    hands.withDeck(async dir => {
      await hands.go("summary");
      await hands.ui.openPanel("format");
      await hands.pick("c1", 0.5, 0.97);
      const was = block(dir, "02-summary", "c1");
      await fill("w", 200);
      await fill("w", 272);
      await store();
      expect(block(dir, "02-summary", "c1")).toEqual(was);
      expect(await hands.ui.toast()).not.toContain("保存了");
    }));

  const pull = async (side: string, dx: number, dy: number) => {
    const [x, y] = await hands.on(`#sh-box .sh-h-${side}`);
    await hands.mouse("mousePressed", [x, y]);
    for (const part of [0.3, 0.7, 1])
      await hands.mouse("mouseMoved", [x + dx * part, y + dy * part]);
    await hands.mouse("mouseReleased", [x + dx, y + dy]);
    await hands.settled();
  };
  const choose = (id: string) =>
    hands.run(
      `window.DECK.shell.select(window.DECK.current().el.querySelector('.b[data-id="${id}"]'))`,
    );

  test("宽是 0 的块用手柄也能拉开，高是 0 的也一样；存完页面和文件是同一个数", () =>
    hands.withDeck(
      async dir => {
        await hands.go("summary");
        for (const [id, side, at] of [
          ["c1", "w", 2],
          ["c2", "s", 3],
        ] as const) {
          await choose(id);
          await pull(side, side === "w" ? -80 : 0, side === "s" ? 80 : 0);
          await store();
          const now = block(dir, "02-summary", id).bbox;
          expect(now[at]).toBeGreaterThan(40);
          expect((await drawn(id))[at - 2]).toBe(Math.round(now[at]));
        }
      },
      dir =>
        outside(dir, "02-summary", raw => {
          blockIn(raw.zh.blocks, "c1").bbox = [56, 140, 0, 300];
          blockIn(raw.zh.blocks, "c2").bbox = [344, 140, 272, 0];
        }),
    ));

  test("扁的图往里拖角：宽和高都不会小于 4 磅，比例不变", () =>
    hands.withDeck(
      async dir => {
        await hands.go("cover");
        await choose("mark");
        await pull("se", -600, -200);
        await store();
        const [, , w, h] = block(dir, "01-cover", "mark").bbox;
        expect([w, h]).toEqual([40, 4]);
      },
      dir =>
        outside(dir, "01-cover", raw => {
          blockIn(raw.zh.blocks, "mark").bbox = [56, 64, 200, 20];
        }),
    ));

  test("横线在面板里填高，就斜下去；有了高，宽可以是 0，变成竖线；两样都是 0 不收", () =>
    hands.withDeck(
      async dir => {
        await hands.go("summary");
        await hands.ui.openPanel("format");
        await choose("rule");
        await fill("h", 40);
        await store();
        expect(block(dir, "02-summary", "rule").line).toBe("100,480->300,520");
        await fill("w", 0);
        await fill("h", 0);
        expect([await size("w"), await size("h")]).toEqual(["0", "40"]);
        await store();
        expect(block(dir, "02-summary", "rule").line).toBe("100,480->100,520");
      },
      dir =>
        outside(dir, "02-summary", raw => {
          raw.zh.blocks.push({ id: "rule", line: "100,480->300,480", stroke: "#tx1" });
        }),
    ));
});
