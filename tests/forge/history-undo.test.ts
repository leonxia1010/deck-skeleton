import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, cpSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Conflict } from "../../src/deck/error.ts";
import { pageName } from "../../src/deck/names.ts";
import { Shown } from "../../src/forge/book.ts";
import { edit } from "../../src/forge/edit.ts";
import { editState } from "../../src/forge/store.ts";
import { listing } from "../../src/forge/listing.ts";
import { cleanUp, copyDemo, spawn, tempDir } from "../harness.ts";
import { patchForge } from "../../src/forge/format.ts";
import { redo, undo } from "../../src/forge/undo.ts";
import { replaceAll } from "./replacing.ts";
import { type Block, DECK, named, ownRepo, Service, STORES, SUMMARY } from "./service.ts";

afterAll(cleanUp);

function rewrite(dir: string, file: string, touch: (raw: Record<string, any>) => void): void {
  const path = join(dir, file),
    text = readFileSync(path, "utf8"),
    raw = JSON.parse(text);
  touch(raw);
  writeFileSync(path, patchForge(text, raw));
}

type Row = { tr: any[] } & Record<string, any>;

const forge = (dir: string) =>
  Object.fromEntries(
    [DECK, ...readdirSync(join(dir, "pages")).map(f => `pages/${f}`)].map(f => [
      f,
      readFileSync(join(dir, f), "utf8"),
    ]),
  );
const rows = (deck: Service, lang = "zh"): Row[] => deck.block(STORES, lang, "stores")!.table;
const cells = (deck: Service, lang = "zh"): any[][] =>
  rows(deck, lang).map(row => (Array.isArray(row) ? row : row.tr));
const column = (deck: Service, c: number) => rows(deck).map(row => row.tr[c]);
const gone = async (deck: Service): Promise<string[]> =>
  (await deck.call("GET", "/api/changes")).body.gone;

async function did(
  deck: Service,
  file: string,
  op: string,
  more: Record<string, unknown>,
): Promise<string> {
  const done = await deck.change(file, op, more);
  expect([op, done.status, done.body.error]).toEqual([op, 200, undefined]);
  return done.body.change.id;
}
const table = (deck: Service, op: string, more: Record<string, unknown>) =>
  did(deck, STORES, op, { id: "stores", ...more });
const type = (deck: Service, r: number, c: number, value: string) =>
  table(deck, "text", { cell: [r, c], value });

async function refusedUndo(
  deck: Service,
  id: string,
  said = "在这之后又改过了，撤销不了",
): Promise<void> {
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

describe("不按顺序撤销：改动跟着那一行、那一段走，跟不了就不撤", () => {
  test("挪了一行、再改挪过的一格，两行那一格原来一样：撤「挪一行」要拒绝，按顺序撤照常", () =>
    Service.use(async deck => {
      const before = forge(deck.dir),
        move = await table(deck, "row-move", { at: 3, to: 4 });
      const cell = await type(deck, 3, 1, "9");
      expect(
        cells(deck)
          .slice(3, 5)
          .map(r => r.slice(0, 2)),
      ).toEqual([
        ["苏州", "9"],
        ["杭州", "2"],
      ]);
      await refusedUndo(deck, move);
      expect(await gone(deck)).not.toContain(cell);
      await undone(deck);
      expect(await gone(deck)).not.toContain(move);
      await undone(deck, { id: move });
      expect(forge(deck.dir)).toEqual(before);
    }));

  test("空格也一样：两行那一格都是空的，挪了再填", () =>
    Service.use(
      async deck => {
        const move = await table(deck, "row-move", { at: 4, to: 3 });
        await type(deck, 4, 3, "刚填的");
        await refusedUndo(deck, move);
        expect(cells(deck)[4]!.filter((_, c) => c !== 1)).toEqual(["杭州", "5 月起", "刚填的"]);
      },
      dir =>
        rewrite(dir, STORES, raw =>
          [3, 4].forEach(r => (named(raw.zh.blocks, "stores").table[r].tr[3] = "")),
        ),
    ));

  test("先改一格、再把那一行挪走：撤「改字」不会改到挪来的那一行上", () =>
    Service.use(async deck => {
      const cell = await type(deck, 3, 1, "3");
      await type(deck, 4, 1, "3");
      await table(deck, "row-move", { at: 3, to: 4 });
      await refusedUndo(deck, cell);
    }));

  test("挪走以后两行又都改过，看不出是哪一行，也不撤", () =>
    Service.use(async deck => {
      const cell = await type(deck, 3, 1, "9");
      await table(deck, "row-move", { at: 3, to: 4 });
      await type(deck, 3, 1, "9");
      await type(deck, 4, 1, "8");
      await refusedUndo(deck, cell);
    }));

  test("两行一模一样时把其中一行挪走，撤「改字」不会改到另一行", () =>
    Service.use(
      async deck => {
        const cell = await type(deck, 3, 1, "2");
        await table(deck, "row-move", { at: 3, to: 5 });
        await refusedUndo(deck, cell);
      },
      dir =>
        rewrite(dir, STORES, raw => {
          const rows = named(raw.zh.blocks, "stores").table;
          rows[4] = structuredClone(rows[3]);
          rows[3].tr[1] = "1";
        }),
    ));

  test("加一行又删一行，行数没变，位置都错开了：撤早先的「改字」要拒绝", () =>
    Service.use(async deck => {
      const cell = await type(deck, 4, 1, "3");
      const add = await table(deck, "row-add", { at: 1, value: ["成都", "3", "", ""] });
      const del = await table(deck, "row-del", { at: 7 });
      await type(deck, 4, 1, "3");
      await refusedUndo(deck, cell);
      await refusedUndo(deck, add);
      await refusedUndo(deck, del);
    }));

  test("挪的是别的行：早先改的那一格照样能单独撤，撤了还能重做", () =>
    Service.use(async deck => {
      const cell = await type(deck, 1, 1, "5");
      await table(deck, "row-move", { at: 3, to: 4 });
      const before = forge(deck.dir);
      expect(await gone(deck)).toEqual([]);
      await undone(deck, { id: cell });
      expect([column(deck, 0).slice(3, 5), cells(deck)[1]![1]]).toEqual([["苏州", "杭州"], "4"]);
      await redone(deck);
      expect(forge(deck.dir)).toEqual(before);
    }));

  test("挪一行以后改的是没挪到的行：撤「挪一行」照样行，改的那一格留着", () =>
    Service.use(async deck => {
      const move = await table(deck, "row-move", { at: 3, to: 4 });
      await type(deck, 1, 1, "5");
      await undone(deck, { id: move });
      expect([column(deck, 0).slice(3, 5), cells(deck)[1]![1]]).toEqual([["杭州", "苏州"], "5"]);
    }));

  test("段落：挪了一段、再给它加粗，撤「挪一段」不会把粗体留在另一段上", () =>
    Service.use(
      async deck => {
        const paras = () => deck.block(SUMMARY, "zh", "sub")!.tbox;
        const move = await did(deck, SUMMARY, "para-move", { id: "sub", at: 0, to: 1 });
        expect(paras()).toEqual([{ text: "乙" }, { text: "甲" }, { text: "丙" }]);
        await did(deck, SUMMARY, "text", {
          id: "sub",
          value: [{ text: "乙", st: "bold" }, { text: "甲" }, { text: "丙" }],
        });
        await refusedUndo(deck, move);
        expect(paras()).toEqual([{ text: "乙", st: "bold" }, { text: "甲" }, { text: "丙" }]);
      },
      dir =>
        rewrite(
          dir,
          SUMMARY,
          raw =>
            (named(raw.zh.blocks, "sub").tbox = [{ text: "甲" }, { text: "乙" }, { text: "丙" }]),
        ),
    ));

  test("段落：先加粗、再把那一段挪走，撤加粗不会改到挪来的那一段", () =>
    Service.use(
      async deck => {
        const bold = await did(deck, SUMMARY, "text", {
          id: "sub",
          value: [
            { text: "甲", st: "bold" },
            { text: "乙", st: "bold" },
          ],
        });
        await did(deck, SUMMARY, "para-move", { id: "sub", at: 0, to: 1 });
        await refusedUndo(deck, bold);
      },
      dir =>
        rewrite(
          dir,
          SUMMARY,
          raw => (named(raw.zh.blocks, "sub").tbox = [{ text: "甲" }, { text: "乙", st: "bold" }]),
        ),
    ));

  test("别的程序把两列换了位置：撤早先的「改字」不会改到换来的那一列", () =>
    Service.use(async deck => {
      const cell = await type(deck, 1, 2, "4");
      deck.outside(STORES, raw =>
        named(raw.zh.blocks, "stores").table.forEach((row: Row) =>
          row.tr.splice(1, 2, row.tr[2], row.tr[1]),
        ),
      );
      await refusedUndo(deck, cell);
    }));
});

function dice(seed: number): (n: number) => number {
  let s = seed;
  return n => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return Math.floor((s / 2 ** 32) * n);
  };
}

