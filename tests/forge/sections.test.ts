import { afterAll, describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { ForgeService } from "../../src/forge/serve.ts";
import { sectionsOf } from "../../src/forge/sections.ts";
import { loadDeck } from "../../src/forge/deck.ts";
import { find, findAll, parse, type Rendered } from "../forge.ts";
import { cleanUp, spawn, tempDir, until } from "../harness.ts";
import { exportDeck, FORGE_CLI, importDeck } from "../roundtrip.ts";
import { box, withSlides } from "../slides.ts";
import { editTemplate } from "../template.ts";
import { ownRepo } from "./service.ts";
import { layDeck, nameOf, pages, STARTS, text } from "./sections-deck.ts";

afterAll(cleanUp);

type Reply = { status: number; body: Record<string, any> };
type Deck = {
  dir: string;
  get: (path: string) => Promise<Reply>;
  post: (path: string, body?: unknown) => Promise<Reply>;
};

const at = (dir: string, name: string) => pages(dir).find(f => f.endsWith(`-${name}.forge`))!;
const files = (dir: string) =>
  Object.fromEntries(["deck.forge", ...pages(dir)].map(f => [f, text(dir, f)]));
const names = (dir: string) => pages(dir).map(f => f.replace(/^pages\/\d+-|\.forge$/g, ""));
const groups = (dir: string) =>
  sectionsOf(loadDeck(dir).pages).map(s => [s.name, ...s.pages.map(p => p.name)]);
const short = (dir: string) =>
  groups(dir).map(
    ([name, ...list]) => `${name ?? "无"} ${list.map(n => Number(n!.slice(1))).join(" ")}`,
  );

async function withDeck(
  count: number,
  starts: Record<number, string>,
  run: (deck: Deck) => Promise<void>,
): Promise<void> {
  const dir = tempDir("forge-sections-");
  layDeck(dir, count, starts);
  ownRepo(dir);
  const service = new ForgeService(dir);
  await service.start();
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: req => service.handle(req, "127.0.0.1"),
  });
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`http://127.0.0.1:${server.port}${path}`, {
      method,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as Record<string, any> };
  };
  try {
    await run({
      dir,
      get: path => call("GET", path),
      post: (path, body) => call("POST", path, body),
    });
  } finally {
    void server.stop(true);
  }
}

async function change(deck: Deck, body: Record<string, unknown>): Promise<Reply> {
  const { revs } = (await deck.get("/api/edit")).body;
  return deck.post("/api/edit", {
    rev: revs[(body.of ?? body.file) as string] ?? "",
    pages: pages(deck.dir),
    revs,
    ...body,
  });
}
async function did(deck: Deck, body: Record<string, unknown>): Promise<Record<string, any>> {
  const done = await change(deck, body);
  expect([done.status, done.body.error]).toEqual([200, undefined]);
  return done.body;
}
async function moved(
  deck: Deck,
  picked: string[],
  before: string | null,
  under?: string,
): Promise<Record<string, any>> {
  const list = pages(deck.dir),
    moving = picked.map(n => at(deck.dir, n)),
    rest = list.filter(f => !moving.includes(f)),
    k = before === null ? rest.length : rest.indexOf(at(deck.dir, before));
  return did(deck, {
    op: "page-order",
    file: moving[0],
    moved: moving,
    value: [...rest.slice(0, k), ...moving, ...rest.slice(k)],
    ...(under === undefined ? {} : { under: at(deck.dir, under) }),
  });
}
const changes = async (deck: Deck) =>
  (await deck.get("/api/changes")).body.changes as Record<string, any>[];
const sizes = (dir: string) => groups(dir).map(g => [g[0], g.length - 1]);
const kinds = async (deck: Deck) => (await changes(deck)).map(c => [c.what, c.label]);
async function backAndForth(deck: Deck, before: Record<string, string>): Promise<void> {
  const after = files(deck.dir);
  expect((await deck.post("/api/undo")).status).toBe(200);
  expect(files(deck.dir)).toEqual(before);
  expect((await deck.post("/api/redo")).status).toBe(200);
  expect(files(deck.dir)).toEqual(after);
  expect((await deck.post("/api/undo")).status).toBe(200);
  expect(files(deck.dir)).toEqual(before);
}
const SEVEN = { 1: "甲", 3: "乙", 5: "丙" };

