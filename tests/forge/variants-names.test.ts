import { afterAll, describe, expect, test } from "bun:test";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanUp, REPO, spawn } from "../harness.ts";
import { ownRepo, Service, STORES } from "./service.ts";

afterAll(cleanUp);

const CLI = join(REPO, "src", "forge", "cli.ts");
const ENV = { ...process.env, CHROME: join(REPO, "tests", "fake-browser.ts") };
const SECOND = "pages/stores~2.forge",
  ALIKE = "pages/04-stores~2.forge",
  TITLE = "上半年先开 7 家，上海和深圳打头";
const forge = (dir: string, ...args: string[]) => spawn([process.execPath, CLI, ...args], dir, ENV);
const say = (raw: Record<string, any>, words: string) => void (raw.zh.blocks[0].tbox = words);
const titleOf = (deck: Service, file: string) => deck.blocks(file, "zh")[0]!.tbox;
const besideAlike = (dir: string) =>
  writeFileSync(join(dir, ALIKE), readFileSync(join(dir, STORES)));
const onlyAlike = (dir: string) =>
  renameSync(join(dir, STORES), join(dir, "pages/03-stores~2.forge"));

async function ok(
  reply: Promise<{ status: number; body: Record<string, any> }>,
): Promise<Record<string, any>> {
  const { status, body } = await reply;
  expect({ status, error: body.error }).toEqual({ status: 200, error: undefined });
  return body;
}
const act = (deck: Service, op: string, n?: number) =>
  ok(deck.post("/api/edit", { file: STORES, op, ...(n === undefined ? {} : { n }) }));
const retitle = (deck: Service, file: string, value: string, more = {}) =>
  ok(deck.change(file, "text", { id: "title", value, ...more }));
const changes = async (deck: Service) =>
  (await deck.call("GET", "/api/changes")).body as {
    changes: Record<string, any>[];
    gone: string[];
  };

async function told(deck: Service, page: string, variant?: number): Promise<string> {
  const msgs = [{ by: "", ts: "2026-01-01T09:00:00.000Z", text: "标题改短" }],
    { rev } = (await deck.call("GET", "/api/review")).body;
  const mark = {
    id: "m1",
    kind: "el",
    lang: "zh",
    quote: "",
    at: { e: "title", text: "" },
    msgs,
    ...(variant === undefined ? {} : { variant }),
  };
  await ok(
    deck.call("PUT", "/api/review", {
      state: { v: 2, deck: "", all: [], choices: {}, pages: { [page]: { marks: [mark] } } },
      md: "# 批注\n",
      rev,
    }),
  );
  const { id } = (await ok(deck.post("/api/ask", { id: "m1", msgs }))).ask;
  const waiting = Bun.spawn([process.execPath, CLI, "wait", "--by", "AI", deck.dir], {
    cwd: deck.dir,
    stdin: "ignore",
    stdout: "ignore",
    stderr: "ignore",
    env: ENV,
  });
  expect(await waiting.exited).toBe(0);
  return id;
}

