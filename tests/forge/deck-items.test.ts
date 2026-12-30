import { afterAll, describe, expect, test } from "bun:test";
import { readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { labelInEnglish } from "../../src/forge/recorded.ts";
import { cleanUp, spawn } from "../harness.ts";
import {
  answered,
  copied,
  COVER,
  Desk,
  handedOut,
  LOGO,
  NEXT,
  pic,
  SALES,
  served,
  STORES,
  SUMMARY,
  team,
} from "./desks.ts";
import { picture, put } from "./parcels.ts";
import { type Block, named, rewrite } from "./service.ts";

afterAll(cleanUp);

const NOTHING = "没有要收的，页和设置都和这份稿子里的一样，或者对方没动过";
const BROKEN = "收了以后稿子拼不出来，没收：";

const bar = (id: string, more: Block = {}): Block => ({
  id,
  rect: "",
  bbox: [0, 0, 960, 8],
  fill: "#accent1",
  ...more,
});
const layer = (...blocks: Block[]): Block => ({ zh: blocks, en: blocks });
const uses = (desk: Desk, page: string, layout: string) =>
  rewrite(desk.dir, page, raw => void (raw.layout = layout));
const styled = (desk: Desk, page: string, st: string) =>
  rewrite(desk.dir, page, raw => void (named(raw.zh.blocks, "title").st = st));
const names = (desk: Desk) => desk.pages().map(file => file.replace(/^\d+-|\.forge$/g, ""));
const pagesOf = (desk: Desk) =>
  Object.fromEntries(Object.entries(desk.sources()).filter(([path]) => path.startsWith("pages/")));
const sections = (desk: Desk) =>
  desk.pages().map(file => (desk.json(join("pages", file)).section as string | undefined) ?? null);
const moves = (desk: Desk, ...order: string[]) => {
  const files = new Map(
    names(desk).map((name, k) => [name, desk.text(`pages/${desk.pages()[k]!}`)]),
  );
  desk.drops(...desk.pages().map(file => join("pages", file)));
  order.forEach((name, k) => put(desk.dir, `pages/0${k + 1}-${name}.forge`, files.get(name)!));
};
const marks = (desk: Desk, page: string, section: string | null) =>
  rewrite(desk.dir, page, raw => {
    if (section === null) delete raw.section;
    else raw.section = section;
  });
const last = (desk: Desk) => desk.history().at(-1)!.take as Block;

async function undone(desk: Desk, to: Record<string, string>): Promise<void> {
  await desk.undoes();
  expect(desk.sources()).toEqual(to);
}

describe("一页要用的版式和样式我没有：跟着这一页进来", () => {
  function brings({ wang }: { wang: Desk }): void {
    wang.deck(raw => {
      raw.layouts = { 图文页: layer(bar("pic-bar", { st: "@提示" })) };
      raw.styles.强调 = "26pt, bold, #accent2";
      raw.styles.提示 = "10pt, #tx2";
      raw.styles.没人用 = "10pt, #tx2";
    });
    uses(wang, SUMMARY, "图文页");
    styled(wang, SUMMARY, "@强调");
  }

  test("收这一页，版式和两个样式一起进来；没有自己的行，下次发回也不再问；撤得干净", async () => {
    const { li, wang } = team();
    brings({ wang });
    const first = wang.back(li),
      mine = li.sources();
    expect(li.list(first)).toEqual(["summary 第 2 页，小王改了", "样式/没人用 小王加了"]);
    expect(li.takes(first, "summary")).toBe("收了 summary（第 2 页）");
    const deck = li.json("deck.forge");
    expect(deck.layouts).toEqual({ 图文页: layer(bar("pic-bar", { st: "@提示" })) });
    expect([deck.styles.强调, deck.styles.提示, deck.styles.没人用]).toEqual([
      "26pt, bold, #accent2",
      "10pt, #tx2",
      undefined,
    ]);
    expect(last(li).with.map((one: Block) => one.item)).toEqual([
      "layout/图文页",
      "style/强调",
      "style/提示",
    ]);
    li.does("build");
    expect(li.list(first)).toEqual(["样式/没人用 小王加了", "summary ✓ 第 2 页，收了"]);

    wang.writes(SALES, "小王改的销售额");
    const second = wang.back(li);
    expect(li.list(second)).toEqual([
      "sales 第 4 页，小王改了",
      "样式/没人用 小王加了",
      "summary ✓ 第 2 页，收了",
    ]);
    await undone(li, mine);
    expect(li.list(second)).toEqual([
      "summary 第 2 页，小王改了",
      "sales 第 4 页，小王改了",
      "样式/没人用 小王加了",
    ]);
  });

  test("他加的版式和样式，他自己哪儿都没用：各有一行，能收、能撤；只有这样的版式才用的样式跟着版式来", async () => {
    const { li, wang } = team();
    wang.deck(raw => {
      raw.layouts = { 新版式: layer(bar("new-bar", { st: "@提示" })) };
      raw.styles.提示 = "10pt, #tx2";
      raw.styles.备用 = "9pt, #tx2";
    });
    const parcel = wang.back(li),
      mine = li.sources();
    expect(li.list(parcel)).toEqual(["版式/新版式 小王加了", "样式/备用 小王加了"]);
    expect(li.takes(parcel, "版式/新版式")).toBe("收了 版式/新版式");
    const { layouts, styles } = li.json("deck.forge");
    expect([layouts, styles.提示, styles.备用]).toEqual([
      { 新版式: layer(bar("new-bar", { st: "@提示" })) },
      "10pt, #tx2",
      undefined,
    ]);
    li.does("build");
    expect(li.list(parcel)).toEqual(["样式/备用 小王加了", "版式/新版式 ✓ 收了"]);
    await undone(li, mine);
  });

  test("他给拷贝套了模板，我先收设置再收用那个版式的页：版式还认得模板里的那一个，原件也在", () => {
    const { li, wang } = team(),
      kept = { id: "k", keep: 2, bbox: [0, 0, 9, 9] },
      model = { from: { name: "Blank", nth: 2 }, ...layer(bar("m-bar"), kept) };
    wang.deck(raw => {
      raw.imported = "wang";
      raw.layouts = { Model: model };
    });
    uses(wang, SUMMARY, "Model");
    const parcel = wang.back(li),
      other = new Desk(copied(li.dir), "小李");
    expect(li.takes(parcel, "设置", "summary")).toBe("收了 设置\n收了 summary（第 2 页）");
    expect(li.json("deck.forge").layouts).toEqual({ Model: model });
    expect(other.takes(parcel, "summary")).toBe(
      "收了 summary（第 2 页）\nsummary：版式里有 1 样是那份模板的原件，带不过来",
    );
    expect(other.json("deck.forge").layouts).toEqual({ Model: layer(bar("m-bar")) });
  });

  test("我后来加了一种语言，他改的页没有：照中文抄一份，说是哪一页", () => {
    const { li, wang } = team();
    wang.writes(SUMMARY, "小王的");
    li.deck(raw => {
      raw.langs.push("ja");
      raw.master.ja = [];
    });
    for (const page of li.pages())
      rewrite(li.dir, join("pages", page), raw => void (raw.ja = { blocks: [] }));
    expect(li.takes(wang.back(li), "summary", "--theirs")).toBe(
      "收了 summary（第 2 页）\nsummary：ja 是照中文抄的，还没翻",
    );
    const page = li.json(SUMMARY);
    expect(page.ja).toEqual(page.zh);
  });

  test("块的 id 和我的母版重了：我那一页本来就这样的，收他改的不改名；他加的页改", () => {
    const { li, wang } = handedOut(dir =>
      rewrite(dir, SUMMARY, raw => void raw.zh.blocks.push(bar("logo"))),
    );
    wang.writes(SUMMARY, "小王的");
    wang.adds("pages/06-appendix.forge", "附录");
    rewrite(wang.dir, "pages/06-appendix.forge", raw => void raw.zh.blocks.push(bar("logo")));
    li.takes(wang.back(li), "summary", "appendix");
    const ids = (page: string) => li.json(page).zh.blocks.map((one: Block) => one.id);
    expect([ids(SUMMARY).includes("logo"), ids("pages/06-appendix.forge")]).toEqual([
      true,
      ["title", "logo-2"],
    ]);
  });

  test("下次他改了跟着来的版式：和我收下的那一份比，只有他改了；我也改了就要选", () => {
    const { li, wang } = team();
    brings({ wang });
    li.takes(wang.back(li), "all");
    wang.deck(raw => void (raw.layouts.图文页.zh[0].fill = "#accent3"));
    const second = wang.back(li);
    expect(li.list(second)).toEqual([
      "版式/图文页 小王改了",
      "样式/没人用 小王加了",
      "summary ✓ 第 2 页，收了",
    ]);
    li.takes(second, "版式/图文页");
    expect(li.json("deck.forge").layouts.图文页.zh[0].fill).toBe("#accent3");
    li.deck(raw => void (raw.layouts.图文页.zh[0].fill = "#accent4"));
    wang.deck(raw => void (raw.layouts.图文页.zh[0].fill = "#accent5"));
    expect(li.list(wang.back(li))[0]).toBe("版式/图文页 两边都改了");
  });

  test("我的稿子套了另一份模板：跟来的版式记成不是模板里的，以后再收它也还是", () => {
    const { li, wang } = handedOut(dir => {
      rewrite(dir, "deck.forge", raw => {
        raw.imported = "abc";
        raw.layouts = { 内页: layer(bar("in-bar")) };
      });
    });
    li.deck(raw => void (raw.imported = "另一份"));
    wang.deck(raw => void (raw.layouts.图文页 = layer(bar("pic-bar"))));
    uses(wang, SUMMARY, "图文页");
    li.takes(wang.back(li), "summary");
    const layouts = () => li.json("deck.forge").layouts;
    expect(layouts().图文页.from).toBeNull();
    expect("from" in layouts().内页).toBe(false);
    wang.deck(raw => void (raw.layouts.图文页.zh[0].fill = "#accent3"));
    const second = wang.back(li);
    li.takes(second, "版式/图文页");
    expect([layouts().图文页.from, layouts().图文页.zh[0].fill]).toEqual([null, "#accent3"]);
    expect(li.list(second)).toContain("版式/图文页 ✓ 收了");
  });

  test("跟来的版式用了图：图也进来，和我的重名就另存，版式里的路径跟着改", async () => {
    const { li, wang } = team();
    wang.deck(
      raw =>
        void (raw.layouts = {
          图文页: { ...layer(bar("pic-bar")), bg_image: "assets/bg.svg" },
        }),
    );
    put(wang.dir, "assets/bg.svg", pic("his"));
    uses(wang, SUMMARY, "图文页");
    put(li.dir, "assets/bg.svg", pic("mine"));
    picture(li.dir, SALES, "assets/bg.svg");
    const first = wang.back(li),
      mine = li.sources();
    li.takes(first, "summary");
    expect([li.text("assets/bg.svg"), li.text("assets/bg-2.svg")]).toEqual([
      pic("mine"),
      pic("his"),
    ]);
    expect(li.json("deck.forge").layouts.图文页.bg_image).toBe("assets/bg-2.svg");
    put(wang.dir, "assets/bg.svg", pic("his-2"));
    const second = wang.back(li);
    expect(li.list(second)[0]).toBe("版式/图文页 小王改了");
    li.takes(second, "版式/图文页");
    expect(li.text("assets/bg-2.svg")).toBe(pic("his-2"));
    expect(readdirSync(join(li.dir, "assets")).sort()).toEqual(["bg-2.svg", "bg.svg", "logo.svg"]);
    await li.undoes();
    await undone(li, mine);
  });

  test("他给版式改了名字：页带着新名字的版式进来，块的 id 让开我旧的那个；旧的没有页用了再收掉", () => {
    const { li, wang } = handedOut(dir => {
      rewrite(dir, "deck.forge", raw => void (raw.layouts = { 内页: layer(bar("in-bar")) }));
      for (const page of [SUMMARY, SALES]) rewrite(dir, page, raw => void (raw.layout = "内页"));
    });
    const renames = (fill: string) => (raw: Block) =>
      void (raw.layouts = { 新内页: layer(bar("in-bar", { fill }), bar("in-bar-2")) });
    wang.deck(renames("#accent1"));
    for (const page of [SUMMARY, SALES]) uses(wang, page, "新内页");
    const first = wang.back(li);
    expect(li.list(first)).toEqual([
      "summary 第 2 页，小王改了",
      "sales 第 4 页，小王改了",
      "版式/内页 小王删了",
    ]);
    li.takes(first, "summary");
    const ids = () => li.json("deck.forge").layouts.新内页.zh.map((one: Block) => one.id);
    expect(ids()).toEqual(["in-bar-3", "in-bar-2"]);
    expect(li.list(first)).toEqual([
      "sales 第 4 页，小王改了",
      "版式/内页 小王删了",
      "summary ✓ 第 2 页，收了",
    ]);
    wang.deck(renames("#accent3"));
    const second = wang.back(li);
    li.takes(second, "版式/新内页");
    expect([ids(), li.json("deck.forge").layouts.新内页.zh[0].fill]).toEqual([
      ["in-bar-3", "in-bar-2"],
      "#accent3",
    ]);
    li.takes(second, "sales", "版式/内页");
    expect(Object.keys(li.json("deck.forge").layouts)).toEqual(["新内页"]);
    li.does("build");
  });

  test("我有这个版式和样式，小王也改了：用我的，说一句在清单里另外收；一起收了就不说", () => {
    const { li, wang } = handedOut(dir => {
      rewrite(dir, "deck.forge", raw => void (raw.layouts = { 标题页: layer(bar("t-bar")) }));
      rewrite(dir, SUMMARY, raw => void (raw.layout = "标题页"));
    });
    wang.deck(raw => {
      raw.layouts.标题页.zh[0].fill = "#accent3";
      raw.styles.title = "25pt, bold, #tx1";
    });
    wang.writes(SUMMARY, "小王的");
    const parcel = wang.back(li);
    expect(li.list(parcel)).toEqual([
      "summary 第 2 页，小王改了",
      "版式/标题页 小王改了",
      "样式/title 小王改了",
    ]);
    const before = li.text("deck.forge");
    expect(li.takes(parcel, "summary").split("\n")).toEqual([
      "收了 summary（第 2 页）",
      "「标题页」这个版式小王也改了，在清单里另外收",
      "「title」这个样式小王也改了，在清单里另外收",
    ]);
    expect(li.text("deck.forge")).toBe(before);
    wang.writes(SUMMARY, "小王又改的");
    expect(li.takes(wang.back(li), "summary", "版式/标题页", "样式/title").split("\n")).toEqual([
      "收了 summary（第 2 页）",
      "收了 版式/标题页",
      "收了 样式/title",
    ]);
  });
});

describe("我有的版式，他那一份用上了我没有的样式", () => {
  test("收他的页不带这个样式，我的 deck.forge 一个字节都不动；收那个版式的时候样式才跟着来", () => {
    const { li, wang } = handedOut(dir => {
      rewrite(dir, "deck.forge", raw => void (raw.layouts = { 标题页: layer(bar("t-bar")) }));
      rewrite(dir, SUMMARY, raw => void (raw.layout = "标题页"));
    });
    wang.deck(raw => {
      raw.styles.提示 = "10pt, #tx2";
      raw.layouts.标题页.zh[0].st = "@提示";
    });
    wang.writes(SUMMARY, "小王的");
    const parcel = wang.back(li),
      before = li.text("deck.forge");
    expect(li.takes(parcel, "summary").split("\n")).toEqual([
      "收了 summary（第 2 页）",
      "「标题页」这个版式小王也改了，在清单里另外收",
    ]);
    expect(li.text("deck.forge")).toBe(before);
    expect(li.takes(parcel, "版式/标题页")).toBe("收了 版式/标题页");
    expect(li.json("deck.forge").styles.提示).toBe("10pt, #tx2");
  });
});

describe("整份稿子共用的，一样一样收", () => {
  test("主题、母版、参考线、版式、样式、设置：各收各的，别的不动，页一个字节都没变，撤得干净", async () => {
    const { li, wang } = handedOut(dir => {
      rewrite(
        dir,
        "deck.forge",
        raw => void (raw.layouts = { 内页: layer(bar("in-bar")), 旧页: layer(bar("old-bar")) }),
      );
    });
    wang.deck(raw => {
      raw.theme.colors.accent1 = "#112233";
      raw.master.zh[1].tbox = "小王的页脚";
      raw.guides = [{ orient: "v", pos: 60 }];
      raw.layouts.内页.zh[0].fill = "#accent2";
      delete raw.layouts.旧页;
      raw.styles.title = "25pt, bold, #tx1";
      raw.transition = "push";
    });
    wang.config(raw => void (raw.title.zh = "小王改的稿名"));
    const parcel = wang.back(li),
      start = li.sources(),
      deck = li.json("deck.forge"),
      his = wang.json("deck.forge");
    const items = [
      ["主题", "主题", (raw: Block) => [raw.theme, raw.st]],
      ["母版", "母版", (raw: Block) => raw.master],
      ["参考线", "参考线", (raw: Block) => raw.guides],
      ["版式/内页", "版式「内页」", (raw: Block) => raw.layouts.内页],
      ["样式/title", "样式「title」", (raw: Block) => raw.styles.title],
      ["设置", "设置", (raw: Block) => raw.transition],
      ["版式/旧页", "版式「旧页」", (raw: Block) => raw.layouts.旧页],
    ] as const;
    expect(li.list(parcel)).toEqual(
      items.map(([item]) => `${item} ${item === "版式/旧页" ? "小王删了" : "小王改了"}`),
    );
    for (const [item, label, part] of items) {
      expect(li.takes(parcel, item)).toBe(`收了 ${item}`);
      const now = li.json("deck.forge");
      expect(part(now), item).toEqual(part(his));
      for (const [other, , mine] of items)
        if (other !== item) expect(mine(now), `${item} / ${other}`).toEqual(mine(deck));
      expect(li.json("deck.json").title.zh).toBe(
        item === "设置" ? "小王改的稿名" : "云杉咖啡 2027 年开店计划",
      );
      expect(pagesOf(li), item).toEqual(
        Object.fromEntries(Object.entries(start).filter(([path]) => path.startsWith("pages/"))),
      );
      expect(li.list(parcel).at(-1), item).toBe(`${item} ✓ 收了`);
      expect(await li.labels(), item).toEqual([`小王的${label}`]);
      li.does("build");
      await undone(li, start);
    }
    li.takes(parcel, ...items.map(([item]) => item));
    expect([li.json("deck.forge"), li.json("deck.json")]).toEqual([his, wang.json("deck.json")]);
    const all = li.sources();
    for (const _ of items) await li.undoes();
    expect(li.sources()).toEqual(start);
    await served(li.dir, async ask => {
      for (const _ of items) expect((await ask("POST", "/api/redo")).status).toBe(200);
    });
    expect(li.sources()).toEqual(all);
  }, 120_000);

  test("有一页就叫「主题」，还有一页叫 all：清单里写成 页/主题、页/all，光写 主题 是整份稿子的主题；哪一页都能写成 页/页名", () => {
    const [TOPIC, EVERY] = ["pages/06-主题.forge", "pages/07-all.forge"] as const,
      { li, wang } = handedOut(dir => {
        const desk = new Desk(dir, "小李");
        desk.adds(TOPIC, "讲主题的那一页");
        desk.adds(EVERY, "全部");
      });
    const summary = li.title(SUMMARY);
    wang.deck(raw => void (raw.theme.colors.accent1 = "#112233"));
    wang.writes(SUMMARY, "小王的三件事");
    wang.writes(TOPIC, "小王改的主题页");
    wang.writes(EVERY, "小王改的全部");
    const parcel = wang.back(li),
      now = () => [
        li.json("deck.forge").theme.colors.accent1,
        li.title(SUMMARY),
        li.title(TOPIC),
        li.title(EVERY),
      ];
    expect(li.list(parcel)).toEqual([
      "summary 第 2 页，小王改了",
      "页/主题 第 6 页，小王改了",
      "页/all 第 7 页，小王改了",
      "主题 小王改了",
    ]);
    expect(li.does("take", parcel).out).toContain(
      `收哪几样：take ${parcel} summary 页/主题 页/all --by 名字\n`,
    );
    expect(li.takes(parcel, "主题")).toBe("收了 主题");
    expect(now()).toEqual(["#112233", summary, "讲主题的那一页", "全部"]);
    expect(li.takes(parcel, "页/all")).toBe("收了 all（第 7 页）");
    expect(now()).toEqual(["#112233", summary, "讲主题的那一页", "小王改的全部"]);
    expect(li.takes(parcel, "页/主题")).toBe("收了 主题（第 6 页）");
    expect(li.takes(parcel, "页/summary")).toBe("收了 summary（第 2 页）");
    expect(now()).toEqual(["#112233", "小王的三件事", "小王改的主题页", "小王改的全部"]);
    li.refused(
      parcel,
      ["页/主题"],
      "页/主题 已经定过了（收了）。要改主意，先在「改动历史」里撤掉那一条",
    );
    li.refused(
      parcel,
      ["没有的"],
      "小王发回的里没有 没有的 这一样要收的。能写的有：summary、页/主题、页/all、主题",
    );
  });

  test("主题两边都改了：不选就不收，什么都没写；选他的、留我的各自成立", async () => {
    const { li, wang } = team();
    wang.deck(raw => void (raw.theme.colors.accent1 = "#112233"));
    li.deck(raw => void (raw.theme.colors.accent2 = "#445566"));
    wang.writes(SUMMARY, "小王的");
    const parcel = wang.back(li),
      colors = () => {
        const { accent1, accent2 } = li.json("deck.forge").theme.colors;
        return [accent1, accent2];
      };
    expect(li.list(parcel)).toEqual(["summary 第 2 页，小王改了", "主题 两边都改了"]);
    const sentence = "主题两边都改了，没收。用小王的加 --theirs，留我的加 --mine";
    li.refused(parcel, ["主题"], sentence);
    li.refused(parcel, ["summary", "主题"], sentence);
    expect(li.takes(parcel, "主题", "--mine")).toBe("没收 主题");
    expect(colors()).toEqual(["#2F6B4F", "#445566"]);
    expect(await li.labels()).toEqual(["主题留了我的"]);
    await li.undoes();
    expect(li.takes(parcel, "主题", "--theirs")).toBe("收了 主题");
    expect(colors()).toEqual(["#112233", "#C9A227"]);
    li.refused(
      parcel,
      ["主题", "--theirs"],
      "主题 已经定过了（收了）。要改主意，先在「改动历史」里撤掉那一条",
    );
  });

  test("他换了母版里的图，我的页也在用：存成 -2，页还是我那张；第二次发回就地换", async () => {
    const { li, wang } = team();
    put(wang.dir, LOGO, pic("wang-1"));
    rmSync(join(wang.dir, COVER));
    const logo = li.text(LOGO),
      start = li.sources(),
      first = wang.back(li);
    expect(li.list(first)).toEqual(["cover 第 1 页，小王删了", "母版 小王改了"]);
    li.takes(first, "母版");
    expect([li.text(LOGO), li.text("assets/logo-2.svg")]).toEqual([logo, pic("wang-1")]);
    const images = () =>
      ["zh", "en"].map(lang => named(li.json("deck.forge").master[lang], "logo").image);
    expect(images()).toEqual(["assets/logo-2.svg", "assets/logo-2.svg"]);
    put(wang.dir, LOGO, pic("wang-2"));
    li.takes(wang.back(li), "母版");
    expect([li.text(LOGO), li.text("assets/logo-2.svg")]).toEqual([logo, pic("wang-2")]);
    expect(images()).toEqual(["assets/logo-2.svg", "assets/logo-2.svg"]);
    await li.undoes();
    await undone(li, start);
  });

  test("设置里的图标和模板跟着进来，和我的重名就另存，deck.json 里的路径跟着改", async () => {
    const { li, wang } = team();
    put(wang.dir, "assets/icon.svg", pic("his"));
    put(wang.dir, "assets/base.pptx", "his template");
    wang.deck(raw => void (raw.imported = "abc"));
    wang.config(raw => {
      raw.favicon = "assets/icon.svg";
      raw.pptx = { template: "assets/base.pptx" };
    });
    put(li.dir, "assets/icon.svg", pic("mine"));
    picture(li.dir, SALES, "assets/icon.svg");
    const parcel = wang.back(li),
      start = li.sources();
    li.takes(parcel, "设置");
    const { favicon, pptx } = li.json("deck.json");
    expect([favicon, pptx]).toEqual(["assets/icon-2.svg", { template: "assets/base.pptx" }]);
    expect([li.text("assets/icon.svg"), li.text("assets/icon-2.svg")]).toEqual([
      pic("mine"),
      pic("his"),
    ]);
    expect(li.text("assets/base.pptx")).toBe("his template");
    expect(li.list(parcel)).toEqual(["设置 ✓ 收了"]);
    await undone(li, start);
  });

  test("收了设置稿子就拼不出来：不收，说原因，什么都没写；和一页一起收，页在，设置没动", () => {
    const { li, wang } = handedOut(dir => {
      rewrite(dir, "deck.forge", raw => {
        raw.langs = ["zh"];
        for (const side of [raw.master]) delete side.en;
      });
      rewrite(dir, "deck.json", raw => void (raw.title = "开店计划"));
      for (const page of [COVER, SUMMARY, STORES, SALES, NEXT])
        rewrite(dir, page, raw => void delete raw.en);
    });
    wang.deck(raw => {
      raw.langs = ["zh", "en"];
      raw.master.en = [];
    });
    for (const page of [COVER, SUMMARY, STORES, SALES, NEXT])
      rewrite(wang.dir, page, raw => void (raw.en = { title: "Page", blocks: [] }));
    const parcel = wang.back(li);
    li.takes(parcel, "母版");
    const why = `${BROKEN}pages/01-cover.forge 缺 en：每种语言都要有 {"blocks": […]}，不想放的页写 "hidden": true`;
    li.refused(parcel, ["设置"], why);
    const deck = li.text("deck.forge"),
      both = li.take(parcel, "cover", "设置");
    expect([both.code, both.out, both.err]).toEqual([
      1,
      "收了 cover（第 1 页）\n",
      `收了 1 项。设置收不了：${why.replace("01-cover", "02-summary")}\n`,
    ]);
    expect(li.text("deck.forge")).toBe(deck);
    li.takes(parcel, "summary", "stores", "sales", "next", "设置");
    li.does("build");
  });

  test("他删了一个版式，我有一页还在用：不收，说是哪一页", () => {
    const { li, wang } = handedOut(dir => {
      rewrite(dir, "deck.forge", raw => void (raw.layouts = { 内页: layer(bar("in-bar")) }));
    });
    wang.deck(raw => void delete raw.layouts);
    uses(li, SALES, "内页");
    const parcel = wang.back(li);
    li.list(parcel);
    li.refused(
      parcel,
      ["版式/内页"],
      `${BROKEN}pages/04-sales.forge 的 layout 写了「内页」，deck.forge 的 layouts 里没有。有的是：（空）`,
    );
  });

  test("他的母版用了我没有的样式：样式跟着母版进来", async () => {
    const { li, wang } = team();
    wang.deck(raw => {
      raw.styles.页脚 = "8pt, #tx2";
      raw.master.zh[1].st = "@页脚";
    });
    const parcel = wang.back(li),
      start = li.sources();
    expect(li.list(parcel)).toEqual(["母版 小王改了"]);
    li.takes(parcel, "母版");
    expect(li.json("deck.forge").styles.页脚).toBe("8pt, #tx2");
    expect(last(li).with.map((one: Block) => one.item)).toEqual(["style/页脚"]);
    expect(li.list(parcel)).toEqual(["母版 ✓ 收了"]);
    await undone(li, start);
  });

  test("版式的名字里有换行和终端控制符：清单、回话和改动历史里都不多出一行，照着打得出来", async () => {
    const odd = "内页\n  sales  第 4 页，\u001b[31m小王改了",
      { li, wang } = handedOut(dir => {
        rewrite(dir, "deck.forge", raw => void (raw.layouts = { [odd]: layer(bar("in-bar")) }));
      });
    wang.deck(raw => void (raw.layouts[odd].zh[0].fill = "#accent2"));
    const parcel = wang.back(li),
      shown = "内页\\x0a  sales  第 4 页，\\x1b[31m小王改了";
    expect(li.does("take", parcel).out).toContain(`\n  '版式/${shown}' 小王改了\n`);
    expect(li.takes(parcel, `版式/${shown}`)).toBe(`收了 版式/${shown}`);
    expect(await li.labels()).toEqual([`小王的版式「${shown}」`]);
    expect(li.json("deck.forge").layouts[odd].zh[0].fill).toBe("#accent2");
  });

  test("两个样式的名字只差大小写：是两样，定了一个不算定了另一个", () => {
    const { li, wang } = handedOut(dir => {
      rewrite(dir, "deck.forge", raw => {
        raw.styles.Big = "30pt";
        raw.styles.big = "20pt";
      });
    });
    wang.deck(raw => {
      raw.styles.Big = "31pt";
      raw.styles.big = "21pt";
    });
    const parcel = wang.back(li);
    li.takes(parcel, "样式/Big");
    expect(li.list(parcel)).toEqual(["样式/big 小王改了", "样式/Big ✓ 收了"]);
    expect([li.json("deck.forge").styles.Big, li.json("deck.forge").styles.big]).toEqual([
      "31pt",
      "20pt",
    ]);
  });
});

const parted = () =>
  handedOut(dir => {
    rewrite(dir, COVER, raw => void (raw.section = "开场"));
    rewrite(dir, SUMMARY, raw => void (raw.section = "现状"));
    rewrite(dir, SALES, raw => void (raw.section = "计划"));
  });

describe("页的顺序和分节", () => {
  test("他只调了顺序：列出来的是这一行，不说没有要收的；顺序和名字都能写；撤得干净", async () => {
    const { li, wang } = team();
    moves(wang, "cover", "stores", "summary", "sales", "next");
    const parcel = wang.back(li),
      start = li.sources(),
      said = li.does("take", parcel).out;
    expect(said).not.toContain(NOTHING);
    expect(li.list(parcel)).toEqual(["页的顺序 小王改了"]);
    expect(said.split("\n")).toContain(`收哪几样：take ${parcel} 页的顺序 --by 名字`);
    expect(li.takes(parcel, "页的顺序")).toBe("收了 页的顺序");
    expect(names(li)).toEqual(["cover", "stores", "summary", "sales", "next"]);
    expect(await li.labels()).toEqual(["小王的页的顺序"]);
    expect(labelInEnglish("take", "小王的页的顺序")).toBe("the slide order from 小王");
    expect(li.list(parcel)).toEqual(["页的顺序 ✓ 收了"]);
    await undone(li, start);
    expect(li.takes(parcel, "顺序", "--mine")).toBe("没收 页的顺序");
    expect(await li.labels()).toEqual(["页的顺序留了我的"]);
    expect(li.sources()).toEqual(start);
    li.refused(
      parcel,
      ["顺序"],
      "页的顺序 已经定过了（没收）。要改主意，先在「改动历史」里撤掉那一条",
    );
  });

  test("他调了顺序，我加了一页：我的页跟着它前面那一页走", async () => {
    const { li, wang } = team();
    li.adds("pages/02-z-mine.forge", "我加的");
    moves(wang, "cover", "sales", "next", "summary", "stores");
    const parcel = wang.back(li),
      start = li.sources();
    expect(li.list(parcel)).toEqual(["页的顺序 小王改了"]);
    li.takes(parcel, "顺序");
    expect(names(li)).toEqual(["cover", "sales", "next", "summary", "z-mine", "stores"]);
    await undone(li, start);
  });

  test("两边都调了顺序：要选；留我的以后他没再动就不问，他又调了再问", () => {
    const { li, wang } = team();
    moves(wang, "cover", "stores", "summary", "sales", "next");
    moves(li, "cover", "summary", "sales", "stores", "next");
    const parcel = wang.back(li);
    li.list(parcel);
    li.refused(parcel, ["顺序"], "页的顺序两边都改了，没收。用小王的加 --theirs，留我的加 --mine");
    li.takes(parcel, "顺序", "--mine");
    wang.writes(NEXT, "小王的");
    expect(li.list(wang.back(li))).toEqual(["next 第 5 页，小王改了", "页的顺序 ✓ 没收"]);
    moves(wang, "stores", "cover", "summary", "sales", "next");
    expect(li.list(wang.back(li))).toEqual(["next 第 5 页，小王改了", "页的顺序 两边都改了"]);
  });

  test("最后新开的一节跟着它的两页来，没有分节那一行；他再改这一节的名字才有", () => {
    const { li, wang } = parted();
    wang.adds("pages/06-x.forge", "附录一", { section: "附录" });
    wang.adds("pages/07-y.forge", "附录二");
    const first = wang.back(li);
    expect(li.list(first)).toEqual(["x 小王加的「附录一」", "y 小王加的「附录二」"]);
    li.takes(first, "all");
    expect(li.list(first)).toEqual(["x ✓ 第 6 页，收了", "y ✓ 第 7 页，收了"]);
    expect(sections(li)).toEqual(["开场", "现状", null, "计划", null, "附录", null]);
    marks(wang, "pages/06-x.forge", "备查");
    const second = wang.back(li);
    expect(li.list(second)[0]).toBe("分节 小王改了");
    expect(li.takes(second, "分节")).toBe("收了 分节");
    expect(sections(li)).toEqual(["开场", "现状", null, "计划", null, "备查", null]);
  });

  test("新的一节开在我一节的中间：页先并进我的节，分节那一行出来，收了节名才来；方案的节名一起改", async () => {
    const { li, wang } = parted();
    li.does("variant", "add", "stores");
    wang.adds("pages/02-z-x.forge", "插进来的", { section: "插曲" });
    marks(wang, STORES, "现状");
    const parcel = wang.back(li);
    li.takes(parcel, "all");
    expect(names(li)).toEqual(["cover", "summary", "z-x", "stores", "sales", "next", "stores~2"]);
    expect(sections(li).slice(0, 6)).toEqual(["开场", "现状", null, null, "计划", null]);
    expect(li.list(parcel)).toEqual(["分节 小王改了", "z-x ✓ 第 3 页，收了"]);
    const before = li.sources();
    li.takes(parcel, "分节");
    expect(sections(li)).toEqual(["开场", "现状", "插曲", "现状", "计划", null, "现状"]);
    expect(await li.labels()).toContain("小王的分节");
    li.does("build");
    await undone(li, before);
  });

  test("他删了一节开头那页，别的没动：收了删掉的页，节从下一页开始，没有分节那一行", () => {
    const { li, wang } = parted();
    wang.drops(SUMMARY);
    marks(wang, STORES, "现状");
    const parcel = wang.back(li);
    expect(li.list(parcel)).toEqual(["summary 第 2 页，小王删了"]);
    li.takes(parcel, "summary");
    expect(li.list(parcel)).toEqual(["summary ✓ 第 2 页，收了"]);
    expect(sections(li)).toEqual(["开场", "现状", "计划", null]);
  });

  test("我有连着两节同一个名字：收他的顺序时两节还是两节；挪到节中间的那一页不再开一节", () => {
    const { li, wang } = handedOut(dir => {
      for (const page of [COVER, STORES, SALES])
        rewrite(dir, page, raw => void (raw.section = page === SALES ? "计划" : "现状"));
    });
    moves(wang, "summary", "cover", "stores", "sales", "next");
    marks(wang, "pages/01-summary.forge", "现状");
    marks(wang, "pages/02-cover.forge", null);
    const parcel = wang.back(li);
    expect(li.list(parcel)).toEqual(["页的顺序 小王改了"]);
    li.takes(parcel, "顺序");
    expect(names(li)).toEqual(["summary", "cover", "stores", "sales", "next"]);
    expect(sections(li)).toEqual(["现状", null, "现状", "计划", null]);
  });

  test("顺序和分节都改了：一行，收了两样都来；页里别的字节不动", async () => {
    const { li, wang } = parted();
    moves(wang, "cover", "sales", "summary", "stores", "next");
    marks(wang, "pages/02-sales.forge", "明年");
    marks(wang, "pages/05-next.forge", "收尾");
    const parcel = wang.back(li),
      start = li.sources(),
      bodies = () =>
        Object.fromEntries(
          names(li).map((name, k) => {
            const { section: _, ...body } = li.json(`pages/${li.pages()[k]!}`);
            return [name, body];
          }),
        ),
      before = bodies();
    expect(li.list(parcel)).toEqual(["页的顺序和分节 小王改了"]);
    li.takes(parcel, "顺序");
    expect(names(li)).toEqual(["cover", "sales", "summary", "stores", "next"]);
    expect(sections(li)).toEqual(["开场", "明年", "现状", null, "收尾"]);
    expect(bodies()).toEqual(before);
    expect(await li.labels()).toEqual(["小王的页的顺序和分节"]);
    await undone(li, start);
  });
});

describe("一次收几样，前一样动了后一样", () => {
  test("他加的一页，再加顺序：两样都收，不说我刚又改过", async () => {
    const { li, wang } = team();
    wang.adds("pages/06-x.forge", "小王加的");
    moves(wang, "cover", "stores", "x", "summary", "sales", "next");
    const parcel = wang.back(li),
      start = li.sources();
    expect(li.list(parcel)).toEqual(["x 小王加的「小王加的」", "页的顺序 小王改了"]);
    expect(li.takes(parcel, "x", "顺序").split("\n")).toEqual([
      "收了 x（第 3 页）",
      "收了 页的顺序",
    ]);
    expect(names(li)).toEqual(["cover", "stores", "x", "summary", "sales", "next"]);
    expect(li.list(parcel)).toEqual(["x ✓ 第 3 页，收了", "页的顺序 ✓ 收了"]);
    await li.undoes();
    await undone(li, start);
    li.takes(parcel, "顺序", "x");
    expect(names(li)).toEqual(["cover", "stores", "x", "summary", "sales", "next"]);
  });

  test("一页，再加这一页带进来的版式：版式跟着页进来就算收了，说一句，不另记一条", () => {
    const { li, wang } = handedOut(dir => {
      rewrite(dir, "deck.forge", raw => void (raw.layouts = { 内页: layer(bar("in-bar")) }));
      rewrite(dir, SUMMARY, raw => void (raw.layout = "内页"));
    });
    li.deck(raw => void delete raw.layouts);
    rewrite(li.dir, SUMMARY, raw => void delete raw.layout);
    wang.deck(raw => void (raw.layouts.内页.zh[0].fill = "#accent3"));
    wang.writes(SUMMARY, "小王的");
    const parcel = wang.back(li);
    expect(li.list(parcel)).toEqual([
      "summary 第 2 页，两边都改了",
      "版式/内页 你删掉了，小王改了",
    ]);
    expect(li.takes(parcel, "summary", "版式/内页", "--theirs").split("\n")).toEqual([
      "收了 summary（第 2 页）",
      "版式/内页 跟着前面收的一起进来了",
    ]);
    expect(li.json("deck.forge").layouts.内页.zh[0].fill).toBe("#accent3");
    expect(li.history().map(c => c.take.item)).toEqual(["page/summary"]);
    expect(li.list(parcel)).toEqual(["summary ✓ 第 2 页，收了"]);
  });

  test("退回到收之前留的那一份：主题和顺序又列出来，能再收", async () => {
    const { li, wang } = team();
    wang.deck(raw => void (raw.theme.colors.accent1 = "#112233"));
    moves(wang, "cover", "stores", "summary", "sales", "next");
    const parcel = wang.back(li),
      open = ["页的顺序 小王改了", "主题 小王改了"];
    li.takes(parcel, "主题", "顺序");
    expect(li.list(parcel)).toEqual(["页的顺序 ✓ 收了", "主题 ✓ 收了"]);
    const [before] = spawn(["git", "log", "--format=%H %s", "refs/deck-archive/main"], li.dir)
      .out.split("\n")
      .find(said => said.endsWith("before-take"))!
      .split(" ");
    const { status } = await served(li.dir, ask =>
      ask("POST", "/api/archive/restore", { id: before }),
    );
    expect(status).toBe(200);
    expect(li.list(parcel)).toEqual(open);
    li.takes(parcel, "主题", "顺序");
    expect(names(li)).toEqual(["cover", "stores", "summary", "sales", "next"]);
  });

  test("AI 改一页的时候收了主题、顺序和设置：不算 AI 改的，撤销 AI 也不动它们", async () => {
    const { li, wang } = team();
    wang.deck(raw => {
      raw.theme.colors.accent1 = "#112233";
      raw.transition = "push";
    });
    put(wang.dir, "assets/icon.svg", pic("his"));
    wang.config(raw => void (raw.favicon = "assets/icon.svg"));
    moves(wang, "cover", "stores", "summary", "sales", "next");
    const parcel = wang.back(li),
      title = li.title(SUMMARY),
      landed = "pages/03-summary.forge";
    await served(li.dir, async ask => {
      const { id, did, left } = await answered(li, ask, () => {
        li.takes(parcel, "主题", "顺序", "设置");
        li.writes(landed, "AI 改的标题");
      });
      expect([did.map((one: Block) => [one.what, one.page]), left]).toEqual([
        [["改字", "summary"]],
        [],
      ]);
      const all = li.sources();
      expect((await ask("POST", "/api/undo", { ask: id })).status).toBe(200);
      expect(li.title(landed)).toBe(title);
      expect({ ...li.sources(), [landed]: "" }).toEqual({ ...all, [landed]: "" });
    });
  }, 60_000);
});
