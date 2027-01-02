import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { cpSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { asUri, Chrome, evaluate, openPage } from "../../src/deck/chrome.ts";
import { Shown } from "../../src/forge/book.ts";
import { edit } from "../../src/forge/edit.ts";
import { editState } from "../../src/forge/store.ts";
import { cleanUp, hasChrome, spawn, tempDir, until } from "../harness.ts";
import { exportDeck, FORGE_CLI, importDeck, type Raw } from "../roundtrip.ts";
import { editTemplate, NIGHT } from "../template.ts";
import { editing, midReload, overviewSlides, Ui } from "./ui.ts";
import { ForgeService } from "../../src/forge/serve.ts";
import {
  BARE,
  block,
  colour,
  type Colours,
  DARK,
  filesIn,
  ground,
  LABELS,
  LIGHT,
  layoutOf,
  lum,
  MAP,
  only,
  overrideIn,
  pptxSeen,
  SAME,
  sectionsIn,
  SEEN,
  SLIDES,
  source,
  SWAP,
  USUAL,
  webSeen,
} from "./swapped.ts";

afterAll(cleanUp);

const forge = (dir: string, ...args: string[]) =>
  spawn([process.execPath, FORGE_CLI, ...args], dir);
const read = (dir: string, file: string): Raw => JSON.parse(readFileSync(join(dir, file), "utf8"));
const change = (dir: string, file: string, how: (raw: Raw) => void) => {
  const raw = read(dir, file);
  how(raw);
  writeFileSync(join(dir, file), JSON.stringify(raw));
};
const layouts = (dir: string): Raw => read(dir, "deck.forge").layouts;
const pagesIn = (dir: string) =>
  readdirSync(join(dir, "pages"))
    .sort()
    .map(file => `pages/${file}`);
const htmlOf = (dir: string) => {
  const done = forge(dir, "build");
  expect([done.code, done.err]).toEqual([0, ""]);
  return readFileSync(join(dir, "index.html"), "utf8");
};
const web = (dir: string) => {
  const html = htmlOf(dir);
  return sectionsIn(html).map(section => webSeen(html, section));
};
const pptx = (dir: string) => filesIn(exportDeck(dir).files);
const written = (dir: string) => {
  const files = pptx(dir);
  return pagesIn(dir).map((_, k) => pptxSeen(files, k + 1));
};
const all = <T>(seen: readonly T[], like: readonly object[]) =>
  seen.map((page, k) => only(page as never, like[k]!));

let made: ReturnType<typeof importDeck>;
beforeAll(() => {
  made = importDeck(source());
  expect([made.code, made.err]).toEqual([0, ""]);
});
const copyOf = (dir: string) => {
  const copy = join(tempDir("forge-colours-"), "稿子");
  cpSync(dir, copy, { recursive: true });
  return copy;
};
const add = (dir: string, raw: Raw) => {
  const n = String(pagesIn(dir).length + 1).padStart(2, "0");
  writeFileSync(join(dir, `pages/${n}-more${n}.forge`), JSON.stringify(raw));
};
const served = async (dir: string, body: (url: string) => Promise<void>) => {
  const service = new ForgeService(dir);
  await service.start();
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: req => service.handle(req, "127.0.0.1"),
  });
  try {
    await body(`http://127.0.0.1:${server.port}/`);
  } finally {
    void server.stop(true);
  }
};
const INK = { id: "mine", rect: "", bbox: [420, 200, 30, 40], fill: "#tx1" };

