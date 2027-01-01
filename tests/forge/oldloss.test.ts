import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Told } from "../../src/forge/old/convert.ts";
import { type Deck, hasChrome, newDeck, skipping, spawn, tempDir, ZH } from "../harness.ts";
import { FORGE_CLI, type Raw } from "../roundtrip.ts";

const MINUTES = 300_000,
  OFF = skipping("oldloss.test.ts", { convert: hasChrome() ? "" : "没有 Chrome" });

const STEPPER = `(function () {
  if (window.stepping) return;
  window.stepping = true;
  var out = 0, turn = 0, away = [];
  function page() { return document.querySelector("#stage > .slide.on"); }
  function all(q) { return [].slice.call(page().querySelectorAll(q)); }
  function most() { var el = page().querySelector("[data-steps]"); return el ? +el.dataset.steps : 0; }
  function say(el, text) {
    if (el.textContent === text) return;
    if (!el.hasAttribute("data-slow") || !out) { el.textContent = text; return; }
    var mine = turn;
    el.textContent = "";
    setTimeout(function () { if (mine === turn) el.textContent = text; }, 200);
  }
  function draw() {
    turn += 1;
    away.forEach(function (one) { one.up.insertBefore(one.el, one.next); });
    away = [];
    all("[data-from],[data-till]").forEach(function (el) {
      var from = +(el.dataset.from || 0), till = +(el.dataset.till || 99);
      el.classList.toggle("unseen", out < from || out >= till);
    });
    all("[data-then]").forEach(function (el) {
      el.first = el.first || el.textContent;
      say(el, out ? el.dataset.then : el.first);
    });
    all("[data-turn]").forEach(function (el) {
      el.files = el.files || [el.getAttribute("src")].concat(el.dataset.turn.split(" "));
      el.setAttribute("src", el.files[Math.min(out, el.files.length - 1)]);
    });
    if (out) all("[data-gone]").forEach(function (el) {
      away.push({ el: el, up: el.parentNode, next: el.nextSibling });
      el.remove();
    });
  }
  addEventListener("keydown", function (e) {
    if (e.key !== "ArrowRight" || out >= most()) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    out += 1;
    draw();
  }, true);
  document.addEventListener("deck:show", function () { out = 0; draw(); });
})();`;

