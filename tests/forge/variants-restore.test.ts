import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanUp } from "../harness.ts";
import { ownRepo, Service, STORES } from "./service.ts";

afterAll(cleanUp);

const SECOND = "pages/stores~2.forge",
  THIRD = "pages/stores~3.forge",
  FIRST = "pages/stores~1.forge",
  RECORD = "pages/stores~.json";
const say = (raw: Record<string, any>, words: string) => void (raw.zh.blocks[0].tbox = words);
const inside = (deck: Service) =>
  Object.fromEntries(
    readdirSync(join(deck.dir, "pages"))
      .sort()
      .map(f => [f, readFileSync(join(deck.dir, "pages", f), "utf8")]),
  );
const ofStores = (files: Record<string, string>) =>
  Object.fromEntries(Object.entries(files).filter(([f]) => f.includes("stores")));

async function ok(
  reply: Promise<{ status: number; body: Record<string, any> }>,
): Promise<Record<string, any>> {
  const { status, body } = await reply;
  expect({ status, error: body.error }).toEqual({ status: 200, error: undefined });
  return body;
}
const act = (deck: Service, op: string, n?: number) =>
  ok(deck.post("/api/edit", { file: STORES, op, ...(n === undefined ? {} : { n }) }));
const retitle = (deck: Service, file: string, value: string) =>
  ok(deck.change(file, "text", { id: "title", value }));
const variants = async (deck: Service) =>
  (await deck.call("GET", "/api/edit")).body.variants[STORES];
const back = (deck: Service, id: string) =>
  ok(deck.post("/api/archive/restore", { id, page: "stores" }));

async function kept(deck: Service): Promise<{ id: string; files: Record<string, string> }> {
  await deck.post("/api/since", {});
  return { id: (await deck.call("GET", "/api/archives")).body.timeline[0].id, files: inside(deck) };
}

async function turns(
  deck: Service,
  later: Record<string, string>,
  then: Record<string, string>,
): Promise<void> {
  expect(ofStores(inside(deck))).toEqual(ofStores(then));
  const now = inside(deck);
  await ok(deck.post("/api/undo"));
  expect(inside(deck)).toEqual(later);
  await ok(deck.post("/api/redo"));
  expect(inside(deck)).toEqual(now);
}

