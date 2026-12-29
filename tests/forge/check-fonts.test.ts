import { afterAll, describe, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanUp, hasChrome, REPO, spawn, tempDir } from "../harness.ts";

afterAll(cleanUp);

type Raw = Record<string, any>;
const CLI = join(REPO, "src", "forge", "cli.ts"),
  NONE = "No Such Font",
  CLEAN = "版面查完：没有字超出框、叠住、超出画布的";
const missing = (lang: string, font: string) =>
  `注意，${lang} 的字体「${font}」这台电脑上没装，网页换成了别的字体，字的宽窄会不一样。装上它再查，或者在稿子里换一款`;
const unreadable = (lang: string, font: string) =>
  `注意，${lang} 的字体「${font}」这台电脑上登记了，可是浏览器读不到它的文件，字会变成方块。重新装一次这款字体，或者在稿子里换一款`;

function deck(
  langs: Record<string, Raw[]>,
  fonts: Raw = { latin: "Arial", ea: "Songti SC" },
  config: Raw = {},
): string {
  const dir = tempDir("forge-fonts-");
  const page = Object.entries(langs).map(([lang, blocks]) => [
    lang,
    {
      blocks: blocks.map((block, k) => ({
        id: `b${k}`,
        bbox: [56, 40 + 80 * k, 800, 60],
        ...block,
      })),
    },
  ]);
  mkdirSync(join(dir, "pages"));
  writeFileSync(join(dir, "deck.json"), JSON.stringify({ title: "试稿", ...config }));
  writeFileSync(
    join(dir, "deck.forge"),
    JSON.stringify({
      schema: "deck.v1",
      width: 960,
      height: 540,
      langs: Object.keys(langs),
      theme: { fonts: { minor: fonts } },
    }),
  );
  writeFileSync(join(dir, "pages/01-plan.forge"), JSON.stringify(Object.fromEntries(page)));
  return dir;
}

function check(dir: string, env: Record<string, string> = {}): string[] {
  const done = spawn([process.execPath, CLI, "check", dir], dir, { ...process.env, ...env });
  expect([done.code, done.err]).toEqual([0, ""]);
  return done.out.trim().split("\n");
}

describe.skipIf(!hasChrome())("查稿：稿子要的字体，浏览器用不用得上（真浏览器）", () => {
  test("字体都在，写中文名、英文名都认得：查完是干净的", () => {
    expect(
      check(
        deck({
          zh: [
            { tbox: "方案 Plan" },
            { tbox: "方案", st: "ea:宋体-简" },
            { tbox: "方案", st: "ea:PingFang SC" },
            { tbox: "Plan", st: "lt:Helvetica Neue" },
          ],
        }),
      ),
    ).toEqual([CLEAN]);
  });

  test("没装的字体每种语言说一次：写在主题里的、写在块上的都说；没有字要用它就不说", () => {
    const zh = [{ tbox: "方案" }, { tbox: "第二句" }, { tbox: "Plan", st: "lt:Other Font" }],
      en = [{ tbox: "Plan" }, { tbox: "Goal", st: "lt:Other Font" }];
    expect(check(deck({ zh, en }, { latin: "Arial", ea: NONE }))).toEqual([
      missing("zh", NONE),
      missing("zh", "Other Font"),
      missing("en", "Other Font"),
      "版面查完：3 处要看",
    ]);
  });

  test("稿子没写中文字体：浏览器自己挑一款，不提醒", () => {
    expect(check(deck({ zh: [{ tbox: "方案 Plan" }] }, { latin: "Arial" }))).toEqual([CLEAN]);
  });

  test("登记了却读不到文件的字体：说字会变成方块，和没装的说法不一样；稿子没写、默认用到的那款也说", () => {
    const env = {
      CHROME: join(REPO, "tests", "unreadable-font.ts"),
      REAL_CHROME: process.env.CHROME!,
    };
    expect(
      check(deck({ zh: [{ tbox: "方案" }, { tbox: "Plan", st: `lt:${NONE}` }] }), {
        ...env,
        UNREADABLE: "Songti SC",
      }),
    ).toEqual([unreadable("zh", "Songti SC"), missing("zh", NONE), "版面查完：2 处要看"]);
    expect(
      check(deck({ zh: [{ tbox: "方案" }] }, { latin: "Arial" }), {
        ...env,
        UNREADABLE: "Microsoft YaHei",
      }),
    ).toEqual([unreadable("zh", "Microsoft YaHei"), "版面查完：1 处要看"]);
  });

  test("稿子自带的字体文件：不当成没装", () => {
    const dir = deck({ zh: [{ tbox: "Plan", st: "lt:Own Face" }] }, undefined, {
      fonts: [{ family: "Own Face", file: "assets/own.ttf" }],
    });
    mkdirSync(join(dir, "assets"));
    copyFileSync("/System/Library/Fonts/Supplemental/Georgia.ttf", join(dir, "assets/own.ttf"));
    expect(check(dir)).toEqual([CLEAN]);
  });
});