describe("forge 版的节，记在每一节的头一页上", () => {
  test("三十页分四节，第二节整节挪到第三节后面：页的先后跟着变，只记一条，撤销逐字节回去，重做又一样", () =>
    withDeck(30, { 0: "开场", ...STARTS }, async deck => {
      expect(sizes(deck.dir)).toEqual([
        ["开场", 3],
        ["市场", 8],
        ["打法", 10],
        ["预算", 9],
      ]);
      const before = files(deck.dir),
        market = groups(deck.dir)[1]!.slice(1) as string[];
      await moved(deck, market, "p22");
      expect(sizes(deck.dir)).toEqual([
        ["开场", 3],
        ["打法", 10],
        ["市场", 8],
        ["预算", 9],
      ]);
      expect(names(deck.dir).slice(0, 14)).toEqual([
        "p01",
        "p02",
        "p03",
        ...Array.from({ length: 10 }, (_, k) => nameOf(k + 11)),
        "p04",
      ]);
      expect(await kinds(deck)).toEqual([["调顺序", "调了顺序：挪了「市场」这一节"]]);
      await backAndForth(deck, before);
    }));

  test("新起一节、改节名、删掉一节：只改那一页的文件，每样一条，撤销逐字节回去；删掉一节页都还在", () =>
    withDeck(7, SEVEN, async deck => {
      const before = files(deck.dir),
        start = at(deck.dir, "p05");
      await did(deck, { op: "page-section", file: start, value: "  新的\n一节 " });
      expect(short(deck.dir)).toEqual(["无 1", "甲 2 3", "乙 4", "新的 一节 5", "丙 6 7"]);
      await did(deck, { op: "page-section", file: start, value: "收尾" });
      await did(deck, { op: "page-section", file: start, value: null });
      expect(files(deck.dir)).toEqual(before);
      expect(await kinds(deck)).toEqual([
        ["新建节", "从这一页开始「新的 一节」"],
        ["节改名", "「新的 一节」→「收尾」"],
        ["删节", "「收尾」，页都留着"],
      ]);
      await did(deck, { op: "page-section", file: at(deck.dir, "p04"), value: null });
      expect(short(deck.dir)).toEqual(["无 1", "甲 2 3 4 5", "丙 6 7"]);
      await backAndForth(deck, before);
      const blank = await change(deck, { op: "page-section", file: start, value: " " });
      expect([blank.status, blank.body.error]).toEqual([409, "节的名字是空的，写一个名字"]);
    }));

  test("删掉一节的头一页：节名挪到这一节的下一页，撤销逐字节回去；删光了这一节才没有", () =>
    withDeck(7, SEVEN, async deck => {
      const before = files(deck.dir);
      await did(deck, { op: "page-del", file: at(deck.dir, "p04") });
      expect(short(deck.dir)).toEqual(["无 1", "甲 2 3", "乙 5", "丙 6 7"]);
      await backAndForth(deck, before);
      await did(deck, { op: "page-del", file: at(deck.dir, "p04") });
      await did(deck, { op: "page-del", file: at(deck.dir, "p05") });
      expect(short(deck.dir)).toEqual(["无 1", "甲 2 3", "丙 6 7"]);
      await deck.post("/api/undo");
      await deck.post("/api/undo");
      expect(files(deck.dir)).toEqual(before);
    }));

  test("头一页隐藏了，节还从它开始，页也还是那几页", () =>
    withDeck(7, SEVEN, async deck => {
      await did(deck, { op: "page-hide", file: at(deck.dir, "p04") });
      expect(short(deck.dir)).toEqual(["无 1", "甲 2 3", "乙 4 5", "丙 6 7"]);
    }));

  test("页拖到哪一节就归哪一节：拖走头一页，剩下的页还是一节；放到节名底下就成头一页；都能逐字节撤", () =>
    withDeck(7, SEVEN, async deck => {
      const before = files(deck.dir);
      const look = async (run: () => Promise<unknown>, want: string[]) => {
        await run();
        expect(short(deck.dir)).toEqual(want);
        await backAndForth(deck, before);
      };
      await look(() => moved(deck, ["p04"], "p03"), ["无 1", "甲 2 4 3", "乙 5", "丙 6 7"]);
      await look(() => moved(deck, ["p04"], "p07"), ["无 1", "甲 2 3", "乙 5", "丙 6 4 7"]);
      await look(() => moved(deck, ["p07"], "p04"), ["无 1", "甲 2 3 7", "乙 4 5", "丙 6"]);
      await look(() => moved(deck, ["p07"], "p04", "p04"), ["无 1", "甲 2 3", "乙 7 4 5", "丙 6"]);
      await look(() => moved(deck, ["p03"], "p04", "p04"), ["无 1", "甲 2", "乙 3 4 5", "丙 6 7"]);
      await look(() => moved(deck, ["p04"], "p05"), ["无 1", "甲 2 3 4", "乙 5", "丙 6 7"]);
      await look(() => moved(deck, ["p03", "p04"], null), ["无 1", "甲 2", "乙 5", "丙 6 7 3 4"]);
      await look(() => moved(deck, ["p06", "p07"], "p03"), ["无 1", "甲 2 6 7 3", "乙 4 5"]);
    }));

  test("没动过的先后不记；换了一节、先后没变，也记一条", () =>
    withDeck(7, SEVEN, async deck => {
      expect((await moved(deck, ["p02", "p03"], "p04")).change).toBe(null);
      expect((await moved(deck, ["p03"], "p04", "p04")).change).not.toBe(null);
      expect(await kinds(deck)).toEqual([["调顺序", "调了顺序：挪了 p03"]]);
    }));

  test("复制一节的头一页、照样页新建一页：新页不带节名，归前面那一节", () =>
    withDeck(7, SEVEN, async deck => {
      const before = files(deck.dir);
      await did(deck, { op: "page-copy", file: "pages/00-p04-2.forge", of: at(deck.dir, "p04") });
      expect(groups(deck.dir)[2]).toEqual(["乙", "p04", "p04-2", "p05"]);
      expect(JSON.parse(text(deck.dir, at(deck.dir, "p04-2")))).not.toHaveProperty("section");
      await backAndForth(deck, before);
      const { SAMPLES } = await import("../../src/forge/kit.ts");
      await did(deck, {
        op: "page-add",
        file: "pages/00-page.forge",
        after: at(deck.dir, "p05"),
        value: null,
        kit: SAMPLES[0]!.name,
      });
      expect(groups(deck.dir)[2]).toEqual(["乙", "p04", "p05", "page"]);
      expect(JSON.parse(text(deck.dir, at(deck.dir, "page")))).not.toHaveProperty("section");
    }));

  test("节名挪走以后又改过名：再撤那次删页会说清撤不了，记录里也标着", () =>
    withDeck(7, SEVEN, async deck => {
      const del = await did(deck, { op: "page-del", file: at(deck.dir, "p04") });
      await did(deck, { op: "page-section", file: at(deck.dir, "p05"), value: "改过" });
      const back = await deck.post("/api/undo", { id: del.change.id });
      expect([back.status, back.body.error]).toEqual([
        409,
        expect.stringContaining("的节 在这之后又改过了，撤销不了"),
      ]);
      expect((await deck.get("/api/changes")).body.gone).toContain(del.change.id);
    }));

  test("还没存的几步一起看：先删头一页再改这一节的名字，存的时候两步都过", () =>
    withDeck(7, SEVEN, async deck => {
      const { revs } = (await deck.get("/api/edit")).body,
        first = at(deck.dir, "p04"),
        next = at(deck.dir, "p05");
      const ops = [
        { op: "page-del", file: first },
        { op: "page-section", file: next, value: "改过" },
      ];
      const seen = await deck.post("/api/preview", { file: next, ops: ops.slice(0, 1) });
      expect([seen.status, seen.body.raw.section]).toEqual([200, "乙"]);
      const done = (
        await deck.post("/api/edit", { ...ops[0], rev: revs[first], pages: pages(deck.dir), revs })
      ).body;
      const now = done.moves[next];
      expect([done.files, done.raws[now].section]).toEqual([[now], "乙"]);
      const named = await deck.post("/api/edit", { ...ops[1], file: now, rev: done.revs[now] });
      expect(named.status).toBe(200);
      expect(short(deck.dir)).toEqual(["无 1", "甲 2 3", "改过 5", "丙 6 7"]);
    }));

  test("节名写成别的东西：拼装时说清哪一页、怎么写", () =>
    withDeck(2, {}, async deck => {
      const file = at(deck.dir, "p02");
      writeFileSync(
        join(deck.dir, file),
        JSON.stringify({ ...JSON.parse(text(deck.dir, file)), section: 3 }),
      );
      expect(() => loadDeck(deck.dir)).toThrow(
        `${file} 的 section 要写节的名字，如 "市场"；这一页不是一节的头一页就不写`,
      );
    }));
});