const drawn = (color: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="120"><rect width="200" height="120" fill="${color}"/></svg>`;

const REEL = Array.from({ length: 8 }, (_, k) => `assets/reel${k}.svg`);

type Page = { title: string; body: string; script?: string };

function deckOf(pages: Page[], css = "", files: Record<string, string> = {}): Deck {
  const deck = newDeck({ title: "会丢东西的稿子", langs: ZH });
  deck.remove("pages");
  deck.write(
    "theme.css",
    `${deck.read("theme.css")}\n.unseen{display:none}\n.body p,.at{position:absolute;left:0;margin:0}\n.at{width:200px;height:120px}\n${css}\n`,
  );
  for (const [k, { title, body, script }] of pages.entries())
    deck.write(
      `pages/0${k + 1}-page${k + 1}.html`,
      `<section class="slide" lang="${ZH}">\n<h2 class="ttl">${title}</h2>\n<div class="body">${body}</div>\n${script ? `<script>${script}</script>\n` : ""}</section>\n`,
    );
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(deck.dir, file)), { recursive: true });
    writeFileSync(join(deck.dir, file), text);
  }
  return deck;
}

const stepped = (title: string, body: string, steps = 1): Page => ({
  title,
  body: `<div data-steps="${steps}">${body}</div>`,
  script: STEPPER,
});

type Ran = { dir: string; code: number; out: string; err: string };
type Made = Ran & { told: Told[]; blocks: Raw[][]; webs: string[] };

function run(old: Deck): Ran {
  const dir = join(tempDir("from-html-"), "新稿子");
  return {
    dir,
    ...spawn(
      [process.execPath, FORGE_CLI, "new", dir, "--from", old.dir, "--json"],
      old.tmp,
      process.env,
      MINUTES,
    ),
  };
}

const flat = (blocks: Raw[]): Raw[] =>
  blocks.flatMap(block => [block, ...(block.group ? flat(block.group as Raw[]) : [])]);
const wordsIn = (block: Raw): string =>
  ((block.tbox ?? []) as Raw[])
    .flatMap(para => (para.runs as Raw[]).map(one => (one.text as string | undefined) ?? "#"))
    .join("");

function converted(old: Deck): Made {
  const ran = run(old),
    { dir, code, out, err } = ran;
  if (code !== 0) throw new Error(`退出码 ${code}\n${err}`);
  const web = join(dir, "assets/web");
  return {
    ...ran,
    told: out
      .trim()
      .split("\n")
      .map(line => JSON.parse(line) as Told)
      .filter(line => line.page),
    blocks: readdirSync(join(dir, "pages"))
      .toSorted()
      .map(file => {
        const page = JSON.parse(readFileSync(join(dir, "pages", file), "utf8"));
        return flat(page[ZH].blocks as Raw[]);
      }),
    webs: existsSync(web)
      ? readdirSync(web)
          .filter(file => file.endsWith(".html"))
          .map(file => readFileSync(join(web, file), "utf8"))
      : [],
  };
}

const said = ({ blocks, webs }: Made): string[] => [
    ...blocks.flat().map(wordsIn),
    ...webs.flatMap(html =>
      html.replace(/<(style|script|head)\b[\s\S]*?<\/\1>/g, "").split(/<[^>]+>/),
    ),
  ],
  midway = (what: string) => `${what}只在按到一半时出现，按完就没了，没搬`,
  hidden = (words: string) => `老稿子上看不见的字「${words}」没搬（藏着、透明、在画面外或被裁掉）`;

describe.skipIf(!!OFF.convert)("一直没露过面的字", () => {
  test(
    "藏着的、点一下才出来的，逐句说没搬；骨架本来就藏的、鼠标放上去会出来的不说",
    async () => {
      await using old = deckOf(
        [
          {
            title: "底价",
            body: `<p class="ask" style="top:0">点这里看底价</p>
              <p class="floor unseen" style="top:100px">底价<b>三百六十万元</b></p>
              <p style="top:200px;display:none">藏起来的第一句</p>
              <p style="top:300px;visibility:hidden">藏起来的第二句</p>
              <p style="top:500px">写了两处的一句</p>
              <p style="top:600px;display:none">写了两处的一句</p>
              <p style="top:700px"><ruby>店<rp>（</rp><rt>dian</rt><rp>）</rp></ruby></p>
              <p data-for="external" style="top:400px">报价按合同</p>
              <template><p>模板里的一句</p></template>
              <div class="glass"><p>玻璃上的一句</p><p style="display:none">玻璃上藏着的一句</p></div>
              <div class="card"><p>鼠标放上来</p><p class="tip">放上来才有的一句</p></div>
              <aside class="notes"><p>讲稿里的一句</p></aside>`,
            script: `document.addEventListener("click", function (e) {
              if (e.target.closest(".ask")) document.querySelector(".slide.on .floor").classList.toggle("unseen");
            });`,
          },
        ],
        `.glass{position:absolute;left:900px;top:0;width:400px;height:200px;filter:blur(1px)}
.card{position:absolute;left:900px;top:300px;width:400px;height:200px}
.body .tip{top:100px;display:none}.card:hover .tip{display:block}`,
      );
      const made = converted(old),
        notes = made.told.flatMap(one => one.notes);
      for (const words of [
        "底价三百六十万元",
        "藏起来的第一句",
        "藏起来的第二句",
        "玻璃上藏着的一句",
        "写了两处的一句",
      ])
        expect(notes).toContain(hidden(words));
      expect(said(made)).toEqual(
        expect.arrayContaining(["点这里看底价", "玻璃上的一句", "放上来才有的一句"]),
      );
      for (const words of [
        "报价按合同",
        "模板里的一句",
        "讲稿里的一句",
        "字「（」",
        "放上来才有的一句",
        "点这里看底价",
      ])
        expect(made.err).not.toContain(words);
    },
    MINUTES,
  );
});

describe.skipIf(!!OFF.convert)("按到一半时有、按完没了的", () => {
  test(
    "图：一张一张说出来，有文件的写文件名；按完还在的不说",
    async () => {
      await using old = deckOf(
        [
          stepped(
            "换图",
            `<svg class="at plan-old" data-till="1" style="top:0" viewBox="0 0 300 200"><rect width="300" height="200" fill="#c03060"/></svg>
             <svg class="at plan-new unseen" data-from="1" style="left:300px;top:0" viewBox="0 0 300 200"><circle cx="150" cy="100" r="90" fill="#3060c0"/></svg>
             <svg class="at map" style="left:600px;top:0" viewBox="0 0 300 200"><rect width="140" height="200" fill="#12a594"/><rect class="pin" data-till="1" x="160" width="140" height="200" fill="#12a594"/></svg>
             <img class="at" src="assets/before.svg" data-till="1" style="top:200px" alt="">
             <img class="at" src="assets/twice.svg" data-till="1" style="left:300px;top:200px" alt="">
             <img class="at" src="assets/twice.svg" style="left:600px;top:200px" alt="">
             <img class="at" src="assets/kept.svg" style="left:900px;top:200px" alt="">
             <div class="at wall" data-till="1" style="top:400px"></div>
             <div class="at fade" data-gone="1" style="left:300px;top:400px"></div>`,
          ),
          stepped(
            "换掉一张图里的文件",
            `<img class="at" src="assets/one.svg" data-turn="assets/two.svg" style="top:0" alt="">`,
          ),
          stepped(
            "一张一张翻的图",
            `<img class="at" src="assets/reel0.svg" data-turn="${REEL.slice(1).join(" ")}" style="top:0" alt="">`,
            REEL.length - 1,
          ),
        ],
        `.wall{background:url(assets/wall.svg)}.fade{background:linear-gradient(90deg,#204080,#80a0f0)}`,
        Object.fromEntries(
          [
            ...["before", "twice", "kept", "wall", "one", "two"].map(name => `assets/${name}.svg`),
            ...REEL,
          ].map((file, k) => [file, drawn(`hsl(${k * 23} 70% 45%)`)]),
        ),
      );
      const { told, err, out } = converted(old),
        lines = told.map(one => one.notes.filter(note => note.includes("只在按到一半时出现")));
      expect(lines[0]!.toSorted()).toEqual(
        [
          "图形 at-plan-old ",
          "图形 at-map 里的一部分",
          "图片 assets/before.svg ",
          "图片 assets/twice.svg ",
          "图片 assets/wall.svg ",
          "渐变底 at-fade ",
        ]
          .map(midway)
          .toSorted(),
      );
      expect(lines[1]).toEqual([midway("图片 assets/one.svg ")]);
      expect(lines[2]).toEqual(REEL.slice(0, -1).map(file => midway(`图片 ${file} `)));
      expect(out + err).not.toContain("file:");
    },
    MINUTES,
  );

  test(
    "字：又藏回去的、一下换掉的、先清空再写的、从页面上删掉的、早先有两处后来剩一处的，都说是哪一句",
    async () => {
      await using old = deckOf([
        stepped("一下换掉", `<p style="top:0" data-then="现在的说法甲">以前的说法甲</p>`),
        stepped(
          "先清空再写",
          `<p style="top:0" data-slow data-then="现在的说法乙">以前的说法乙</p>`,
        ),
        stepped(
          "藏回去和删掉",
          `<p style="top:0">一直在的一句</p>
           <p class="unseen" style="top:100px" data-from="1" data-till="2">出来又<b>藏回去</b>的一句</p>
           <p style="top:200px" data-gone="1">讲完就删的一句</p>
           <p style="top:300px">说两遍的一句</p>
           <p style="top:400px" data-till="1">说两遍的一句</p>
           <p style="top:500px" data-till="1">3 家店</p>
           <p style="top:600px">23 家店</p>
           <p style="top:700px">单店投入<b data-till="1">，内部测算</b></p>`,
          2,
        ),
      ]);
      const made = converted(old),
        lines = made.told.map(one =>
          one.notes.filter(note => note.includes("只在按到一半时出现")).toSorted(),
        );
      expect(lines).toEqual(
        [
          ["以前的说法甲"],
          ["以前的说法乙"],
          ["出来又藏回去的一句", "讲完就删的一句", "说两遍的一句", "3 家店", "，内部测算"],
        ].map(all => all.map(words => midway(`「${words}」`)).toSorted()),
      );
      expect(made.told[1]!.notes.join("\n")).toContain("脚本一下一下改的字");
      expect(said(made)).toEqual(
        expect.arrayContaining(["现在的说法甲", "现在的说法乙", "一直在的一句", "说两遍的一句"]),
      );
    },
    MINUTES,
  );
});