describe("从存档退回一页：那时有的方案和正在用哪个，都回到那时；之后才加的方案留着；撤销以后每个文件都和退之前一样", () => {
  test(
    "存档时用方案 2，现在用方案 1，两个后来都改过",
    () =>
      Service.use(async deck => {
        await act(deck, "variant-add");
        deck.outside(SECOND, raw => say(raw, "方案二"));
        await act(deck, "variant-use", 2);
        const then = await kept(deck);
        await act(deck, "variant-use", 1);
        await retitle(deck, STORES, "方案一后来改的");
        await retitle(deck, SECOND, "方案二后来改的");
        const later = inside(deck);
        await back(deck, then.id);
        expect(await variants(deck)).toEqual({
          use: 2,
          all: [
            { n: 1, file: FIRST },
            { n: 2, file: STORES },
          ],
        });
        await turns(deck, later, then.files);
      }, ownRepo),
    60_000,
  );

  test(
    "存档时用方案 1，现在用方案 2",
    () =>
      Service.use(async deck => {
        await act(deck, "variant-add");
        deck.outside(SECOND, raw => say(raw, "方案二"));
        const then = await kept(deck);
        await act(deck, "variant-use", 2);
        await retitle(deck, STORES, "方案二后来改的");
        const later = inside(deck);
        await back(deck, then.id);
        expect(existsSync(join(deck.dir, RECORD))).toBe(false);
        await turns(deck, later, then.files);
      }, ownRepo),
    60_000,
  );

  test(
    "用的是同一个方案，另一个后来改过、整页又隐藏了",
    () =>
      Service.use(async deck => {
        await act(deck, "variant-add");
        deck.outside(SECOND, raw => say(raw, "方案二"));
        const then = await kept(deck);
        await retitle(deck, SECOND, "方案二后来改的");
        await ok(deck.change(STORES, "page-hide", {}));
        const later = inside(deck);
        await back(deck, then.id);
        await turns(deck, later, then.files);
      }, ownRepo),
    60_000,
  );

  test(
    "只有没在用的方案和那时不一样，也退得回去",
    () =>
      Service.use(async deck => {
        await act(deck, "variant-add");
        const then = await kept(deck);
        await retitle(deck, SECOND, "方案二后来改的");
        const later = inside(deck);
        await back(deck, then.id);
        await turns(deck, later, then.files);
      }, ownRepo),
    60_000,
  );

  test(
    "存档以后才加的方案留着，后来删掉的方案回来",
    () =>
      Service.use(async deck => {
        await act(deck, "variant-add");
        const then = await kept(deck);
        await act(deck, "variant-add", 2);
        await retitle(deck, THIRD, "后来加的方案三");
        await act(deck, "variant-del", 2);
        const later = inside(deck),
          third = later["stores~3.forge"]!;
        await back(deck, then.id);
        expect(await variants(deck)).toEqual({
          use: 1,
          all: [
            { n: 1, file: STORES },
            { n: 2, file: SECOND },
            { n: 3, file: THIRD },
          ],
        });
        await turns(deck, later, { ...then.files, "stores~3.forge": third });
      }, ownRepo),
    60_000,
  );

  test(
    "现在用的是存档以后才加的方案：页面回到那时用的那个，后加的这个留着、不再用",
    () =>
      Service.use(async deck => {
        await act(deck, "variant-add");
        deck.outside(SECOND, raw => say(raw, "方案二"));
        await act(deck, "variant-use", 2);
        const then = await kept(deck);
        await act(deck, "variant-add");
        await act(deck, "variant-use", 3);
        await retitle(deck, STORES, "后来加的方案三");
        await retitle(deck, SECOND, "方案二后来改的");
        const later = inside(deck),
          third = later["03-stores.forge"]!;
        await back(deck, then.id);
        expect(await variants(deck)).toEqual({
          use: 2,
          all: [
            { n: 1, file: FIRST },
            { n: 2, file: STORES },
            { n: 3, file: THIRD },
          ],
        });
        await turns(deck, later, { ...then.files, "stores~3.forge": third });
      }, ownRepo),
    60_000,
  );

  test(
    "和那时比只多了后加的方案：不用退",
    () =>
      Service.use(async deck => {
        const then = await kept(deck);
        await act(deck, "variant-add");
        const later = inside(deck);
        expect(
          await deck.post("/api/archive/restore", { id: then.id, page: "stores" }),
        ).toMatchObject({ status: 409 });
        expect(inside(deck)).toEqual(later);
      }, ownRepo),
    60_000,
  );

  test(
    "留着的方案再拿来用，隐藏不隐藏跟这一页现在的走",
    () =>
      Service.use(async deck => {
        const then = await kept(deck);
        await act(deck, "variant-add");
        await ok(deck.change(STORES, "page-hide", {}));
        await retitle(deck, STORES, "后来改的");
        await back(deck, then.id);
        await act(deck, "variant-use", 2);
        expect(JSON.parse(readFileSync(join(deck.dir, STORES), "utf8")).hidden).toBeUndefined();
      }, ownRepo),
    60_000,
  );

  test(
    "现在的记录文件写坏了，也退得回去",
    () =>
      Service.use(async deck => {
        await act(deck, "variant-add");
        const then = await kept(deck);
        await retitle(deck, STORES, "后来改的");
        writeFileSync(join(deck.dir, RECORD), "{ 写坏了");
        await back(deck, then.id);
        expect(ofStores(inside(deck))).toEqual(ofStores(then.files));
      }, ownRepo),
    60_000,
  );

  test(
    "页的文件在外面删了、方案文件还在：页回来，那时没有的方案也留着",
    () =>
      Service.use(async deck => {
        await act(deck, "variant-add");
        const then = await kept(deck);
        await act(deck, "variant-add");
        const third = readFileSync(join(deck.dir, THIRD), "utf8");
        rmSync(join(deck.dir, STORES));
        const later = inside(deck);
        await back(deck, then.id);
        await turns(deck, later, { ...then.files, "stores~3.forge": third });
      }, ownRepo),
    60_000,
  );

  test(
    "那时没在用的方案文件是写坏的，也照样退回去，一个字节不差",
    () =>
      Service.use(async deck => {
        await act(deck, "variant-add");
        writeFileSync(join(deck.dir, SECOND), "{ 写坏了");
        const then = await kept(deck);
        await retitle(deck, STORES, "后来改的");
        const later = inside(deck);
        await back(deck, then.id);
        await turns(deck, later, then.files);
      }, ownRepo),
    60_000,
  );

  test(
    "别的页的方案不动",
    () =>
      Service.use(async deck => {
        const other = "pages/02-summary.forge",
          then = await kept(deck);
        await ok(deck.post("/api/edit", { file: other, op: "variant-add" }));
        await retitle(deck, STORES, "后来改的");
        const beside = readFileSync(join(deck.dir, "pages/summary~2.forge"), "utf8"),
          later = inside(deck);
        await back(deck, then.id);
        expect(readFileSync(join(deck.dir, "pages/summary~2.forge"), "utf8")).toBe(beside);
        await turns(deck, later, then.files);
      }, ownRepo),
    60_000,
  );
});

test(
  "整份退回以后撤销，隐藏过的页的另一个方案也回到退之前的字",
  () =>
    Service.use(async deck => {
      await act(deck, "variant-add");
      const then = await kept(deck);
      await retitle(deck, SECOND, "方案二后来改的");
      await ok(deck.change(STORES, "page-hide", {}));
      const later = inside(deck);
      await ok(deck.post("/api/archive/restore", { id: then.id }));
      expect(inside(deck)).toEqual(then.files);
      await ok(deck.post("/api/undo"));
      expect(inside(deck)).toEqual(later);
    }, ownRepo),
  60_000,
);
