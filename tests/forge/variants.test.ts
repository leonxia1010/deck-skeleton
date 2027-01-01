import { afterAll, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { strFromU8, unzipSync } from "fflate";
import { cleanUp, copyDemo, REPO, spawn, tempDir, until } from "../harness.ts";
import { DECK, ownRepo, rewrite, Service, STORES, SUMMARY } from "./service.ts";

afterAll(cleanUp);

const CLI = join(REPO, "src", "forge", "cli.ts");
const SECOND = "pages/stores~2.forge",
  THIRD = "pages/stores~3.forge",
  FIRST = "pages/stores~1.forge",
  RECORD = "pages/stores~.json";
const forge = (dir: string, ...args: string[]) =>
  spawn([process.execPath, CLI, ...args], dir, {
    ...process.env,
    CHROME: join(REPO, "tests", "fake-browser.ts"),
    EVALUATES: "[]",
  });
const inside = (dir: string) =>
  Object.fromEntries(
    readdirSync(join(dir, "pages"))
      .sort()
      .map(f => [f, readFileSync(join(dir, "pages", f), "utf8")]),
  );
const say = (raw: Record<string, any>, words: string) => void (raw.zh.blocks[0].tbox = words);
const titleOf = (deck: Service, file: string) => deck.blocks(file, "zh")[0]!.tbox;
const words = (id: string, value: string) => ({ id, value });

async function ok(
  reply: Promise<{ status: number; body: Record<string, any> }>,
): Promise<Record<string, any>> {
  const { status, body } = await reply;
  expect({ status, error: body.error }).toEqual({ status: 200, error: undefined });
  return body;
}
const act = (deck: Service, op: string, n?: number, file = STORES) =>
  ok(deck.post("/api/edit", { file, op, ...(n === undefined ? {} : { n }) }));
const undo = (deck: Service, body?: object) => ok(deck.post("/api/undo", body));
const redo = (deck: Service) => ok(deck.post("/api/redo"));
const refused = async (reply: Promise<{ status: number; body: Record<string, any> }>) => {
  const { status, body } = await reply;
  expect(status).toBe(409);
  return body.error as string;
};
const changes = async (deck: Service) =>
  (await deck.call("GET", "/api/changes")).body.changes as Record<string, any>[];
const pagesIn = async (deck: Service) =>
  (await deck.call("GET", "/api/edit")).body.pages as string[];

function slide(dir: string, n: number, lang = "zh"): string {
  const out = join(dir, `${lang}.pptx`),
    run = forge(dir, "pptx", "--lang", lang, "-o", out);
  expect({ code: run.code, err: run.err }).toEqual({ code: 0, err: "" });
  return strFromU8(unzipSync(readFileSync(out))[`ppt/slides/slide${n}.xml`]!);
}

describe("加方案、换方案、删方案", () => {
  test("给第 3 页加两个方案，用第二个，转出的 PPTX 第 3 页就是它；换回原来的，页面文件一个字节都不差", () => {
    const dir = tempDir("forge-variants-");
    copyDemo(dir);
    const before = readFileSync(join(dir, STORES));
    expect(forge(dir, "variant", "add", "3").out).toContain(SECOND);
    expect(forge(dir, "variant", "add", "stores").out).toContain(THIRD);
    rewrite(dir, SECOND, raw => say(raw, "第二版的标题"));
    rewrite(dir, THIRD, raw => say(raw, "第三版的标题"));
    expect(slide(dir, 3)).toContain("上半年先开 7 家");
    expect(forge(dir, "variant", "use", "3", "2").code).toBe(0);
    const xml = slide(dir, 3);
    expect(xml).toContain("第二版的标题");
    expect(xml).not.toContain("上半年先开 7 家");
    expect(xml).not.toContain("第三版的标题");
    expect(slide(dir, 4)).not.toContain("第三版的标题");
    const listed = forge(dir, "variant", "3").out;
    expect(listed).toMatch(new RegExp(`方案 2 +${STORES} +正在用`));
    expect(listed).toContain(FIRST);
    expect(forge(dir, "variant", "use", "3", "1").code).toBe(0);
    expect(readFileSync(join(dir, STORES)).equals(before)).toBe(true);
    expect(existsSync(join(dir, RECORD))).toBe(false);
  }, 120_000);

  test(
    "方案的说明：加的时候能写，之后能改、能去掉，原来那个方案也能写；都记在改动记录里，方案的文件一个字节都不动；撤销退回上一句；列表里看得到",
    () =>
      Service.use(async deck => {
        const { dir } = deck,
          text = (file: string) => readFileSync(join(dir, file), "utf8"),
          page = text(STORES),
          said = async () => (await deck.call("GET", "/api/changes")).body.said.stores;
        const run = (...given: string[]) => forge(dir, "variant", ...given).out;
        run("add", "3", "--by", "小王", "--note", "标题改成问句，\n图放左边");
        run("add", "3", "--from", "2", "--by", "小李");
        expect(run("note", "3", "3", "只留三座城市", "--by", "小李")).toContain(
          "方案 3 的说明改成了：只留三座城市",
        );
        expect(run("note", "3", "1", "原来的表格版")).toContain("方案 1 的说明改成了");
        expect(run("note", "3", "2", "")).toContain("方案 2 的说明去掉了");
        expect(run("note", "3", "2", "")).toContain("没有改");
        expect([text(SECOND), text(THIRD), text(STORES)]).toEqual([page, page, page]);
        expect((await changes(deck)).map(c => [c.op, c.label, c.variant, c.by, c.note])).toEqual([
          ["variant-add", "方案 2，照方案 1 加的", 2, "小王", "标题改成问句， 图放左边"],
          ["variant-add", "方案 3，照方案 2 加的", 3, "小李", ""],
          ["variant-note", "方案 3：只留三座城市", 3, "小李", "只留三座城市"],
          ["variant-note", "方案 1：原来的表格版", 1, "", "原来的表格版"],
          ["variant-note", "方案 2 的说明去掉了", 2, "", ""],
        ]);
        expect(await said()).toEqual({
          1: { by: "", ts: "", note: "原来的表格版" },
          2: { by: "小王", ts: expect.any(String), note: "" },
          3: { by: "小李", ts: expect.any(String), note: "只留三座城市" },
        });
        await undo(deck);
        expect((await said())[2].note).toBe("标题改成问句， 图放左边");
        await redo(deck);
        expect((await said())[2].note).toBe("");
        const listed = run("3");
        expect(listed).toMatch(/方案 1 +\S+ +正在用 +原来的表格版\n/);
        expect(listed).toMatch(/方案 2 +\S+ +小王 加的\n/);
        expect(listed).toMatch(/方案 3 +\S+ +小李 加的：只留三座城市\n/);
        const wrong =
          "请求里的内容不对：note 要写成文字，只在 op 是 variant-add、variant-note 时写；variant-note 一定要写，清掉说明就写空的";
        for (const body of [
          { op: "variant-use", n: 2, note: "不该收" },
          { op: "variant-note", n: 2 },
          { op: "variant-add", note: "" },
        ]) {
          const reply = await deck.post("/api/edit", { file: STORES, ...body });
          expect([reply.status, reply.body.error]).toEqual([400, wrong]);
        }
      }),
    60_000,
  );

  test(
    "挪方案的顺序：只改排的顺序，方案的号和文件都不动；记一条改动，能撤销重做；后加的方案排在最后，删掉的不再占位置；列表和网页拿到的都是新顺序",
    () =>
      Service.use(async deck => {
        const { dir } = deck,
          run = (...given: string[]) => forge(dir, "variant", ...given).out,
          told = async () =>
            (await deck.call("GET", "/api/edit")).body.variants[STORES].all.map(
              (v: { n: number }) => v.n,
            ),
          listed = () => [...run("3").matchAll(/^ {2}方案 (\d+) /gm)].map(m => Number(m[1]));
        run("add", "3");
        run("add", "3");
        const before = inside(dir);
        expect(run("move", "3", "3", "1")).toContain(
          "方案 3 挪到了第 1 个，现在的顺序：方案 3、方案 1、方案 2",
        );
        expect(run("move", "3", "3", "1")).toContain("没有改");
        expect(inside(dir)).toEqual(before);
        expect([await told(), listed()]).toEqual([
          [3, 1, 2],
          [3, 1, 2],
        ]);
        await ok(
          deck.post("/api/edit", { file: STORES, op: "variant-order", n: 1, to: 9, by: "小王" }),
        );
        expect(await told()).toEqual([3, 2, 1]);
        expect((await changes(deck)).slice(-2).map(c => [c.op, c.label, c.variant, c.by])).toEqual([
          ["variant-order", "方案 3 挪到第 1 个", 3, ""],
          ["variant-order", "方案 1 挪到第 3 个", 1, "小王"],
        ]);
        await undo(deck);
        expect(await told()).toEqual([3, 1, 2]);
        await redo(deck);
        expect([await told(), inside(dir)]).toEqual([[3, 2, 1], before]);
        run("add", "3");
        expect(listed()).toEqual([3, 2, 1, 4]);
        run("delete", "3", "2");
        expect(listed()).toEqual([3, 1, 4]);
        expect(run("move", "3", "4", "2")).toContain("现在的顺序：方案 3、方案 4、方案 1");
        const reply = await deck.post("/api/edit", { file: STORES, op: "variant-order", n: 3 });
        expect([reply.status, reply.body.error]).toEqual([
          400,
          "请求里的内容不对：挪方案要写 to：挪到第几个，从 1 数",
        ]);
      }),
    60_000,
  );

  test(
    "加、换、删各记一条改动，撤销一步步退回，重做一步步走回",
    () =>
      Service.use(async deck => {
        const steps = [inside(deck.dir)];
        const step = async (op: string, n?: number) => {
          await act(deck, op, n);
          steps.push(inside(deck.dir));
        };
        await step("variant-add");
        await step("variant-add", 2);
        deck.outside(SECOND, raw => say(raw, "第二版"));
        steps[2] = inside(deck.dir);
        await step("variant-use", 2);
        await step("variant-del", 3);
        await step("variant-del", 1);
        expect((await changes(deck)).map(c => [c.op, c.label, c.page])).toEqual([
          ["variant-add", "方案 2，照方案 1 加的", "stores"],
          ["variant-add", "方案 3，照方案 2 加的", "stores"],
          ["variant-use", "方案 1 → 方案 2", "stores"],
          ["variant-del", "方案 3", "stores"],
          ["variant-del", "方案 1", "stores"],
        ]);
        expect(Object.keys(inside(deck.dir)).filter(f => f.includes("stores"))).toEqual([
          "03-stores.forge",
          "stores~.json",
        ]);
        for (const at of [4, 3, 2]) {
          await undo(deck);
          expect(inside(deck.dir)).toEqual(steps[at]!);
        }
        for (const at of [3, 4, 5]) {
          await redo(deck);
          expect(inside(deck.dir)).toEqual(steps[at]!);
        }
      }),
    60_000,
  );

  test(
    "方案在外面写过，撤销加方案会说清，不把写好的删掉",
    () =>
      Service.use(async deck => {
        const { change } = await act(deck, "variant-add");
        deck.outside(SECOND, raw => say(raw, "写好的"));
        expect(await refused(deck.post("/api/undo"))).toContain("方案 2 在这之后又改过了");
        expect((await deck.call("GET", "/api/changes")).body.gone).toEqual([]);
        expect(titleOf(deck, SECOND)).toBe("写好的");
        expect(change.op).toBe("variant-add");
      }),
    60_000,
  );

  test(
    "正在用的删不掉；没有的方案用不了；撤销过的号能接着用，删掉过的号不再用",
    () =>
      Service.use(async deck => {
        await act(deck, "variant-add");
        expect(
          await refused(deck.post("/api/edit", { file: STORES, op: "variant-del", n: 1 })),
        ).toContain("正在用");
        expect(
          await refused(deck.post("/api/edit", { file: STORES, op: "variant-use", n: 7 })),
        ).toContain("没有方案 7");
        await undo(deck);
        expect((await act(deck, "variant-add")).change.variants.n).toBe(2);
        await act(deck, "variant-del", 2);
        expect((await act(deck, "variant-add")).change.variants.n).toBe(3);
      }),
    60_000,
  );

  test(
    "拼不出来的方案不让用，页面文件不动",
    () =>
      Service.use(async deck => {
        await act(deck, "variant-add");
        deck.outside(SECOND, raw => (raw.layout = "没有的版式"));
        const before = inside(deck.dir);
        expect(
          await refused(deck.post("/api/edit", { file: STORES, op: "variant-use", n: 2 })),
        ).toContain("没有的版式");
        writeFileSync(join(deck.dir, SECOND), "{ 写坏了");
        expect(
          await refused(deck.post("/api/edit", { file: STORES, op: "variant-use", n: 2 })),
        ).toContain("写坏了");
        expect(readFileSync(join(deck.dir, STORES), "utf8")).toBe(before["03-stores.forge"]!);
        expect(
          (await deck.change(STORES, "text", words("title", "坏的方案不挡着改别处"))).status,
        ).toBe(200);
        await undo(deck);
      }),
    60_000,
  );
});

describe("方案不算页", () => {
  test(
    "页数、页面清单、查找替换、拼装都只认正在用的那一个",
    () =>
      Service.use(async deck => {
        const pages = await pagesIn(deck);
        await act(deck, "variant-add");
        deck.outside(SECOND, raw => say(raw, "只在方案二里的字"));
        expect(await pagesIn(deck)).toEqual(pages);
        expect(
          (await deck.post("/api/replace", { find: "只在方案二里的字", to: "x" })).body.hits,
        ).toEqual([]);
        expect(forge(deck.dir, "build").code).toBe(0);
        expect(readFileSync(join(deck.dir, "index.html"), "utf8")).not.toContain(
          "只在方案二里的字",
        );
      }),
    60_000,
  );

  test("带编号、名字里有波浪号的老页面还是页", () => {
    const dir = tempDir("forge-variants-");
    copyDemo(dir);
    renameSync(join(dir, STORES), join(dir, "pages/03-stores~2.forge"));
    expect(forge(dir, "variant", "3").out).toContain("第 3 页「stores~2」只有一个方案");
    expect(slide(dir, 3)).toContain("上半年先开 7 家");
  }, 60_000);
});

describe("改方案里的东西", () => {
  test(
    "写进那个方案的文件；换方案以后撤销，还是改回那个方案",
    () =>
      Service.use(async deck => {
        await act(deck, "variant-add");
        const [page, second] = [deck.text(STORES), deck.text(SECOND)];
        await ok(deck.change(SECOND, "text", words("title", "方案二改过的标题")));
        expect([deck.text(STORES), titleOf(deck, SECOND)]).toEqual([page, "方案二改过的标题"]);
        const [edited] = (await changes(deck)).slice(-1);
        expect([edited!.file, edited!.page]).toEqual([SECOND, "stores 的方案 2"]);
        await act(deck, "variant-use", 2);
        expect((await changes(deck)).at(-2)).toMatchObject({ file: STORES, page: "stores" });
        await undo(deck, { id: edited!.id });
        expect([deck.text(STORES), deck.text(FIRST)]).toEqual([second, page]);
        await redo(deck);
        expect([titleOf(deck, STORES), deck.text(FIRST)]).toEqual(["方案二改过的标题", page]);
      }),
    60_000,
  );

  test(
    "加方案之前改的原页，换走以后撤销，改的是原来那个方案",
    () =>
      Service.use(async deck => {
        const before = deck.text(STORES);
        const { change } = await ok(deck.change(STORES, "text", words("title", "原页改过")));
        await act(deck, "variant-add");
        await act(deck, "variant-use", 2);
        await undo(deck, { id: change.id });
        expect([titleOf(deck, STORES), deck.text(FIRST)]).toEqual(["原页改过", before]);
      }),
    60_000,
  );

  test(
    "从方案里批量替换过的，换走以后整批撤销也回得去",
    () =>
      Service.use(async deck => {
        await act(deck, "variant-add");
        const before = deck.text(STORES),
          { batch } = await ok(
            deck.post("/api/replace", { find: "上半年", to: "前六个月", write: true }),
          );
        await act(deck, "variant-use", 2);
        await undo(deck, { batch });
        expect(deck.text(FIRST)).toBe(before);
        expect(titleOf(deck, STORES)).toContain("上半年");
      }),
    60_000,
  );
});

describe("网页上的还是旧的，外面已经换了方案", () => {
  test(
    "照旧的改页面文件，不写进换上来的那个方案，说清页面是旧的；照着改那个方案自己的文件，写得进去",
    () =>
      Service.use(async deck => {
        for (const same of [true, false]) {
          const { change } = await act(deck, "variant-add"),
            { n } = change.variants,
            beside = `pages/stores~${n}.forge`;
          if (!same)
            deck.outside(beside, raw =>
              raw.zh.blocks.push({ id: "extra", tbox: "多出来的一块", bbox: [100, 600, 300, 60] }),
            );
          const rev = await deck.rev(STORES),
            body = { rev, lang: "zh", op: "text", ...words("title", "在方案一上改的") };
          expect(forge(deck.dir, "variant", "use", "stores", `${n}`).code).toBe(0);
          const before = inside(deck.dir);
          expect(await refused(deck.post("/api/edit", { file: STORES, ...body }))).toContain(
            "页面上的还是旧的",
          );
          expect(inside(deck.dir)).toEqual(before);
          await ok(deck.post("/api/edit", { file: FIRST, ...body }));
          expect([titleOf(deck, STORES), titleOf(deck, FIRST)]).toEqual([
            JSON.parse(before["03-stores.forge"]!).zh.blocks[0].tbox,
            "在方案一上改的",
          ]);
          await act(deck, "variant-use", 1);
        }
      }),
    60_000,
  );
});

describe("整页的设置几个方案共用", () => {
  test(
    "隐藏、节、切换、给谁看写进每个方案；撤销以后每个文件都和之前一样",
    () =>
      Service.use(async deck => {
        await act(deck, "variant-add");
        const before = inside(deck.dir);
        for (const [op, more, key, value] of [
          ["page-hide", {}, "hidden", true],
          ["page-section", { value: "开店" }, "section", "开店"],
          ["transition", { value: "fade" }, "transition", "fade"],
          ["page-for", { value: ["internal"] }, "for", ["internal"]],
        ] as const) {
          await ok(deck.change(STORES, op, more));
          for (const file of [STORES, SECOND])
            expect(JSON.parse(deck.text(file))[key]).toEqual(value);
          await act(deck, "variant-use", 2);
          expect(JSON.parse(deck.text(STORES))[key]).toEqual(value);
          await undo(deck);
          await undo(deck);
          expect(inside(deck.dir)).toEqual(before);
        }
      }),
    60_000,
  );

  test(
    "外面只改了页面文件的隐藏，换方案时跟着走；撤销以后两个文件都原样",
    () =>
      Service.use(async deck => {
        await act(deck, "variant-add");
        deck.outside(STORES, raw => (raw.hidden = true));
        const before = inside(deck.dir);
        await act(deck, "variant-use", 2);
        expect(JSON.parse(deck.text(STORES)).hidden).toBe(true);
        await undo(deck);
        expect(inside(deck.dir)).toEqual(before);
      }),
    60_000,
  );
});

describe("动整页的时候方案跟着", () => {
  const repo = (dir: string) => ownRepo(dir);
  const two = async (deck: Service) => {
    await act(deck, "variant-add");
    deck.outside(SECOND, raw => say(raw, "第二版"));
    await act(deck, "variant-use", 2);
  };
  const listOp = async (deck: Service, body: Record<string, unknown>) =>
    ok(
      deck.post("/api/edit", {
        rev: await deck.rev((body.of ?? body.file) as string),
        pages: await pagesIn(deck),
        ...body,
      }),
    );

  test(
    "调顺序：方案还是那一页的，撤销原样",
    () =>
      Service.use(async deck => {
        await two(deck);
        const before = inside(deck.dir),
          pages = await pagesIn(deck);
        await listOp(deck, {
          op: "page-order",
          file: STORES,
          value: [STORES, ...pages.filter(f => f !== STORES)],
          moved: [STORES],
        });
        expect(forge(deck.dir, "variant", "1").out).toContain("第 1 页「stores」有 2 个方案");
        await undo(deck);
        expect(inside(deck.dir)).toEqual(before);
      }, repo),
    60_000,
  );

  test(
    "删页：方案一起删，撤销一起回来；复制页：方案一起复制，撤销一起去掉",
    () =>
      Service.use(async deck => {
        await two(deck);
        const before = inside(deck.dir);
        await listOp(deck, { op: "page-del", file: STORES });
        expect(Object.keys(inside(deck.dir)).filter(f => f.includes("stores"))).toEqual([]);
        const deleted = inside(deck.dir);
        await undo(deck);
        expect(inside(deck.dir)).toEqual(before);
        await redo(deck);
        expect(inside(deck.dir)).toEqual(deleted);
        await undo(deck);
        await listOp(deck, { op: "page-copy", file: "pages/stores-2.forge", of: STORES });
        expect(readFileSync(join(deck.dir, "pages/stores-2~1.forge"), "utf8")).toBe(
          before["stores~1.forge"]!,
        );
        expect(forge(deck.dir, "variant", "stores-2").out).toContain("有 2 个方案");
        const [copied] = (await changes(deck)).slice(-1);
        deck.outside("pages/stores-2~1.forge", raw => say(raw, "复制出来的又改了"));
        expect(await refused(deck.post("/api/undo", { id: copied!.id }))).toContain(
          "方案在这之后又改过了",
        );
        writeFileSync(join(deck.dir, "pages/stores-2~1.forge"), before["stores~1.forge"]!);
        await undo(deck);
        expect(inside(deck.dir)).toEqual(before);
      }, repo),
    60_000,
  );

  test(
    "新建的页加过方案，不能越过方案直接撤掉新建",
    () =>
      Service.use(async deck => {
        const pages = await pagesIn(deck),
          { change } = await listOp(deck, {
            op: "page-add",
            file: "pages/blank.forge",
            after: SUMMARY,
            value: null,
          });
        const made = (await pagesIn(deck)).find(f => !pages.includes(f) && f.includes("blank"))!;
        await act(deck, "variant-add", undefined, made);
        expect(await refused(deck.post("/api/undo", { id: change.id }))).toContain(
          "blank 这一页的方案在这之后又改过了",
        );
      }, repo),
    60_000,
  );

  test(
    "版式改名，没在用的方案一起改；还有方案在用的版式删不掉",
    () =>
      Service.use(async deck => {
        const layouts = { 旧名: { zh: [], en: [] } };
        deck.outside(DECK, raw => (raw.layouts = layouts));
        await act(deck, "variant-add");
        deck.outside(SECOND, raw => (raw.layout = "旧名"));
        await ok(deck.change(DECK, "rename", { layout: "旧名", value: "新名" }));
        expect(JSON.parse(deck.text(SECOND)).layout).toBe("新名");
        expect(await refused(deck.change(DECK, "layout-del", { layout: "新名" }))).toContain(
          "stores 的方案 2",
        );
        await undo(deck);
        expect(JSON.parse(deck.text(SECOND)).layout).toBe("旧名");
      }),
    60_000,
  );
});

describe("开着的网页问外面改了什么", () => {
  test(
    "AI 在外面加方案、改方案：回来的清单里有它，画的是方案里的字，页面自己不算改过",
    () =>
      Service.use(async deck => {
        const seen = (await deck.post("/api/since", {})).body.drawn;
        writeFileSync(join(deck.dir, SECOND), deck.text(STORES));
        const added = (await deck.post("/api/since", seen)).body;
        expect(added.changed.map((c: any) => c.file)).toEqual([SECOND]);
        expect(added.drawn.variants).toEqual({
          [STORES]: {
            use: 1,
            all: [
              { n: 1, file: STORES },
              { n: 2, file: SECOND },
            ],
          },
        });
        expect(added.drawn.pages).toEqual(seen.pages);
        deck.outside(SECOND, raw => say(raw, "外面写的方案"));
        const told = (await deck.post("/api/since", added.drawn)).body;
        expect(told.changed.map((c: any) => c.file)).toEqual([SECOND]);
        expect(told.changed[0].secs[0]).toContain("外面写的方案");
        expect(told.changed[0].secs[0]).toContain(`data-file="${SECOND}"`);
        expect(told.changed[0].secs[0]).toContain('data-page="stores"');
        writeFileSync(join(deck.dir, SECOND), "{ 写坏了");
        const broken = (await deck.post("/api/since", told.drawn)).body;
        expect(broken.changed).toEqual([]);
        expect(broken.drawn.pages).toEqual(seen.pages);
      }),
    60_000,
  );

  test(
    "在外面写的方案没写块的 id，拼装时补上",
    () =>
      Service.use(async deck => {
        const raw = JSON.parse(deck.text(STORES));
        delete raw.zh.blocks[0].id;
        delete raw.en.blocks[0].id;
        writeFileSync(join(deck.dir, SECOND), JSON.stringify(raw, null, 2) + "\n");
        await deck.post("/api/since", {});
        expect(typeof deck.blocks(SECOND, "zh")[0]!.id).toBe("string");
      }),
    60_000,
  );

  test(
    "还没保存的改动也按方案画",
    () =>
      Service.use(async deck => {
        await act(deck, "variant-add");
        const drawn = await ok(
          deck.post("/api/preview", {
            file: SECOND,
            ops: [
              {
                file: SECOND,
                rev: await deck.rev(SECOND),
                lang: "zh",
                op: "text",
                ...words("title", "还没保存的"),
              },
            ],
          }),
        );
        expect(drawn.secs[0]).toContain("还没保存的");
        expect(titleOf(deck, SECOND)).not.toBe("还没保存的");
      }),
    60_000,
  );
});

describe("批注和存档", () => {
  const CLI_ENV = { ...process.env, CHROME: join(REPO, "tests", "fake-browser.ts") };
  const note = async (deck: Service, thread: Record<string, unknown>) => {
    const msgs = [{ by: "", ts: "2026-01-01T09:00:00.000Z", text: "标题改短" }];
    const { rev } = (await deck.call("GET", "/api/review")).body;
    const state = {
      v: 2,
      deck: "",
      all: [],
      choices: {},
      pages: {
        stores: {
          marks: [
            {
              id: "m1",
              kind: "el",
              lang: "zh",
              quote: "",
              at: { e: "title", text: "" },
              msgs,
              ...thread,
            },
          ],
        },
      },
    };
    expect((await deck.call("PUT", "/api/review", { state, md: "# 批注\n", rev })).status).toBe(
      200,
    );
    return (await ok(deck.post("/api/ask", { id: "m1", msgs }))).ask.id as string;
  };

  test(
    "批注按页名记着：换方案、删方案以后都还在",
    () =>
      Service.use(async deck => {
        await act(deck, "variant-add");
        await note(deck, {});
        const kept = async () =>
          (await deck.call("GET", "/api/review")).body.state.pages.stores.marks.map(
            (m: any) => m.id,
          );
        await act(deck, "variant-use", 2);
        expect(await kept()).toEqual(["m1"]);
        await act(deck, "variant-del", 1);
        expect(await kept()).toEqual(["m1"]);
      }),
    60_000,
  );

  test(
    "看着方案 2 写的话，交给 AI 时写明改哪个文件；AI 改完，撤销改回去",
    () =>
      Service.use(async deck => {
        await act(deck, "variant-add");
        const before = inside(deck.dir),
          id = await note(deck, { variant: 2 });
        const proc = Bun.spawn([process.execPath, CLI, "wait", "--by", "AI", deck.dir], {
          cwd: deck.dir,
          stdin: "ignore",
          stdout: "pipe",
          stderr: "pipe",
          env: CLI_ENV,
        });
        const brief = await new Response(proc.stdout).text();
        expect(await proc.exited).toBe(0);
        expect(brief).toContain(`第 3 页 stores 的方案 2（${SECOND}）`);
        expect(brief).toContain("放映和导出用的是方案 1");
        deck.outside(SECOND, raw => say(raw, "短标题"));
        const said = forge(deck.dir, "reply", id, "改短了", deck.dir);
        expect(said.err).toBe("");
        expect(said.out).toContain("stores 的方案 2 zh 块 title");
        const ask = (await deck.call("GET", "/api/review")).body.ai.asks[0];
        expect(ask.did[0]).toMatchObject({
          page: "stores",
          variant: 2,
          block: "title",
          new: "短标题",
        });
        await ok(deck.post("/api/undo", { ask: id }));
        expect(inside(deck.dir)).toEqual(before);
      }),
    60_000,
  );

  test(
    "存档里带着方案；整份退回，方案和正在用哪个都回到那时，撤销退回再回来",
    () =>
      Service.use(async deck => {
        await act(deck, "variant-add");
        deck.outside(SECOND, raw => say(raw, "存过的方案"));
        await act(deck, "variant-use", 2);
        await deck.post("/api/since", {});
        const then = inside(deck.dir),
          archive = (await deck.call("GET", "/api/archives")).body.timeline[0];
        await act(deck, "variant-use", 1);
        await act(deck, "variant-del", 2);
        const later = inside(deck.dir);
        const differs = (await deck.call("GET", `/api/archive/compare?id=${archive.id}`)).body;
        expect(differs.pages).toContain("stores");
        await ok(deck.post("/api/archive/restore", { id: archive.id }));
        expect(inside(deck.dir)).toEqual(then);
        await undo(deck);
        expect(inside(deck.dir)).toEqual(later);
      }, ownRepo),
    60_000,
  );

  test(
    "只改了没在用的方案，存档的单子上写的是方案，不算哪一页改过",
    () =>
      Service.use(async deck => {
        await act(deck, "variant-add");
        await deck.post("/api/since", {});
        deck.outside(SECOND, raw => say(raw, "只改方案"));
        await deck.post("/api/since", {});
        expect((await deck.call("GET", "/api/archives")).body.timeline[0]).toMatchObject({
          pages: [],
          other: ["没在用的方案"],
        });
      }, ownRepo),
    60_000,
  );
});

test("fmt 把方案的文件也理好", () => {
  const dir = tempDir("forge-variants-");
  copyDemo(dir);
  const neat = readFileSync(join(dir, STORES), "utf8");
  writeFileSync(join(dir, SECOND), JSON.stringify(JSON.parse(neat)));
  expect(forge(dir, "fmt").out).toContain(SECOND);
  expect(readFileSync(join(dir, SECOND), "utf8")).toBe(neat);
});

test("没有方案的稿子拼装以后，不会多出方案文件", () => {
  const dir = tempDir("forge-variants-");
  copyDemo(dir);
  const before = inside(dir);
  forge(dir, "build");
  expect(Object.keys(inside(dir))).toEqual(Object.keys(before));
});

describe("查找带不带没在用的方案", () => {
  test("写了 variants：没在用的方案里的字也查得到，结果里是那个方案的文件；不写只查正在用的", () =>
    Service.use(async deck => {
      await act(deck, "variant-add");
      await ok(deck.change(SECOND, "text", words("title", "只有方案二里有的字")));
      const found = async (more: object) =>
        (
          (await ok(deck.post("/api/find", { find: "只有方案二", to: "换过", ...more })))
            .hits as Record<string, any>[]
        ).map(h => [h.file, h.new]);
      expect([await found({}), await found({ variants: true })]).toEqual([
        [],
        [[SECOND, "换过里有的字"]],
      ]);
    }));

  test(
    "还没保存就删掉的页，它没在用的方案也不再查；别的页的方案照查",
    () =>
      Service.use(async deck => {
        for (const page of [STORES, SUMMARY]) await act(deck, "variant-add", undefined, page);
        for (const file of [SECOND, "pages/summary~2.forge"])
          await ok(deck.change(file, "text", words("title", "两页的方案二都有的字")));
        const found = async (ops: object[]) =>
          (
            (await ok(deck.post("/api/find", { find: "两页的方案二", variants: true, ops })))
              .hits as Record<string, any>[]
          ).map(h => h.file);
        expect(await found([])).toEqual([SECOND, "pages/summary~2.forge"]);
        expect(await found([{ op: "page-del", file: STORES }])).toEqual(["pages/summary~2.forge"]);
      }),
    60_000,
  );
});

describe("页没了、方案文件还留着", () => {
  test("那个名字算用过了：新加的页不能叫它，留下的方案不会变成新页的方案", () =>
    Service.use(async deck => {
      writeFileSync(join(deck.dir, "pages/gone~2.forge"), deck.text(STORES));
      const before = (await deck.call("GET", "/api/edit")).body;
      expect(before.taken).toContain("gone");
      expect(
        await refused(
          deck.post("/api/edit", {
            op: "page-add",
            file: "pages/gone.forge",
            after: SUMMARY,
            value: null,
            pages: before.pages,
          }),
        ),
      ).toBe("新页的名字 gone 已经用过了，换一个名字");
      expect((await deck.call("GET", "/api/edit")).body.variants).toEqual({});
    }));

  test.each(["build", "check"])(
    "%s 点名这个没有页的方案文件；页还在的方案不点名",
    command => {
      const dir = tempDir("forge-variants-");
      copyDemo(dir);
      writeFileSync(join(dir, "pages/gone~2.forge"), readFileSync(join(dir, STORES), "utf8"));
      writeFileSync(join(dir, SECOND), readFileSync(join(dir, STORES), "utf8"));
      const said = forge(dir, command)
        .out.split("\n")
        .filter(line => line.includes("这一页的方案"));
      expect(said).toEqual([
        "注意，pages/gone~2.forge 是「gone」这一页的方案，这一页已经不在了。不要了就删掉这个文件",
      ]);
    },
    60_000,
  );
});

describe("写坏的方案文件", () => {
  const USE = `${RECORD} 写坏了，要写成 {"use": 2}，2 是这一页现在用的是方案几`;
  const deckWith = (files: Record<string, string>) => {
    const dir = tempDir("forge-variants-");
    copyDemo(dir);
    writeFileSync(join(dir, SECOND), readFileSync(join(dir, STORES), "utf8"));
    for (const [file, text] of Object.entries(files)) writeFileSync(join(dir, file), text);
    return dir;
  };
  const beside = (out: string) =>
    out.split("\n").filter(line => line.startsWith("注意，") && line.includes("stores~"));
  const page = JSON.parse(readFileSync(join(deckWith({}), STORES), "utf8"));
  const withPage = (touch: (raw: Record<string, any>) => void) => {
    const raw = structuredClone(page);
    touch(raw);
    return JSON.stringify(raw);
  };

  test.each([
    ["只写了一半", "{"],
    ["数字写成了字", '{"use":"2"}'],
    ["写的是 0", '{"use":0}'],
    ["写的是小数", '{"use":1.5}'],
    ["没写 use", "{}"],
    ["最外层是列表", "[2]"],
    ["是空的", ""],
  ])(
    "记着用哪个方案的文件%s：build 和 check 都点名它，说要写成什么样，check 算一处；文件照样出",
    (_, text) => {
      const dir = deckWith({ [RECORD]: text }),
        [built, checked] = [forge(dir, "build"), forge(dir, "check")];
      expect([built.code, beside(built.out)]).toEqual([0, [`注意，${USE}`]]);
      expect([checked.code, beside(checked.out)]).toEqual([0, [`注意，${USE}`]]);
      expect(checked.out).toContain("版面查完：1 处要看");
      expect(existsSync(join(dir, "index.html"))).toBe(true);
      expect(readFileSync(join(dir, RECORD), "utf8")).toBe(text);
    },
    60_000,
  );

  test.each([
    ["不让读", "EACCES", (path: string) => chmodSync(path, 0)],
    ["其实是个文件夹", "EISDIR", (path: string) => (rmSync(path), mkdirSync(path))],
  ] as [string, string, (path: string) => void][])(
    "记着用哪个方案的文件%s：build 和 check 都点名它，说系统报的是什么，都跑得完；文件照样出",
    (_, code, spoil) => {
      const dir = deckWith({ [RECORD]: '{"use":2}\n' });
      spoil(join(dir, RECORD));
      const said = [
          `注意，${RECORD} 读不出来（${code}），要是一个能读的文件，写成 {"use": 2}，2 是这一页现在用的是方案几`,
        ],
        [built, checked] = [forge(dir, "build"), forge(dir, "check")];
      expect([built.code, beside(built.out)]).toEqual([0, said]);
      expect([checked.code, beside(checked.out)]).toEqual([0, said]);
      expect(checked.out).toContain("版面查完：1 处要看");
      expect(existsSync(join(dir, "index.html"))).toBe(true);
    },
    60_000,
  );

  test.each([
    [
      "少了最后的括号",
      JSON.stringify(page).slice(0, -1),
      "写坏了，不是合法的 JSON（JSON Parse error: Expected '}'）",
    ],
    ["是空的", "", "写坏了，不是合法的 JSON（JSON Parse error: Unexpected EOF）"],
    ["最外层是列表", "[]", "最外层要是 {…}"],
    [
      "少一种语言",
      withPage(raw => delete raw.en),
      '缺 en：每种语言都要有 {"blocks": […]}，不想放的页写 "hidden": true',
    ],
    ["块没写成列表", withPage(raw => (raw.zh.blocks = {})), "的 zh.blocks 要写成块的列表 […]"],
    [
      "用的版式没有",
      withPage(raw => (raw.layout = "没有的版式")),
      "的 layout 写了「没有的版式」，deck.forge 的 layouts 里没有。有的是：（空）",
    ],
    [
      "用的样式没有",
      withPage(raw => (raw.zh.blocks[0].st = "@没有")),
      "的 zh 里的块 title：没有叫 @没有 的样式。deck.forge 的 styles 里有：title、subtitle、body、label、figure、small",
    ],
  ])(
    "没在用的方案%s：build 和 check 都点名它，说哪里不对，check 算一处；网页和 PPTX 照样出",
    (_, text, why) => {
      const dir = deckWith({ [SECOND]: text }),
        [built, checked] = [forge(dir, "build"), forge(dir, "check")],
        said = [`注意，${SECOND} ${why}`];
      expect([built.code, beside(built.out)]).toEqual([0, said]);
      expect([checked.code, beside(checked.out)]).toEqual([0, said]);
      expect(checked.out).toContain("版面查完：1 处要看");
      expect(existsSync(join(dir, "index.html"))).toBe(true);
      expect(slide(dir, 3)).toContain("上半年先开 7 家");
      expect(readFileSync(join(dir, SECOND), "utf8")).toBe(text);
    },
    60_000,
  );

  test("方案文件和记着用哪个的文件都好好的：build 和 check 都不提", () => {
    const dir = deckWith({ [RECORD]: '{"use":3}\n' });
    for (const command of ["build", "check"]) expect(beside(forge(dir, command).out)).toEqual([]);
  }, 60_000);

  test(
    "有话等着、可是记着用哪个方案的文件写坏了：wait 说清先改好哪个文件，只说一次；改好就接上",
    () =>
      Service.use(async deck => {
        await act(deck, "variant-add");
        const msgs = [{ by: "", ts: "2026-01-01T09:00:00.000Z", text: "标题改短" }],
          marks = [{ id: "m1", kind: "page", lang: "zh", quote: "", msgs }];
        await deck.call("PUT", "/api/review", {
          state: { v: 2, deck: "", all: [], choices: {}, pages: { summary: { marks } } },
          md: "# 批注\n",
        });
        await ok(deck.post("/api/ask", { id: "m1", msgs }));
        writeFileSync(join(deck.dir, RECORD), "{");
        const proc = Bun.spawn([process.execPath, CLI, "wait", "--by", "AI", deck.dir], {
          cwd: deck.dir,
          stdin: "ignore",
          stdout: "pipe",
          stderr: "pipe",
        });
        let out = "";
        const read = (async () => {
          for await (const chunk of proc.stdout) out += new TextDecoder().decode(chunk);
        })();
        await until("wait 说有文件写坏了", async () => out.includes("写坏了"));
        await Bun.sleep(1000);
        rmSync(join(deck.dir, RECORD));
        await read;
        expect(await proc.exited).toBe(0);
        const lines = out.split("\n");
        expect(lines.filter(line => line.includes("写坏了"))).toEqual([
          `有一句话在等，先把这个文件改好才接得了：${USE}`,
        ]);
        expect(out).toContain("新的一句话，编号");
      }),
    60_000,
  );
});
