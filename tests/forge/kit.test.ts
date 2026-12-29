import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { strFromU8, unzipSync } from "fflate";
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { cleanUp, copyDemo, type Done, hasChrome, REPO, spawn, tempDir } from "../harness.ts";
import { imported } from "./imported.ts";
import { DECK, idsOf, ownRepo, rewrite, Service, SUMMARY } from "./service.ts";

afterAll(cleanUp);

const CLI = join(REPO, "src", "forge", "cli.ts"),
  PHOTO = "assets/photo-here.svg",
  CLEAN = "版面查完：没有字超出框、叠住、超出画布的";
const SAMPLES = ["cover", "agenda", "section", "points", "compare", "columns", "chart", "picture"],
  COMPONENTS = ["text-box", "number-card", "timeline", "process", "price-table", "quote"],
  LOOKS = ["green", "navy", "mono"];
const NAMES = ["title", "subtitle", "body", "label", "figure", "small"];
const NEW_PAGE = "pages/00-page.forge",
  PLACED = "pages/03-page.forge";

type Raw = Record<string, any>;

const run = (dir: string, command: string, ...rest: string[]): Done =>
  spawn([process.execPath, CLI, command, ...rest, dir], dir);
const text = (dir: string, file: string) => readFileSync(join(dir, file), "utf8");
const raw = (dir: string, file: string): Raw => JSON.parse(text(dir, file));
const sources = (dir: string) =>
  Object.fromEntries(
    [
      "deck.forge",
      ...readdirSync(join(dir, "pages"))
        .sort()
        .map(f => `pages/${f}`),
    ].map(f => [f, text(dir, f)]),
  );
const pptxParts = (path: string) =>
  Object.fromEntries(
    Object.entries(unzipSync(readFileSync(path))).map(([name, data]) => [name, strFromU8(data)]),
  );

function printed(dir: string, name: string): string {
  const done = run(dir, "kit", name);
  expect([name, done.code]).toEqual([name, 0]);
  return done.out;
}

function filled(dir: string, names: readonly string[] = [...SAMPLES, ...COMPONENTS]): string {
  for (const file of readdirSync(join(dir, "pages"))) rmSync(join(dir, "pages", file));
  names.forEach((name, k) =>
    writeFileSync(
      join(dir, "pages", `${String(k + 1).padStart(2, "0")}-${name}.forge`),
      printed(dir, name),
    ),
  );
  return dir;
}

function swapped(node: any, key = ""): any {
  if (Array.isArray(node)) return node.map(x => swapped(x, key));
  if (node !== null && typeof node === "object")
    return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, swapped(v, k)]));
  if (key === "image") return "assets/logo.svg";
  if (key === "table" && typeof node === "number") return node + 1;
  return ["tbox", "text", "chevron", "home_plate", "table", "tr"].includes(key) ? "好" : node;
}
const checked = (dir: string): string[] => run(dir, "check").out.trim().split("\n");
const leftover = (line: string) => /是占位的字|是占位的图|是样页里的例子/.test(line);
const faults = (dir: string) =>
  checked(dir).filter(line => line.startsWith("注意，") && !leftover(line));

function demo(touch: (deck: Raw) => void = () => {}): string {
  const dir = tempDir("forge-kit-");
  copyDemo(dir);
  rewrite(dir, DECK, touch);
  return dir;
}

function eachBlock(page: Raw, visit: (block: Raw) => void): void {
  const walk = (list: Raw[]): void => list.forEach(b => (visit(b), walk(b.group ?? [])));
  for (const side of Object.values(page)) if (Array.isArray(side?.blocks)) walk(side.blocks);
}