describe.skipIf(!!OFF.convert)("表格的标题", () => {
  test(
    "搬成表格上面的一块字，样子照旧，和表格同一下出来；留作网页块的表格带着它",
    async () => {
      const table = (more: string, caption: string) =>
        `<table class="shops ${more}"><caption>${caption}</caption><tr><td>甲店</td><td>420</td></tr><tr><td>乙店</td><td>390</td></tr></table>`;
      await using old = deckOf(
        [
          stepped(
            "各店投入对比",
            `<div class="unseen" data-from="1">${table("", "各店投入")}</div>`,
          ),
          { title: "各店面积对比", body: table("glass", "各店面积") },
        ],
        ".shops{position:absolute;left:0;top:0;width:800px;border-collapse:collapse}.shops td{border:2px solid #204080;padding:12px}.shops caption{padding:0 0 40px;color:#c03060;font-weight:700}.glass{filter:blur(1px)}",
      );
      const made = converted(old),
        [first] = made.blocks as [Raw[]],
        caption = first.find(block => wordsIn(block) === "各店投入")!,
        grid = first.find(block => block.table)!;
      expect(made.told).toMatchObject([
        { settled: true, web: [], steps: 1 },
        { settled: true, web: [{ why: "滤镜" }] },
      ]);
      const [, top, , height] = caption.bbox as number[];
      expect(top! + height!).toBeLessThanOrEqual((grid.bbox as number[])[1]!);
      expect(((caption.tbox as Raw[])[0]!.runs as Raw[])[0]!.st).toMatch(/#C03060.*bold/);
      expect([caption.step, grid.step]).toEqual([1, 1]);
      expect(made.webs.some(html => html.includes(">各店面积</caption>"))).toBe(true);
    },
    MINUTES,
  );
});

describe.skipIf(!!OFF.convert)("少了的字瞒不过去", () => {
  test(
    "少掉的一句正好是别的句子里的几个字：停下，说是哪一句，不留半份新稿子",
    async () => {
      await using old = deckOf([
        { title: "各店投入对比", body: `<title style="display:block">各店投入</title>` },
      ]);
      const { dir, code, err } = run(old);
      expect(code).not.toBe(0);
      expect(err).toContain("第 1 页少了字「各店投入」");
      expect(existsSync(dir)).toBe(false);
    },
    MINUTES,
  );

  test(
    "浏览器改过样子的字、样式编的号、套在一起的词、折了行的字，一句没少就不停",
    async () => {
      await using old = deckOf(
        [
          {
            title: "Growth &amp; growth",
            body: `<p class="loud" style="top:0">stra&szlig;e growth</p>
              <p class="wide" style="top:80px">ab 12</p>
              <p style="top:160px">店&nbsp;&nbsp;投&#8203;入
                 多个   空格</p>
              <p style="top:240px">投入<br>投入对比</p>
              <p style="top:360px"><b>投</b>入</p>
              <div class="mixed">这一句没有套在段落里，长得要折成两行才放得下，后面还跟着一块<div>单独的一块</div>再接一句投入</div>
              <ol class="nums"><li>投入</li><li>1</li></ol>`,
          },
          {
            title: "玻璃里的",
            body: `<div class="glass"><q>投入</q><p class="loud num" style="top:80px">growth 1</p></div><p style="top:300px">1</p><p style="top:360px">第 1 步</p>`,
          },
        ],
        `.loud{text-transform:uppercase}.wide{text-transform:full-width}
.mixed{position:absolute;left:900px;top:0;width:420px}
.nums{position:absolute;left:900px;top:400px;list-style:none;counter-reset:n}
.nums li{counter-increment:n}.nums li::before,.num::before{content:"第 " counter(n) " 步 "}
.num{counter-increment:n}
.glass{position:absolute;left:900px;top:0;width:500px;height:260px;filter:blur(1px)}`,
      );
      const made = converted(old);
      expect(made.told.map(one => one.settled)).toEqual([true, true]);
      expect(made.told.flatMap(one => one.notes).join("\n")).not.toContain("没搬");
    },
    MINUTES,
  );
});

describe.skipIf(!!OFF.convert)("清单里不写这台电脑上的路径", () => {
  test(
    "脚本换上的图：文件夹外面的照稿子里的写法说，文件夹里的写文件名",
    async () => {
      await using old = deckOf(
        [
          {
            title: "脚本换的图",
            body: `<img class="at late" style="top:0" alt=""><img class="at far" style="left:300px;top:0" alt=""><div class="at wall" style="top:200px"></div><img class="at" src="assets/torn.png" style="top:400px" alt="">`,
            script: `document.addEventListener("deck:show", function () {
              var on = document.querySelector(".slide.on");
              if (!on.querySelector(".late")) return;
              on.querySelector(".late").src = "../outside/up.svg";
              on.querySelector(".far").src = new URL("../outside/far.svg", document.baseURI).href;
              on.querySelector(".wall").style.backgroundImage = "url(../outside/wall.svg)";
            });`,
          },
        ],
        "",
        {
          "assets/torn.png": "不是图",
          "../outside/up.svg": drawn("#a01010"),
          "../outside/far.svg": drawn("#10a010"),
          "../outside/wall.svg": drawn("#1010a0"),
        },
      );
      const { dir, out, err } = converted(old),
        [list] = err.split("稿子建好了：") as [string];
      for (const ref of ["../outside/up.svg", "far.svg"])
        expect(list).toContain(`${ref} 在老稿子的文件夹外面，没搬`);
      expect(list).toContain("图片读不出来：assets/torn.png");
      for (const text of [list, out])
        for (const path of ["file:", old.tmp, dirname(dir)]) expect(text).not.toContain(path);
    },
    MINUTES,
  );
});
