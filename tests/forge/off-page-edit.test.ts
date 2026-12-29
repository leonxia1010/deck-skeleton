import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanUp, hasChrome, until } from "../harness.ts";
import { block, Hands, META, outside, type Point, read, SHIFT } from "./hands.ts";
import { dragging } from "./ui.ts";

let hands: Hands;
const FAR = "离页面太远了：上下左右各一页以内能放东西，往页面这边放一点";
const COVER = "01-cover",
  PARKED = [1100, 64, 56, 56];
const source = (dir: string) => readFileSync(join(dir, "pages", `${COVER}.forge`), "utf8");
const park = (dir: string) =>
  outside(dir, COVER, raw =>
    ["zh", "en"].forEach(
      lang => (raw[lang].blocks.find((b: any) => b.id === "mark").bbox = PARKED),
    ),
  );
const pageBox = (): Promise<{ left: number; top: number; width: number; height: number }> =>
  hands.run(`window.DECK.current().el.getBoundingClientRect().toJSON()`);
const seen = (id: string): Promise<boolean> =>
  hands.run(
    `window.DECK.current().el.querySelector('.b[data-id="${id}"]').getClientRects().length > 0`,
  );
const post = (base: string, api: string) =>
  fetch(`${base}api/${api}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: base.slice(0, -1) },
    body: "{}",
  }).then(r => r.status);
async function zoomOut(times = 4): Promise<void> {
  for (let k = 0; k < times; k++) await hands.ui.command("view-zoom-out");
}
async function dragTo(id: string, by: Point): Promise<void> {
  const [x, y] = await hands.at(id),
    page = await pageBox(),
    k = page.width / 960;
  await hands.mouse("mousePressed", [x, y]);
  for (const part of [0.1, 0.6, 1])
    await hands.mouse("mouseMoved", [x + by[0] * k * part, y + by[1] * k * part]);
  await until("拖起来了", () => hands.run(dragging));
  await hands.mouse("mouseReleased", [x + by[0] * k, y + by[1] * k]);
  await hands.settled();
}
const wheel = (dx: number, dy: number, [x, y]: Point) =>
  hands.chrome.call(
    "Input.dispatchMouseEvent",
    { type: "mouseWheel", x, y, deltaX: dx, deltaY: dy },
    hands.session,
  );
const EMPTY = (): Promise<Point> =>
  pageBox().then(page => [page.left - 12, page.top + page.height / 2]);

describe.skipIf(!hasChrome())("编辑时把东西放到页面外面（真浏览器）", () => {
  beforeAll(async () => {
    hands = await Hands.open();
  });
  afterAll(async () => {
    await hands?.close();
    cleanUp();
  });

  test("把图拖到页面右边，保存，重新打开还在那儿；撤销、重做，页面文件一个字节不差", () =>
    hands.withDeck(async (dir, base) => {
      const before = source(dir);
      await zoomOut();
      await dragTo("mark", [1000, 40]);
      const [left] = block(dir, COVER, "mark").bbox;
      expect([left, await hands.ui.toast()]).toEqual([
        56,
        "放在页面外面了：只有编辑时看得到，放映和发给客户的文件里没有它",
      ]);
      await hands.ui.command("save");
      await hands.saved();
      const after = source(dir),
        at = block(dir, COVER, "mark").bbox;
      expect(at[0]).toBeGreaterThan(960);
      expect(block(dir, COVER, "mark", "en").bbox).toEqual(at);
      await hands.load(base);
      expect(await seen("mark")).toBe(true);
      const page = await pageBox(),
        [x] = await hands.at("mark", 0);
      expect(((x! - page.left) / page.width) * 960).toBeCloseTo(at[0], 0);
      expect([await post(base, "undo"), source(dir)]).toEqual([200, before]);
      expect([await post(base, "redo"), source(dir)]).toEqual([200, after]);
    }));

  test("还没保存就撤销、重做：图回到页面上，又回到外面", () =>
    hands.withDeck(async dir => {
      const before = source(dir),
        home = await hands.at("mark");
      await zoomOut();
      await dragTo("mark", [1000, 0]);
      await hands.key("z", META);
      await hands.settled();
      await hands.ui.command("view-fit");
      expect((await hands.at("mark")).map(Math.round)).toEqual(home.map(Math.round));
      await hands.key("z", META | SHIFT);
      await hands.settled();
      const page = await pageBox();
      expect((await hands.at("mark", 0))[0]).toBeGreaterThan(page.left + page.width);
      expect(source(dir)).toBe(before);
    }));

  test("拖到一整页以外：放不下去，说一句，图还在原处", () =>
    hands.withDeck(async () => {
      await zoomOut(20);
      const home = await hands.at("mark");
      await dragTo("mark", [2100, 0]);
      expect([await hands.ui.toast(), await hands.unsaved(), await hands.at("mark")]).toEqual([
        FAR,
        0,
        home,
      ]);
    }));

  test("方向键挪不过一整页，属性面板里填太远的数也不收，框里的数变回来", () =>
    hands.withDeck(
      async () => {
        await zoomOut(20);
        await hands.pick("mark");
        await hands.key("ArrowRight");
        expect(await hands.unsaved()).toBe(0);
        expect(await hands.ui.toast()).toBe(FAR);
        await hands.ui.openPanel("format");
        expect(await hands.ui.fieldValue("x")).toBe("1920");
        await hands.ui.focusField("x");
        await hands.chrome.call("Input.insertText", { text: "2500" }, hands.session);
        await hands.key("Enter");
        await hands.settled();
        expect([await hands.unsaved(), await hands.ui.fieldValue("x")]).toEqual([0, "1920"]);
      },
      dir => outside(dir, COVER, raw => (raw.zh.blocks[1].bbox = [1920, 64, 56, 56])),
    ));

  test("适应窗口还是按页面算；滚一下能看到外面的东西，再适应窗口就回来；外面没东西时滚不动", () =>
    hands.withDeck(async () => {
      const home = await pageBox();
      await wheel(4000, 0, await EMPTY());
      await until("滚过去了", async () => (await pageBox()).left < home.left - 50);
      const [right] = await hands.at("mark", 1),
        moved = await pageBox();
      const room = await hands.run(
        `document.getElementById('fe-room').getBoundingClientRect().right`,
      );
      expect(right).toBeLessThan(room);
      expect(moved.width).toBe(home.width);
      await hands.go("summary");
      expect((await pageBox()).left).toBe(home.left);
      await wheel(4000, 0, await EMPTY());
      await hands.go("cover");
      expect((await pageBox()).left).toBe(home.left);
    }, park));

  test("放映、总览、缩略图、打印都不画它，编辑时画；页面四个角还是圆的", () =>
    hands.withDeck(
      async () => {
        const page = await pageBox(),
          top = (x: number, y: number): Promise<boolean> =>
            hands.run(`!!document.elementFromPoint(${x}, ${y})?.closest('#stage')`);
        expect([
          await seen("mark"),
          await top(page.left + 0.5, page.top + 0.5),
          await top(page.left + 12, page.top + 12),
        ]).toEqual([true, false, true]);
        const thumb = await hands.run(
          `(() => { const box = document.querySelector('#fe-rail .fe-th.cur .fe-fr'), mark = box.querySelector('.b[data-id="mark"]').getBoundingClientRect(); return [getComputedStyle(box).overflow, mark.left >= box.getBoundingClientRect().right]; })()`,
        );
        expect(thumb).toEqual(["hidden", true]);
        await hands.chrome.call("Emulation.setEmulatedMedia", { media: "print" }, hands.session);
        expect(await seen("mark")).toBe(false);
        await hands.chrome.call("Emulation.setEmulatedMedia", { media: "" }, hands.session);
        await hands.ui.setView("show");
        await until("放映了", async () => !(await hands.ui.editing()));
        expect([await seen("mark"), await seen("title"), await hands.here()]).toEqual([
          false,
          true,
          "cover",
        ]);
        await hands.key("ArrowRight");
        expect(await hands.here()).toBe("summary");
      },
      dir => {
        park(dir);
        outside(dir, COVER, raw => (raw.zh.blocks[1].step = 1));
      },
    ));

  test("图片文件扔在页面外面的空白处：就放在那儿，不拉回页面里", () =>
    hands.withDeck(async dir => {
      await zoomOut();
      const page = await pageBox(),
        at = [page.left + page.width * 1.2, page.top + page.height / 2];
      const taken = await hands.run(`(() => {
        const canvas = document.createElement('canvas'); canvas.width = canvas.height = 40;
        const bytes = Uint8Array.from(atob(canvas.toDataURL('image/png').split(',')[1]), c => c.charCodeAt(0)), files = new DataTransfer();
        files.items.add(new File([bytes], 'spare.png', { type: 'image/png' }));
        const drop = new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: files, clientX: ${at[0]}, clientY: ${at[1]} });
        document.elementFromPoint(${at[0]}, ${at[1]}).dispatchEvent(drop);
        return drop.defaultPrevented;
      })()`);
      expect(taken).toBe(true);
      await until("图放上了", async () => (await hands.unsaved()) === 1);
      await hands.settled();
      await hands.ui.command("save");
      await hands.saved();
      const [left, , width] = read(dir, COVER).zh.blocks.at(-1).bbox;
      expect(left).toBeGreaterThanOrEqual(960);
      expect(left + width / 2).toBeGreaterThan(1100);
    }));

  test("在外面的块粘到一份页面小的稿子：还在外面，离页面一样远", async () => {
    let clip = "";
    await hands.withDeck(async () => {
      await zoomOut();
      await hands.pick("mark");
      clip = await hands.run(
        `(() => { const clip = new DataTransfer(); document.body.dispatchEvent(new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData: clip })); return clip.getData('application/x-deck-forge'); })()`,
      );
    }, park);
    const small = (dir: string) => {
      const path = join(dir, "deck.forge");
      writeFileSync(
        path,
        JSON.stringify({ ...JSON.parse(readFileSync(path, "utf8")), width: 720, height: 405 }),
      );
    };
    await hands.withDeck(async (dir, base) => {
      const held = JSON.stringify({
        ...JSON.parse(clip),
        from: base.slice(0, -1),
        deck: await hands.run(`window.DECK.id`),
      });
      await hands.run(
        `(() => { const clip = new DataTransfer(); clip.setData('application/x-deck-forge', ${JSON.stringify(held)}); document.body.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: clip })); })()`,
      );
      await until("粘上了", async () => (await hands.unsaved()) === 1);
      await hands.settled();
      await hands.ui.command("save");
      await hands.saved();
      expect(read(dir, COVER).zh.blocks.at(-1).bbox).toEqual([
        PARKED[0]! - 240,
        ...PARKED.slice(1),
      ]);
    }, small);
  });
});