class Desk {
  readonly shown: Shown;
  constructor(readonly dir: string) {
    this.shown = new Shown(dir);
  }

  do(file: string, op: string, more: Record<string, unknown>): string | null {
    const { revs, pages } = editState(this.dir, this.shown);
    return (
      edit(
        this.dir,
        {
          file,
          rev: revs[(more.of as string) ?? file],
          lang: "zh",
          op,
          ...(op.startsWith("page-") ? { pages } : {}),
          ...more,
        } as never,
        this.shown,
      ).change?.id ?? null
    );
  }

  tries(run: () => unknown): boolean {
    try {
      run();
      return true;
    } catch (e) {
      if (!(e instanceof Conflict)) throw e;
      return false;
    }
  }
}

type Line = { id: number; cells: string[] };
type Did = {
  id: string;
  line?: number;
  cell?: number;
  old?: string;
  at?: number;
  to?: number;
  op: string;
  was?: Line;
};
const LISTS = {
  表格: {
    file: STORES,
    block: "stores",
    ops: ["row-add", "row-del", "row-move"],
    width: 4,
    put: (lines: Line[]) => lines.map(l => l.cells),
    one: (l: Line) => l.cells as unknown,
  },
  段落: {
    file: SUMMARY,
    block: "sub",
    ops: ["para-add", "para-del", "para-move"],
    width: 2,
    put: (lines: Line[]) =>
      lines.map(l => ({ text: l.cells[0]!, ...(l.cells[1] ? { st: l.cells[1] } : {}) })),
    one: (l: Line) => ({ text: l.cells[0]!, ...(l.cells[1] ? { st: l.cells[1] } : {}) }),
  },
} as const;

for (const [name, { file, block, ops, width, put, one }] of Object.entries(LISTS)) {
  test(`${name}：随机改几步，再随便挑一步撤：要么撤得一处不差，要么拒绝并且文件不动`, () => {
    const roll = dice(20261225),
      counts = { undone: 0, refused: 0 },
      pick = <T>(list: readonly T[]) => list[roll(list.length)]!;
    const values = name === "表格" ? ["", "2", "9"] : ["甲", "乙"],
      marks = name === "表格" ? values : ["", "bold"];
    for (let round = 0; round < 60; round++) {
      const dir = tempDir("forge-any-");
      copyDemo(dir);
      let next = 0;
      const fresh = (): Line => ({
        id: next++,
        cells: Array.from({ length: width }, (_, c) =>
          c === width - 1 ? pick(marks) : pick(values),
        ),
      });
      const lines = [fresh(), fresh(), fresh(), fresh()],
        key = name === "表格" ? "table" : "tbox";
      rewrite(dir, file, raw => {
        const b = named(raw.zh.blocks, block);
        b[key] = put(lines);
        delete b.row_heights;
        raw.en.blocks = raw.en.blocks.filter((x: Block) => x.id !== block);
      });
      const desk = new Desk(dir),
        done: Did[] = [];
      const [add, del, move] = ops,
        now = () => named(JSON.parse(readFileSync(join(dir, file), "utf8")).zh.blocks, block)[key];
      for (let k = 0; k < 6; k++) {
        const act = pick(["text", "text", "text", move, move, add, del]),
          at = roll(lines.length);
        if (act === add) {
          const line = fresh(),
            slot = roll(lines.length + 1),
            id = desk.do(file, act, { id: block, at: slot, value: one(line) });
          lines.splice(slot, 0, line);
          done.push({ id: id!, op: "add", line: line.id });
        } else if (act === del) {
          if (lines.length < 2) continue;
          const id = desk.do(file, act, { id: block, at });
          done.push({ id: id!, op: "del", at, was: lines.splice(at, 1)[0]! });
        } else if (act === move) {
          const to = roll(lines.length),
            id = desk.do(file, act, { id: block, at, to });
          if (!id) continue;
          lines.splice(to, 0, lines.splice(at, 1)[0]!);
          done.push({ id, op: "move", at, to });
        } else {
          const line = lines[at]!,
            cell = roll(width),
            old = line.cells[cell]!;
          line.cells[cell] = pick(cell === width - 1 ? marks : values);
          const id = desk.do(
            file,
            "text",
            name === "表格"
              ? { id: block, cell: [at, cell], value: line.cells[cell] }
              : { id: block, value: put(lines) },
          );
          if (id) done.push({ id, op: "text", line: line.id, cell, old });
        }
        expect(JSON.parse(JSON.stringify(now()))).toEqual(put(lines));
      }
      if (!done.length) continue;
      const c = pick(done),
        before = readFileSync(join(dir, file), "utf8"),
        lost = listing(dir).gone.includes(c.id);
      const ok = desk.tries(() => undo(dir, desk.shown, { id: c.id }));
      expect([round, c.op, lost]).toEqual([round, c.op, !ok]);
      counts[ok ? "undone" : "refused"]++;
      if (!ok) {
        expect(readFileSync(join(dir, file), "utf8")).toBe(before);
        continue;
      }
      if (c.op === "text") lines.find(l => l.id === c.line)!.cells[c.cell!] = c.old!;
      else if (c.op === "add")
        lines.splice(
          lines.findIndex(l => l.id === c.line),
          1,
        );
      else if (c.op === "del") lines.splice(c.at!, 0, c.was!);
      else lines.splice(c.at!, 0, lines.splice(c.to!, 1)[0]!);
      expect([round, c.op, now()]).toEqual([round, c.op, put(lines) as never]);
      const after = readFileSync(join(dir, file), "utf8");
      expect(desk.tries(() => redo(dir, desk.shown))).toBe(true);
      expect(readFileSync(join(dir, file), "utf8")).toBe(before);
      expect(desk.tries(() => undo(dir, desk.shown))).toBe(true);
      expect(readFileSync(join(dir, file), "utf8")).toBe(after);
    }
    expect(Math.min(counts.undone, counts.refused)).toBeGreaterThan(10);
  });
}