describe("版式把主题色换了用法", () => {
  test("原稿自己照 PowerPoint 的规矩读，就是这些颜色", () => {
    const files = filesIn(source());
    expect(
      all(
        SLIDES.map((_, k) => pptxSeen(files, k + 1)),
        SEEN,
      ),
    ).toEqual([...SEEN]);
  });

  test("new --from：网页上版式的、母版的、页面自己的东西都是原稿的颜色", () => {
    expect(all(web(made.dir), SEEN)).toEqual([...SEEN]);
  });

  test("new --from：转出的 PPTX 里也是原稿的颜色", () => {
    expect(all(written(made.dir), SEEN)).toEqual([...SEEN]);
  });

  test("转出的 PPTX 的写法：页面都说照母版的用法，版式留着自己的换法，没换的不添", () => {
    const was = filesIn(source()),
      now = pptx(made.dir);
    SLIDES.forEach((_, k) => {
      expect(now[`ppt/slides/slide${k + 1}.xml`]).toContain("<a:masterClrMapping/>");
      expect(overrideIn(now[`ppt/slides/slide${k + 1}.xml`]!)).toBeUndefined();
      expect(overrideIn(layoutOf(now, k + 1))).toBe(overrideIn(layoutOf(was, k + 1)));
    });
  });

  test("deck.forge 里：换了的版式写 color_map，照抄母版的不写；主题色留名字，名字写不出的和第二个母版的写成颜色", () => {
    const {
      [DARK]: dark,
      [BARE]: bare,
      [SAME]: same,
      [LIGHT]: light,
      [NIGHT]: night,
    } = layouts(made.dir);
    expect([
      dark.color_map,
      bare.color_map,
      night.color_map,
      same.color_map,
      light.color_map,
    ]).toEqual([MAP, MAP, MAP, undefined, undefined]);
    expect([dark.bg_color, bare.bg_color, night.bg_color]).toEqual(["#bg2", undefined, "#131313"]);
    expect(
      dark.zh.map((b: Raw) => b.stroke ?? b.fill ?? b.rect[0].runs[0].st.split(", ")[1]),
    ).toEqual(["#BFBFBF", "#tx2", "#tx1", "#accent1"]);
    const fills = (k: number) =>
      made.pages[k]!.zh.blocks.map((b: Raw) => b.fill ?? /#\w+/.exec(b.st)![0]);
    expect([0, 1, 2, 3, 6].map(fills)).toEqual([
      ["#tx1", "#0D0D0D", "#tx1,#bg2@0", "#tx1"],
      ["#tx1"],
      ["#000000"],
      ["#tx1"],
      ["#FAFAFA", "#1F1F1F", "#FAFAFA"],
    ]);
  });

  test("母版视图里：每个版式照自己的换法画，母版照母版的", () => {
    const html = htmlOf(made.dir),
      seen = Object.fromEntries(
        sectionsIn(html, true).map(section => [
          / data-name="([^"]*)"/.exec(section)?.[1] ?? "母版",
          webSeen(html, section),
        ]),
      );
    const { 占位符的字: _1, 淡一点的块: _2, 渐变块: _3, 文字色块: _4, ...dark } = SEEN[0]!,
      plain = { 底: "FFFFFF", 母版竖条: "1F497D" };
    const like = {
      母版: plain,
      [DARK]: dark,
      [BARE]: { 底: "000000", 母版竖条: "EEECE1" },
      [LIGHT]: plain,
      [SAME]: plain,
      [NIGHT]: { 底: "131313", 第二母版条: "EEECE1" },
    };
    expect(
      Object.fromEntries(
        Object.entries(like).map(([name, colours]) => [name, only(seen[name]!, colours)]),
      ),
    ).toEqual(like);
  });

  test("自己换了用法的页：和版式一样的当没写，不一样的照旧写成定死的颜色，清单里说", () => {
    expect(made.out).toContain(
      "第 3 页把主题色换了用法（多半是深浅对调），这一页的颜色写成了定死的颜色",
    );
    expect(made.out).not.toContain("第 4 页把主题色换了用法");
    expect([made.pages[2]!.bg_color, made.pages[3]!.bg_color]).toEqual(["#EEECE1", undefined]);
  });

  test("标题占位符和 tx1 的块放在黑底的版式上，网页和 PPTX 上都是白的", () => {
    const title = block(
      2,
      "占位符的字",
      "",
      '<a:p><a:r><a:rPr lang="zh-CN"/><a:t>标题</a:t></a:r></a:p>',
      '<p:ph type="title"/>',
    );
    const done = importDeck(
      source({}, [{ layout: 9, shapes: `${title}${block(3, "文字色块", colour("tx1"))}` }]),
    );
    const white = { 底: "000000", 占位符的字: "FFFFFF", 文字色块: "FFFFFF" };
    expect(all(web(done.dir), [white])).toEqual([white]);
    expect(all(written(done.dir), [white])).toEqual([white]);
  });
});

