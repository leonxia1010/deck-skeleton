import { afterAll, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { labelInEnglish } from "../../src/forge/recorded.ts";
import { cleanUp, tempDir } from "../harness.ts";
import { COVER, Desk, LOGO, NEXT, pic, RECEIVED, served, SUMMARY } from "./desks.ts";
import { deckIn, PARCEL, put, refs, run } from "./parcels.ts";
import { type Block, rewrite } from "./service.ts";

afterAll(cleanUp);

const PRICING = "pages/06-pricing.forge",
  OTHER = "华东方案",
  CSS = "assets/web/pricing.css",
  JS = "assets/web/pricing.js",
  COMMENTS = "review/comments.json";
const TOOK = `拿了《${OTHER}》的第 6 页，放在第 6 页`,
  SIZES = "那份稿子的页面是 1280×720，这一份是 960×540，大小不一样，拿不过来";

const bar = (id: string, more: Block = {}): Block => ({
  id,
  rect: "",
  bbox: [0, 0, 960, 8],
  fill: "#accent1",
  ...more,
});
const layer = (...blocks: Block[]): Block => ({ zh: blocks, en: blocks });
const desk = (name: string, prepare?: (dir: string) => void) =>
  new Desk(deckIn(tempDir("forge-other-"), prepare), name);

type Pair = { li: Desk; zhang: Desk };
function pair(page: Block = {}, mine?: (dir: string) => void): Pair {
  const li = desk("小李", mine),
    zhang = desk("小张");
  zhang.config(raw => void (raw.title = OTHER));
  zhang.adds(PRICING, "门店模型", page);
  return { li, zhang };
}
let sent = 0;
function parcel(from: Desk, to: Desk): string {
  const file = `别处-${++sent}.deck`;
  from.does("pack", "--by", from.name, "-o", join(to.dir, file));
  return file;
}
const blocks = (raw: Block, lang = "zh"): Block[] => raw[lang].blocks;
const onPage = (dir: Desk, page: string, change: (raw: Block) => void) =>
  rewrite(dir.dir, page, change);
const last = (li: Desk): Block => li.history().at(-1)!.take;
const lines = (li: Desk, file: string, ...more: string[]) =>
  li
    .does("take", file, ...more)
    .out.trimEnd()
    .split("\n");
const built = (li: Desk): string => {
  li.does("build");
  return li.text("index.html");
};

describe("别的稿子的页，照这一份的样子进来", () => {
  test("直接读一个稿子目录，里面两页的名字只差大小写：不拿，说是哪两页，两边都没动", () => {
    const { li, zhang } = pair();
    zhang.adds("pages/07-Pricing.forge", "另一页");
    const before = zhang.kept();
    li.refused(
      zhang.dir,
      [],
      `${zhang.dir} 现在读不了，没拿：第 6 页 pricing 和第 7 页 Pricing 的名字只差大小写，带不过去。把 ${PRICING} 或 pages/07-Pricing.forge 改个名字再拿一次`,
    );
    expect(zhang.kept()).toEqual(before);
  });

  test("版式的名字我有：画我的，他那个版式才用的样式也不来，我的 deck.forge 一个字节都不动", () => {
    const { li, zhang } = pair({ layout: "内页" }, dir =>
      rewrite(dir, "deck.forge", raw => {
        raw.layouts = { 内页: layer(bar("my-bar", { fill: "#accent2" })) };
      }),
    );
    zhang.deck(raw => {
      raw.styles.提示 = "10pt, #tx2";
      raw.layouts = { 内页: layer(bar("his-bar", { fill: "#accent4", st: "@提示" })) };
    });
    const before = li.text("deck.forge");
    expect(li.takes(parcel(zhang, li), "pricing")).toBe(TOOK);
    expect([li.text("deck.forge"), li.json(PRICING).layout]).toEqual([before, "内页"]);
    expect(last(li).with).toBeUndefined();
    const page = built(li);
    expect([page.includes('data-id="my-bar"'), page.includes("his-bar")]).toEqual([true, false]);
  });

  test("版式的名字我没有：跟着来；块的 id 让开我的母版和版式，我有他没有的语言给空的一份，模板的原件留下并说有几样", () => {
    const { li, zhang } = pair({ layout: "Model" }, dir =>
      rewrite(dir, "deck.forge", raw => {
        raw.imported = "li";
        raw.layouts = { 内页: layer(bar("top-bar")) };
      }),
    );
    zhang.deck(raw => {
      raw.imported = "zhang";
      raw.langs = ["zh"];
      raw.master = { zh: [] };
      raw.layouts = {
        Model: {
          from: "Blank",
          zh: [
            bar("top-bar"),
            bar("foot", { bbox: [0, 520, 960, 8] }),
            { id: "k1", keep: 7, bbox: [0, 0, 9, 9] },
            { id: "k2", keep: 9, bbox: [0, 0, 9, 9] },
          ],
        },
      };
    });
    onPage(zhang, PRICING, raw => void delete raw.en);
    expect(li.takes(parcel(zhang, li), "pricing")).toBe(
      `${TOOK}，带上了版式「Model」。英文是照中文抄的，还没翻。版式里有 2 样是那份模板的原件，带不过来`,
    );
    const { layouts } = li.json("deck.forge");
    expect(layouts.Model).toEqual({
      from: null,
      zh: [bar("top-bar-2"), bar("foot-2", { bbox: [0, 520, 960, 8] })],
      en: [],
    });
    expect(Object.keys(layouts)).toEqual(["内页", "Model"]);
    expect(last(li).with.map((one: Block) => one.item)).toEqual(["layout/Model"]);
    expect(built(li)).toContain('data-id="top-bar-2"');
  });

  test("跟来的版式：两边是同一份模板，from 和原件都留着；我没用模板，from 不写", () => {
    const from = { name: "Blank", nth: 2 };
    for (const [mine, his, want] of [
      ["same", "same", { from, zh: [bar("m-bar")], en: [bar("m-bar")] }],
      [null, "zhang", { zh: [bar("m-bar")], en: [bar("m-bar")] }],
      ["li", null, { from: null, zh: [bar("m-bar")], en: [bar("m-bar")] }],
    ] as const) {
      const { li, zhang } = pair({ layout: "Model" }, dir =>
        rewrite(dir, "deck.forge", raw => void (mine === null || (raw.imported = mine))),
      );
      zhang.deck(raw => {
        if (his !== null) raw.imported = his;
        raw.layouts = { Model: { from, ...layer(bar("m-bar")) } };
      });
      li.takes(parcel(zhang, li), "pricing");
      expect([mine, his, li.json("deck.forge").layouts]).toEqual([mine, his, { Model: want }]);
    }
  });

  test("样式的名字我没有：跟着来，记在这一条里", () => {
    const { li, zhang } = pair({ layout: "Model" });
    zhang.deck(raw => {
      raw.styles.强调 = "26pt, bold, #accent2";
      raw.styles.提示 = "10pt, #tx2";
      raw.styles.没人用 = "10pt, #tx2";
      raw.layouts = { Model: layer(bar("m-bar", { st: "@提示" })) };
    });
    onPage(zhang, PRICING, raw => void (blocks(raw)[0]!.st = "@强调"));
    expect(li.takes(parcel(zhang, li), "pricing")).toBe(
      `${TOOK}，带上了版式「Model」、样式「强调」、样式「提示」`,
    );
    const { styles } = li.json("deck.forge");
    expect([styles.强调, styles.提示, styles.没人用]).toEqual([
      "26pt, bold, #accent2",
      "10pt, #tx2",
      undefined,
    ]);
    expect(last(li).with.map((one: Block) => one.item)).toEqual([
      "layout/Model",
      "style/强调",
      "style/提示",
    ]);
  });

  test("样式、颜色、默认文字我有：照我的，母版、主题、设置也还是我的", () => {
    const { li, zhang } = pair();
    zhang.deck(raw => {
      raw.styles.title = "40pt, #accent3";
      raw.theme.colors.accent1 = "#ABCDEF";
      raw.st = "13pt, #tx2";
      raw.transition = "push";
      raw.master.zh[1].tbox = "别处的页脚";
      raw.guides = [];
    });
    zhang.config(raw => void (raw.output = "elsewhere"));
    const before = { deck: li.text("deck.forge"), config: li.text("deck.json") };
    li.takes(parcel(zhang, li), "pricing");
    expect({ deck: li.text("deck.forge"), config: li.text("deck.json") }).toEqual(before);
    const page = built(li);
    expect([page.includes("门店模型"), /ABCDEF/i.test(page), page.includes("别处的页脚")]).toEqual([
      true,
      false,
      false,
    ]);
  });

  test("我有、那一页没有的语言：照它的第一种抄一份，说一声", () => {
    const { li, zhang } = pair();
    zhang.deck(raw => {
      raw.langs = ["zh"];
      delete raw.master.en;
    });
    onPage(zhang, PRICING, raw => {
      delete raw.en;
      raw.zh.notes = [{ text: "先说单店投入" }];
    });
    expect(li.takes(parcel(zhang, li), "pricing")).toBe(`${TOOK}。英文是照中文抄的，还没翻`);
    const page = li.json(PRICING);
    expect([page.en, Object.keys(page)]).toEqual([page.zh, ["zh", "en"]]);
    expect(page.en.notes).toEqual([{ text: "先说单店投入" }]);
  });

  test("那一页有、我没有的语言：留在文件里，不画", () => {
    const { li, zhang } = pair();
    zhang.deck(raw => {
      raw.langs = ["zh", "en", "ja"];
      raw.master.ja = [];
    });
    for (const page of zhang.pages())
      onPage(zhang, join("pages", page), raw => {
        raw.ja = { title: "店舗モデル", blocks: [bar("ja-bar")] };
      });
    expect(li.takes(parcel(zhang, li), "pricing")).toBe(TOOK);
    expect(li.json(PRICING).ja.title).toBe("店舗モデル");
    expect(built(li)).not.toContain("ja-bar");
  });

  test("标了只给我没有的那种人看：标记留着，说哪个版本都看不到；对外版里没有它", () => {
    const { li, zhang } = pair({ for: ["partner"] });
    zhang.config(raw => {
      raw.versions = {
        internal: { name: { zh: "对内" }, audience: "internal", notes: "internal" },
        partner: { name: { zh: "伙伴" }, audience: "partner", notes: false },
      };
    });
    zhang.adds("pages/07-costs.forge", "成本");
    onPage(zhang, "pages/07-costs.forge", raw => {
      blocks(raw).push(
        bar("p-bar", { for: ["partner"] }),
        bar("both", { for: ["partner", "internal"] }),
      );
      raw.zh.notes = [{ text: "伙伴才听", for: ["partner"] }];
    });
    const seen = "这份稿子没有这个版本，哪个版本都看不到";
    expect(li.takes(parcel(zhang, li), "pricing", "costs").split("\n")).toEqual([
      `${TOOK}。标了只给 partner 看，${seen}`,
      `拿了《${OTHER}》的第 7 页，放在第 7 页。有 2 处标了只给 partner 看，${seen}`,
    ]);
    expect(li.json(PRICING).for).toEqual(["partner"]);
    li.does("build", "--final");
    const out = readdirSync(li.dir).find(name => name.endsWith(".html") && name !== "index.html")!;
    expect([li.text(out).includes("门店模型"), li.text(out).includes("成本")]).toEqual([
      false,
      true,
    ]);
  });

  test("块的 id 和我的母版、版式重了：改成 -2，每种语言一样改；页自己带 CSS 的、只带程序的都不改", () => {
    const { li, zhang } = pair();
    zhang.deck(raw => void (raw.master.zh = raw.master.en = []));
    put(zhang.dir, CSS, "#x{color:red}\n");
    zhang.adds("pages/07-costs.forge", "成本", { web: { css: CSS } });
    put(zhang.dir, JS, "page.title = 1;\n");
    zhang.adds("pages/08-tool.forge", "工具", { web: { js: JS } });
    for (const page of [PRICING, "pages/07-costs.forge", "pages/08-tool.forge"])
      onPage(zhang, page, raw => {
        for (const lang of ["zh", "en"])
          blocks(raw, lang).push({
            id: "logo",
            group: [bar("foot"), bar("foot-2")],
            bbox: [0, 0, 960, 8],
          });
      });
    li.takes(parcel(zhang, li), "pricing", "costs", "tool", "--with-scripts");
    const ids = (page: string, lang: string) => {
      const group = blocks(li.json(page), lang)[1]!;
      return [group.id, ...group.group.map((one: Block) => one.id)];
    };
    expect([ids(PRICING, "zh"), ids(PRICING, "en")]).toEqual([
      ["logo-2", "foot-3", "foot-2"],
      ["logo-2", "foot-3", "foot-2"],
    ]);
    for (const page of ["pages/07-costs.forge", "pages/08-tool.forge"])
      expect(ids(page, "zh"), page).toEqual(["logo", "foot", "foot-2"]);
  });

  test("那一页有几个方案：每个方案都来，各自的版式都跟着，改了的 id 几个方案里一样、和哪个版式都不重", () => {
    const { li, zhang } = pair({ layout: "A" }, dir =>
        rewrite(dir, "deck.forge", raw => void (raw.layouts = { 内页: layer(bar("x"), bar("y")) })),
      ),
      aside = "pages/pricing~2.forge";
    zhang.deck(raw => void (raw.layouts = { A: layer(bar("x")), B: layer(bar("x-2")) }));
    onPage(zhang, PRICING, raw => void blocks(raw).push(bar("y")));
    put(zhang.dir, aside, zhang.text(PRICING).replace('"layout": "A"', '"layout": "B"'));
    expect(li.takes(parcel(zhang, li), "pricing")).toBe(`${TOOK}，带上了版式「A」、版式「B」`);
    const { A, B } = li.json("deck.forge").layouts,
      ids = (list: Block[]) => list.map(one => one.id);
    expect([ids(A.zh), ids(B.zh)]).toEqual([["x-2"], ["x-2-2"]]);
    expect([PRICING, aside].map(page => ids(blocks(li.json(page))))).toEqual([
      ["title", "y-2"],
      ["title", "y-2"],
    ]);
    expect([li.json(PRICING).layout, li.json(aside).layout]).toEqual(["A", "B"]);
    li.does("build");
  });

  test("节：进它前面那一页的节，它自己的节名不来", () => {
    const { li, zhang } = pair({ section: "别处的节" });
    onPage(li, COVER, raw => void (raw.section = "开场"));
    onPage(li, NEXT, raw => void (raw.section = "收尾"));
    li.takes(parcel(zhang, li), "pricing", "--after", "summary");
    expect(li.pages()[2]).toBe("03-pricing.forge");
    expect("section" in li.json("pages/03-pricing.forge")).toBe(false);
    expect(last(li).placed).toEqual({ after: "summary", theirs: "开场", mine: "开场" });
  });

  test("页名在用、以前用过：接着编号，我的那一页不动", () => {
    const { li, zhang } = pair();
    zhang.writes(SUMMARY, "别处的三件事");
    li.adds(PRICING, "我的定价");
    li.does("build");
    li.does("pack");
    li.does("name", "有定价");
    li.drops(PRICING);
    const mine = li.text(SUMMARY);
    li.takes(parcel(zhang, li), "summary", "pricing");
    expect(li.pages().slice(5)).toEqual(["06-summary-2.forge", "07-pricing-2.forge"]);
    expect([li.text(SUMMARY), li.title("pages/06-summary-2.forge")]).toEqual([
      mine,
      "别处的三件事",
    ]);
  });

  test("用的文件：我没有的照原样来，重名的另存一份，我的不动；没有页在用的不来", () => {
    const { li, zhang } = pair();
    const mine = li.text(LOGO);
    for (const [file, id] of [
      [LOGO, "zhang"],
      ["assets/店.svg", "shop"],
      ["assets/没人用.svg", "spare"],
    ] as const)
      put(zhang.dir, file, pic(id));
    onPage(zhang, PRICING, raw => {
      blocks(raw).push(
        { id: "p1", image: LOGO, bbox: [0, 0, 9, 9] },
        { id: "p2", image: "assets/店.svg", bbox: [9, 0, 9, 9] },
      );
    });
    li.takes(parcel(zhang, li), "pricing");
    expect(
      blocks(li.json(PRICING))
        .slice(1)
        .map(one => one.image),
    ).toEqual(["assets/logo-2.svg", "assets/店.svg"]);
    expect([li.text(LOGO), li.text("assets/logo-2.svg"), li.text("assets/店.svg")]).toEqual([
      mine,
      pic("zhang"),
      pic("shop"),
    ]);
    expect(existsSync(join(li.dir, "assets/没人用.svg"))).toBe(false);
  });

  test("页面大小不一样：说两边各是多大，一页也不拿，什么都不写", async () => {
    const { li, zhang } = pair();
    zhang.deck(raw => Object.assign(raw, { width: 1280, height: 720 }));
    const file = parcel(zhang, li);
    for (const what of [["pricing"], ["all"]]) li.refused(file, what, SIZES);
    li.refused(zhang.dir, ["pricing"], SIZES);
    expect(lines(li, zhang.dir)).toEqual([`《${OTHER}》里的页一页也拿不了：${SIZES}`]);
    await served(li.dir, async ask => {
      const { body } = await ask("POST", "/api/receive", readFileSync(join(li.dir, file)));
      expect(body.rows.map((row: Block) => row.wont)).toEqual([SIZES]);
      const before = li.kept(),
        got = await ask("POST", "/api/take", { id: body.id, items: [{ item: "page/pricing" }] }),
        seen = await ask("GET", `/api/received/page?id=${body.id}&item=page%2Fpricing`);
      expect([got.status, got.body.error]).toEqual([409, SIZES]);
      expect([seen.status, seen.body.error]).toEqual([409, `收不了：${SIZES}`]);
      expect(li.kept()).toEqual(before);
    });
  });
});

describe("用命令拿", () => {
  test("清单：是哪份稿子、第几页、什么标题；和我一模一样的页不列；拿过的带着勾", () => {
    const { li, zhang } = pair();
    zhang.writes(SUMMARY, "别处的三件事");
    const file = parcel(zhang, li);
    expect(lines(li, file)).toEqual([
      `《${OTHER}》里的页，小张打包的`,
      "  summary     第 2 页 三件事",
      "  pricing     第 6 页 门店模型",
      `拿哪几页：take ${file} summary pricing --after 页名 --by 名字`,
    ]);
    li.takes(file, "pricing", "--after", "1");
    expect(li.pages()[1]).toBe("02-pricing.forge");
    expect(li.list(file)).toEqual(["summary 第 2 页 三件事", "pricing ✓ 第 6 页 门店模型，拿了"]);
    li.refused(file, ["pricing"], "pricing 已经拿过了。要重新拿，先在「改动历史」里撤掉那一条");
  });

  test("一次拿几页：照写的先后挨着放在写明的那一页后面；all 是全拿", () => {
    const { li, zhang } = pair();
    zhang.adds("pages/07-costs.forge", "成本");
    const file = parcel(zhang, li);
    expect(li.takes(file, "costs", "pricing", "--after", "cover").split("\n")).toEqual([
      `拿了《${OTHER}》的第 7 页，放在第 2 页`,
      `拿了《${OTHER}》的第 6 页，放在第 3 页`,
    ]);
    const other = pair();
    other.zhang.adds("pages/07-costs.forge", "成本");
    other.li.takes(parcel(other.zhang, other.li), "all");
    expect(other.li.pages().slice(5)).toEqual(["06-pricing.forge", "07-costs.forge"]);
  });

  test("拿不成的：没有这一页、放的地方不对、留我的、不是页的，都说怎么办，什么都不写", () => {
    const { li, zhang } = pair();
    const file = parcel(zhang, li);
    for (const [what, sentence] of [
      [
        ["cover"],
        `《${OTHER}》里没有能拿的 cover 这一页，或者这份稿子里已经有一模一样的。能写的有：pricing`,
      ],
      [
        ["主题"],
        `《${OTHER}》里没有能拿的 主题 这一页，或者这份稿子里已经有一模一样的。能写的有：pricing`,
      ],
      [
        ["pricing", "--mine"],
        `《${OTHER}》是另一份稿子，只有拿和不拿，没有留我的。不想要的页不写就行`,
      ],
      [
        ["pricing", "--after", "没有"],
        "没有「没有」这一页。写页名或第几页，这份稿子有 5 页：cover、summary、stores、sales、next",
      ],
    ] as const)
      li.refused(file, [...what], sentence);
  });

  test("--after 只给别的稿子的页用：同事发回的不能写；不写哪一页也不能写", () => {
    const { li, zhang } = pair();
    const usage = run(li.dir, ["take", parcel(zhang, li), "--after", "cover"]);
    expect([usage.code, usage.out]).toEqual([2, ""]);
    li.does("pack", "--by", "小李");
    const up = tempDir("forge-other-"),
      copy = new Desk(join(up, "拷贝"), "小王");
    expect(run(up, ["new", copy.dir, "--from", join(li.dir, PARCEL)]).code).toBe(0);
    copy.writes(SUMMARY, "小王的");
    copy.does("pack", "--back", "--by", "小王", "-o", join(li.dir, "back.deck"));
    li.refused(
      "back.deck",
      ["summary", "--after", "cover"],
      "小王发回的页照他那边的位置放，不能挑放在哪儿。去掉 --after 再收",
    );
  });

  test("带着程序的页：不写明就不拿，写明了才进来；全拿也留下它", () => {
    const { li, zhang } = pair({ web: { js: JS } });
    put(zhang.dir, JS, "page.title = 1;\n");
    zhang.adds("pages/07-costs.forge", "成本");
    const file = parcel(zhang, li);
    li.refused(
      file,
      ["pricing"],
      `这一页带着一段程序（${JS}），收进来会在你的电脑上跑。信得过再加 --with-scripts`,
    );
    expect(li.takes(file, "all").split("\n")).toEqual([
      `拿了《${OTHER}》的第 7 页，放在第 6 页`,
      `还有 1 页没拿：pricing。看清单：take ${file}`,
    ]);
    expect(li.pages().slice(5)).toEqual(["06-costs.forge"]);
    li.takes(file, "pricing", "--with-scripts");
    expect(li.text(JS)).toBe("page.title = 1;\n");
  });

  test("稿子的标题、页的标题、版式名里有换行、控制符、让字倒着排的符号：清单、回话和改动历史里都只有一行，符号写成看得见的样子", async () => {
    const { li, zhang } = pair({ layout: "坏\n版\u001b[31m\u202e" });
    zhang.config(raw => void (raw.title = "华东\n\u001b[2J\u202e方\u2028案"));
    zhang.deck(raw => void (raw.layouts = { "坏\n版\u001b[31m\u202e": layer(bar("m-bar")) }));
    onPage(zhang, PRICING, raw => void (raw.zh.title = "门店\n\u2066模\u2069型"));
    const file = parcel(zhang, li),
      title = "《华东\\x0a\\x1b[2J\\u202e方\\u2028案》";
    expect(lines(li, file).slice(0, 2)).toEqual([
      `${title}里的页，小张打包的`,
      "  pricing     第 6 页 门店\\x0a\\u2066模\\u2069型",
    ]);
    expect(li.takes(file, "pricing")).toBe(
      `拿了${title}的第 6 页，放在第 6 页，带上了版式「坏\\x0a版\\x1b[31m\\u202e」`,
    );
    expect(await li.labels()).toEqual([`${title}的第 6 页`]);
  });

  test("很长的标题：清单和回话里只印开头 80 个字", () => {
    const { li, zhang } = pair();
    zhang.config(raw => void (raw.title = "长".repeat(100_000)));
    onPage(zhang, PRICING, raw => void (raw.zh.title = "页".repeat(100_000)));
    const title = `《${"长".repeat(80)}…》`;
    for (const from of [parcel(zhang, li), zhang.dir]) {
      const listed = lines(li, from);
      expect(listed[0]!.startsWith(`${title}里的页`), listed[0]!.slice(0, 120)).toBe(true);
      expect(listed.map(line => line.length < 400)).toEqual(listed.map(() => true));
    }
    const took = li.takes(zhang.dir, "pricing");
    expect([took.startsWith(`拿了${title}的第 6 页`), took.length < 400]).toEqual([true, true]);
  });

  test("在不是稿子的目录里跑，或者写的路径不存在：说清楚，那个目录里什么都不留下", () => {
    const { li, zhang } = pair();
    const file = join(li.dir, parcel(zhang, li)),
      empty = tempDir("forge-other-");
    for (const args of [["take", file], ["take", zhang.dir], ["take", file, "pricing"], ["take"]]) {
      const { code, out, err } = run(empty, args);
      expect(
        [code, out, err.endsWith(" 里没有 deck.forge，这里不是 forge 版的稿子目录\n")],
        args.join(" "),
      ).toEqual([1, "", true]);
      expect(readdirSync(empty), args.join(" ")).toEqual([]);
    }
    for (const gone of [join(empty, "没有"), "../没有/", "./没有"])
      li.refused(
        gone,
        [],
        `找不到 ${gone}。take 后面写同事发回的 .deck 文件，或本机另一份稿子的目录`,
      );
  });
});

describe("另一份稿子的目录", () => {
  function inventory(dir: string, inside = ""): Record<string, string> {
    return Object.fromEntries(
      readdirSync(join(dir, inside))
        .sort()
        .flatMap((name): [string, string][] => {
          const file = join(inside, name),
            at = lstatSync(join(dir, file), { bigint: true }),
            told = `${at.mode} ${at.size} ${at.mtimeNs} ${at.ctimeNs}`;
          return at.isDirectory()
            ? [[`${file}/`, told], ...Object.entries(inventory(dir, file))]
            : [
                [
                  file,
                  `${told} ${createHash("sha1")
                    .update(readFileSync(join(dir, file)))
                    .digest("hex")}`,
                ],
              ];
        }),
    );
  }

  test("看和拿都不在那个目录里写任何东西：有存档的、没有仓库的、块还没有 id 的", () => {
    const kinds: Record<string, (zhang: Desk) => void> = {
      有存档的: zhang => {
        zhang.does("build");
        zhang.does("pack", "--by", "小张");
        put(
          zhang.dir,
          COMMENTS,
          JSON.stringify({ v: 2, deck: "", all: [], choices: {}, pages: {} }),
        );
      },
      没有仓库的: () => {},
      块还没有id的: zhang => {
        onPage(zhang, PRICING, raw => blocks(raw).forEach(one => delete one.id));
        zhang.deck(raw => raw.master.zh.forEach((one: Block) => delete one.id));
        put(zhang.dir, "pages/pricing~2.forge", zhang.text(PRICING));
      },
    };
    for (const [kind, prepare] of Object.entries(kinds)) {
      const { li, zhang } = pair();
      prepare(zhang);
      const before = inventory(zhang.dir);
      expect(lines(li, zhang.dir)[1]).toBe("  pricing     第 6 页 门店模型");
      expect(li.takes(zhang.dir, "pricing")).toBe(TOOK);
      expect(blocks(li.json(PRICING))[0]!.tbox).toBe("门店模型");
      expect(blocks(li.json(PRICING)).every(one => typeof one.id === "string")).toBe(true);
      expect(inventory(zhang.dir), kind).toEqual(before);
      expect(refs(li.dir, RECEIVED), `${kind}：我这边也不留下那一整份`).toEqual([]);
      li.does("build");
    }
  });

  test("目录里没改过就算同一份：拿过的不再拿；改过再拿是新的一份", () => {
    const { li, zhang } = pair();
    li.takes(zhang.dir, "pricing");
    li.refused(
      zhang.dir,
      ["pricing"],
      "pricing 已经拿过了。要重新拿，先在「改动历史」里撤掉那一条",
    );
    zhang.writes(PRICING, "门店模型第二版");
    li.takes(zhang.dir, "pricing");
    expect(li.pages().slice(5)).toEqual(["06-pricing.forge", "07-pricing-2.forge"]);
  });

  test("就是这份稿子自己、不是稿子、读不出来的、用着目录外面的图的：说清楚，什么都不写", () => {
    const { li, zhang } = pair();
    const empty = tempDir("forge-other-"),
      link = join(empty, "链接");
    symlinkSync(li.dir, link);
    const own = "这就是这份稿子自己，没有别的稿子的页可拿。要多一页一样的，在网页上复制那一页";
    for (const where of [li.dir, ".", link]) li.refused(where, [], own);
    mkdirSync(join(empty, "空的"));
    li.refused(
      join(empty, "空的"),
      [],
      `${join(empty, "空的")} 里没有 deck.forge，不是 forge 版的稿子，没有页可拿`,
    );
    onPage(zhang, PRICING, raw => {
      blocks(raw).push({ id: "p", image: "/tmp/外面.png", bbox: [0, 0, 9, 9] });
    });
    li.refused(
      zhang.dir,
      ["pricing"],
      `${zhang.dir} 现在读不了，没拿：第 6 页的图 /tmp/外面.png 在稿子目录外面，带不过去。放进 assets/ 再拿一次`,
    );
    put(zhang.dir, PRICING, "{");
    const { code, err } = li.take(zhang.dir, "pricing");
    expect([code, err.startsWith(`${zhang.dir} 现在读不了，没拿：${PRICING} 写坏了`)]).toEqual([
      1,
      true,
    ]);
  });

  test("目录是从这份稿子打包出去的拷贝：当成发回的改动，不当别的稿子", () => {
    const { li } = pair();
    li.does("pack", "--by", "小李");
    const up = tempDir("forge-other-"),
      copy = new Desk(join(up, "拷贝"), "小王");
    expect(run(up, ["new", copy.dir, "--from", join(li.dir, PARCEL)]).code).toBe(0);
    copy.writes(SUMMARY, "小王的");
    const before = inventory(copy.dir);
    expect(li.list(copy.dir)).toEqual(["summary 第 2 页，同事改了"]);
    expect(li.takes(copy.dir, "summary")).toBe("收了 summary（第 2 页）");
    expect(li.title(SUMMARY)).toBe("小王的");
    expect(inventory(copy.dir)).toEqual(before);
  });
});

describe("拷贝的目录里的批注", () => {
  const mark = (id: string, text: string): Block => ({
    id,
    kind: "page",
    lang: "zh",
    quote: "",
    msgs: [{ by: "小王", ts: "2026-12-20T01:00:00.000Z", text }],
    to: "people",
  });
  const talk = (pages: Record<string, Block[]>) =>
    JSON.stringify({
      v: 2,
      deck: "",
      all: [],
      choices: {},
      pages: Object.fromEntries(Object.entries(pages).map(([page, marks]) => [page, { marks }])),
    });
  const SAID = "那一份里新写了 2 条批注，读目录不带批注。要带过来，让对方打包发回，再收那个文件";
  function copyOf(li: Desk): Desk {
    li.does("pack", "--by", "小李");
    const up = tempDir("forge-other-"),
      copy = new Desk(join(up, "拷贝"), "小王");
    expect(run(up, ["new", copy.dir, "--from", join(li.dir, PARCEL)]).code).toBe(0);
    copy.writes(SUMMARY, "小王的");
    copy.adds("pages/06-extra.forge", "小王加的");
    return copy;
  }
  const speaks = (copy: Desk) =>
    put(
      copy.dir,
      COMMENTS,
      talk({ summary: [mark("w1", "数对吗")], extra: [mark("w2", "要不要")] }),
    );

  test("看几次、拿他改的页和他加的页，批注都不进来，我这边不多出批注文件；每次说一句那一份里新写了几条、怎么带", () => {
    const { li } = pair();
    const copy = copyOf(li);
    speaks(copy);
    for (const _ of [1, 2])
      expect(lines(li, copy.dir)[0]).toMatch(new RegExp(`^同事发回的，[^。]*。${SAID}$`));
    expect(li.takes(copy.dir, "summary", "extra").split("\n")).toEqual([
      "收了 summary（第 2 页）",
      "收了 extra（第 6 页）",
      SAID,
    ]);
    expect(lines(li, copy.dir)[0]).toMatch(new RegExp(`。${SAID}$`));
    expect(existsSync(join(li.dir, COMMENTS))).toBe(false);
  });

  test("他打包发回的文件照样带批注；我删掉以后再读他的目录、再收那个文件，都不回来", () => {
    const { li } = pair();
    const copy = copyOf(li);
    speaks(copy);
    const sent = "小王发回的.deck";
    copy.does("pack", "--back", "--by", "小王", "-o", join(li.dir, sent));
    expect(lines(li, sent)[0]).toMatch(/。带来 1 条批注，在第 2 页$/);
    put(li.dir, COMMENTS, talk({}));
    const emptied = li.text(COMMENTS);
    lines(li, copy.dir);
    lines(li, sent);
    expect(li.text(COMMENTS)).toBe(emptied);
  });

  test("他发回过的批注我这里都有了：读目录不说这一句；他后来再回一句、再写一条，只数新的", () => {
    const { li } = pair();
    const copy = copyOf(li),
      sent = "小王发回的.deck",
      first = mark("w1", "数对吗"),
      noticed = () => lines(li, copy.dir).join("\n");
    put(copy.dir, COMMENTS, talk({ summary: [first] }));
    expect(noticed()).toContain("那一份里新写了 1 条批注，读目录不带批注");
    copy.does("pack", "--back", "--by", "小王", "-o", join(li.dir, sent));
    li.list(sent);
    expect(noticed()).not.toContain("读目录不带批注");
    expect(li.takes(copy.dir, "summary")).toBe("收了 summary（第 2 页）");
    expect(noticed()).not.toContain("读目录不带批注");

    const more = { by: "小王", ts: "2026-12-21T01:00:00.000Z", text: "再看一眼" };
    put(
      copy.dir,
      COMMENTS,
      talk({ summary: [{ ...first, msgs: [...first.msgs, more] }], cover: [mark("w3", "字大点")] }),
    );
    expect(noticed()).toContain(SAID);
    copy.does("pack", "--back", "--by", "小王", "-o", join(li.dir, sent));
    li.list(sent);
    expect(noticed()).not.toContain("读目录不带批注");
  });

  test("没写过批注的拷贝、别的稿子的目录：不说这一句", () => {
    const { li, zhang } = pair();
    const copy = copyOf(li);
    put(zhang.dir, COMMENTS, talk({ pricing: [mark("z1", "别处的")] }));
    for (const from of [copy.dir, zhang.dir])
      expect(lines(li, from).join("\n")).not.toContain("读目录不带批注");
  });
});

describe("拿了以后", () => {
  function heavy(): Pair {
    const { li, zhang } = pair({ layout: "Model" });
    zhang.deck(raw => {
      raw.langs = ["zh"];
      delete raw.master.en;
      raw.styles.强调 = "26pt, bold, #accent2";
      raw.layouts = { Model: { zh: [bar("m-bar")] } };
    });
    put(zhang.dir, LOGO, pic("zhang"));
    onPage(zhang, PRICING, raw => {
      delete raw.en;
      blocks(raw)[0]!.st = "@强调";
      blocks(raw).push({ id: "logo", image: LOGO, bbox: [0, 0, 9, 9] });
    });
    return { li, zhang };
  }

  test("改动历史里是一条；稿子拼得出来，那一页的字在里面；撤掉以后逐字节和拿之前一样，再拿还是那个名字", async () => {
    const { li, zhang } = heavy(),
      before = li.sources(),
      file = parcel(zhang, li);
    li.takes(file, "pricing", "--after", "cover");
    expect(built(li)).toContain("门店模型");
    const after = li.sources();
    expect(li.history().map(change => change.op)).toEqual(["take"]);
    const labels = await li.labels();
    expect(labels).toEqual([`《${OTHER}》的第 6 页`]);
    expect(labelInEnglish("take", labels[0]!)).toBe(`slide 6 of “${OTHER}”`);
    await li.undoes();
    expect(li.sources()).toEqual(before);
    li.takes(file, "pricing", "--after", "cover");
    expect(li.sources()).toEqual(after);
  });

  test("看到的就是拿了以后的：版式、样式、语言、图、块的 id 都照拿了以后的画；看的时候什么都不写", async () => {
    const { li, zhang } = heavy(),
      file = readFileSync(join(li.dir, parcel(zhang, li)));
    await served(li.dir, async ask => {
      const { body: got } = await ask("POST", "/api/receive", file),
        before = li.kept(),
        seen = await ask("GET", `/api/received/page?id=${got.id}&item=page%2Fpricing`);
      expect([seen.status, seen.body.error]).toEqual([200, undefined]);
      expect(li.kept()).toEqual(before);
      const took = await ask("POST", "/api/take", {
        id: got.id,
        items: [{ item: "page/pricing", seen: null }],
        by: "小李",
      });
      expect(took.body.told).toEqual([
        `${TOOK}，带上了版式「Model」、样式「强调」。英文是照中文抄的，还没翻`,
      ]);
      const page = await ask("GET", `/api/page?file=${PRICING}`);
      expect(seen.body.secs).toEqual(page.body.secs);
      expect(seen.body.secs.join("")).toContain('data-id="logo-2"');
    });
  });

  test("网页上写明放在哪一页后面；那一页不在了就不拿", async () => {
    const { li, zhang } = pair(),
      file = readFileSync(join(li.dir, parcel(zhang, li)));
    await served(li.dir, async ask => {
      const { body: got } = await ask("POST", "/api/receive", file),
        items = [{ item: "page/pricing", seen: null }],
        before = li.kept();
      const lost = await ask("POST", "/api/take", { id: got.id, items, after: "没有" });
      expect([lost.status, lost.body.error]).toEqual([
        409,
        "没有 没有 这一页了，不知道放在哪儿。重新看一眼现在的页再拿",
      ]);
      expect(li.kept()).toEqual(before);
      const took = await ask("POST", "/api/take", { id: got.id, items, after: "summary" });
      expect(took.body.told).toEqual([`拿了《${OTHER}》的第 6 页，放在第 3 页`]);
      expect(li.pages()[2]).toBe("03-pricing.forge");
    });
  });

  test("网页上先看再拿：说了放在哪一页后面，就照那个位置画，页码和拿进来以后的一样；那一页不在了说清楚，什么都不写", async () => {
    const { li, zhang } = pair(),
      file = readFileSync(join(li.dir, parcel(zhang, li)));
    await served(li.dir, async ask => {
      const { body: got } = await ask("POST", "/api/receive", file),
        at = `/api/received/page?id=${got.id}&item=page%2Fpricing`,
        before = li.kept(),
        seen = await ask("GET", `${at}&after=cover`),
        last = await ask("GET", at),
        lost = await ask("GET", `${at}&after=${encodeURIComponent("没有")}`);
      expect([seen.status, last.status]).toEqual([200, 200]);
      expect(seen.body.secs).not.toEqual(last.body.secs);
      expect([lost.status, lost.body.error]).toEqual([
        409,
        "没有 没有 这一页了，不知道放在哪儿。重新看一眼现在的页再拿",
      ]);
      expect(li.kept()).toEqual(before);
      const items = [{ item: "page/pricing", seen: null }];
      await ask("POST", "/api/take", { id: got.id, items, after: "cover" });
      const page = await ask("GET", "/api/page?file=pages/02-pricing.forge");
      expect(seen.body.secs).toEqual(page.body.secs);
    });
  });

  test("不算等着收的：没有几项没定，不列在收到的几份里；批注不进来，拿了那一页也不进来", async () => {
    const { li, zhang } = pair(),
      said = [{ id: "m1", kind: "page", lang: "zh", quote: "", msgs: [] as Block[] }];
    said[0]!.msgs.push({ by: "小张", ts: "2026-12-28T07:00:00.000Z", text: "这页要不要" });
    put(
      zhang.dir,
      COMMENTS,
      JSON.stringify({ v: 2, deck: "", all: [], choices: {}, pages: { pricing: { marks: said } } }),
    );
    const file = readFileSync(join(li.dir, parcel(zhang, li)));
    await served(li.dir, async ask => {
      const { body } = await ask("POST", "/api/receive", file);
      expect([body.whole, body.comments]).toEqual([true, { added: 0, pages: [], dropped: 0 }]);
      expect((await ask("GET", "/api/archives")).body.received).toEqual([]);
      const took = await ask("POST", "/api/take", {
        id: body.id,
        items: [{ item: "page/pricing", seen: null }],
      });
      expect(took.body.comments).toEqual({});
    });
    expect(existsSync(join(li.dir, COMMENTS))).toBe(false);
    expect(li.does("take").out.trim()).toBe("没有等着收的");
  });
});