const box = (id: string) => ({ id, rect: "", bbox: [0, 0, 960, 8], fill: "#accent1" });
const sheets = (dir: string) => {
  ownRepo(dir);
  rewrite(
    dir,
    DECK,
    raw =>
      (raw.layouts = {
        旧版: { zh: [box("old")], en: [box("old")] },
        新版: { zh: [box("new")], en: [box("new")] },
        封底: { zh: [box("end")], en: [box("end")] },
      }),
  );
};

describe("版式的改动记录跟着当初那个版式，不跟着名字", () => {
  const act = (deck: Service, op: string, layout: string, more: Record<string, unknown> = {}) =>
    did(deck, DECK, op, { layout, ...more });
  const names = (deck: Service) => Object.keys(JSON.parse(deck.text(DECK)).layouts);

  async function played(deck: Service, steps: (() => Promise<string>)[]): Promise<string[]> {
    const seen = [forge(deck.dir)],
      ids: string[] = [];
    for (const step of steps) {
      ids.push(await step());
      seen.push(forge(deck.dir));
    }
    await backAndForth(deck, seen);
    return ids;
  }

  test("删掉一个版式，再把另一个改成它的名字：按顺序撤两次、重做两次，逐字节对得上", () =>
    Service.use(
      async deck =>
        void (await played(deck, [
          () => act(deck, "layout-del", "旧版"),
          () => act(deck, "rename", "新版", { value: "旧版" }),
        ])),
      sheets,
    ));

  test("改了名，再照另一个复制一个叫原来的名字：撤两次、重做两次，逐字节对得上", () =>
    Service.use(
      async deck =>
        void (await played(deck, [
          () => act(deck, "rename", "新版", { value: "甲" }),
          () => act(deck, "layout-copy", "旧版", { value: "新版" }),
        ])),
      sheets,
    ));

  test("两个版式删之前、改名之前各改过一块：撤到底、重做到底，各回各的", () =>
    Service.use(
      async deck =>
        void (await played(deck, [
          () => act(deck, "fill", "旧版", { id: "old", value: "#accent2" }),
          () => act(deck, "fill", "新版", { id: "new", value: "#accent3" }),
          () => act(deck, "layout-del", "旧版"),
          () => act(deck, "rename", "新版", { value: "旧版" }),
          () => act(deck, "fill", "旧版", { id: "new", value: "#accent4" }),
          () => act(deck, "rename", "旧版", { value: "甲" }),
        ])),
      sheets,
    ));

  test("名字让出来以后，删掉的那个能从历史里单独撤回来，叫原来的名字", () =>
    Service.use(async deck => {
      const del = await act(deck, "layout-del", "旧版");
      await act(deck, "rename", "新版", { value: "旧版" });
      await refusedUndo(deck, del, "已经有叫「旧版」的版式了");
      await act(deck, "rename", "旧版", { value: "甲" });
      await undone(deck, { id: del });
      expect(names(deck).sort()).toEqual(["封底", "旧版", "甲"].sort());
      expect([
        deck.block(DECK, "zh", "old", "旧版")?.id,
        deck.block(DECK, "zh", "new", "甲")?.id,
      ]).toEqual(["old", "new"]);
    }, sheets));

  test("改名那一条单独撤掉，后来在新名字下改的接着能撤", () =>
    Service.use(async deck => {
      const before = forge(deck.dir);
      const rename = await act(deck, "rename", "新版", { value: "甲" }),
        fill = await act(deck, "fill", "甲", { id: "new", value: "#accent3" });
      await undone(deck, { id: rename });
      expect(deck.block(DECK, "zh", "new", "新版")!.fill).toBe("#accent3");
      const { changes } = (await deck.call("GET", "/api/changes")).body;
      expect(changes.map((c: Record<string, string>) => [c.id, c.page])).toEqual([
        [fill, "版式 新版"],
      ]);
      await undone(deck);
      expect(forge(deck.dir)).toEqual(before);
    }, sheets));

  test("名字换给了别的版式：撤早先那次改名、换版式要拒绝，不会动到现在叫这个名字的", () =>
    Service.use(async deck => {
      const rename = await act(deck, "rename", "旧版", { value: "甲" });
      const used = await did(deck, SUMMARY, "layout", { value: "甲" });
      await did(deck, SUMMARY, "layout", { value: "封底" });
      const away = await did(deck, SUMMARY, "layout", { value: null });
      await act(deck, "layout-del", "甲");
      await act(deck, "rename", "新版", { value: "甲" });
      await refusedUndo(deck, rename, "版式「甲」在这之后");
      await refusedUndo(deck, used, "撤销不了");
      expect(await gone(deck)).not.toContain(away);
    }, sheets));

  test("以前的版本写的历史，改名以前的记录都写成了新名字：照样能一步步撤到底", () =>
    Service.use(async deck => {
      const before = forge(deck.dir);
      await act(deck, "fill", "新版", { id: "new", value: "#accent3" });
      await did(deck, SUMMARY, "layout", { value: "新版" });
      await act(deck, "rename", "新版", { value: "甲" });
      await act(deck, "fill", "甲", { id: "new", value: "#accent4" });
      const after = forge(deck.dir),
        path = join(deck.dir, "review", "changes.json"),
        read = () => JSON.parse(readFileSync(path, "utf8"));
      const old = read();
      old.applied[0].layout = old.applied[1].steps[0].new = "甲";
      writeFileSync(path, JSON.stringify({ applied: old.applied, undone: old.undone }));
      for (let k = 0; k < 4; k++) await undone(deck);
      expect(forge(deck.dir)).toEqual(before);
      const back = read();
      expect(back.undone[0].layout).toBe("甲");
      back.undone[0].layout = "新版";
      writeFileSync(path, JSON.stringify({ applied: back.applied, undone: back.undone }));
      for (let k = 0; k < 4; k++) await redone(deck);
      expect(forge(deck.dir)).toEqual(after);
    }, sheets));

  test("版式名改成全是数字的，再改回来：它在文件里的位置不变，撤销逐字节回去", () =>
    Service.use(async deck => {
      const before = deck.text(DECK),
        order = (list: string[]) =>
          list
            .map(n => deck.text(DECK).indexOf(`"${n}": {`))
            .every((at, k, all) => at > 0 && (k === 0 || at > all[k - 1]!));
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

describe("隔着后来的改动单独撤一条，再重做：先后回到撤之前", () => {
  const cases: Record<string, (deck: Service) => Promise<string>> = {
    "新建页，后来又在同一处新建一页": async deck => {
      const add = async (name: string) => {
        const { revs, pages } = (await deck.call("GET", "/api/edit")).body,
          done = await deck.post("/api/edit", {
            op: "page-add",
            file: `pages/00-${name}.forge`,
            after: SUMMARY,
            value: null,
            pages,
            revs,
          });
        expect([done.status, done.body.error]).toEqual([200, undefined]);
        return done.body.change.id as string;
      };
      const first = await add("page");
      await add("page-2");
      return first;
    },
    "调顺序，后来又新建一页": async deck => {
      const { pages } = (await deck.call("GET", "/api/edit")).body,
        first = await did(deck, STORES, "page-order", {
          value: [STORES, ...pages.filter((f: string) => f !== STORES)],
          moved: [STORES],
          pages,
        });
      const now = (await deck.call("GET", "/api/edit")).body.pages;
      await did(deck, "pages/00-page.forge", "page-add", {
        after: now[0],
        value: null,
        pages: now,
      });
      return first;
    },
    "复制版式，后来又照它复制一个": async deck => {
      const first = await did(deck, DECK, "layout-copy", { layout: "旧版", value: "甲" });
      await did(deck, DECK, "layout-copy", { layout: "甲", value: "乙" });
      return first;
    },
    "加一块，后来又加一块，再删掉原来压在下面的那一块": async deck => {
      const first = await did(deck, SUMMARY, "add", {
        value: { kind: "rect", bbox: [10, 10, 60, 40] },
      });
      await did(deck, SUMMARY, "add", { value: { kind: "circle", bbox: [20, 20, 60, 40] } });
      await did(deck, SUMMARY, "delete", { id: "c3-body" });
      return first;
    },
  };
  test.each(Object.keys(cases))("%s", name =>
    Service.use(async deck => {
      const first = await cases[name]!(deck),
        before = forge(deck.dir);
      await undone(deck, { id: first });
      const without = forge(deck.dir);
      expect(without).not.toEqual(before);
      await redone(deck);
      expect(forge(deck.dir)).toEqual(before);
      await undone(deck);
      expect(forge(deck.dir)).toEqual(without);
    }, sheets),
  );
});

test("随机改 40 步，全部撤销、全部重做，每一步都逐字节对得上", () => {
  for (const seed of [1, 2, 3]) {
    const dir = tempDir("forge-all-"),
      roll = dice(seed),
      pick = <T>(list: readonly T[]) => list[roll(list.length)]!;
    copyDemo(dir);
    sheets(dir);
    const desk = new Desk(dir),
      seen = [forge(dir)],
      NAMES = ["旧版", "新版", "封底", "甲", "2026"];
    const raw = (file: string) => JSON.parse(readFileSync(join(dir, file), "utf8"));
    let made = 0;
    const step = (): string | null | undefined => {
      const { pages } = editState(dir, desk.shown),
        layouts = Object.keys(raw(DECK).layouts ?? {}),
        layout: string | undefined = pick(layouts),
        page = pick(pages);
      const stores = pages.find(f => f.endsWith("-stores.forge")),
        tall = stores ? named(raw(stores).zh.blocks, "stores").table.length : 0;
      const block = layout ? pick(raw(DECK).layouts[layout].zh as Block[])?.id : undefined;
      switch (roll(14)) {
        case 0:
          return layout && desk.do(DECK, "rename", { layout, value: pick(NAMES) });
        case 1:
          return layout && desk.do(DECK, "layout-del", { layout });
        case 2:
          return layout && desk.do(DECK, "layout-copy", { layout, value: pick(NAMES) });
        case 3:
          return desk.do(DECK, "layout-add", { value: pick(NAMES) });
        case 4:
          return block
            ? desk.do(DECK, "fill", {
                layout,
                id: block,
                value: pick(["#accent1", "#accent2", "#accent3"]),
              })
            : null;
        case 5:
          return desk.do(page, "layout", { value: pick([null, ...layouts]) });
        case 6:
          return stores
            ? desk.do(stores, "row-move", { id: "stores", at: roll(tall), to: roll(tall) })
            : null;
        case 7:
          return stores
            ? desk.do(stores, "text", {
                id: "stores",
                cell: [roll(tall), roll(4)],
                value: pick(["", "2", "9"]),
              })
            : null;
        case 8:
          return stores ? desk.do(stores, "row-add", { id: "stores", at: roll(tall + 1) }) : null;
        case 9:
          return stores ? desk.do(stores, "row-del", { id: "stores", at: roll(tall) }) : null;
        case 10:
          return desk.do(`pages/00-new${++made}.forge`, "page-copy", {
            rev: editState(dir, desk.shown).revs[page],
            of: page,
            after: pick(pages),
          });
        case 11:
          return desk.do(page, "page-del", {});
        case 12: {
          const rest = pages.filter(f => f !== page),
            slot = roll(rest.length + 1);
          return desk.do(page, "page-order", {
            value: rest.toSpliced(slot, 0, page),
            moved: [page],
          });
        }
        default:
          return desk.do(DECK, "text", { id: "foot", value: `页脚 ${roll(9)}` });
      }
    };
    while (seen.length <= 40) {
      let id: string | null | undefined = null;
      if (!desk.tries(() => (id = step()))) expect(forge(dir)).toEqual(seen.at(-1)!);
      if (id) seen.push(forge(dir));
    }
    for (const was of seen.slice(0, -1).reverse()) {
      undo(dir, desk.shown);
      expect(forge(dir)).toEqual(was);
    }
    for (const now of seen.slice(1)) {
      redo(dir, desk.shown);
      expect(forge(dir)).toEqual(now);
    }
  }
});

describe("存一次要么全存上，要么一点没动", () => {
  test("review 写不进去：改字、加段、页面操作、版式改名、撤销、重做、全部替换都报失败说原因，稿子和历史不动；修好再存只改一次", () =>
    Service.use(async deck => {
      const first = await did(deck, SUMMARY, "fill", { id: "c1", value: "#accent2" });
      await did(deck, SUMMARY, "fill", { id: "c2", value: "#accent2" });
      await undone(deck);
      const { revs, pages } = (await deck.call("GET", "/api/edit")).body,
        review = join(deck.dir, "review");
      const kept = () => ({ ...forge(deck.dir), history: deck.text("review/changes.json") }),
        before = kept(),
        mtime = (await deck.call("GET", "/api/mtime")).body.mtime;
      const asks: [string, Record<string, unknown>][] = [
        [
          "/api/edit",
          {
            file: SUMMARY,
            rev: revs[SUMMARY],
            lang: "zh",
            id: "sub",
            op: "para-add",
            at: 1,
            value: "多一段",
          },
        ],
        ["/api/edit", { file: STORES, rev: revs[STORES], op: "page-del", pages }],
        ["/api/edit", { file: DECK, rev: revs[DECK], op: "rename", layout: "新版", value: "甲" }],
        ["/api/edit", { file: DECK, rev: revs[DECK], op: "layout-del", layout: "新版" }],
        ["/api/undo", { id: first }],
        ["/api/undo", {}],
        ["/api/redo", {}],
        [
          "/api/edit",
          {
            file: SUMMARY,
            rev: revs[SUMMARY],
            lang: "zh",
            id: "c1-body",
            op: "text",
            value: "华东 8 家，华南 4 家。上半年先开沪和深圳。",
            batch: "b-1",
            what: "全部替换：上海 → 沪",
          },
        ],
      ];
      for (const [path, body] of asks) {
        chmodSync(review, 0o555);
        const done = await deck.post(path, body).finally(() => chmodSync(review, 0o755));
        expect([path, body.op, done.status, done.body.error]).toEqual([
          path,
          body.op,
          500,
          expect.stringContaining("没有权限读写"),
        ]);
        expect(kept()).toEqual(before);
      }
      expect(readdirSync(review).filter(f => f.endsWith(".tmp"))).toEqual([]);
      expect((await deck.call("GET", "/api/mtime")).body.mtime).toBe(mtime);
      expect((await deck.post(...asks[0]!)).status).toBe(200);
      expect(deck.block(SUMMARY, "zh", "sub")!.tbox.map((p: { text: string }) => p.text)).toEqual([
        "今天要定的三件事",
        "多一段",
      ]);
    }, sheets));

  test("页面写了、历史写到一半才坏：页面退回去，再存只改一次", () =>
    Service.use(async deck => {
      await did(deck, SUMMARY, "fill", { id: "c1", value: "#accent2" });
      const notes = join(deck.dir, "review", "changes.md"),
        before = forge(deck.dir),
        history = deck.text("review/changes.json");
      spawn(["sh", "-c", `rm '${notes}' && mkdir '${notes}'`], deck.dir);
      const done = await deck.change(STORES, "row-add", { id: "stores", at: 2 });
      expect([done.status, forge(deck.dir), deck.text("review/changes.json")]).toEqual([
        500,
        before,
        history,
      ]);
      spawn(["rmdir", notes], deck.dir);
      await table(deck, "row-add", { at: 2 });
      expect(rows(deck)).toHaveLength(8);
    }));

  test("退回存档时历史写不进去：稿子不动", () =>
    Service.use(
      async deck => {
        const start = (await deck.call("GET", "/api/archives")).body.timeline[0].id;
        await did(deck, SUMMARY, "text", { id: "title", value: "后来改的" });
        await deck.call("GET", "/api/mtime");
        const before = forge(deck.dir),
          review = join(deck.dir, "review");
        chmodSync(review, 0o555);
        const done = await deck
          .post("/api/archive/restore", { id: start })
          .finally(() => chmodSync(review, 0o755));
        expect([done.status, forge(deck.dir)]).toEqual([500, before]);
        expect((await deck.post("/api/archive/restore", { id: start })).status).toBe(200);
      },
      dir => void spawn(["git", "init", "-q"], dir),
    ));
});

describe("有合并格的表格加行、删行、挪行", () => {
  const M = { merged: true };
  const spanned = (dir: string) =>
    rewrite(dir, STORES, raw =>
      ["zh", "en"].forEach(lang => {
        const list = named(raw[lang].blocks, "stores").table;
        list[1].tr[0] = { text: "华东", rowspan: 3, fill: "#bg2" };
        list[2].tr[0] = list[3].tr[0] = M;
        list[4].tr.splice(1, 2, { text: "待定", colspan: 2 }, M);
      }),
    );

  async function whole(deck: Service, op: string, more: Record<string, unknown>): Promise<any[][]> {
    const before = forge(deck.dir);
    await table(deck, op, more);
    for (const lang of ["zh", "en"]) {
      const grid = cells(deck, lang),
        covered = new Set<string>();
      expect(grid.map(r => r.length)).toEqual(grid.map(() => 4));
      grid.forEach((row, r) =>
        row.forEach((cell, c) => {
          for (let y = 0; y < (cell.rowspan ?? 1); y++)
            for (let x = 0; x < (cell.colspan ?? 1); x++)
              if (x || y) covered.add(`${r + y},${c + x}`);
        }),
      );
      expect(
        grid.flatMap((row, r) => row.flatMap((cell, c) => (cell.merged ? [`${r},${c}`] : []))),
      ).toEqual([...covered].sort());
    }
    const made = cells(deck);
    await undone(deck);
    expect(forge(deck.dir)).toEqual(before);
    return made;
  }

  test("加行：加在往下合并的格中间，那一格跟着多占一行；加在外面照常；往右合并的行下面加出来的也是 4 格", () =>
    Service.use(async deck => {
      expect((await whole(deck, "row-add", { at: 2 })).slice(1, 5).map(r => r.slice(0, 2))).toEqual(
        [
          [{ text: "华东", rowspan: 4, fill: "#bg2" }, "4"],
          [M, ""],
          [M, "3"],
          [M, "2"],
        ],
      );
      expect((await whole(deck, "row-add", { at: 4 })).slice(3, 5)).toEqual([
        [M, "2", "5 月起", "商场一层"],
        ["", "", "", ""],
      ]);
      expect((await whole(deck, "row-add", { at: 5 }))[5]).toEqual(["", "", "", ""]);
      expect((await whole(deck, "row-add", { at: 3, value: [M, "1", "2", "3"] }))[3]).toEqual([
        M,
        "1",
        "2",
        "3",
      ]);
      expect(
        (
          await whole(deck, "row-add", {
            at: 4,
            value: [{ text: "华东", rowspan: 3 }, "1", "2", "3"],
          })
        )[4],
      ).toEqual([{ text: "华东" }, "1", "2", "3"]);
    }, spanned));

  test("删行：删的是合并格开头那一行，字和底色挪到下一行；删中间的，它少占一行；只剩一行就不再写合并", () =>
    Service.use(async deck => {
      expect((await whole(deck, "row-del", { at: 1 })).slice(1, 3)).toEqual([
        [{ text: "华东", rowspan: 2, fill: "#bg2" }, "3", "4 月起", "写字楼底商"],
        [M, "2", "5 月起", "商场一层"],
      ]);
      expect((await whole(deck, "row-del", { at: 2 })).slice(1, 3).map(r => r[0])).toEqual([
        { text: "华东", rowspan: 2, fill: "#bg2" },
        M,
      ]);
      await table(deck, "row-del", { at: 3 });
      expect((await whole(deck, "row-del", { at: 2 }))[1]![0]).toEqual({
        text: "华东",
        fill: "#bg2",
      });
      expect((await whole(deck, "row-del", { at: 3 }))[3]![0]).toBe("广州");
    }, spanned));

  test("挪行：会把上下合并的格拆开的不挪，说清楚；别的行照挪", () =>
    Service.use(async deck => {
      const before = forge(deck.dir);
      for (const [at, to] of [
        [1, 5],
        [2, 1],
        [5, 2],
        [5, 3],
      ]) {
        const done = await deck.change(STORES, "row-move", { id: "stores", at, to });
        expect([at, to, done.status, done.body.error]).toEqual([
          at,
          to,
          409,
          expect.stringContaining("上下合并的格"),
        ]);
      }
      expect(forge(deck.dir)).toEqual(before);
      expect((await whole(deck, "row-move", { at: 5, to: 1 })).map(r => r[0].text ?? r[0])).toEqual(
        ["城市", "广州", "华东", M, M, "苏州", "合计"],
      );
      await whole(deck, "row-move", { at: 4, to: 5 });
    }, spanned));

  test("被盖住的格没留位置：加、删、挪都拒绝，一格都不串", () =>
    Service.use(
      async deck => {
        const before = forge(deck.dir);
        for (const [op, more] of [
          ["row-del", { at: 1 }],
          ["row-del", { at: 2 }],
          ["row-add", { at: 2 }],
          ["row-move", { at: 4, to: 5 }],
        ] as const) {
          const done = await deck.change(STORES, op, { id: "stores", ...more });
          expect([op, done.status, done.body.error]).toEqual([
            op,
            409,
            expect.stringContaining("合并的格"),
          ]);
        }
        expect(forge(deck.dir)).toEqual(before);
      },
      dir =>
        rewrite(dir, STORES, raw => {
          const list = named(raw.zh.blocks, "stores").table;
          list[1].tr[0] = { text: "上海", rowspan: 2 };
          list[2].tr.shift();
        }),
    ));
});

type Hand = (raw: unknown) => string;
const escaped = (text: string) =>
  text.replace(/[\u0080-\uffff]/g, c => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));

function byHand(v: any, deep: number, roll: (n: number) => number): string {
  const wide = (n: number) => " ".repeat(roll(n));
  if (v === null || typeof v !== "object")
    return roll(3) ? JSON.stringify(v) : escaped(JSON.stringify(v));
  const list = Array.isArray(v),
    keys = Object.keys(v),
    tall = deep < 5 && roll(4) > 0,
    pad = " ".repeat(3 * deep);
  if (!list && roll(2)) keys.reverse();
  const items = keys.map(
    k => (list ? "" : `${JSON.stringify(k)}${wide(2)}:${wide(3)}`) + byHand(v[k], deep + 1, roll),
  );
  const [open, close] = list ? "[]" : "{}";
  return tall && items.length
    ? `${open}\n${pad}   ${items.join(`${wide(2)},\n${pad}   `)}\n${pad}${close}`
    : `${open}${wide(2)}${items.join(`,${wide(3)}`)}${wide(2)}${close}`;
}

const HANDS: Record<string, Hand> = {
  "缩进两格，每样一行": raw => JSON.stringify(raw, null, 2) + "\n",
  "缩进四格，结尾没有换行": raw => JSON.stringify(raw, null, 4),
  "用 Tab 缩进": raw => JSON.stringify(raw, null, "\t") + "\n\n",
  "全挤在一行": raw => JSON.stringify(raw),
  "Windows 的换行，中文写成转义": raw =>
    escaped(JSON.stringify(raw, null, 2)).replaceAll("\n", "\r\n"),
  "有的一行有的几行，键倒着写": raw => "\n" + byHand(raw, 0, dice(7)) + " \n",
};
const inHand = (hand: Hand) => (dir: string) => {
  for (const file of Object.keys(forge(dir)))
    writeFileSync(join(dir, file), hand(JSON.parse(readFileSync(join(dir, file), "utf8"))));
};
const PARAS = [
  { text: "甲" },
  { text: "乙", st: "bold" },
  { runs: ["丙", { text: "丁", st: "bold" }] },
];

describe("页面文件不是产品自己的排法：改了再撤，文件逐字节回到原样", () => {
  type Act = [string, string, Record<string, unknown>];
  const ACTS: Record<string, Act> = {
    改字: [SUMMARY, "text", { id: "sub", value: "换一句" }],
    带格式的字改成一句: [SUMMARY, "text", { id: "paras", value: "换一句" }],
    改一格: [STORES, "text", { id: "stores", cell: [1, 1], value: "9" }],
    加一行: [STORES, "row-add", { id: "stores", at: 2, value: ["成都", "3", "", ""] }],
    删一行: [STORES, "row-del", { id: "stores", at: 2 }],
    挪一行: [STORES, "row-move", { id: "stores", at: 1, to: 3 }],
    加一段: [SUMMARY, "para-add", { id: "paras", at: 1, value: { text: "新" } }],
    删一段: [SUMMARY, "para-del", { id: "paras", at: 1 }],
    挪一段: [SUMMARY, "para-move", { id: "paras", at: 0, to: 2 }],
    挪位置: [SUMMARY, "bbox", { id: "sub", value: [1, 2, 300, 40] }],
    改填充: [SUMMARY, "fill", { id: "paras", value: "#accent2" }],
    加一样: [SUMMARY, "add", { value: { kind: "tbox", bbox: [10, 10, 200, 40] } }],
    删一样: [SUMMARY, "delete", { id: "paras" }],
    删第一样: [STORES, "delete", { id: "stores" }],
    改切换: [SUMMARY, "transition", { value: "fade" }],
    隐藏: [SUMMARY, "page-hide", {}],
    删光讲稿: [SUMMARY, "notes", { value: [] }],
    改讲稿: [SUMMARY, "notes", { value: [{ text: "只有自己人知道", for: ["internal"] }] }],
    标一块给谁看: [SUMMARY, "for", { id: "paras", value: ["internal"] }],
    标一页给谁看: [SUMMARY, "page-for", { value: ["internal"] }],
    改字号: [SUMMARY, "set", { id: "paras", key: "font_size", value: 30 }],
    粘贴: [
      SUMMARY,
      "paste",
      {
        value: {
          blocks: {
            zh: [{ id: "p", tbox: PARAS, bbox: [1, 1, 90, 60] }],
            en: [{ id: "p", tbox: PARAS, bbox: [1, 1, 90, 60] }],
          },
        },
      },
    ],
    换版式: [SUMMARY, "layout", { value: "旧版" }],
    删一页: [SUMMARY, "page-del", {}],
    复制一页: ["pages/09-copy.forge", "page-copy", { of: SUMMARY }],
    版式改名: [DECK, "rename", { layout: "旧版", value: "甲" }],
    删版式: [DECK, "layout-del", { layout: "旧版" }],
    复制版式: [DECK, "layout-copy", { layout: "旧版", value: "新的" }],
    改版式里的填充: [DECK, "fill", { layout: "旧版", id: "old", value: "#accent2" }],
  };
  const AFTER: Act[] = [
    [SUMMARY, "text", { id: "title", value: "前面这一块后来又改过" }],
    [STORES, "text", { id: "title", value: "这一页前面也改过" }],
    [DECK, "text", { id: "foot", value: "母版也改过" }],
  ];
  const prepared = (hand: Hand) => (dir: string) => {
    sheets(dir);
    rewrite(dir, SUMMARY, raw =>
      ["zh", "en"].forEach(lang =>
        raw[lang].blocks.splice(1, 0, {
          id: "paras",
          tbox: PARAS,
          bbox: [40, 300, 400, 90],
          fill: {
            type: "gradient",
            angle: 90,
            stops: [
              ["#accent1", 0],
              ["#accent2", 1],
            ],
          },
        }),
      ),
    );
    inHand(hand)(dir);
  };

  for (const [style, hand] of Object.entries(HANDS)) {
    test(`${style}：每种改动撤掉、重做、再撤`, () => {
      const dir = tempDir("forge-hand-");
      copyDemo(dir);
      prepared(hand)(dir);
      const desk = new Desk(dir),
        before = forge(dir),
        wrong: string[] = [];
      for (const [name, [file, op, more]] of Object.entries(ACTS)) {
        expect([name, desk.do(file, op, more)]).toEqual([name, expect.any(String)]);
        const after = forge(dir);
        expect([name, Bun.deepEquals(after, before)]).toEqual([name, false]);
        for (const [act, turn, want] of [
          ["撤销", undo, before],
          ["重做", redo, after],
          ["再撤", undo, before],
        ] as const) {
          turn(dir, desk.shown);
          if (!Bun.deepEquals(forge(dir), want)) wrong.push(`${name}：${act}`);
          for (const [f, text] of Object.entries(want)) writeFileSync(join(dir, f), text);
        }
      }
      expect(wrong).toEqual([]);
    });

    test(`${style}：前面又改过再单独撤，和只做后面那一处一字不差；重做回到撤之前`, () => {
      const from = tempDir("forge-apart-"),
        wrong: string[] = [];
      copyDemo(from);
      prepared(hand)(from);
      const before = forge(from);
      const on = () => {
        const dir = tempDir("forge-apart-");
        cpSync(from, dir, { recursive: true });
        return new Desk(dir);
      };
      for (const [name, [file, op, more]] of Object.entries(ACTS)) {
        const alone = on(),
          both = on(),
          first = both.do(file, op, more)!;
        for (const desk of [alone, both])
          for (const [at, act, how] of AFTER.filter(([at]) => op !== "page-del" || at !== file)) {
            const now = Object.keys(forge(desk.dir)).find(f => pageName(f) === pageName(at))!;
            expect([name, act, desk.do(now, act, how)]).toEqual([name, act, expect.any(String)]);
          }
        const then = forge(both.dir);
        undo(both.dir, both.shown, { id: first });
        if (!Bun.deepEquals(forge(both.dir), forge(alone.dir))) wrong.push(`${name}：撤销`);
        redo(both.dir, both.shown);
        if (!Bun.deepEquals(forge(both.dir), then)) wrong.push(`${name}：重做`);
      }
      expect([wrong, forge(from)]).toEqual([[], before]);
    });

    test(`${style}：以前的版本存下的历史，前面又改过再单独撤，和只做后面那一处一字不差；剩下的接着撤，回到原样`, () => {
      const from = tempDir("forge-older-"),
        dirs = [tempDir("forge-older-"), tempDir("forge-older-")],
        wrong: string[] = [];
      copyDemo(from);
      prepared(hand)(from);
      const before = forge(from);
      for (const [name, [file, op, more]] of Object.entries(ACTS)) {
        const [alone, both] = dirs.map(dir => {
          for (const part of ["pages", "review"])
            rmSync(join(dir, part), { recursive: true, force: true });
          cpSync(from, dir, { recursive: true });
          return new Desk(dir);
        }) as [Desk, Desk];
        const first = both.do(file, op, more)!,
          later = AFTER.filter(([at]) => op !== "page-del" || at !== file);
        for (const desk of [alone, both])
          for (const [at, act, how] of later)
            desk.do(
              Object.keys(forge(desk.dir)).find(f => pageName(f) === pageName(at))!,
              act,
              how,
            );
        const history = join(both.dir, "review", "changes.json");
        writeFileSync(
          history,
          JSON.stringify(
            JSON.parse(readFileSync(history, "utf8"), (key, value) =>
              key === "laid" ? undefined : value,
            ),
          ),
        );
        undo(both.dir, both.shown, { id: first });
        if (!Bun.deepEquals(forge(both.dir), forge(alone.dir))) wrong.push(`${name}：单独撤`);
        for (const _ of later) undo(both.dir, both.shown);
        if (!Bun.deepEquals(forge(both.dir), before)) wrong.push(`${name}：撤完`);
      }
      expect(wrong).toEqual([]);
    });

    test(`${style}：以前的版本存下的历史没记原来的排法，照样读；按顺序撤、重做逐字节对得上，单独撤前面一条内容对得上`, () => {
      const from = tempDir("forge-older-"),
        wrong: string[] = [],
        meant = (dir: string) =>
          Object.fromEntries(Object.entries(forge(dir)).map(([f, text]) => [f, JSON.parse(text)]));
      copyDemo(from);
      prepared(hand)(from);
      const before = forge(from);
      for (const [name, [file, op, more]] of Object.entries(ACTS)) {
        const [dir, alone] = [tempDir("forge-older-"), tempDir("forge-older-")];
        for (const to of [dir, alone]) cpSync(from, to, { recursive: true });
        const first = new Desk(dir).do(file, op, more)!,
          after = forge(dir),
          history = join(dir, "review", "changes.json");
        const forget = () =>
          writeFileSync(
            history,
            JSON.stringify(
              JSON.parse(readFileSync(history, "utf8"), (key, value) =>
                key === "laid" ? undefined : value,
              ),
            ),
          );
        forget();
        undo(dir, new Shown(dir));
        if (!Bun.deepEquals(forge(dir), before)) wrong.push(`${name}：撤销`);
        forget();
        redo(dir, new Shown(dir));
        if (!Bun.deepEquals(forge(dir), after)) wrong.push(`${name}：重做`);
        for (const at of [dir, alone]) {
          const now = Object.keys(forge(at)).find(f => pageName(f) === "cover")!;
          expect(
            new Desk(at).do(file === DECK ? DECK : now, "text", {
              id: file === DECK ? "foot" : "title",
              value: "后来改的",
            }),
          ).toEqual(expect.any(String));
        }
        forget();
        undo(dir, new Shown(dir), { id: first });
        if (!Bun.deepEquals(meant(dir), meant(alone))) wrong.push(`${name}：单独撤`);
      }
      expect(wrong).toEqual([]);
    });

    test(`${style}：以前的版本存下的整批替换，前面又改过再整批撤，和只做后面那一处一字不差`, () =>
      Service.use(async deck => {
        const { dir } = deck,
          change = () => did(deck, SUMMARY, "text", { id: "title", value: "前面这一块后来又改过" });
        const before = forge(dir);
        await change();
        const alone = forge(dir);
        await undone(deck);
        expect(forge(dir)).toEqual(before);
        const all = await replaceAll(deck, { find: "甲", to: "很长的一句" });
        expect([all.status, all.body.hits.length]).toEqual([200, 2]);
        await change();
        const history = join(dir, "review", "changes.json");
        writeFileSync(
          history,
          JSON.stringify(
            JSON.parse(readFileSync(history, "utf8"), (key, value) =>
              key === "laid" ? undefined : value,
            ),
          ),
        );
        await undone(deck, { batch: all.body.batch });
        expect(forge(dir)).toEqual(alone);
      }, prepared(hand)));

    test(`${style}：连着拖几下并成一条，一次撤回到拖之前；全部替换也能整批撤回`, () =>
      Service.use(async deck => {
        const before = forge(deck.dir);
        let join: string | undefined;
        for (const value of ["#accent2", null, "#accent3"]) {
          join = await did(deck, SUMMARY, "fill", {
            id: "paras",
            value,
            ...(join ? { join } : {}),
          });
        }
        expect((await deck.call("GET", "/api/changes")).body.changes).toHaveLength(1);
        const filled = forge(deck.dir);
        await backAndForth(deck, [before, filled]);
        await undone(deck);
        const all = await replaceAll(deck, { find: "甲", to: "很长的一句" });
        expect([all.status, all.body.hits.length]).toEqual([200, 2]);
        const swapped = forge(deck.dir);
        await undone(deck, { batch: all.body.batch });
        expect(forge(deck.dir)).toEqual(before);
        await redone(deck);
        await redone(deck);
        expect(forge(deck.dir)).toEqual(swapped);
      }, prepared(hand)));
  }
});

test("文件排法随机、改动随机：一路改下去，一路撤回来、重做、再撤，每一步逐字节对得上", () => {
  const roll = dice(20261226),
    pick = <T>(list: readonly T[]) => list[roll(list.length)]!;
  let steps = 0;
  for (let round = 0; round < 40; round++) {
    const dir = tempDir("forge-hand-");
    copyDemo(dir);
    rewrite(dir, SUMMARY, raw =>
      raw.zh.blocks.push({ id: "paras", tbox: PARAS, bbox: [40, 300, 400, 90] }),
    );
    inHand(raw => byHand(raw, 0, roll) + pick(["", "\n", "\r\n\n"]))(dir);
    const desk = new Desk(dir),
      seen = [forge(dir)];
    const list = (file: string, id: string, key: string) =>
      named(JSON.parse(readFileSync(join(dir, file), "utf8")).zh.blocks, id)[key] as unknown[];
    for (let k = 0; k < 8; k++) {
      const n = list(STORES, "stores", "table").length,
        m = list(SUMMARY, "paras", "tbox").length;
      const [file, op, more] = pick<() => [string, string, Record<string, unknown>]>([
        () => [
          STORES,
          "text",
          { id: "stores", cell: [roll(n), roll(3)], value: pick(["甲", '"引号"', "😀", ""]) },
        ],
        () => [STORES, "row-add", { id: "stores", at: 1 + roll(n), value: ["新", "1", "", ""] }],
        () =>
          n > 3
            ? [STORES, "row-del", { id: "stores", at: 1 + roll(n - 1) }]
            : [STORES, "bbox", { id: "stores", value: [roll(90), 9, 500, 200] }],
        () => [STORES, "row-move", { id: "stores", at: roll(n), to: roll(n) }],
        () => [
          SUMMARY,
          "para-add",
          { id: "paras", at: roll(m + 1), value: { text: pick(["戊", "😁"]) } },
        ],
        () =>
          m > 1
            ? [SUMMARY, "para-del", { id: "paras", at: roll(m) }]
            : [SUMMARY, "fill", { id: "paras", value: pick(["#accent1", "#accent2"]) }],
        () => [SUMMARY, "para-move", { id: "paras", at: roll(m), to: roll(m) }],
        () => [SUMMARY, "bbox", { id: "paras", value: [roll(90), roll(90), 300, 60] }],
        () => [SUMMARY, "add", { value: { kind: "rect", bbox: [roll(90), 10, 60, 40] } }],
        () => [
          SUMMARY,
          "delete",
          {
            id:
              pick(
                JSON.parse(readFileSync(join(dir, SUMMARY), "utf8"))
                  .zh.blocks.filter((b: Block) => b.id !== "paras")
                  .map((b: Block) => b.id) as string[],
              ) ?? "paras",
          },
        ],
      ])();
      if (op === "delete" && more.id === "paras") continue;
      if (desk.do(file, op, more)) seen.push(forge(dir));
    }
    const back = () =>
      seen
        .slice(0, -1)
        .reverse()
        .forEach((was, k) => {
          undo(dir, desk.shown);
          expect([round, k, forge(dir)]).toEqual([round, k, was]);
        });
    back();
    for (const [k, now] of seen.slice(1).entries()) {
      redo(dir, desk.shown);
      expect([round, k, forge(dir)]).toEqual([round, k, now]);
    }
    back();
    steps += seen.length - 1;
  }
  expect(steps).toBeGreaterThan(200);
});
