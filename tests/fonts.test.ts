import { existsSync, readFileSync } from "node:fs";
import { describe, expect, test } from "bun:test";
import { newDeck } from "./harness.ts";

const ARIAL = "/System/Library/Fonts/Supplemental/Arial.ttf";

describe.skipIf(!existsSync(ARIAL))("deck.json 的 fonts", () => {
  test.each([
    [{ family: "Source Sans 3", weight: "400 700" }, "'Source Sans 3'", "400 700", "normal"],
    [{ family: "思源黑体", weight: "bold", style: "italic" }, "'思源黑体'", "bold", "italic"],
    [
      { family: 'My "Own" Face', weight: 650, style: "oblique 10deg" },
      "'My \\22 Own\\22  Face'",
      "650",
      "oblique 10deg",
    ],
    [
      { family: "Bob's", style: "oblique -10deg 20.5deg" },
      "'Bob\\27 s'",
      "400",
      "oblique -10deg 20.5deg",
    ],
  ])("%j 照样收下，写进样式里还是这个名字", async (font, family, weight, style) => {
    await using deck = newDeck();
    deck.write("assets/own.ttf", readFileSync(ARIAL));
    deck.setConfig({ fonts: [{ file: "assets/own.ttf", ...font }] });
    const done = deck.run("build");
    expect([done.code, done.err]).toEqual([0, ""]);
    const html = deck.read("index.html");
    expect(html).toContain(`@font-face{font-family:${family};src:url(data:font/woff2;base64,`);
    expect(html).toContain(`font-weight:${weight};font-style:${style};font-display:block}`);
  });

  test("粗细里写着标签：停下，说哪一项、怎么写", async () => {
    await using deck = newDeck();
    deck.write("assets/own.ttf", readFileSync(ARIAL));
    deck.setConfig({
      fonts: [{ file: "assets/own.ttf", family: "Own", weight: "400}</style><img src=x>" }],
    });
    const done = deck.run("build");
    expect([done.code, done.err.trim()]).toEqual([
      1,
      'deck.json 的 fonts 第 1 项.weight 不对，只用字母、数字、空格和 . _ % + -，如 "400"、"bold"，可变字体写范围，如 "400 700"',
    ]);
  });
});