test("第二个母版下换了用法的版式只有占位符：底色和母版的条在网页和 PPTX 上都是原稿的颜色", () => {
  const bytes = editTemplate(source({}, SLIDES.slice(6)), {
    "ppt/slideLayouts/slideLayout13.xml": xml =>
      xml.replace(/<p:sp><p:nvSpPr><p:cNvPr id="4[123]".*?<\/p:sp>/gs, ""),
  });
  const { dir } = importDeck(bytes),
    like = [SEEN[6]!];
  expect(all([pptxSeen(filesIn(bytes), 1)], like)).toEqual(like);
  expect(all(web(dir), like)).toEqual(like);
  expect(all(written(dir), like)).toEqual(like);
});

describe("母版上写成定死颜色的东西不跟着换", () => {
  const under = ground(colour("bg1", lum(95, 2)));

  test("换了用法的版式给自己写一个底色，深浅照它的用法算；清单点出母版上没跟着换的形状", () => {
    const done = importDeck(source({ ground: under }));
    expect([
      read(done.dir, "deck.forge").master.bg_color,
      layouts(done.dir)[BARE].bg_color,
      layouts(done.dir)[LIGHT].bg_color,
    ]).toEqual(["#F7F7F7", "#050505", undefined]);
    const was = filesIn(source({ ground: under })),
      grounds = [0, 1, 4].map(k => pptxSeen(was, k + 1).底!);
    expect(grounds).toEqual(["1F497D", "050505", "F7F7F7"]);
    expect([0, 1, 4].map(k => web(done.dir)[k]!.底!)).toEqual(grounds);
    expect([0, 1, 4].map(k => written(done.dir)[k]!.底!)).toEqual(grounds);
    for (const name of [DARK, BARE])
      expect(done.out).toContain(
        `模板版式「${name}」把主题色换了用法（多半是深浅对调）。母版上的「母版淡条」是定死的颜色，在这个版式上不跟着换`,
      );
    expect(done.out).not.toContain(`模板版式「${LIGHT}」把主题色换了用法`);
  });

  test("母版上没有这样的形状就不说", () => {
    expect(importDeck(source({ gray: false })).out).not.toContain("在这个版式上不跟着换");
  });
});

test("换成了母版没有的颜色：这个名字不进 color_map，清单里说；模板自己的东西写成颜色，网页和 PPTX 都对", () => {
  const map = USUAL.replace("a:overrideClrMapping", "p:clrMap").replace(
    'bg2="lt2" tx2="dk2"',
    'bg2="lt1" tx2="dk1"',
  );
  const how = { map, dark: SWAP, second: false },
    done = importDeck(source(how, SLIDES.slice(0, 1)));
  const seen = pptxSeen(filesIn(source(how, SLIDES.slice(0, 1))), 1),
    kept = { ...seen };
  delete kept.母版淡条;
  expect(kept).toMatchObject({ 底: "1F497D", 版式浅块: "EEECE1", 文字色块: "FFFFFF" });
  expect(layouts(done.dir)[DARK]).toMatchObject({
    color_map: { tx1: "bg1", bg1: "tx1" },
    bg_color: "#1F497D",
  });
  expect(done.out).toContain(
    `模板版式「${DARK}」把主题色 #tx2、#bg2 换成了母版没有的颜色，稿子里写不出来`,
  );
  const drawn = web(done.dir)[0]!;
  expect([drawn.底, drawn.版式浅块, drawn.文字色块, drawn.渐变块]).toEqual([
    kept.底!,
    kept.版式浅块!,
    kept.文字色块!,
    kept.渐变块!,
  ]);
  expect(only(written(done.dir)[0]!, kept)).toEqual(kept);
});

