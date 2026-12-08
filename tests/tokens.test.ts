import { describe, expect, test } from "bun:test";
import { builtConfig, newDeck } from "./harness.ts";

describe("令牌文件", () => {
  test("新稿子带 tokens.css，拼进网页时排在骨架样式后面、theme.css 前面", async () => {
    await using deck = newDeck();
    const html = deck.read("index.html");
    const at = ["--bleed-x:75px", "var(--font-body,", "--display-size:104px", ".cover .mark{"].map(mark => html.indexOf(mark));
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

  test("页面上的取色板里有 tokens.css 的颜色，引用别的令牌的不重复列", async () => {
    await using deck = newDeck();
    const colors = builtConfig(deck.read("index.html")).colors;
    expect(colors).toMatchObject({ text: "#1a1a1a", accent: "#2457d6", "chart-2": "#12a594", "bg-2": "#f6f7f9" });
    expect(Object.keys(colors)).not.toContain("chart-1");
  });

  test("改了 tokens.css，拼工作版时留一份存档", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    deck.write("tokens.css", deck.read("tokens.css").replace("--accent:#2457d6", "--accent:#c2410c"));
    expect(deck.runOk("build")).toContain("留了一份");
    const newest = (await s.get("/api/archives")).body.timeline[0];
    expect([newest.pages, newest.other]).toEqual([[], ["整稿的配色字体"]]);
  });
});