const listed = (rendered: Rendered) => {
  const root = parse(rendered.files["ppt/presentation.xml"]!),
    order = findAll(find(root, "p:sldIdLst"), "p:sldId").map(n => n.getAttribute("id"));
  const [list, ...more] = Array.from(root.getElementsByTagName("p14:sectionLst"));
  expect(more).toEqual([]);
  return Array.from(list?.getElementsByTagName("p14:section") ?? []).map(n => [
    n.getAttribute("name"),
    ...Array.from(n.getElementsByTagName("p14:sldId")).map(
      id => order.indexOf(id.getAttribute("id")) + 1,
    ),
  ]);
};
const SECTION = (name: string, ids: number[], k: number) =>
  `<p14:section name="${name}" id="{0000000${k}-0000-4000-8000-000000000000}"><p14:sldIdLst>${ids.map(id => `<p14:sldId id="${id}"/>`).join("")}</p14:sldIdLst></p14:section>`;
const withSections = (count: number, inside: string) =>
  editTemplate(
    withSlides(
      Array.from({ length: count }, (_, k) => ({ shapes: box(2, `块${k}`, [10, 10, 50, 50]) })),
    ),
    {
      "ppt/presentation.xml": xml =>
        xml.replace(
          "</p:presentation>",
          `<p:extLst><p:ext uri="{521415D9-36F7-43E2-AB2F-B90AF26B5E84}"><p14:sectionLst xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main">${inside}</p14:sectionLst></p:ext></p:extLst></p:presentation>`,
        ),
    },
  );