describe("以前导入的稿子没有 color_map", () => {
  const OLD_WEB = {
    底: "EEECE1",
    母版竖条: "1F497D",
    母版淡条: "D9D9D9",
    版式灰线: "000000",
    版式浅块: "1F497D",
    版式的字: "000000",
    版式主色块: "4F81BD",
    占位符的字: "000000",
    淡一点的块: "FFFFFF",
    渐变块: "000000>EEECE1",
    文字色块: "000000",
  };
  const OLD_PPTX = {
    底: "1F497D",
    母版竖条: "EEECE1",
    母版淡条: "D9D9D9",
    版式灰线: "000000",
    版式浅块: "EEECE1",
    版式的字: "FFFFFF",
    版式主色块: "4F81BD",
    占位符的字: "FFFFFF",
    淡一点的块: "FFFFFF",
    渐变块: "FFFFFF>1F497D",
    文字色块: "FFFFFF",
  };
  const BARE_WEB = { 底: "FFFFFF", 母版竖条: "1F497D", 母版淡条: "D9D9D9", 文字色块: "000000" },
    BARE_PPTX = { 底: "000000", 母版竖条: "EEECE1", 母版淡条: "D9D9D9", 文字色块: "FFFFFF" };
  const OLD_NIGHT = {
    底: "FAFAFA",
    第二母版条: "1F497D",
    占位符的字: "131313",
    淡一点的块: "FAFAFA",
    文字色块: "131313",
  };

  function old(): string {
    const dir = copyOf(made.dir);
    const dark = (value: Raw): Raw =>
      JSON.parse(JSON.stringify(value).replaceAll("#FAFAFA", "#131313"));
    change(dir, "deck.forge", raw => {
      for (const name of [DARK, BARE, NIGHT]) delete raw.layouts[name].color_map;
      raw.layouts[DARK].zh[0].stroke = "#000000";
      const night = raw.layouts[NIGHT],
        at = (from: number) => night.zh.findIndex((b: Raw) => b.from === from);
      night.bg_color = "#FAFAFA";
      night.zh[at(33)].fill = "#1F497D";
      night.zh[at(43)] = dark(night.zh[at(43)]);
      night.zh[at(42)].fill = "#FAFAFA";
    });
    const files = pagesIn(dir);
    change(dir, files[0]!, raw => void (raw.zh.blocks[1].fill = "#FFFFFF"));
    change(dir, files[3]!, raw => {
      raw.bg_color = "#1F497D";
      raw.zh.blocks[0].fill = "#FFFFFF";
    });
    change(dir, files[6]!, raw => {
      raw.zh.blocks = raw.zh.blocks.map(dark);
      raw.zh.blocks[1].fill = "#FAFAFA";
    });
    return dir;
  }

  test("网页和 PPTX 的颜色和以前一样", () => {
    const dir = old(),
      like = [OLD_WEB, BARE_WEB, OLD_NIGHT];
    expect(
      all(
        [0, 1, 6].map(k => web(dir)[k]!),
        like,
      ),
    ).toEqual(like);
    expect(
      all(
        [0, 1, 6].map(k => written(dir)[k]!),
        like,
      ),
    ).toEqual([OLD_PPTX, BARE_PPTX, OLD_NIGHT]);
  });

  test("重新导入模板（--replace）以后，版式写上 color_map，用它的页变成原稿的颜色，清单列出这些页", () => {
    const dir = old(),
      shell = read(dir, "deck.json").pptx.template;
    const asked = forge(dir, "import-template", shell),
      before = readFileSync(join(dir, "deck.forge"), "utf8");
    expect(asked.out).toContain(
      `版式「${DARK}」的主题色换了用法（多半是深浅对调），用它的页跟着变：page、page-3、page-4`,
    );
    expect(readFileSync(join(dir, "deck.forge"), "utf8")).toBe(before);
    const done = forge(dir, "import-template", shell, "--replace");
    expect(done.out).toContain(
      `注意，版式「${BARE}」的主题色换了用法（多半是深浅对调），用它的页跟着变：page-2。写主题色名字的块会变，写死颜色的块不变，逐页看一遍`,
    );
    const { [DARK]: dark, [BARE]: bare, [NIGHT]: night, [SAME]: same } = layouts(dir);
    expect([dark.color_map, bare.color_map, night.color_map, same.color_map]).toEqual([
      MAP,
      MAP,
      MAP,
      undefined,
    ]);
    const { 淡一点的块: _, ...first } = SEEN[0]!;
    expect(all(web(dir).slice(0, 2), [first, SEEN[1]!])).toEqual([first, SEEN[1]!]);
    expect(all(written(dir).slice(0, 2), [first, SEEN[1]!])).toEqual([first, SEEN[1]!]);
    expect(forge(dir, "import-template", shell, "--replace").out).not.toContain("逐页看一遍");
  });
});

