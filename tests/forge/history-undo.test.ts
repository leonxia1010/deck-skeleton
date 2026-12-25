import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Conflict } from "../../src/deck/pages.ts";
import { edit, editState, listing, redo, Shown, undo } from "../../src/forge/edit.ts";
import { cleanUp, copyDemo, spawn, tempDir } from "../harness.ts";
import { patchForge } from "../../src/forge/format.ts";
import { type Block, DECK, named, Service, STORES, SUMMARY } from "./service.ts";

afterAll(cleanUp);

function rewrite(dir: string, file: string, touch: (raw: Record<string, any>) => void): void {
  const path = join(dir, file), text = readFileSync(path, "utf8"), raw = JSON.parse(text);
  touch(raw);
  writeFileSync(path, patchForge(text, raw));
}

type Row = { tr: any[] } & Record<string, any>;

const forge = (dir: string) => Object.fromEntries([DECK, ...readdirSync(join(dir, "pages")).map(f => `pages/${f}`)].map(f => [f, readFileSync(join(dir, f), "utf8")]));
const rows = (deck: Service, lang = "zh"): Row[] => deck.block(STORES, lang, "stores")!.table;
const cells = (deck: Service, lang = "zh"): any[][] => rows(deck, lang).map(row => (Array.isArray(row) ? row : row.tr));
const column = (deck: Service, c: number) => rows(deck).map(row => row.tr[c]);
const gone = async (deck: Service): Promise<string[]> => (await deck.call("GET", "/api/changes")).body.gone;

async function did(deck: Service, file: string, op: string, more: Record<string, unknown>): Promise<string> {
  const done = await deck.change(file, op, more);
  expect([op, done.status, done.body.error]).toEqual([op, 200, undefined]);
  return done.body.change.id;
}
const table = (deck: Service, op: string, more: Record<string, unknown>) => did(deck, STORES, op, { id: "stores", ...more });
const type = (deck: Service, r: number, c: number, value: string) => table(deck, "text", { cell: [r, c], value });

async function refusedUndo(deck: Service, id: string, said = "在这之后又改过了，撤销不了"): Promise<void> {
  const before = forge(deck.dir);
  expect(await gone(deck)).toContain(id);
  const done = await deck.post("/api/undo", { id });
  expect([done.status, done.body.error]).toEqual([409, expect.stringContaining(said)]);
  expect(forge(deck.dir)).toEqual(before);
}

async function undone(deck: Service, body?: unknown): Promise<void> {
  const done = await deck.post("/api/undo", body);
  expect([done.status, done.body.error]).toEqual([200, undefined]);
}
async function redone(deck: Service): Promise<void> {
  const done = await deck.post("/api/redo");
  expect([done.status, done.body.error]).toEqual([200, undefined]);
}

async function backAndForth(deck: Service, seen: Record<string, string>[]): Promise<void> {
  for (const was of seen.slice(0, -1).reverse()) {
    await undone(deck);
    expect(forge(deck.dir)).toEqual(was);
  }
  for (const now of seen.slice(1)) {
    await redone(deck);
    expect(forge(deck.dir)).toEqual(now);
  }
}

const box = (id: string) => ({ id, rect: "", bbox: [0, 0, 960, 8], fill: "#accent1" });
const sheets = (dir: string) => rewrite(dir, DECK, raw => (raw.layouts = { 旧版: { zh: [box("old")], en: [box("old")] }, 新版: { zh: [box("new")], en: [box("new")] }, 封底: { zh: [box("end")], en: [box("end")] } }));

describe("版式名全是数字", () => {
  const act = (deck: Service, op: string, layout: string, more: Record<string, unknown> = {}) => did(deck, DECK, op, { layout, ...more });

  test("版式名改成全是数字的，再改回来：它在文件里的位置不变，撤销逐字节回去", () =>
    Service.use(async deck => {
      const before = deck.text(DECK), order = (list: string[]) => list.map(n => deck.text(DECK).indexOf(`"${n}": {`)).every((at, k, all) => at > 0 && (k === 0 || at > all[k - 1]!));
      await act(deck, "rename", "封底", { value: "2026" });
      expect(order(["旧版", "新版", "2026"])).toBe(true);
      await act(deck, "fill", "旧版", { id: "old", value: "#accent2" });
      expect(order(["旧版", "新版", "2026"])).toBe(true);
      await act(deck, "rename", "2026", { value: "封底" });
      expect(order(["旧版", "新版", "封底"])).toBe(true);
      await act(deck, "fill", "旧版", { id: "old", value: "#accent1" });
      expect(deck.text(DECK)).toBe(before);
      for (let k = 0; k < 4; k++) await undone(deck);
      expect(deck.text(DECK)).toBe(before);
    }, sheets));
});