describe("stores 有方案 2，另外有一页就叫 stores~2", () => {
  test(
    "改方案 2 的字：改动记在方案 2 上，撤销、重做动的也是方案 2，那一页不动",
    () =>
      Service.use(async deck => {
        await act(deck, "variant-add");
        const page = deck.text(ALIKE);
        const { change } = await retitle(deck, SECOND, "方案二的标题");
        const {
          changes: [, edited],
          gone,
        } = await changes(deck);
        expect([edited!.file, edited!.page, gone]).toEqual([SECOND, "stores 的方案 2", []]);
        expect(readFileSync(join(deck.dir, "review/changes.md"), "utf8")).toContain(
          `### stores 的方案 2（${SECOND}）`,
        );
        await ok(deck.post("/api/undo", { id: change.id }));
        expect([titleOf(deck, SECOND), deck.text(ALIKE)]).toEqual([TITLE, page]);
        await ok(deck.post("/api/redo"));
        expect([titleOf(deck, SECOND), deck.text(ALIKE)]).toEqual(["方案二的标题", page]);
      }, besideAlike),
    60_000,
  );

  test(
    "两处改成同一句话，撤方案 2 的那条，那一页的字留着",
    () =>
      Service.use(async deck => {
        await act(deck, "variant-add");
        const { change } = await retitle(deck, SECOND, "同一句新标题");
        await retitle(deck, ALIKE, "同一句新标题");
        expect((await changes(deck)).changes.map(c => c.page)).toEqual([
          "stores",
          "stores 的方案 2",
          "stores~2",
        ]);
        await ok(deck.post("/api/undo", { id: change.id }));
        expect([titleOf(deck, SECOND), titleOf(deck, ALIKE)]).toEqual([TITLE, "同一句新标题"]);
      }, besideAlike),
    60_000,
  );

  test(
    "一批里两处都换了，整批撤销各回各的",
    () =>
      Service.use(async deck => {
        await act(deck, "variant-add");
        const before = [SECOND, ALIKE].map(file => deck.text(file)),
          more = { batch: "b1", what: "全部替换" };
        await retitle(deck, SECOND, "方案二换过", more);
        await retitle(deck, ALIKE, "那一页换过", more);
        expect(await ok(deck.post("/api/undo", { batch: "b1" }))).toMatchObject({
          undone: 2,
          left: 0,
        });
        expect([SECOND, ALIKE].map(file => deck.text(file))).toEqual(before);
      }, besideAlike),
    60_000,
  );

  test(
    "AI 两处都改了：回话里各写各的名字，撤销两处都回去",
    () =>
      Service.use(async deck => {
        await act(deck, "variant-add");
        const before = [SECOND, ALIKE].map(file => deck.text(file)),
          id = await told(deck, "stores", 2);
        deck.outside(SECOND, raw => say(raw, "方案二改短"));
        deck.outside(ALIKE, raw => say(raw, "那页改短"));
        const { out } = forge(deck.dir, "reply", id, "都改短了", deck.dir);
        expect(out).toContain(`stores 的方案 2 zh 块 title 改字：「${TITLE}」→「方案二改短」`);
        expect(out).toContain(`- stores~2 zh 块 title 改字：「${TITLE}」→「那页改短」`);
        await ok(deck.post("/api/undo", { ask: id }));
        expect([SECOND, ALIKE].map(file => deck.text(file))).toEqual(before);
      }, besideAlike),
    60_000,
  );

  test(
    "和存档对比讲稿，比的是那一页自己的，不是方案 2 的",
    () =>
      Service.use(
        async deck => {
          await act(deck, "variant-add");
          deck.outside(SECOND, raw => (raw.zh.notes = [{ text: "只在方案二里的讲稿" }]));
          await deck.post("/api/since", {});
          const { id } = (await deck.call("GET", "/api/archives")).body.timeline[0];
          deck.outside(ALIKE, raw => say(raw, "只改了标题"));
          const { pages, notes } = (await deck.call("GET", `/api/archive/compare?id=${id}`)).body;
          expect({ pages, notes }).toEqual({ pages: ["stores~2"], notes: {} });
        },
        dir => {
          besideAlike(dir);
          ownRepo(dir);
        },
      ),
    60_000,
  );
});

test(
  "老稿子里有一页叫 stores~2、没有任何方案：AI 的回话和记录写的都是页名",
  () =>
    Service.use(async deck => {
      const id = await told(deck, "stores~2");
      deck.outside("pages/03-stores~2.forge", raw => say(raw, "短标题"));
      const { out } = forge(deck.dir, "reply", id, "改短了", deck.dir);
      expect(out).toContain(`- stores~2 zh 块 title 改字：「${TITLE}」→「短标题」`);
      expect(out).not.toContain("方案");
      const [did] = (await deck.call("GET", "/api/review")).body.ai.asks[0].did;
      expect([did.page, did.variant]).toEqual(["stores~2", undefined]);
    }, onlyAlike),
  60_000,
);

test(
  "AI 改过方案 2，后来这个方案删了：撤销 AI 的改动，说的是哪个方案不在了",
  () =>
    Service.use(async deck => {
      await act(deck, "variant-add");
      const id = await told(deck, "stores", 2);
      deck.outside(SECOND, raw => say(raw, "短标题"));
      expect(forge(deck.dir, "reply", id, "改短了", deck.dir).code).toBe(0);
      await act(deck, "variant-del", 2);
      const { status, body } = await deck.post("/api/undo", { ask: id });
      expect([status, body.error]).toEqual([409, "stores 的方案 2 已经不在了，撤销不了"]);
    }),
  60_000,
);