describe("版式的增减", () => {
  const act = (dir: string, ...steps: Raw[]) => {
    const shown = new Shown(dir);
    for (const step of steps)
      edit(
        dir,
        {
          file: "deck.forge",
          rev: editState(dir, shown).revs["deck.forge"]!,
          ...step,
        } as Parameters<typeof edit>[1],
        shown,
      );
  };

  test("复制出来的版式照原来的换，自己建的不换；网页和 PPTX 一样", () => {
    const dir = copyOf(made.dir);
    act(
      dir,
      { op: "layout-copy", layout: DARK, value: "深色 副本" },
      { op: "layout-add", layout: DARK, value: "我建的" },
      { op: "rename", layout: BARE, value: "图片页" },
    );
    expect([
      layouts(dir)["深色 副本"].color_map,
      layouts(dir)["我建的"].color_map,
      layouts(dir)["图片页"].color_map,
    ]).toEqual([MAP, undefined, MAP]);
    for (const layout of ["深色 副本", "我建的", "图片页"])
      add(dir, {
        layout,
        zh: { blocks: [{ ...INK, id: `b${layout.length}${layout.charCodeAt(0)}` }] },
      });
    const { 占位符的字: _1, 淡一点的块: _2, 渐变块: _3, ...copied } = SEEN[0]!,
      plain = { 底: "FFFFFF", 母版竖条: "1F497D", 文字色块: "000000" },
      like = [copied, plain, SEEN[1]!];
    expect(all(web(dir).slice(-3), like)).toEqual(like);
    expect(all(written(dir).slice(-3), like)).toEqual(like);
  });

  test("复制、改名、删掉以后撤销和重做，color_map 都还在", () => {
    const dir = copyOf(made.dir),
      copy = "深色 副本",
      maps = () => [BARE, "图片页", copy].map(name => layouts(dir)[name]?.color_map ?? null);
    return served(dir, async url => {
      const post = async (path: string, body: Raw = {}) =>
        expect(
          (await fetch(`${url}api/${path}`, { method: "POST", body: JSON.stringify(body) })).status,
        ).toBe(200);
      const change = async (step: Raw) =>
        post("edit", {
          file: "deck.forge",
          rev: ((await (await fetch(`${url}api/edit`)).json()) as Raw).revs["deck.forge"],
          ...step,
        });
      await change({ op: "layout-copy", layout: DARK, value: copy });
      await change({ op: "rename", layout: BARE, value: "图片页" });
      await change({ op: "layout-del", layout: copy });
      expect(maps()).toEqual([null, MAP, null]);
      await post("undo");
      expect(maps()).toEqual([null, MAP, MAP]);
      await post("undo");
      await post("undo");
      expect(maps()).toEqual([MAP, null, null]);
      await post("redo");
      await post("redo");
      expect(maps()).toEqual([null, MAP, MAP]);
    });
  });

  test("模板自带的空白版式换了用法：没选版式的页、自己建的版式都不换", () => {
    const dir = importDeck(source({ blank: SWAP })).dir;
    act(dir, { op: "layout-add", value: "我建的" });
    add(dir, { zh: { blocks: [INK] } });
    add(dir, { layout: "我建的", zh: { blocks: [{ ...INK, id: "mine2" }] } });
    const plain = { 底: "FFFFFF", 母版竖条: "1F497D", 文字色块: "000000" };
    expect(all(web(dir).slice(-2), [plain, plain])).toEqual([plain, plain]);
    expect(all(written(dir).slice(-2), [plain, plain])).toEqual([plain, plain]);
    const files = pptx(dir);
    expect([8, 9].map(slide => overrideIn(layoutOf(files, slide)))).toEqual([undefined, undefined]);
  });

  test("自己建的版式也能写 color_map：PPTX 里写成一样的换法", () => {
    const dir = copyOf(made.dir);
    change(
      dir,
      "deck.forge",
      raw =>
        void (raw.layouts["我建的"] = {
          from: null,
          color_map: { bg1: "tx1", tx1: "bg1" },
          zh: [],
        }),
    );
    add(dir, {
      layout: "我建的",
      zh: { blocks: [INK, { ...INK, id: "mine2", bbox: [340, 200, 30, 40], fill: "#tx2" }] },
    });
    const like = { 底: "000000", 母版竖条: "1F497D", 文字色块: "FFFFFF", 淡一点的块: "1F497D" };
    expect(all(web(dir).slice(-1), [like])).toEqual([like]);
    expect(all(written(dir).slice(-1), [like])).toEqual([like]);
  });

  test("fmt、build 都认得 color_map，fmt 不改它；写错了说清楚怎么写", () => {
    const dir = copyOf(made.dir);
    expect(forge(dir, "fmt").code).toBe(0);
    expect(layouts(dir)[DARK].color_map).toEqual(MAP);
    change(dir, "deck.forge", raw => void (raw.layouts[DARK].color_map = { bg1: "黑" }));
    expect(forge(dir, "build").err).toContain(
      `layouts.${DARK} 的 color_map 要写哪个主题色显示成哪个`,
    );
    change(dir, "deck.forge", raw => {
      raw.layouts[DARK].color_map = MAP;
      raw.master.color_map = MAP;
    });
    expect(forge(dir, "build").err).toContain("不能写 color_map，它写在版式里");
  });
});

