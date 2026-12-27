import { afterAll, describe, expect, test } from "bun:test";
import { readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanUp, REPO, spawn } from "../harness.ts";
import { ownRepo, Service, STORES, SUMMARY } from "./service.ts";

afterAll(cleanUp);

const CLI = join(REPO, "src", "forge", "cli.ts"), ENV = { ...process.env, CHROME: join(REPO, "tests", "fake-browser.ts") };
const SECOND = "pages/stores~2.forge", NEXT = "pages/05-next.forge";
const LONG = 60_000;

const forge = (deck: Service, ...args: string[]) => {
  const run = spawn([process.execPath, CLI, ...args], deck.dir, ENV);
  expect({ code: run.code, err: run.err }).toEqual({ code: 0, err: "" });
  return run.out;
};
const inside = (deck: Service) => Object.fromEntries(readdirSync(join(deck.dir, "pages")).sort().map(f => [f, deck.text(`pages/${f}`)]));
const say = (deck: Service, file: string, words: string) => {
  const raw = JSON.parse(deck.text(file));
  raw.zh.blocks[0].tbox = words;
  writeFileSync(join(deck.dir, file), JSON.stringify(raw, null, 2) + "\n");
};
const titleOf = (deck: Service, file: string) => deck.blocks(file, "zh")[0]!.tbox;
const pagesIn = async (deck: Service) => (await deck.call("GET", "/api/edit")).body.pages as string[];

async function ok(reply: Promise<{ status: number; body: Record<string, any> }>): Promise<Record<string, any>> {
  const { status, body } = await reply;
  expect({ status, error: body.error }).toEqual({ status: 200, error: undefined });
  return body;
}
const act = async (deck: Service, op: string, n?: number, page = "stores") => ok(deck.post("/api/edit", { file: (await pagesIn(deck)).find(f => f.endsWith(`-${page}.forge`))!, op, ...(n === undefined ? {} : { n }) }));
const listOp = async (deck: Service, body: Record<string, unknown>) => ok(deck.post("/api/edit", { rev: await deck.rev((body.of ?? body.file) as string), pages: await pagesIn(deck), ...body }));
const undoAsk = (deck: Service, ask: string) => ok(deck.post("/api/undo", { ask }));
async function taken(deck: Service, page = "stores", by = "AI"): Promise<string> {
  const id = `m-${page}`, msgs = [{ by: "", ts: "2026-01-01T09:00:00.000Z", text: "改一下" }], { state, rev } = (await deck.call("GET", "/api/review")).body;
  const pages = { ...state?.pages, [page]: { marks: [{ id, kind: "page", lang: "zh", quote: "", msgs }] } };
  await ok(deck.call("PUT", "/api/review", { state: { v: 2, deck: "", all: [], choices: {}, pages }, md: "# 批注\n", rev }));
  const { ask } = await ok(deck.post("/api/ask", { id, msgs }));
  const proc = Bun.spawn([process.execPath, CLI, "wait", "--by", by, deck.dir], { cwd: deck.dir, stdin: "ignore", stdout: "pipe", stderr: "pipe", env: ENV });
  expect(await new Response(proc.stdout).text()).toContain(ask.id);
  expect(await proc.exited).toBe(0);
  return ask.id;
}
const reply = (deck: Service, ask: string) => forge(deck, "reply", ask, "好了", deck.dir).split("\n").filter(line => line.startsWith("  - ")).map(line => line.slice(4));

const two = async (deck: Service, use = 1) => {
  await act(deck, "variant-add");
  say(deck, SECOND, "第二版");
  if (use === 2) await act(deck, "variant-use", 2);
};

describe("AI 干活时用户也在换方案、动页", () => {
  const copy = (deck: Service) => listOp(deck, { op: "page-copy", file: "pages/next-2.forge", of: NEXT });
  const move = async (deck: Service) => {
    const [first, second, ...rest] = await pagesIn(deck);
    await listOp(deck, { op: "page-order", file: first, value: [second, first, ...rest], moved: [first] });
  };
  const use = (deck: Service) => act(deck, "variant-use", 2);

  for (const [what, steps] of [["复制一页再换方案", [copy, use]], ["换方案再复制一页", [use, copy]], ["只换方案", [use]], ["挪一页再换方案", [move, use]]] as const) {
    test(`用户${what}：回话不提页的顺序，撤销 AI 不动用户的页和方案`, () => Service.use(async deck => {
      await two(deck);
      const old = titleOf(deck, SUMMARY), ask = await taken(deck, "summary");
      say(deck, SUMMARY, "AI 改的");
      for (const step of steps) await step(deck);
      const summary = (await pagesIn(deck)).find(f => f.endsWith("-summary.forge"))!, mine = inside(deck);
      expect(reply(deck, ask)).toEqual([`summary zh 块 title 改字：「${old}」→「AI 改的」`]);
      await undoAsk(deck, ask);
      expect(titleOf(deck, summary)).toBe(old);
      expect({ ...inside(deck), [summary.slice(6)]: "" }).toEqual({ ...mine, [summary.slice(6)]: "" });
    }, ownRepo), LONG);
  }
});
