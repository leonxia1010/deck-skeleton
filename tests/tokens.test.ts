import { describe, expect, test } from "bun:test";
import { unzipSync } from "fflate";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { find, findAll, parse } from "./forge.ts";
import { builtConfig, type Deck, hasChrome, newDeck, REPO, skipping } from "./harness.ts";
import { colorsIn, convert, declared, NEW_DECK_SLOTS, panel, pptxTheme, retoken } from "./theme.ts";

const TOKEN_PAGE = "和令牌同色的东西";
const SKIP = skipping("tokens.test.ts", { 转PPT: hasChrome() ? "" : "没有 Chrome" });

describe("令牌文件", () => {
  test("新稿子带 tokens.css，拼进网页时排在骨架样式后面、theme.css 前面", async () => {
    await using deck = newDeck();
    const html = deck.read("index.html");
    const at = ["--bleed-x:75px", "var(--font-body,", "--display-size:104px", ".cover .mark{"].map(
      mark => html.indexOf(mark),
    );
    expect(at.every(k => k >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(deck.read("theme.css")).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });

  test("没有 tokens.css 的稿子照旧拼，不带骨架里引用令牌的那几条", async () => {
    await using deck = newDeck();
    deck.remove("tokens.css");
    deck.runOk("build");
    expect(deck.read("index.html")).not.toContain("var(--font-body,");
    deck.runOk("build", "--final");
  });

  test("新稿子的 tokens.css 只有这一组名字，图表的六个系列色引用六个强调色", async () => {
    await using deck = newDeck();
    const names = declared(deck.read("tokens.css"));
    expect(Object.keys(names)).toEqual([
      "--accent",
      "--accent-2",
      "--accent-3",
      "--accent-4",
      "--accent-5",
      "--accent-6",
      "--text",
      "--bg",
      "--text-2",
      "--bg-2",
      "--link",
      "--link-visited",
      "--text-3",
      "--border",
      "--on-accent",
      "--chart-1",
      "--chart-2",
      "--chart-3",
      "--chart-4",
      "--chart-5",
      "--chart-6",
      "--font-heading",
      "--font-body",
      "--display-size",
      "--title-size",
      "--heading-size",
      "--body-size",
      "--table-size",
      "--small-size",
      "--caption-size",
      "--tag-size",
      "--source-size",
      "--radius",
      "--radius-pill",
      "--border-width",
      "--rule-width",
    ]);
    expect([1, 2, 3, 4, 5, 6].map(k => names[`--chart-${k}`])).toEqual([
      "var(--accent)",
      "var(--accent-2)",
      "var(--accent-3)",
      "var(--accent-4)",
      "var(--accent-5)",
      "var(--accent-6)",
    ]);
    const used = [
      ...(deck.read("theme.css") + deck.read("skeleton/deck-tokens.css")).matchAll(
        /var\((--[\w-]+)/g,
      ),
    ].map(m => m[1]!);
    expect(
      used.filter(
        name =>
          !(name in names) &&
          !name.startsWith("--chart-") &&
          !["--bleed-x", "--title-top"].includes(name),
      ),
    ).toEqual([]);
  });

  test("页面上的取色板里有 tokens.css 的颜色，引用别的令牌的不重复列", async () => {
    await using deck = newDeck();
    const colors = builtConfig(deck.read("index.html")).colors;
    expect(colors).toMatchObject({
      text: "#1a1a1a",
      accent: "#2457d6",
      "accent-2": "#12a594",
      "bg-2": "#f6f7f9",
      "text-3": "#767676",
    });
    expect(
      Object.keys(colors).filter(name => name.startsWith("chart-") || name === "link"),
    ).toEqual([]);
  });

  test("改了 tokens.css，拼工作版时留一份存档", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    deck.write(
      "tokens.css",
      deck.read("tokens.css").replace("--accent:#2457d6", "--accent:#c2410c"),
    );
    expect(deck.runOk("build")).toContain("留了一份");
    const newest = (await s.get("/api/archives")).body.timeline[0];
    expect([newest.pages, newest.other]).toEqual([[], ["整稿的配色字体"]]);
  });
});

describe.skipIf(!!SKIP.转PPT)("令牌转进 PPT", () => {
  function withTokenPage(): Deck {
    const deck = newDeck({ name: "deck" });
    deck.write(
      "pages/60-tokens.html",
      readFileSync(join(REPO, "tests", "fixtures", "60-tokens.html")),
    );
    return deck;
  }

  test("令牌成了 PPT 的主题：十二个颜色和两个字体", async () => {
    await using deck = withTokenPage();
    const { forge } = convert(deck);
    expect(forge.theme).toEqual({
      colors: {
        tx1: "#1A1A1A",
        bg1: "#FFFFFF",
        tx2: "#555555",
        bg2: "#F6F7F9",
        accent1: "#2457D6",
        accent2: "#12A594",
        accent3: "#F59F00",
        accent4: "#E5484D",
        accent5: "#8E4EC6",
        accent6: "#6B7280",
        hlink: "#2457D6",
        folHlink: "#8E4EC6",
      },
      fonts: { major: { ea: "Microsoft YaHei" }, minor: { ea: "Microsoft YaHei" } },
    });
    const theme = pptxTheme(deck.path("deck.pptx"));
    expect(theme.slots).toEqual(NEW_DECK_SLOTS);
    expect([theme.latin, theme.ea]).toEqual([
      ["Arial", "Arial"],
      ["Microsoft YaHei", "Microsoft YaHei"],
    ]);
  });

  test("字体栈分出西文字体和中文字体：西文取第一个不是中文字体的，中文有微软雅黑取微软雅黑，没有取第一个中文字体；全是中文字体时西文留底版的", async () => {
    await using deck = withTokenPage();
    retoken(
      deck,
      '--font-heading:"PingFang SC","Microsoft YaHei","Noto Sans SC",sans-serif',
      '--font-heading:"Songti SC","Helvetica Neue","宋体",Georgia,serif',
    );
    const { forge } = convert(deck);
    expect(forge.theme.fonts).toEqual({
      major: { latin: "Helvetica Neue", ea: "Songti SC" },
      minor: { ea: "Microsoft YaHei" },
    });
    const theme = pptxTheme(deck.path("deck.pptx"));
    expect([theme.latin, theme.ea]).toEqual([
      ["Helvetica Neue", "Arial"],
      ["Songti SC", "Microsoft YaHei"],
    ]);
  });

  test("和令牌同色的写成主题色：半透明的带透明度，同色认写在前面的，随手写的同色也算，调淡的照旧写死", async () => {
    await using deck = withTokenPage();
    const { forge } = convert(deck);
    const blocks = panel(forge, TOKEN_PAGE).blocks;
    const fills = blocks
      .filter((b: any) => "rect" in b)
      .map((b: any) => [b.fill, b.opacity ?? 1, b.stroke ?? null]);
    expect(fills).toEqual([
      ["#accent1", 0.5, null],
      ["#D3DDF7", 1, null],
      ["#accent2", 1, "#CCtx1"],
    ]);
    const linked = blocks.find((b: any) => "tbox" in b && b.tbox[0].runs[0].text === "链接色的字");
    expect(linked.tbox[0].runs[0].st).toContain("#accent1");
    const used = colorsIn(deck.path("deck.pptx"), /^ppt\/slides\/slide\d+\.xml$/);
    expect(used.scheme).toEqual(["accent1", "accent2", "bg1", "bg2", "tx1", "tx2"]);
    expect(used.rgb).toEqual(["767676", "D3DDF7", "D9D9D9"]);
    const charts = colorsIn(deck.path("deck.pptx"), /^ppt\/charts\/chart\d+\.xml$/);
    expect(charts.scheme).toEqual(["accent1", "accent2", "accent3", "tx1"]);
    expect(charts.rgb).toEqual(["C9CED6"]);
    const half = findAll(
      parse(
        unzipSync(readFileSync(deck.path("deck.pptx")))[
          `ppt/slides/slide${forge.panels.indexOf(panel(forge, TOKEN_PAGE)) + 1}.xml`
        ]!,
      ),
      ".//a:schemeClr",
    ).flatMap(color =>
      find(color, "a:alpha")
        ? [[color.getAttribute("val"), find(color, "a:alpha")!.getAttribute("val")]]
        : [],
    );
    expect(half).toEqual([
      ["accent1", "50000"],
      ["tx1", "80000"],
    ]);
  });

  test("改 tokens.css 里的强调色，网页和 PPT 都变，图表的系列色跟着变", async () => {
    await using deck = withTokenPage();
    retoken(deck, "--accent:#2457d6", "--accent:#c2410c");
    retoken(deck, "--accent-2:#12a594", "--accent-2:#0e7490");
    deck.runOk("build");
    expect(deck.read("index.html")).toContain("--accent:#c2410c");
    const { forge, text } = convert(deck);
    expect([
      forge.theme.colors.accent1,
      forge.theme.colors.hlink,
      forge.theme.colors.accent2,
    ]).toEqual(["#C2410C", "#C2410C", "#0E7490"]);
    const charts = colorsIn(deck.path("deck.pptx"), /^ppt\/charts\/chart\d+\.xml$/);
    expect(charts.scheme).toEqual(expect.arrayContaining(["accent1", "accent2"]));
    expect(charts.rgb).not.toEqual(expect.arrayContaining(["12A594"]));
    const grouped = panel(forge, "要在 PPT 里成组的东西，在容器上标出来").blocks.flatMap(
      (b: any) => b.group ?? [],
    );
    const pill = grouped.find(
      (b: any) => Array.isArray(b.rect) && b.rect[0].runs[0].text === "第一步",
    );
    expect(pill.fill).toBe("#accent1");
    expect(panel(forge, TOKEN_PAGE).blocks.find((b: any) => "rect" in b).fill).toBe("#2457D6");
    expect(text.match(/2457D6/g)).toHaveLength(1);
    expect(pptxTheme(deck.path("deck.pptx")).slots).toMatchObject({
      accent1: "C2410C",
      hlink: "C2410C",
      accent2: "0E7490",
      accent3: "F59F00",
    });
  });

  test("没有 tokens.css 的稿子：不写主题，颜色都是写死的色值", async () => {
    await using deck = withTokenPage();
    deck.remove("tokens.css");
    const { forge, text } = convert(deck);
    expect("theme" in forge).toBe(false);
    expect(text).not.toMatch(/#(?:[0-9A-F]{2})?(?:tx|bg|accent|hlink|folHlink)/);
    expect(pptxTheme(deck.path("deck.pptx")).slots).toMatchObject({
      dk1: "000000",
      lt1: "FFFFFF",
      accent1: "4F81BD",
    });
    expect(colorsIn(deck.path("deck.pptx"), /^ppt\/slides\/slide\d+\.xml$/).scheme).toEqual([]);
  });

  test("半透明的令牌进不了主题，会提醒", async () => {
    await using deck = withTokenPage();
    retoken(deck, "--bg-2:#f6f7f9", "--bg-2:rgba(0,0,0,.05)");
    const { forge, out } = convert(deck);
    expect("bg2" in forge.theme.colors).toBe(false);
    expect(out).toContain("注意，tokens.css 的 --bg-2 是半透明的");
  });
});