describe.skipIf(!hasChrome())("版式把主题色换了用法（真浏览器）", () => {
  let chrome: Chrome, session: string;
  const run = (js: string) => evaluate(chrome, session, js);
  const ui = new Ui(run);
  const PAINTED = `((root, pick = '.b') => {
    const hex = value => value.match(/[\\d.]+/g).slice(0, 3).map(n => Math.round(n).toString(16).padStart(2, '0')).join('').toUpperCase();
    const inked = b => {
      const node = [...b.querySelectorAll('svg.g > path, svg.g > line')].pop(), stops = [...b.querySelectorAll('stop')].map(stop => hex(getComputedStyle(stop).stopColor));
      if (stops.length) return stops[0] + '>' + stops.at(-1);
      const { fill, stroke } = node ? getComputedStyle(node) : { fill: 'none', stroke: 'none' };
      return hex(node && node.tagName === 'line' ? stroke : fill !== 'none' ? fill : getComputedStyle(b.querySelector('.p span')).color);
    };
    const labels = ${JSON.stringify(LABELS)};
    return { 底: hex(getComputedStyle(root).backgroundColor), ...Object.fromEntries([...root.querySelectorAll(pick)].filter(b => labels[parseFloat(b.style.left) / 2]).map(b => [labels[parseFloat(b.style.left) / 2], inked(b)])) };
  })`;
  const painted = (root = "window.DECK.current().el", pick = ".b") =>
    run(`${PAINTED}(${root}, ${JSON.stringify(pick)})`) as Promise<Colours>;
  const visit = async (url: string, ready: string) => {
    await run(`window.oldPage = true`);
    await chrome.call("Page.navigate", { url }, session);
    await until("页面拼好", () =>
      run(
        `!window.oldPage && document.readyState === 'complete' && !!window.DECK && ${ready}`,
      ).catch(midReload),
    );
  };
  const show = (dir: string) => {
    const done = forge(dir, "build", dir, "--final");
    expect([done.code, done.err]).toEqual([0, ""]);
    return visit(asUri(join(dir, /已拼好 (\S+)：/.exec(done.out)![1]!)), "!!window.DECK.stepAt");
  };
  const edited = (dir: string, body: () => Promise<void>) =>
    served(dir, async url => {
      await visit(url, `!!window.DECK.ed && ${editing}`);
      await body();
    });

  beforeAll(async () => {
    chrome = Chrome.open(tempDir("forge-colours-chrome-"));
    session = await openPage(chrome);
    await chrome.call(
      "Emulation.setDeviceMetricsOverride",
      { width: 1280, height: 800, deviceScaleFactor: 2, mobile: false },
      session,
    );
    await chrome.call(
      "Emulation.setEmulatedMedia",
      { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] },
      session,
    );
  });
  afterAll(async () => {
    await chrome?.close();
  });

  test("放映的网页上，每一页画出来的颜色和原稿一样；总览里也一样", async () => {
    await show(made.dir);
    for (const [k, like] of SEEN.entries()) {
      await run(`window.DECK.show(${k})`);
      expect(only(await painted(), like)).toEqual(like);
    }
    await run(
      `document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))`,
    );
    expect(only(await painted(`${overviewSlides}[0]`), SEEN[0]!)).toEqual(SEEN[0]!);
  });

  test("平滑切换到没换的版式：上一页的块从自己的颜色变过去，只在上一页的块淡出时颜色不变", async () => {
    const dir = copyOf(made.dir),
      at = (t: number) =>
        run(`document.getAnimations().forEach(a => { a.pause(); a.currentTime = ${t}; })`);
    writeFileSync(
      join(dir, pagesIn(dir)[1]!),
      JSON.stringify({
        layout: LIGHT,
        transition: "morph",
        zh: { blocks: [{ ...INK, id: "b5" }] },
      }),
    );
    await show(dir);
    await run(
      `document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))`,
    );
    const ghosts = async () => only(await painted(undefined, ":scope > .fz-ghost.b"), gone);
    const gone = {
      占位符的字: "FFFFFF",
      版式浅块: "EEECE1",
      版式的字: "FFFFFF",
      母版竖条: "EEECE1",
    };
    await at(0);
    expect([(await painted())["文字色块"], await ghosts()]).toEqual(["FFFFFF", gone]);
    await at(500);
    expect(["FFFFFF", "000000"]).not.toContain((await painted())["文字色块"]!);
    expect(await ghosts()).toEqual(gone);
    await at(999.99);
    expect((await painted())["文字色块"]).toBe("000000");
    await run(`document.getAnimations().forEach(a => a.play())`);
    await until("放完", () =>
      run(
        `document.querySelectorAll('.fz-ghost, .fz-gone').length + document.getAnimations().length === 0`,
      ),
    );
    expect(only(await painted(), SEEN[4]!)).toEqual(SEEN[4]!);
  });

  test("改稿时：色板是这一页的颜色；换了版式，页面和色板一起换；母版视图里版式照自己的换法画", () => {
    const dir = copyOf(made.dir);
    const swatches = async () => {
      await run(
        `(() => { const D = window.DECK; D.shell.select([D.current().el.querySelector('.b[data-id^="b5"]')]); })()`,
      );
      await ui.command("fill-menu");
      const seen = await run(
        `Object.fromEntries([...document.querySelectorAll('#fe-pop.open .fe-swatch')].map(n => [n.title, getComputedStyle(n).backgroundColor.match(/\\d+/g).map(v => (+v).toString(16).padStart(2, '0')).join('').toUpperCase()]))`,
      );
      await ui.command("fill-menu");
      return only(seen, MAP);
    };
    return edited(dir, async () => {
      expect([await swatches(), only(await painted(), SEEN[0]!)]).toEqual([
        { tx1: "FFFFFF", bg1: "000000", tx2: "EEECE1", bg2: "1F497D" },
        SEEN[0]!,
      ]);
      await ui.command("page-layout-change", LIGHT);
      await until("换好版式", async () => (await painted())["底"] === "FFFFFF");
      expect([
        await swatches(),
        only(await painted(), { 文字色块: 0, 渐变块: 0, 占位符的字: 0 }),
      ]).toEqual([
        { tx1: "000000", bg1: "FFFFFF", tx2: "1F497D", bg2: "EEECE1" },
        { 文字色块: "000000", 渐变块: "000000>EEECE1", 占位符的字: "000000" },
      ]);
      await run(`window.DECK.show(1)`);
      await run(
        `document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'm', bubbles: true, cancelable: true }))`,
      );
      expect([
        await ui.inMaster(),
        await run(`window.DECK.current().el.dataset.name`),
        only(await painted(), { 底: 0, 母版竖条: 0 }),
      ]).toEqual([true, BARE, { 底: "000000", 母版竖条: "EEECE1" }]);
    });
  });
});