describe("kit 命令", () => {
  test("不写名字列出全部样页、组件、风格，不用在稿子目录里", () => {
    const dir = tempDir("forge-kit-"),
      done = spawn([process.execPath, CLI, "kit"], dir);
    expect([done.code, done.err]).toEqual([0, ""]);
    expect([...done.out.matchAll(/^ {2}(\S+)/gm)].map(m => m[1]!)).toEqual([
      ...SAMPLES,
      ...COMPONENTS,
      ...LOOKS,
    ]);
  });

  test("英文名、中文名打印的一样；没有的名字说清楚", () => {
    const dir = demo();
    expect(printed(dir, "三栏")).toBe(printed(dir, "columns"));
    const done = run(dir, "kit", "没有的");
    expect([done.code, done.out]).toEqual([1, ""]);
    expect(done.err).toContain("没有叫「没有的」的样页、组件或风格");
  });

  test("直接写进页面文件：空文件先建好了也打印得出，稿子别的文件不动，占位的图存进 assets/", () => {
    const dir = demo(),
      before = sources(dir),
      file = join(dir, "pages", "06-picture.forge");
    writeFileSync(file, "");
    const done = run(dir, "kit", "picture");
    expect(done.code).toBe(0);
    expect(done.err).toContain(PHOTO);
    writeFileSync(file, done.out);
    expect(existsSync(join(dir, PHOTO))).toBe(true);
    expect(sources(dir)).toEqual({ ...before, "pages/06-picture.forge": done.out });
    const built = run(dir, "build");
    expect([built.code, built.err, built.out.includes(PHOTO)]).toEqual([0, "", false]);
  });

  test("只用主题色的名字，没有写死的颜色；两种语言的块一一对上，字不一样", () => {
    const dir = demo();
    for (const name of [...SAMPLES, ...COMPONENTS]) {
      const out = printed(dir, name),
        page = JSON.parse(out);
      expect([name, out.match(/#[0-9A-Fa-f]{3,8}\b(?![0-9a-z])/g)]).toEqual([name, null]);
      expect(
        new Set([...out.matchAll(/#(?:[0-9A-Fa-f]{2})?(tx\d|bg\d|accent\d)\b/g)].map(m => m[0]))
          .size,
      ).toBeGreaterThan(0);
      expect(idsOf(page.en.blocks)).toEqual(idsOf(page.zh.blocks));
      expect(JSON.stringify(page.en)).not.toMatch(/\p{Script=Han}/u);
      expect(JSON.stringify(page.zh)).toMatch(/\p{Script=Han}/u);
      expect(new Set(idsOf(page.zh.blocks)).size).toBe(idsOf(page.zh.blocks).length);
    }
    expect(readFileSync(join(dir, PHOTO), "utf8")).not.toMatch(/#[0-9A-Fa-f]{3,8}/);
  });

  test("只有一种语言的稿子只打印那一种", () => {
    const dir = demo(deck => {
      deck.langs = ["en"];
      delete deck.master.zh;
    });
    expect(Object.keys(JSON.parse(printed(dir, "columns")))).toEqual(["en"]);
  });

  test("风格打印 12 个主题色和这份稿子的文字样式：只换颜色，字号粗细照稿子的；墨绿就是新稿子的样子", () => {
    const dir = demo(),
      deck = raw(dir, DECK);
    expect(JSON.parse(printed(dir, "green"))).toEqual({
      theme: { colors: deck.theme.colors },
      styles: deck.styles,
    });
    rewrite(dir, DECK, d => (d.styles.title = "36pt, #accent3, italic"));
    const mono = JSON.parse(printed(dir, "黑白"));
    expect(Object.keys(mono.theme.colors)).toEqual(Object.keys(deck.theme.colors));
    expect(mono.theme.colors.accent1).not.toBe(deck.theme.colors.accent1);
    expect([mono.styles.title, mono.styles.figure]).toEqual([
      "36pt, italic, #tx1",
      "30pt, bold, #accent2",
    ]);
    rewrite(dir, DECK, d => {
      Object.assign(d.theme.colors, mono.theme.colors);
      Object.assign(d.styles, mono.styles);
    });
    expect(run(dir, "build").code).toBe(0);
  });
});

describe("每个样页和组件都能用", () => {
  let dir = "";
  beforeAll(() => {
    dir = filled(demo());
  });

  test("拼得出，转 PPTX 没有「注意」，过 officecli 校验", () => {
    const built = run(dir, "build"),
      made = run(dir, "pptx");
    expect([
      built.code,
      built.err,
      built.out.includes("注意"),
      made.code,
      made.err,
      made.out.includes("注意"),
    ]).toEqual([0, "", false, 0, "", false]);
    for (const end of [".pptx", "-en.pptx"]) {
      const path = join(dir, basename(dir) + end);
      expect(
        Object.keys(pptxParts(path)).filter(name => /^ppt\/slides\/slide\d+\.xml$/.test(name)),
      ).toHaveLength(14);
      if (!Bun.which("officecli")) continue;
      const done = spawn(["officecli", "validate", path], dir);
      spawn(["officecli", "close", path], dir);
      expect(done.out + done.err).toContain("no errors");
    }
  });

  test.skipIf(!hasChrome())("两种语言都没有字超出框；把一处字写长就查得出", () => {
    const said = checked(dir);
    expect(said.filter(line => line.startsWith("注意，") && !leftover(line))).toEqual([]);
    for (const [k, name] of [...SAMPLES, ...COMPONENTS].entries())
      for (const lang of ["zh", "en"])
        expect(
          said.some(line => line.startsWith(`注意，第 ${k + 1} 页 ${name}（${lang}）：`)),
        ).toBe(true);
    rewrite(
      dir,
      "pages/06-columns.forge",
      page => (page.zh.blocks[1].tbox = "很长的副标题".repeat(40)),
    );
    expect(run(dir, "check").out).toContain("columns（zh）：块 sub 的字超出自己的框");
  });
});

describe.skipIf(!hasChrome())("check 点名没换的占位字", () => {
  const written = (touch: (dir: string) => void = () => {}): string => {
    const dir = filled(demo());
    for (const file of readdirSync(join(dir, "pages")))
      rewrite(dir, `pages/${file}`, page =>
        Object.assign(page, { zh: swapped(page.zh), en: swapped(page.en) }),
      );
    touch(dir);
    return dir;
  };
  const put = (dir: string, name: string, lang: string, id: string, own: Raw) => {
    const file = readdirSync(join(dir, "pages")).find(f => f.endsWith(`-${name}.forge`))!;
    rewrite(dir, `pages/${file}`, page =>
      eachBlock({ [lang]: page[lang] }, b => b.id === id && Object.assign(b, own)),
    );
  };

  test("全换掉就不报；留一处就说是哪一页哪一块，两种语言、列表里的一条、表里的一格、图表的数字、占位的图、版式里的字都算", () => {
    expect(checked(written())).toEqual([CLEAN]);
    const left = written(dir => {
      put(dir, "columns", "zh", "c2-head", { tbox: "第二件事" });
      put(dir, "points", "en", "title", {
        tbox: {
          runs: [
            { text: "State the point ", st: "bold" },
            { text: "of this page in one sentence" },
          ],
        },
      });
      put(dir, "compare", "zh", "left-body", {
        tbox: [{ text: "门店太远" }, { text: "第二个问题" }],
      });
      put(dir, "price-table", "en", "price-table", {
        table: [["Item"], [{ text: "Rent" }], [{ text: "Third service" }]],
        col_widths: [368],
        row_heights: [44, 44, 44],
      });
      put(dir, "chart", "zh", "chart", {
        chart: {
          type: "bar",
          data: {
            table: [
              ["月份", "直营", "加盟"],
              ["1 月", 8, 9],
              ["2 月", 9, 11],
              ["3 月", 10, 14],
              ["4 月", 11, 16],
            ],
          },
        },
      });
      put(dir, "picture", "en", "photo", { image: PHOTO });
      rewrite(
        dir,
        DECK,
        d =>
          (d.layouts = {
            内页: {
              zh: [{ id: "note", tbox: "小标题", bbox: [56, 500, 200, 20], st: "@small" }],
              en: [],
            },
          }),
      );
    });
    expect(checked(left).sort()).toEqual(
      [
        "注意，deck.forge 的 layouts.内页 的 zh 里：块 note 的「小标题」是占位的字，还没换",
        "注意，第 13 页 price-table（en）：块 price-table 的「Third service」是占位的字，还没换",
        "注意，第 4 页 points（en）：块 title 的「State the point of this page in one sentence」是占位的字，还没换",
        "注意，第 5 页 compare（zh）：块 left-body 的「第二个问题」是占位的字，还没换",
        "注意，第 6 页 columns（zh）：块 c2-head 的「第二件事」是占位的字，还没换",
        "注意，第 7 页 chart（zh）：块 chart 的数字是样页里的例子，还没换",
        "注意，第 8 页 picture（en）：块 photo 是占位的图，还没换",
        "版面查完：7 处要看",
      ].sort(),
    );
  });

  test("自己写的字里带着占位的词不报；数字、年份、目录、月份、表头这些本来就能留用的字也不报", () => {
    const own = ["第一件事先选址，第二件事再装修", "2026", "12", "+32%"],
      kept = ["目录", "1", "现在", "以后", "3 月", "推广", "合计"];
    const dir = written(d => {
      const list = [...own, ...kept].map((tbox, k) => ({
        id: `own${k}`,
        tbox,
        bbox: [56, 20 + k * 40, 400, 30],
        st: "@body",
      }));
      rewrite(d, "pages/06-columns.forge", page => (page.zh = { blocks: list }));
    });
    expect(checked(dir)).toEqual([CLEAN]);
  });
});

describe("照样页新建一页", () => {
  const add = (deck: Service, kit: string, value: string | null = null) =>
    deck.change(NEW_PAGE, "page-add", {
      pages: Object.keys(sources(deck.dir)).slice(1),
      after: SUMMARY,
      value,
      kit,
    });

  test("和底稿一样，两种语言都有；撤销后这一页没了，别的文件逐字节回去；重做又回来；记录里说照哪个样页", () =>
    Service.use(async deck => {
      const before = sources(deck.dir),
        done = await add(deck, "columns");
      expect([done.status, done.body.file]).toEqual([200, PLACED]);
      expect(deck.text(PLACED)).toBe(printed(deck.dir, "columns"));
      expect(Object.keys(raw(deck.dir, PLACED))).toEqual(["zh", "en"]);
      expect(deck.text("review/changes.md")).toContain("- [新建页] 照样页「三栏」新建");
      const after = sources(deck.dir);
      expect((await deck.post("/api/undo")).status).toBe(200);
      expect(sources(deck.dir)).toEqual(before);
      expect((await deck.post("/api/redo")).status).toBe(200);
      expect(sources(deck.dir)).toEqual(after);
    }));

  test("页面文件里没有样页的名字，改字、挪位置和别的页一样", () =>
    Service.use(async deck => {
      await add(deck, "columns");
      expect(Object.keys(raw(deck.dir, PLACED))).toEqual(["zh", "en"]);
      expect(deck.text(PLACED)).not.toMatch(/columns|三栏|kit/);
      expect((await deck.change(PLACED, "text", { id: "c1-head", value: "选址" })).status).toBe(
        200,
      );
      expect(
        (await deck.change(PLACED, "bbox", { id: "c1-bg", value: [56, 150, 272, 300] })).status,
      ).toBe(200);
      expect([
        deck.block(PLACED, "zh", "c1-head")!.tbox,
        deck.block(PLACED, "zh", "c1-bg")!.bbox,
      ]).toEqual(["选址", [56, 150, 272, 300]]);
    }));

  test("改一个主题色：页面文件一个字节不变，网页和 PPTX 都换成新颜色", () =>
    Service.use(async deck => {
      await add(deck, "compare");
      const was = raw(deck.dir, DECK).theme.colors.accent1,
        now = "#7A1FA2",
        page = deck.text(PLACED);
      const shown = () => {
        expect([
          run(deck.dir, "build", "--final").code,
          run(deck.dir, "pptx", "--lang", "zh").code,
        ]).toEqual([0, 0]);
        const parts = pptxParts(join(deck.dir, `${basename(deck.dir)}.pptx`)),
          slide = Object.values(parts).find(
            xml => xml.includes("<p:sld ") && xml.includes("一句话说出两边差在哪"),
          )!;
        const plate = /<p:sp>(?:(?!<\/p:sp>)[\s\S])*name="right-bg"[\s\S]*?<\/p:sp>/.exec(
          slide,
        )![0];
        const web = text(deck.dir, `${basename(deck.dir)}.html`),
          section = web
            .match(/<section class="slide[\s\S]*?<\/section>/g)!
            .find(s => s.includes('data-page="page"'))!;
        return {
          theme: /<a:accent1>\s*<a:srgbClr val="([0-9A-F]+)"/.exec(
            parts["ppt/theme/theme1.xml"]!,
          )![1],
          plate: /<a:schemeClr val="(\w+)"/.exec(plate)![1],
          web: /--accent1:\s*(#\w+)/.exec(web)![1]!.toUpperCase(),
          drawn: section.includes("var(--accent1)"),
        };
      };
      expect(shown()).toEqual({ theme: was.slice(1), plate: "accent1", web: was, drawn: true });
      rewrite(deck.dir, DECK, d => (d.theme.colors.accent1 = now));
      expect(shown()).toEqual({ theme: now.slice(1), plate: "accent1", web: now, drawn: true });
      expect(deck.text(PLACED)).toBe(page);
    }));

  test("图片样页：占位的图存进 assets/，算这个网页自己存的，不催它刷新；已经有一张同名的别的图就另起名字，不盖掉", () =>
    Service.use(async deck => {
      const done = await add(deck, "picture");
      expect(done.status).toBe(200);
      const { revs } = (await deck.call("GET", "/api/edit")).body;
      expect((await deck.post("/api/since", { revs, files: {}, web: {} })).body.changed).toEqual(
        [],
      );
      expect(deck.block(PLACED, "en", "photo")!.image).toBe(PHOTO);
      writeFileSync(join(deck.dir, PHOTO), "<svg/>");
      await deck.post("/api/undo");
      expect(
        (
          await deck.change("pages/00-page-2.forge", "page-add", {
            pages: Object.keys(sources(deck.dir)).slice(1),
            after: SUMMARY,
            value: null,
            kit: "picture",
          })
        ).status,
      ).toBe(200);
      const image = deck.block("pages/03-page-2.forge", "zh", "photo")!.image;
      expect(image).not.toBe(PHOTO);
      expect([
        existsSync(join(deck.dir, image)),
        readFileSync(join(deck.dir, PHOTO), "utf8"),
      ]).toEqual([true, "<svg/>"]);
    }));

  describe("撤销图片样页，占位的图跟着收走", () => {
    const pageAdd = async (deck: Service, name: string, kit: string | null = "picture") => {
      const pages = Object.keys(sources(deck.dir)).slice(1),
        done = await deck.change(`pages/00-${name}.forge`, "page-add", {
          pages,
          after: SUMMARY,
          value: null,
          ...(kit === null ? {} : { kit }),
        });
      expect([done.status, done.body.error]).toEqual([200, undefined]);
      return done.body.change.id as string;
    };
    const assets = (deck: Service) => readdirSync(join(deck.dir, "assets")).sort();
    const turn = async (deck: Service, way: "undo" | "redo", body?: object) => {
      const done = await deck.post(`/api/${way}`, body);
      expect([done.status, done.body.error]).toEqual([200, undefined]);
    };

    test("建了再撤，assets/ 和建之前一样；重做又有，存档里、网页上都不缺图", () =>
      Service.use(async deck => {
        const before = assets(deck);
        await pageAdd(deck, "page");
        expect(assets(deck)).toEqual([...before, basename(PHOTO)].sort());
        await turn(deck, "undo");
        expect(assets(deck)).toEqual(before);
        await turn(deck, "redo");
        expect([assets(deck), (await deck.call("GET", "/api/mtime")).body.error]).toEqual([
          [...before, basename(PHOTO)].sort(),
          "",
        ]);
        await turn(deck, "undo");
        expect(assets(deck)).toEqual(before);
      }, ownRepo));

    test("两页都用着它：单独撤先建的那页，图留给另一页；两页都撤了才收走，按倒着的顺序重做也都有图", () =>
      Service.use(async deck => {
        const before = assets(deck),
          first = await pageAdd(deck, "page");
        await pageAdd(deck, "page-2");
        await turn(deck, "undo", { id: first });
        expect([assets(deck).includes(basename(PHOTO)), run(deck.dir, "build").code]).toEqual([
          true,
          0,
        ]);
        await turn(deck, "undo");
        expect(assets(deck)).toEqual(before);
        await turn(deck, "redo");
        await turn(deck, "redo");
        expect([
          assets(deck).includes(basename(PHOTO)),
          (await deck.call("GET", "/api/mtime")).body.error,
        ]).toEqual([true, ""]);
      }, ownRepo));

    test("图不是这次建的、已经换成自己的、删掉的页还要用它：都不动", () =>
      Service.use(async deck => {
        await pageAdd(deck, "page");
        writeFileSync(join(deck.dir, PHOTO), "<svg/>");
        await turn(deck, "undo");
        expect(deck.text(PHOTO)).toBe("<svg/>");
        rmSync(join(deck.dir, PHOTO));
        const first = await pageAdd(deck, "page-3");
        await pageAdd(deck, "page-4");
        const file = Object.keys(sources(deck.dir)).find(f => f.endsWith("-page-4.forge"))!;
        await deck.change(file, "page-del", { pages: Object.keys(sources(deck.dir)).slice(1) });
        await turn(deck, "undo", { id: first });
        expect(existsSync(join(deck.dir, PHOTO))).toBe(true);
        await turn(deck, "undo");
        expect([
          existsSync(join(deck.dir, PHOTO)),
          (await deck.call("GET", "/api/mtime")).body.error,
        ]).toEqual([true, ""]);
      }, ownRepo));
  });

  test("垫着版式的封面用版式的底，字用样式自己的颜色；和版式重名的块换个 id", () =>
    Service.use(
      async deck => {
        expect((await add(deck, "cover", "客户封面")).status).toBe(200);
        const page = raw(deck.dir, PLACED);
        expect([page.layout, page.master, page.bg_color]).toEqual([
          "客户封面",
          undefined,
          undefined,
        ]);
        expect(idsOf(page.zh.blocks)).toEqual(["client", "title-2", "sub", "date"]);
        expect(idsOf(page.en.blocks)).toEqual(idsOf(page.zh.blocks));
        expect(deck.text(PLACED)).not.toContain("#bg1");
        expect(run(deck.dir, "build").code).toBe(0);
      },
      dir =>
        rewrite(
          dir,
          DECK,
          d =>
            (d.layouts = Object.fromEntries([
              [
                "客户封面",
                Object.fromEntries(
                  ["zh", "en"].map(l => [
                    l,
                    [{ id: "title", rect: "", bbox: [0, 0, 960, 20], fill: "#accent2" }],
                  ]),
                ),
              ],
            ])),
        ),
    ));

  test("保存之前先画给人看：预览里有整页，稿子目录不动", () =>
    Service.use(async deck => {
      const before = sources(deck.dir),
        { body } = await deck.post("/api/preview", {
          file: NEW_PAGE,
          ops: [{ op: "page-add", file: NEW_PAGE, after: SUMMARY, value: null, kit: "picture" }],
        });
      expect([body.failed, body.raw]).toEqual([null, JSON.parse(printed(demo(), "picture"))]);
      expect(body.secs[0]).toContain("一句话说这张图要让人看见什么");
      expect([sources(deck.dir), existsSync(join(deck.dir, PHOTO))]).toEqual([before, false]);
    }));

  test("图片样页还没存时，预览里就是存下以后的那张图，颜色跟没存的风格走；别的页少了图照旧说少了", () =>
    Service.use(async deck => {
      const pictures = (html: string) =>
        [
          ...html.matchAll(
            /data-id="photo"[^>]*><div[^>]*><img[^>]* src="data:image\/svg\+xml;base64,([^"]+)"/g,
          ),
        ].map(m => atob(m[1]!));
      const op = { op: "page-add", file: NEW_PAGE, after: SUMMARY, value: null, kit: "picture" };
      const seen = async (...ops: object[]) =>
        (await deck.post("/api/preview", { file: NEW_PAGE, ops: [...ops, op] })).body.secs.map(
          pictures,
        );
      const [first, navy] = [await seen(), await seen({ op: "look", file: DECK, value: "navy" })];
      expect([
        first[0].length,
        first[0][0].includes("#5B6470"),
        navy[0][0].includes("#566272"),
        existsSync(join(deck.dir, PHOTO)),
      ]).toEqual([1, true, true, false]);
      expect((await add(deck, "picture")).status).toBe(200);
      expect((await deck.call("GET", `/api/page?file=${PLACED}`)).body.secs.map(pictures)).toEqual(
        first,
      );
      rmSync(join(deck.dir, PHOTO));
      const { body } = await deck.post("/api/preview", { file: PLACED, ops: [] });
      expect([body.secs[0].includes('class="ph"'), pictures(body.secs[0])]).toEqual([true, []]);
    }));

  test("没有的样页不收，说有哪些，稿子不动", () =>
    Service.use(async deck => {
      const before = sources(deck.dir);
      const wrong = await add(deck, "number-card");
      expect([wrong.status, wrong.body.error]).toEqual([
        400,
        expect.stringContaining("kit 要写样页的名字"),
      ]);
      expect(sources(deck.dir)).toEqual(before);
    }));
});

test("组件照打印的样子粘进页面：两种语言各一整组，撤销一次就没了", () =>
  Service.use(async deck => {
    const before = sources(deck.dir),
      page = JSON.parse(printed(deck.dir, "number-card")),
      blocks = { zh: page.zh.blocks, en: page.en.blocks };
    expect((await deck.change(SUMMARY, "paste", { value: { blocks } })).status).toBe(200);
    for (const lang of ["zh", "en"] as const)
      expect(deck.block(SUMMARY, lang, "number-card")).toEqual(blocks[lang][0]);
    expect((await deck.post("/api/undo")).status).toBe(200);
    expect(sources(deck.dir)).toEqual(before);
  }));

describe("别的页面大小、没有文字样式的稿子", () => {
  for (const [width, height, lang] of [
    [720, 405, "zh"],
    [720, 405, "en"],
    [720, 540, "zh"],
  ] as const)
    test.skipIf(!hasChrome())(
      `从 ${width}×${height} 的 PPTX 导入的${lang === "zh" ? "中文" : "英文"}稿：全部样页和组件放进去，没有字超出框，转 PPTX 没有「注意」`,
      () => {
        const dir = imported(width, height, lang),
          deck = raw(dir, DECK);
        expect([
          deck.width,
          deck.height,
          NAMES.filter(name => name in (deck.styles ?? {})),
        ]).toEqual([width, height, []]);
        filled(dir);
        expect(faults(dir)).toEqual([]);
        const made = run(dir, "pptx");
        expect([made.code, made.err, made.out.includes("注意")]).toEqual([0, "", false]);
      },
    );

  test("字号和位置一起缩，最小 8 磅；没有样式的稿子把字号写在块上，颜色还是名字", () => {
    const dir = imported(720, 405, "zh"),
      cover = JSON.parse(printed(dir, "cover")).zh.blocks,
      agenda = JSON.parse(printed(dir, "agenda")).zh.blocks;
    expect(cover.map((b: Raw) => [b.id, b.bbox, b.st])).toEqual([
      ["client", [42, 48, 450, 19.5], "10.5pt, #bg1"],
      ["title", [42, 159, 636, 43.5], "30pt, bold, #bg1"],
      ["sub", [42, 211.5, 636, 21], "12pt, #bg1"],
      ["date", [42, 345, 450, 15], "8pt, #bg1"],
    ]);
    expect(agenda.find((b: Raw) => b.id === "d1").st).toBe("9pt, #tx2");
    for (const name of [...SAMPLES, ...COMPONENTS])
      for (const [, size] of printed(dir, name).matchAll(/(\d+(?:\.\d+)?)pt/g))
        expect(Number(size)).toBeGreaterThanOrEqual(8);
  });

  test("有样式的稿子缩小后还跟着样式的颜色：样式的字号正好就不重写，不合适才写在后面", () => {
    const small = (title: string) =>
      demo(deck => {
        Object.assign(deck, { width: 720, height: 405 });
        deck.styles.title = title;
      });
    const title = (dir: string) => JSON.parse(printed(dir, "columns")).zh.blocks[0].st;
    expect([title(small("18pt, bold, #tx1")), title(small("24pt, bold, #tx1"))]).toEqual([
      "@title",
      "@title, 18pt",
    ]);
  });

  test("长宽比不一样时，圆还是圆的，图不拉变形，都不出页面", () => {
    const dir = demo(deck => Object.assign(deck, { width: 720, height: 540 }));
    const dots: number[][] = [];
    eachBlock(JSON.parse(printed(dir, "timeline")), b => "circle" in b && dots.push(b.bbox));
    expect(dots).toHaveLength(8);
    for (const [, , w, h] of dots) expect(w).toBe(h);
    const photo = JSON.parse(printed(dir, "picture")).zh.blocks[0];
    expect(photo.bbox[2] / photo.bbox[3]).toBeCloseTo(480 / 540, 2);
    expect(photo.clip.bbox).toEqual([0, 0, 360, 540]);
  });
});
