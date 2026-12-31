import { describe, expect, test } from "bun:test";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import type { Told } from "../../src/forge/old/convert.ts";
import { type Deck, hasChrome, newDeck, skipping, spawn, tempDir, ZH } from "../harness.ts";
import { FORGE_CLI } from "../roundtrip.ts";

const MINUTES = 300_000,
  OFF = skipping("oldnames.test.ts", { convert: hasChrome() ? "" : "没有 Chrome" }),
  drawn = (color: string) =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="120"><rect width="200" height="120" fill="${color}"/></svg>`;

type Made = { dir: string; said: string; pages: Told[]; text: string };

function converted(old: Deck): Made {
  const dir = join(tempDir("from-html-"), "新稿子"),
    { code, out, err } = spawn(
      [process.execPath, FORGE_CLI, "new", dir, "--from", old.dir, "--json"],
      old.tmp,
      process.env,
      MINUTES,
    );
  if (code !== 0) throw new Error(`退出码 ${code}\n${err}`);
  return {
    dir,
    said: err,
    pages: out
      .trim()
      .split("\n")
      .map(line => JSON.parse(line) as Told)
      .filter(line => line.page),
    text: readdirSync(dir, { recursive: true, encoding: "utf8" })
      .filter(file => /\.(forge|html|css|svg)$/.test(file) && !file.startsWith("skeleton"))
      .map(file => readFileSync(join(dir, file), "utf8"))
      .join("\n"),
  };
}

function deckOf(body: string, css: string, files: Record<string, string>): Deck {
  const deck = newDeck({ title: "文件名", langs: ZH });
  deck.remove("pages");
  deck.write("theme.css", `${deck.read("theme.css")}\n${css}\n`);
  deck.write(
    "pages/01-first.html",
    `<section class="slide" lang="${ZH}">\n<h2 class="ttl">文件名</h2>\n<div class="body">${body}</div>\n</section>\n`,
  );
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(deck.dir, file)), { recursive: true });
    writeFileSync(join(deck.dir, file), text);
  }
  return deck;
}

const AT = "position:absolute;width:200px;height:120px",
  GLASS = `.glass{position:absolute;top:300px;width:200px;height:120px;filter:blur(1px)}.glass img{display:block;width:200px;height:120px}`;

describe.skipIf(!!OFF.convert)("老稿子的文件名和引用写法", () => {
  test(
    "名字里有空格、括号、&、逗号、%20 的图，网页块里和能改的块里都在，不停下",
    async () => {
      const names = ["photo (1).svg", "a&b.svg", "my photo.svg", "a,b.svg"],
        refs = ["photo (1).svg", "a&amp;b.svg", "my%20photo.svg", "a,b.svg"],
        colors = ["#a01010", "#10a010", "#1010a0", "#a0a010"];
      await using old = deckOf(
        refs
          .map(
            (ref, k) =>
              `<img src="assets/${ref}" alt="" style="${AT};left:${k * 220}px;top:0"><div class="glass" style="left:${k * 220}px"><img src="assets/${ref}" alt=""></div>`,
          )
          .join("\n"),
        GLASS,
        Object.fromEntries(names.map((name, k) => [`assets/${name}`, drawn(colors[k]!)])),
      );
      const { dir, said, pages } = converted(old);
      for (const [k, name] of names.entries())
        expect(readFileSync(join(dir, "assets", name), "utf8")).toBe(drawn(colors[k]!));
      expect(pages).toMatchObject([{ settled: true }]);
      expect(pages[0]!.web).toHaveLength(names.length);
      expect(said).not.toContain("找不到");
    },
    MINUTES,
  );

  test(
    "底图写在行内样式里、那一块要留作网页块：图在，不停下",
    async () => {
      await using old = deckOf(
        `<div class="glass" style="left:0;background:url(assets/ground.svg)"></div>`,
        GLASS,
        { "assets/ground.svg": drawn("#a01010") },
      );
      const { dir, pages } = converted(old);
      expect(pages).toMatchObject([{ settled: true, web: [{ whole: false }] }]);
      expect(existsSync(join(dir, "assets/ground.svg"))).toBe(true);
    },
    MINUTES,
  );

  test(
    "嵌着的网页引的样式和图一起搬，它引到文件夹外面的不搬，说出是哪个文件引的",
    async () => {
      await using old = deckOf(
        `<iframe src="assets/in/demo.html" style="${AT};left:0;top:0;border:0"></iframe>`,
        "",
        {
          "assets/in/demo.html": `<!doctype html><link rel="stylesheet" href="look.css"><img src="ok.svg" alt=""><img src="../../../outside/up.svg" alt="">`,
          "assets/in/look.css": "body{margin:0}img{display:block;width:200px;height:60px}",
          "assets/in/ok.svg": drawn("#10a010"),
          "../outside/up.svg": drawn("#a01010"),
        },
      );
      const { dir, said, text } = converted(old);
      for (const file of ["demo.html", "look.css", "ok.svg"])
        expect(existsSync(join(dir, "assets/in", file))).toBe(true);
      expect(said).toContain(
        "assets/in/demo.html 里的 ../../../outside/up.svg 在老稿子的文件夹外面，没搬",
      );
      expect(text).not.toContain("outside/up.svg");
      expect(text).not.toContain("#a01010");
    },
    MINUTES,
  );

  test(
    "页面用 link 引的样式文件：字、底图、鼠标效果和网页块都照它的样子；它引到文件夹外面的，说出来",
    async () => {
      await using old = deckOf(
        `<link rel="stylesheet" href="assets/in/look.css"><p class="tint">红的一句</p><div class="wash"></div><div class="glass" style="left:0"><p class="tint">玻璃里的</p></div><div class="away"></div>`,
        GLASS,
        {
          "assets/in/look.css":
            ".body .tint{margin:0;color:#c03060;font-weight:700}.tint:hover{color:#1010a0}.wash{position:absolute;left:600px;top:0;width:200px;height:120px;background:url(ok.svg)}.away{background:url(../../../outside/up.svg)}",
          "assets/in/ok.svg": drawn("#10a010"),
          "../outside/up.svg": drawn("#a01010"),
        },
      );
      const { dir, said, text, pages } = converted(old),
        page = readFileSync(join(dir, "pages", readdirSync(join(dir, "pages"))[0]!), "utf8"),
        glass = readFileSync(join(dir, "assets/web/first-glass.html"), "utf8");
      expect(pages).toMatchObject([{ settled: true }]);
      expect(page).toMatch(/"text": "红的一句", "st": "[^"]*#C03060, bold/);
      expect(readFileSync(join(dir, "assets/web/first.css"), "utf8")).toContain(":hover");
      expect(existsSync(join(dir, "assets/in/ok.svg"))).toBe(true);
      expect(glass).toContain("rgb(192, 48, 96)");
      expect(said).toContain(
        "assets/in/look.css 里的 ../../../outside/up.svg 在老稿子的文件夹外面，没搬",
      );
      expect(said).not.toContain("没搬：assets/in/look.css");
      expect(text).not.toContain("outside/up.svg");
    },
    MINUTES,
  );

  test(
    "脚本后来加的样式文件：不停下，说这个文件读不到",
    async () => {
      await using old = deckOf(
        `<p class="tint">红的一句</p><script>document.head.append(Object.assign(document.createElement("link"), { rel: "stylesheet", href: "assets/in/late.css" }))</script>`,
        "",
        { "assets/in/late.css": ".body .tint{margin:0;color:#c03060}" },
      );
      const { said, pages } = converted(old);
      expect(pages).toMatchObject([{ settled: true }]);
      expect(said).toContain("样式文件 assets/in/late.css 读不到里面的写法");
    },
    MINUTES,
  );
});

describe.skipIf(!!OFF.convert)("老稿子自带的字体", () => {
  test(
    "几个网页块用同一种字体、字各不相同：字体只存一个文件，拼出来的网页里也只有一份",
    async () => {
      await using old = deckOf(
        ["Łódź", "Привет", "Ωμέγα"]
          .map(
            (words, k) =>
              `<div style="${AT};left:${k * 220}px;top:0;background:#d0d4d8"></div><div class="glass own" style="left:${k * 220}px">${words}</div>`,
          )
          .join("\n"),
        `${GLASS}.own{font:48px/1.2 "Own Face";color:#102030}`,
        {},
      );
      mkdirSync(join(old.dir, "assets"), { recursive: true });
      copyFileSync(
        "/System/Library/Fonts/Supplemental/Georgia.ttf",
        join(old.dir, "assets/own.ttf"),
      );
      old.write(
        "deck.json",
        JSON.stringify({
          ...(JSON.parse(old.read("deck.json")) as object),
          fonts: [{ family: "Own Face", file: "assets/own.ttf" }],
        }),
      );
      const { dir, pages } = converted(old);
      expect(pages).toMatchObject([
        { settled: true, web: [{ whole: false }, { whole: false }, { whole: false }] },
      ]);
      const fonts = readdirSync(join(dir, "assets/web")).filter(file => file.endsWith(".woff2"));
      expect(fonts).toHaveLength(1);
      const font = readFileSync(join(dir, "assets/web", fonts[0]!)).toString("base64"),
        page = readFileSync(join(dir, "index.html"), "utf8");
      expect(page.split(font)).toHaveLength(2);
    },
    MINUTES,
  );
});