describe("节名写在这一版没有的页上，后面还有这一版的页", () => {
  const STARTING = { 2: "甲", 4: "乙", 6: "丙", 8: "丁" };
  const told = (name: string, on: string, version: string, left: number, next: string) =>
    `「${name}」这一节的名字写在 ${on} 这一页上，这一页不在「${version}」这个版本里，可是这个版本里还有 ${left} 页归在这个名字下面。不想让对方看到这个名字，就从 ${next} 起新开一节`;
  const OUTSIDE = [told("乙", "p05", "对外", 1, "p06"), told("丁", "p09", "对外", 2, "p10")],
    INSIDE = [told("丁", "p09", "对内", 2, "p10")];
  const put = (dir: string, name: string, more: Record<string, unknown>) => {
    const file = at(dir, name);
    writeFileSync(join(dir, file), JSON.stringify({ ...more, ...JSON.parse(text(dir, file)) }));
  };
  const mixed = (run: (deck: Deck) => Promise<void>) =>
    withDeck(11, STARTING, async deck => {
      for (const name of ["p01", "p05", "p07", "p08"]) put(deck.dir, name, { for: ["internal"] });
      put(deck.dir, "p09", { hidden: true });
      await run(deck);
    });
  const ran = (dir: string, args: string[]) =>
    spawn([process.execPath, FORGE_CLI, ...args], dir, {
      ...process.env,
      CHROME: "/usr/bin/false",
    });
  const saidBy = (dir: string, ...args: string[]) =>
    ran(dir, args)
      .out.split("\n")
      .filter(line => line.includes("这一节的名字"));

  test("写出网页和 PPTX 的命令都说：哪一节、写在哪一页、还有几页、怎么办；头一页在的、一页都不剩的、没有节名的不说；PDF 里没有节名，也不说", () =>
    mixed(async ({ dir }) => {
      expect(ran(dir, ["name", "一版"]).code).toBe(0);
      const all: [string[], string[]][] = [
        [["build", "--final"], OUTSIDE],
        [["build", "--final", "--with-notes"], OUTSIDE],
        [["build", "--version", "internal"], INSIDE],
        [["build", "--review"], OUTSIDE],
        [["build", "--at", "一版", "--final"], OUTSIDE],
        [["pptx"], OUTSIDE],
        [["pptx", "--version", "internal"], INSIDE],
        [["pdf"], []],
      ];
      for (const [args, sentences] of all)
        expect([args, saidBy(dir, ...args)]).toEqual([
          args,
          sentences.map(one => `${args[0] === "pptx" ? "转 PPTX 时" : ""}注意，${one}`),
        ]);
      expect(saidBy(dir, "build")).toEqual([]);
    }));

  test("照它说的新开一节，就不说了；每一页都在的版本不说", () =>
    mixed(async ({ dir }) => {
      put(dir, "p06", { section: "乙的对外" });
      put(dir, "p10", { section: "丁的对外" });
      expect(saidBy(dir, "build", "--final")).toEqual([]);
      expect(saidBy(dir, "pptx")).toEqual([]);
      await withDeck(7, SEVEN, async whole => {
        put(whole.dir, "p04", { for: ["internal"] });
        expect(saidBy(whole.dir, "build", "--version", "internal")).toEqual([]);
        expect(saidBy(whole.dir, "build", "--final")).toEqual([
          `注意，${told("乙", "p04", "对外", 1, "p05")}`,
        ]);
      });
    }));

  test("从网页导出：回话里有同样的几句", () =>
    mixed(async deck => {
      for (const kind of ["web", "review", "pptx"]) {
        const order = { kind, version: "external", lang: "zh", withNotes: false };
        expect((await deck.post("/api/export", order)).status).toBe(200);
        const made = await until("导出完", async () => {
          const { body } = await deck.get("/api/export");
          return body.state !== "running" && body;
        });
        expect([kind, made.state, made.warnings]).toEqual([kind, "done", OUTSIDE]);
      }
    }));
});

