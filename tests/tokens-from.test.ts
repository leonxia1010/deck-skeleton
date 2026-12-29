import { describe, expect, test } from "bun:test";
import { hasChrome, newDeck, skipping } from "./harness.ts";
import {
  BRAND_SLOTS,
  brandTemplate,
  convert,
  declared,
  NEW_DECK_SLOTS,
  pptxTheme,
} from "./theme.ts";

const SKIP = skipping("tokens-from.test.ts", { 转PPT: hasChrome() ? "" : "没有 Chrome" });

describe("从底版读令牌", () => {
  test("主题色和标题、正文字体读进 tokens.css，别的行不动", async () => {
    await using deck = newDeck();
    const before = declared(deck.read("tokens.css"));
    deck.write("assets/brand.pptx", brandTemplate());
    const out = deck.runOk("tokens", "--from", "assets/brand.pptx");
    const after = declared(deck.read("tokens.css"));
    expect(after).toEqual({
      ...before,
      "--text": "#101820",
      "--bg": "#FFFDF8",
      "--text-2": "#5B6770",
      "--bg-2": "#EEF1F4",
      "--accent": "#C8102E",
      "--accent-2": "#00857C",
      "--accent-3": "#F2A900",
      "--accent-4": "#6D2077",
      "--accent-5": "#0077C8",
      "--accent-6": "#8C8279",
      "--link": "#0057B8",
      "--link-visited": "#7A4B94",
      "--font-heading": '"Georgia","Songti SC",sans-serif',
      "--font-body": '"Verdana",sans-serif',
    });
    expect([after["--chart-1"], after["--chart-2"]]).toEqual(["var(--accent)", "var(--accent-2)"]);
    expect(out).toContain("已更新 tokens.css：14 个变量来自 assets/brand.pptx");
    deck.runOk("build");
  });

  test("母版把文字和背景对调了的底版：--bg 读到的是它当背景用的那个颜色", async () => {
    await using deck = newDeck();
    deck.write("brand.pptx", brandTemplate({ swapped: true }));
    deck.runOk("tokens", "--from", "brand.pptx");
    expect(declared(deck.read("tokens.css"))).toMatchObject({
      "--bg": "#101820",
      "--text": "#FFFDF8",
    });
  });

  test(".potx 也能读", async () => {
    await using deck = newDeck();
    deck.write("brand.potx", brandTemplate({ asPotx: true }));
    deck.runOk("tokens", "--from", "brand.potx");
    expect(declared(deck.read("tokens.css"))["--accent"]).toBe("#C8102E");
  });

  test("注释里的同名变量不动", async () => {
    await using deck = newDeck();
    deck.write(
      "tokens.css",
      deck.read("tokens.css").replace("  --accent:", "  /* --accent:#000000; 旧的 */\n  --accent:"),
    );
    deck.write("brand.pptx", brandTemplate());
    deck.runOk("tokens", "--from", "brand.pptx");
    const css = deck.read("tokens.css");
    expect(css).toContain("/* --accent:#000000; 旧的 */\n  --accent:#C8102E;");
  });

  test("没有 tokens.css 的稿子：新建一份，只有读到的变量和跟着强调色走的 --chart-1 到 --chart-6", async () => {
    await using deck = newDeck();
    deck.remove("tokens.css");
    deck.write("brand.pptx", brandTemplate());
    const out = deck.runOk("tokens", "--from", "brand.pptx");
    expect(out).toContain("新建了 tokens.css");
    expect(out).toContain("这份稿子以前没有 tokens.css");
    const after = declared(deck.read("tokens.css"));
    expect(Object.keys(after)).toHaveLength(20);
    expect([
      after["--chart-1"],
      after["--chart-6"],
      after["--accent"],
      after["--accent-6"],
      after["--font-body"],
    ]).toEqual(["var(--accent)", "var(--accent-6)", "#C8102E", "#8C8279", '"Verdana",sans-serif']);
    deck.runOk("build");
  });

  test.each([
    ["文件不存在", "nowhere.pptx", null, 1, "底版文件不存在：nowhere.pptx"],
    ["不是 PPT 文件", "notes.pptx", "只是一段字", 1, "读不出 notes.pptx 的主题"],
  ])("%s：说清楚，tokens.css 不动", async (_, name, content, code, said) => {
    await using deck = newDeck();
    if (content !== null) deck.write(name, content);
    const before = deck.read("tokens.css");
    const done = deck.run("tokens", "--from", name);
    expect([done.code, deck.read("tokens.css") === before]).toEqual([code, true]);
    expect(done.err).toContain(said);
  });

  test("没写 --from：说要写从哪份底版读", async () => {
    await using deck = newDeck();
    const done = deck.run("tokens");
    expect(done.code).toBe(1);
    expect(done.err).toContain("tokens --from <底版.pptx>");
  });
});

describe.skipIf(!!SKIP.转PPT)("底版和令牌", () => {
  test("令牌和底版的主题不一样就提醒，PPT 按令牌；从底版读进令牌以后不提醒，主题和底版一样", async () => {
    await using deck = newDeck({ name: "deck" });
    deck.write("assets/brand.pptx", brandTemplate());
    deck.setConfig({ pptx: { template: "assets/brand.pptx" } });
    const first = convert(deck);
    expect(first.out).toContain(
      "注意，令牌和底版的主题不一样：--accent 是 #2457D6，底版的是 #C8102E；",
    );
    expect(first.out).toContain("--text 是 #1A1A1A，底版的是 #101820；");
    expect(first.out).toContain("--font-heading 的中文字体是 Microsoft YaHei，底版的是 Songti SC");
    expect(first.out).not.toContain("西文字体是");
    expect(first.out).toContain("tokens --from assets/brand.pptx");
    expect(pptxTheme(deck.path("deck.pptx")).slots).toEqual(NEW_DECK_SLOTS);

    deck.runOk("tokens", "--from", "assets/brand.pptx");
    const second = convert(deck);
    expect(second.out).not.toContain("不一样");
    const theme = pptxTheme(deck.path("deck.pptx"));
    expect(theme.slots).toEqual(BRAND_SLOTS);
    expect([theme.latin, theme.ea]).toEqual([
      ["Georgia", "Verdana"],
      ["Songti SC", ""],
    ]);
  });

  test("从底版读进来的西文字体和中文字体，转出来还是底版的那一套；底版的西文字体是中文字体时，不写底版也留着空白模板的西文字体", async () => {
    await using deck = newDeck({ name: "deck" });
    deck.write(
      "assets/brand.pptx",
      brandTemplate({
        fonts: { major: ["Georgia", "Songti SC"], minor: ["DengXian", "Microsoft YaHei"] },
      }),
    );
    deck.runOk("tokens", "--from", "assets/brand.pptx");
    expect(declared(deck.read("tokens.css"))).toMatchObject({
      "--font-heading": '"Georgia","Songti SC",sans-serif',
      "--font-body": '"Microsoft YaHei","DengXian",sans-serif',
    });

    convert(deck);
    const bare = pptxTheme(deck.path("deck.pptx"));
    expect([bare.latin, bare.ea]).toEqual([
      ["Georgia", "Arial"],
      ["Songti SC", "Microsoft YaHei"],
    ]);

    deck.setConfig({ pptx: { template: "assets/brand.pptx" } });
    expect(convert(deck).out).not.toContain("不一样");
    const branded = pptxTheme(deck.path("deck.pptx"));
    expect([branded.latin, branded.ea]).toEqual([
      ["Georgia", "DengXian"],
      ["Songti SC", "Microsoft YaHei"],
    ]);
  });
});
