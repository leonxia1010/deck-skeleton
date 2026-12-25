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

describe("有合并格的表格加行、删行、挪行", () => {
  const M = { merged: true };
  const spanned = (dir: string) => rewrite(dir, STORES, raw => ["zh", "en"].forEach(lang => {
    const list = named(raw[lang].blocks, "stores").table;
    list[1].tr[0] = { text: "华东", rowspan: 3, fill: "#bg2" };
    list[2].tr[0] = list[3].tr[0] = M;
    list[4].tr.splice(1, 2, { text: "待定", colspan: 2 }, M);
  }));

  async function whole(deck: Service, op: string, more: Record<string, unknown>): Promise<any[][]> {
    const before = forge(deck.dir);
    await table(deck, op, more);
    for (const lang of ["zh", "en"]) {
      const grid = cells(deck, lang), covered = new Set<string>();
      expect(grid.map(r => r.length)).toEqual(grid.map(() => 4));
      grid.forEach((row, r) => row.forEach((cell, c) => {
        for (let y = 0; y < (cell.rowspan ?? 1); y++) for (let x = 0; x < (cell.colspan ?? 1); x++) if (x || y) covered.add(`${r + y},${c + x}`);
      }));
      expect(grid.flatMap((row, r) => row.flatMap((cell, c) => (cell.merged ? [`${r},${c}`] : [])))).toEqual([...covered].sort());
    }
    const made = cells(deck);
    await undone(deck);
    expect(forge(deck.dir)).toEqual(before);
    return made;
  }

  test("加行：加在往下合并的格中间，那一格跟着多占一行；加在外面照常；往右合并的行下面加出来的也是 4 格", () =>
    Service.use(async deck => {
      expect((await whole(deck, "row-add", { at: 2 })).slice(1, 5).map(r => r.slice(0, 2))).toEqual([[{ text: "华东", rowspan: 4, fill: "#bg2" }, "4"], [M, ""], [M, "3"], [M, "2"]]);
      expect((await whole(deck, "row-add", { at: 4 })).slice(3, 5)).toEqual([[M, "2", "5 月起", "商场一层"], ["", "", "", ""]]);
      expect((await whole(deck, "row-add", { at: 5 }))[5]).toEqual(["", "", "", ""]);
      expect((await whole(deck, "row-add", { at: 3, value: [M, "1", "2", "3"] }))[3]).toEqual([M, "1", "2", "3"]);
      expect((await whole(deck, "row-add", { at: 4, value: [{ text: "华东", rowspan: 3 }, "1", "2", "3"] }))[4]).toEqual([{ text: "华东" }, "1", "2", "3"]);
    }, spanned));

  test("删行：删的是合并格开头那一行，字和底色挪到下一行；删中间的，它少占一行；只剩一行就不再写合并", () =>
    Service.use(async deck => {
      expect((await whole(deck, "row-del", { at: 1 })).slice(1, 3)).toEqual([[{ text: "华东", rowspan: 2, fill: "#bg2" }, "3", "4 月起", "写字楼底商"], [M, "2", "5 月起", "商场一层"]]);
      expect((await whole(deck, "row-del", { at: 2 })).slice(1, 3).map(r => r[0])).toEqual([{ text: "华东", rowspan: 2, fill: "#bg2" }, M]);
      await table(deck, "row-del", { at: 3 });
      expect((await whole(deck, "row-del", { at: 2 }))[1]![0]).toEqual({ text: "华东", fill: "#bg2" });
      expect((await whole(deck, "row-del", { at: 3 }))[3]![0]).toBe("广州");
    }, spanned));

  test("挪行：会把上下合并的格拆开的不挪，说清楚；别的行照挪", () =>
    Service.use(async deck => {
      const before = forge(deck.dir);
      for (const [at, to] of [[1, 5], [2, 1], [5, 2], [5, 3]]) {
        const done = await deck.change(STORES, "row-move", { id: "stores", at, to });
        expect([at, to, done.status, done.body.error]).toEqual([at, to, 409, expect.stringContaining("上下合并的格")]);
      }
      expect(forge(deck.dir)).toEqual(before);
      expect((await whole(deck, "row-move", { at: 5, to: 1 })).map(r => r[0].text ?? r[0])).toEqual(["城市", "广州", "华东", M, M, "苏州", "合计"]);
      await whole(deck, "row-move", { at: 4, to: 5 });
    }, spanned));

  test("被盖住的格没留位置：加、删、挪都拒绝，一格都不串", () =>
    Service.use(async deck => {
      const before = forge(deck.dir);
      for (const [op, more] of [["row-del", { at: 1 }], ["row-del", { at: 2 }], ["row-add", { at: 2 }], ["row-move", { at: 4, to: 5 }]] as const) {
        const done = await deck.change(STORES, op, { id: "stores", ...more });
        expect([op, done.status, done.body.error]).toEqual([op, 409, expect.stringContaining("合并的格")]);
      }
      expect(forge(deck.dir)).toEqual(before);
    }, dir => rewrite(dir, STORES, raw => {
      const list = named(raw.zh.blocks, "stores").table;
      list[1].tr[0] = { text: "上海", rowspan: 2 };
      list[2].tr.shift();
    })));
});
