import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { revOf } from "../../src/forge/edit.ts";
import { usesNow } from "../../src/forge/variants.ts";
import { cleanUp, hasChrome, until } from "../harness.ts";
import { Desk } from "./desk.ts";
import { Hands } from "./hands.ts";
import { ownRepo, Service, STORES, SUMMARY } from "./service.ts";

afterAll(cleanUp);

const SECOND = "pages/stores~2.forge",
  BATCH = "b1";
type Reply = { status: number; body: Record<string, any> };

async function ok(reply: Promise<Reply>): Promise<Record<string, any>> {
  const { status, body } = await reply;
  expect({ status, error: body.error }).toEqual({ status: 200, error: undefined });
  return body;
}
const act = (deck: Service, op: string, n?: number) =>
  ok(deck.post("/api/edit", { file: STORES, op, ...(n === undefined ? {} : { n }) }));
const undo = (deck: Service, body?: object) => ok(deck.post("/api/undo", body));
const drop = async (deck: Service, file: string) =>
  ok(
    deck.post("/api/edit", {
      file,
      op: "page-del",
      rev: await deck.rev(file),
      pages: (await deck.call("GET", "/api/edit")).body.pages,
    }),
  );
async function swapped(deck: Service, ...files: string[]): Promise<Record<string, any>[]> {
  const made: Record<string, any>[] = [];
  for (const file of files)
    made.push(
      (
        await ok(
          deck.change(file, "text", { id: "title", value: "换过", batch: BATCH, what: "全部替换" }),
        )
      ).change,
    );
  return made;
}

describe("一批替换过的地方，有的后来整个删了：整批撤销把还在的改回去，并说清哪里没撤", () => {
  test(
    "删的是没在用的方案；撤销删方案以后，剩下的那处还能接着整批撤",
    () =>
      Service.use(async deck => {
        await act(deck, "variant-add");
        const before = [STORES, SECOND].map(file => deck.text(file));
        await swapped(deck, STORES, SECOND);
        const { change } = await act(deck, "variant-del", 2);
        expect(await undo(deck, { batch: BATCH })).toMatchObject({
          files: [STORES],
          undone: 1,
          left: 1,
          gone: [{ page: "stores", variant: 2, n: 1 }],
        });
        expect(deck.text(STORES)).toBe(before[0]!);
        await undo(deck, { id: change.id });
        expect(await undo(deck, { batch: BATCH })).toMatchObject({ undone: 1, left: 0, gone: [] });
        expect([STORES, SECOND].map(file => deck.text(file))).toEqual(before);
      }),
    60_000,
  );

  test(
    "换成别的方案以后，删的是原来那个",
    () =>
      Service.use(async deck => {
        await act(deck, "variant-add");
        const before = deck.text(SUMMARY);
        await swapped(deck, STORES, SUMMARY);
        await act(deck, "variant-use", 2);
        await act(deck, "variant-del", 1);
        expect(await undo(deck, { batch: BATCH })).toMatchObject({
          undone: 1,
          left: 1,
          gone: [{ page: "stores", variant: 1, n: 1 }],
        });
        expect(deck.text(SUMMARY)).toBe(before);
      }),
    60_000,
  );

  test(
    "删的是一整页，和删方案一样",
    () =>
      Service.use(async deck => {
        const before = deck.text(SUMMARY);
        await swapped(deck, STORES, SUMMARY);
        await drop(deck, STORES);
        const { gone, ...done } = await undo(deck, { batch: BATCH });
        expect(done).toMatchObject({ undone: 1, left: 1 });
        expect(gone).toEqual([{ page: "stores", n: 1 }]);
        expect(
          deck.text(
            (await deck.call("GET", "/api/edit")).body.pages.find((f: string) =>
              f.includes("summary"),
            ),
          ),
        ).toBe(before);
      }, ownRepo),
    60_000,
  );

  test(
    "一处都不在了：什么都不动，照样说清",
    () =>
      Service.use(async deck => {
        await act(deck, "variant-add");
        await swapped(deck, SECOND);
        await act(deck, "variant-del", 2);
        expect(await undo(deck, { batch: BATCH })).toMatchObject({
          files: [],
          undone: 0,
          left: 1,
          gone: [{ page: "stores", variant: 2, n: 1 }],
        });
      }),
    60_000,
  );
});

test(
  "单撤一处，它所在的方案或页已经删了：说的是哪个不在了，不叫人等",
  () =>
    Service.use(async deck => {
      await act(deck, "variant-add");
      const [first, second] = await swapped(deck, STORES, SECOND);
      const refusal = async (id: string) => {
        const { status, body } = await deck.post("/api/undo", { id });
        return [status, body.error];
      };
      await act(deck, "variant-del", 2);
      expect(await refusal(second!.id)).toEqual([409, "stores 的方案 2 已经不在了，撤销不了"]);
      rmSync(join(deck.dir, STORES));
      expect(await refusal(first!.id)).toEqual([409, "stores 这一页已经不在了，撤销不了"]);
    }),
  60_000,
);

describe.skipIf(!hasChrome())("改动历史里点「整批撤掉」（真浏览器）", () => {
  let hands: Hands;
  beforeAll(async () => {
    hands = await Hands.open();
  });
  afterAll(() => hands?.close());

  test(
    "方案 2 已经删了：提示里写撤掉了几处，哪里没撤",
    () =>
      Desk.use(async desk => {
        const post = async (body: Record<string, unknown>) => {
          const file = body.file as string,
            rev = revOf(file, readFileSync(join(desk.dir, file), "utf8"), usesNow(desk.dir));
          expect(await desk.post("edit", { rev, ...body })).toMatchObject({ status: 200 });
        };
        await post({ file: STORES, op: "variant-add" });
        for (const file of [STORES, SECOND])
          await post({
            file,
            op: "text",
            lang: "zh",
            id: "title",
            value: "换过",
            batch: BATCH,
            what: "全部替换：上半年 → 换过",
          });
        await post({ file: STORES, op: "variant-del", n: 2 });
        await hands.load(desk.url);
        await hands.ui.openPanel("history");
        await until("记成一批", () => hands.ui.historyBatch());
        await hands.ui.command("history-undo-batch");
        await until(
          "说清没撤的",
          async () =>
            (await hands.ui.toast()) === "撤掉了 1 处，stores 的方案 2 不在了，那里的 1 处没有撤",
        );
        expect(desk.words("stores", "title")).toBe("上半年先开 7 家，上海和深圳打头");
      }),
    60_000,
  );
});