describe("节和 PPTX", () => {
  test("三十页四节转成 PPTX：PowerPoint 的分节就是这四节，名字一样，每一页都在自己那一节；转两次一字不差", () =>
    withDeck(30, { 0: "开场", ...STARTS }, async deck => {
      const once = exportDeck(deck.dir),
        again = exportDeck(deck.dir);
      const pagesOf = (from: number, to: number) =>
        Array.from({ length: to - from + 1 }, (_, k) => from + k);
      expect(listed(once)).toEqual([
        ["开场", ...pagesOf(1, 3)],
        ["市场", ...pagesOf(4, 11)],
        ["打法", ...pagesOf(12, 21)],
        ["预算", ...pagesOf(22, 30)],
      ]);
      expect(once.warnings).toEqual([]);
      expect(again.files["ppt/presentation.xml"]).toEqual(once.files["ppt/presentation.xml"]!);
      expect(
        new Set(
          Array.from(
            parse(once.files["ppt/presentation.xml"]!).getElementsByTagName("p14:section"),
          ).map(n => n.getAttribute("id")),
        ).size,
      ).toBe(4);
    }));

  test("不在哪一节的页转过去归「默认节」；隐藏的页不算，一页都没剩的节不出现；头一页隐藏了，节还在", () =>
    withDeck(7, SEVEN, async deck => {
      await did(deck, { op: "page-hide", file: at(deck.dir, "p02") });
      await did(deck, { op: "page-hide", file: at(deck.dir, "p04") });
      await did(deck, { op: "page-hide", file: at(deck.dir, "p05") });
      expect(listed(exportDeck(deck.dir))).toEqual([
        ["默认节", 1],
        ["甲", 2],
        ["丙", 3, 4],
      ]);
    }));

  test("没有分节的稿子，转出来的文件里没有分节这一段", () =>
    withDeck(3, {}, async deck => {
      expect(
        new TextDecoder().decode(exportDeck(deck.dir).files["ppt/presentation.xml"]!),
      ).not.toContain("section");
    }));

  test("导入 PPTX：分节照原稿搬过来，「默认节」不算节名，空着的节说明没搬；再转出去还是那几节", () => {
    const back = importDeck(
      withSections(
        4,
        [
          SECTION("默认节", [300], 1),
          SECTION("市场", [301, 302], 2),
          SECTION("空的", [], 3),
          SECTION("", [303], 4),
        ].join(""),
      ),
    );
    expect([back.err, sizes(back.dir)]).toEqual([
      "",
      [
        [null, 1],
        ["市场", 2],
        ["无标题节", 1],
      ],
    ]);
    expect(back.out).toContain("分成 2 节，节名照原稿");
    expect(back.out).toContain("注意，「空的」这一节一页都没有，没搬");
    expect(listed(exportDeck(back.dir))).toEqual([
      ["默认节", 1],
      ["市场", 2, 3],
      ["无标题节", 4],
    ]);
  });
});
