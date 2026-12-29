import { describe, expect, test } from "bun:test";
import { strFromU8, unzipSync } from "fflate";
import { mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { copyDemo, hasChrome, REPO, spawn, tempDir } from "../harness.ts";
import { BRAND, makeTemplate, PNG_BASE64 } from "../template.ts";

const CLI = join(REPO, "src", "forge", "cli.ts");
type Raw = Record<string, any>;

const forge = (dir: string, ...args: string[]) => spawn([process.execPath, CLI, ...args, dir], dir);
const readJson = (path: string): Raw => JSON.parse(readFileSync(path, "utf8"));

function demo(): string {
  const dir = tempDir("forge-layers-");
  copyDemo(dir);
  return dir;
}

function parts(path: string): Record<string, string> {
  return Object.fromEntries(
    Object.entries(unzipSync(readFileSync(path)))
      .filter(([name]) => name.endsWith(".xml") || name.endsWith(".rels"))
      .map(([name, bytes]) => [name, strFromU8(bytes)]),
  );
}

const names = (xml: string) =>
  [...xml.matchAll(/<p:cNvPr id="\d+" name="([^"]*)"/g)].map(m => m[1]!).filter(Boolean);
const slide = (files: Record<string, string>, n: number) => files[`ppt/slides/slide${n}.xml`]!;

function toPptx(dir: string, lang = "zh"): Record<string, string> {
  const out = join(dir, "out.pptx");
  const done = forge(dir, "pptx", "--lang", lang, "-o", out);
  expect(done.err).toBe("");
  expect(done.code).toBe(0);
  return parts(out);
}

describe("没模板、只写了母版的稿子", () => {
  test("网页和把母版块抄到每页最前面一样，只多了 data-master", () => {
    const layered = demo(),
      copied = demo();
    const deck = readJson(join(copied, "deck.forge"));
    for (const file of readdirSync(join(copied, "pages"))) {
      const path = join(copied, "pages", file),
        page = readJson(path);
      if (page.master !== false)
        for (const lang of deck.langs)
          page[lang].blocks = [...deck.master[lang], ...page[lang].blocks];
      writeFileSync(path, JSON.stringify(page));
    }
    delete deck.master;
    writeFileSync(join(copied, "deck.forge"), JSON.stringify(deck));
    for (const args of [["build"], ["build", "--final"]]) {
      expect(forge(layered, ...args).code).toBe(0);
      expect(forge(copied, ...args).code).toBe(0);
    }
    const html = (dir: string, name: string) =>
      readFileSync(join(dir, name), "utf8")
        .replace(/<section [^>]*data-layer[\s\S]*?<\/section>/g, "")
        .replaceAll(" data-master", "")
        .replaceAll(dir.split("/").pop()!, "");
    expect(readFileSync(join(layered, "index.html"), "utf8")).toContain(
      `data-id="logo" data-master`,
    );
    for (const name of ["index.html", `${layered.split("/").pop()}.html`])
      expect(html(layered, name)).toBe(
        html(copied, name.replace(layered.split("/").pop()!, copied.split("/").pop()!)),
      );
  });

  test("PPTX 里母版块画在母版上，页上只有页面自己的块；页码字段在母版上，显示成 ‹#›", () => {
    const files = toPptx(demo());
    const master = files["ppt/slideMasters/slideMaster1.xml"]!;
    expect(names(master)).toEqual(expect.arrayContaining(["logo", "foot", "page"]));
    expect(master).toMatch(/<a:fld [^>]*type="slidenum">.*?<a:t>‹#›<\/a:t>/);
    expect(files["ppt/slideMasters/_rels/slideMaster1.xml.rels"]).toContain("../media/");
    const slides = Object.keys(files).filter(name => /^ppt\/slides\/slide\d+\.xml$/.test(name));
    for (const name of slides)
      expect(names(files[name]!)).not.toEqual(expect.arrayContaining(["logo"]));
    expect(slide(files, 1)).toContain('showMasterSp="0"');
    expect(slide(files, 2)).not.toContain("showMasterSp");
  });
});

const LAYERED = {
  schema: "deck.v1",
  width: 960,
  height: 540,
  langs: ["zh"],
  master: {
    bg_color: "#111111",
    zh: [
      { id: "mlogo", rect: "", bbox: [900, 10, 40, 20], fill: "#accent1" },
      { id: "mpage", tbox: { runs: [{ field: "page" }] }, bbox: [880, 510, 60, 16] },
    ],
  },
  layouts: {
    内页: {
      bg_color: "#222222",
      zh: [{ id: "lband", rect: "", bbox: [0, 0, 20, 540], fill: "#accent2" }],
    },
    封面: {
      master: false,
      zh: [{ id: "cover", rect: "", bbox: [0, 0, 960, 270], fill: "#accent3" }],
    },
  },
};
const own = (id: string, extra: Raw = {}) => ({
  ...extra,
  zh: { blocks: [{ id, rect: "", bbox: [100, 100, 50, 50] }] },
});
const PAGES = {
  "01-a.forge": own("a", { layout: "内页" }),
  "02-b.forge": own("b"),
  "03-c.forge": own("c", { layout: "封面" }),
  "04-d.forge": own("d", { layout: "内页", master: false }),
  "05-e.forge": own("e", { layout: "内页", bg_color: "#333333" }),
};

function layered(
  pages: Record<string, Raw> = PAGES,
  deck: Raw = LAYERED,
  json: Raw = { title: "试稿" },
): string {
  const dir = tempDir("forge-layered-");
  mkdirSync(join(dir, "pages"));
  writeFileSync(join(dir, "deck.json"), JSON.stringify(json));
  writeFileSync(join(dir, "deck.forge"), JSON.stringify(deck));
  for (const [name, page] of Object.entries(pages))
    writeFileSync(join(dir, "pages", name), JSON.stringify(page));
  return dir;
}

const all = (dir: string, name = "index.html") =>
  readFileSync(join(dir, name), "utf8").match(/<section [\s\S]*?<\/section>/g)!;
const sections = (dir: string) => all(dir).filter(s => !/^<section [^>]*data-layer/.test(s));
const layerPages = (dir: string) => all(dir).filter(s => /^<section [^>]*data-layer/.test(s));
const marks = (section: string) =>
  [
    ...section.matchAll(
      /<div class="b" data-kind="[^"]*" data-id="([^"]*)"((?: data-master)?)((?: data-layout="[^"]*")?)/g,
    ),
  ].map(m => m[1] + (m[2] ? "|母版" : "") + (m[3] ? `|${m[3].slice(14, -1)}` : ""));
const bg = (section: string) =>
  /^<section [^>]*style="background:([^"]*)"/.exec(section)?.[1] ?? null;
const layoutPart = (files: Record<string, string>, name: string) =>
  Object.keys(files).find(
    part =>
      /^ppt\/slideLayouts\/slideLayout\d+\.xml$/.test(part) &&
      files[part]!.includes(`<p:cSld name="${name}"`),
  )!;
const slideLayout = (files: Record<string, string>, n: number) =>
  `ppt/slideLayouts/${/Target="\.\.\/slideLayouts\/([^"]+)"/.exec(files[`ppt/slides/_rels/slide${n}.xml.rels`]!)![1]}`;

describe("写了版式的稿子", () => {
  test("网页上每页按母版、版式、页面的顺序画；前两层带 data-master，版式层还带 data-layout", () => {
    const dir = layered();
    expect(forge(dir, "build").code).toBe(0);
    expect(sections(dir).map(marks)).toEqual([
      ["mlogo|母版", "mpage|母版", "lband|母版|内页", "a"],
      ["mlogo|母版", "mpage|母版", "b"],
      ["cover|母版|封面", "c"],
      ["d"],
      ["mlogo|母版", "mpage|母版", "lband|母版|内页", "e"],
    ]);
  });

  test("底色先看页面，再看版式，再看母版，都没写用主题的 bg1", () => {
    const dir = layered();
    expect(forge(dir, "build").code).toBe(0);
    expect(sections(dir).map(bg)).toEqual(["#222222", "#111111", "#111111", "#222222", "#333333"]);
    const bare = layered(
      { "01-a.forge": own("a") },
      { ...LAYERED, master: { zh: [] }, layouts: {} },
    );
    expect(forge(bare, "build").code).toBe(0);
    expect(bg(sections(bare)[0]!)).toBe(null);
  });

  test("底图和底色一样按页面、版式、母版的先后取，一层里图在色上面；网页画在所有块下面，PPTX 里是真的背景；页面写 master: false 底图还在", () => {
    const deck = {
      ...LAYERED,
      master: { ...LAYERED.master, bg_image: "assets/master/sky.png" },
      layouts: {
        内页: LAYERED.layouts.内页,
        图底: {
          bg_color: "#444444",
          bg_image: "assets/master/sea.png",
          zh: [{ id: "lsea", rect: "", bbox: [0, 0, 20, 540] }],
        },
      },
    };
    const dir = layered(
      {
        "01-a.forge": own("a", { layout: "内页" }),
        "02-b.forge": own("b"),
        "03-c.forge": own("c", { master: false }),
        "04-d.forge": own("d", { layout: "图底" }),
        "05-e.forge": own("e", { layout: "图底", bg_color: "#333333" }),
      },
      deck,
    );
    mkdirSync(join(dir, "assets", "master"), { recursive: true });
    for (const name of ["sky", "sea"])
      writeFileSync(
        join(dir, "assets", "master", `${name}.png`),
        Buffer.from(PNG_BASE64, "base64"),
      );
    expect(forge(dir, "build").code).toBe(0);
    const under = (section: string) =>
      /^<section [^>]*><img [^>]*data-bg [^>]*data-(?:k|dup)="assets\/master\/([a-z]+)\.png"/.exec(
        section,
      )?.[1] ?? null;
    expect(sections(dir).map(s => [bg(s), under(s)])).toEqual([
      ["#222222", null],
      ["#111111", "sky"],
      ["#111111", "sky"],
      ["#444444", "sea"],
      ["#333333", null],
    ]);
    expect(layerPages(dir).map(under)).toEqual(["sky", null, "sea"]);
    const files = toPptx(dir);
    const image = (part: string) => {
      const id = /<p:bg><p:bgPr><a:blipFill[^>]*><a:blip r:embed="([^"]+)"/.exec(files[part]!)?.[1];
      return id
        ? new RegExp(`Id="${id}"[^>]*Target="\\.\\./media/[^"]+"`).test(
            files[part.replace(/([^/]+)$/, "_rels/$1.rels")]!,
          )
        : false;
    };
    expect([
      image("ppt/slideMasters/slideMaster1.xml"),
      image(layoutPart(files, "图底")),
      image(layoutPart(files, "内页")),
    ]).toEqual([true, true, false]);
    expect([1, 2, 3, 4].map(n => slide(files, n).includes("<p:bg>"))).toEqual([
      false,
      false,
      false,
      false,
    ]);
    expect(slide(files, 5)).toMatch(/<p:bg><p:bgPr><a:solidFill><a:srgbClr val="333333"/);
  });

  test("工作版多拼母版视图的页：母版一张、每个版式一张，照 deck.forge 的顺序；这一层的块是普通块，版式那张垫着母版", () => {
    const dir = layered();
    expect(forge(dir, "build").code).toBe(0);
    const pages = layerPages(dir);
    expect(pages.map(p => /^<section [^>]*>/.exec(p)![0])).toEqual([
      '<section class="slide" data-file="deck.forge" data-layer="master" lang="zh" style="background:#111111">',
      '<section class="slide" data-file="deck.forge" data-layer="layout" data-name="内页" lang="zh" style="background:#222222">',
      '<section class="slide" data-file="deck.forge" data-layer="layout" data-name="封面" lang="zh" style="background:#111111">',
    ]);
    expect(pages.map(marks)).toEqual([
      ["mlogo", "mpage"],
      ["mlogo|母版", "mpage|母版", "lband"],
      ["cover"],
    ]);
  });

  test("对外版和转出的 PPTX、PDF 里没有母版视图的页，页数不变", () => {
    const dir = layered();
    expect(forge(dir, "build", "--final").code).toBe(0);
    const final = readdirSync(dir).find(f => f.endsWith(".html") && f !== "index.html")!;
    expect(all(dir, final).map(p => /^<section [^>]*>/.exec(p)![0].includes("data-layer"))).toEqual(
      Array(5).fill(false),
    );
    const files = toPptx(dir);
    expect(
      Object.keys(files).filter(name => /^ppt\/slides\/slide\d+\.xml$/.test(name)),
    ).toHaveLength(5);
    if (!hasChrome()) return;
    const done = forge(dir, "pdf", "--lang", "zh", "-o", join(dir, "out.pdf"));
    expect(done.code).toBe(0);
    expect(done.out).toContain("：5 页（zh）");
  });

  test("英文页垫着的原件框上写中文名字、没起名的写「原件 7」：不算英文页还有中文；页面自己写的中文照旧提醒", () => {
    const dir = demo();
    const deck = readJson(join(dir, "deck.forge")),
      kept = [
        { id: "kept", keep: 7, bbox: [600, 60, 120, 60] },
        { id: "pic", keep: 8, name: "图片 3", bbox: [600, 140, 120, 60] },
      ];
    writeFileSync(
      join(dir, "deck.forge"),
      JSON.stringify({ ...deck, layouts: { 内页: { zh: kept, en: kept } } }),
    );
    for (const file of ["02-summary.forge", "03-stores.forge"]) {
      const path = join(dir, "pages", file),
        page = readJson(path);
      if (file === "03-stores.forge")
        page.en.blocks.push({ id: "left", tbox: "还剩中文", bbox: [56, 470, 200, 20] });
      writeFileSync(path, JSON.stringify({ layout: "内页", ...page }));
    }
    const done = forge(dir, "build");
    expect(done.code).toBe(0);
    expect(
      sections(dir)
        .filter(s => s.includes('lang="en"'))
        .some(s => s.includes(">原件 7<") && s.includes(">图片 3<")),
    ).toBe(true);
    expect(done.out.match(/还有中文：.*/g)).toEqual(["还有中文：还剩中文"]);
  });

  test("母版和版式里的块 id 重名，报中文错", () => {
    const deck = {
      ...LAYERED,
      layouts: {
        ...LAYERED.layouts,
        内页: { zh: [{ id: "mlogo", rect: "", bbox: [0, 0, 20, 540] }] },
      },
    };
    const done = forge(layered(PAGES, deck), "build");
    expect(done.code).toBe(1);
    expect(done.err).toContain(
      "deck.forge 的 zh 里，母版和版式「内页」都有 id 是 mlogo 的块。母版和各版式的块 id 不能重名，改掉一个",
    );
  });

  test("页面的 layout 写了没有的版式，报中文错，列出有哪些", () => {
    const dir = layered({ "01-a.forge": own("a", { layout: "尾页" }) });
    const done = forge(dir, "build");
    expect(done.code).toBe(1);
    expect(done.err).toContain("pages/01-a.forge 的 layout 写了「尾页」");
    expect(done.err).toContain("内页、封面");
  });

  test('PPTX 里是真的版式：版式块画在同名版式上，页挂在它选的版式上；版式和页面的 master: false 都写成 showMasterSp="0"', () => {
    const files = toPptx(layered());
    const inner = layoutPart(files, "内页"),
      cover = layoutPart(files, "封面");
    expect(names(files[inner]!).filter(name => !/Placeholder/.test(name))).toEqual(["lband"]);
    expect(files[inner]).toMatch(/<p:bg><p:bgPr><a:solidFill><a:srgbClr val="222222"/);
    expect(files[cover]).toContain('showMasterSp="0"');
    expect(files[inner]).not.toContain("showMasterSp");
    expect(names(files["ppt/slideMasters/slideMaster1.xml"]!)).toEqual(
      expect.arrayContaining(["mlogo", "mpage"]),
    );
    expect([1, 2, 3, 4, 5].map(n => slideLayout(files, n))).toEqual([
      inner,
      slideLayout(files, 2),
      cover,
      inner,
      inner,
    ]);
    expect(names(files[slideLayout(files, 2)]!).filter(name => !/Placeholder/.test(name))).toEqual(
      [],
    );
    expect([1, 2, 3, 4, 5].map(n => names(slide(files, n)))).toEqual([
      ["a"],
      ["b"],
      ["c"],
      ["d"],
      ["e"],
    ]);
    expect([1, 2, 3, 4, 5].map(n => slide(files, n).includes('showMasterSp="0"'))).toEqual([
      false,
      false,
      false,
      true,
      false,
    ]);
    for (const part of [inner, cover])
      expect(files["[Content_Types].xml"]).toContain(`PartName="/${part}"`);
    const ids = [
      ...files["ppt/slideMasters/slideMaster1.xml"]!.matchAll(/<p:sldLayoutId id="(\d+)"/g),
    ].map(m => m[1]);
    expect(new Set(ids).size).toBe(ids.length);
  });

  test("母版和版式里的上标、下标在 PPTX 里是真的上下标，字里没有多出数字", () => {
    const runs = (shift: number) => ({ runs: [{ text: "云杉" }, { text: "TM", baseline: shift }] });
    const deck = {
      ...LAYERED,
      master: { zh: [{ id: "mfoot", tbox: runs(30), bbox: [56, 500, 400, 20] }] },
      layouts: { 内页: { zh: [{ id: "lnote", tbox: runs(-25), bbox: [56, 470, 400, 20] }] } },
    };
    const files = toPptx(layered({ "01-a.forge": own("a", { layout: "内页" }) }, deck));
    const tm = (xml: string) =>
      /<a:rPr ([^>]*)\/?>(?:(?!<\/a:r>)[\s\S])*<a:t>([^<]*TM)<\/a:t>/.exec(xml)!.slice(1);
    expect(
      [files["ppt/slideMasters/slideMaster1.xml"]!, files[layoutPart(files, "内页")]!].map(tm),
    ).toEqual([
      [expect.stringContaining('baseline="30000"'), "TM"],
      [expect.stringContaining('baseline="-25000"'), "TM"],
    ]);
  });
});

describe("用客户模板当外壳", () => {
  const shell = (pages: Record<string, Raw>, layouts: Raw) => {
    const dir = layered(
      pages,
      {
        ...LAYERED,
        width: 720,
        height: 405,
        imported: "x",
        master: { zh: [{ id: "mlogo", rect: "", bbox: [600, 10, 40, 20] }] },
        layouts,
      },
      { title: "试稿", pptx: { template: "base.pptx" } },
    );
    writeFileSync(join(dir, "base.pptx"), makeTemplate());
    return dir;
  };

  test("外壳里同名的版式清掉原来的形状、照稿子重画，占位符留着；deck.forge 里没有的版式不出现", () => {
    const dir = shell(
      { "01-a.forge": own("a", { layout: BRAND }) },
      { [BRAND]: { zh: [{ id: "lband", rect: "", bbox: [0, 0, 20, 405] }] } },
    );
    const files = toPptx(dir);
    const brand = files[layoutPart(files, BRAND)]!;
    expect(names(brand).filter(name => !/^Title|Placeholder/.test(name))).toEqual(["lband"]);
    expect(brand).toContain("<p:ph");
    expect(brand).not.toContain("F7F7F7");
    expect(names(files["ppt/slideMasters/slideMaster1.xml"]!)).not.toContain("master band");
    expect(Object.keys(files).filter(part => /^ppt\/slideLayouts\/[^/]+\.xml$/.test(part))).toEqual(
      [layoutPart(files, BRAND)],
    );
  });

  test("外壳里没有同名版式就新建一个，挂在母版上；没选版式的页不带出外壳空白版式上的形状", () => {
    const dir = shell(
      { "01-a.forge": own("a", { layout: "新版式" }), "02-b.forge": own("b") },
      { 新版式: { zh: [{ id: "lnew", rect: "", bbox: [0, 0, 20, 405] }] } },
    );
    const files = toPptx(dir);
    const fresh = layoutPart(files, "新版式");
    expect(slideLayout(files, 1)).toBe(fresh);
    expect(names(files[fresh]!).filter(name => !/Placeholder/.test(name))).toEqual(["lnew"]);
    expect(files["ppt/slideMasters/_rels/slideMaster1.xml.rels"]).toContain(
      fresh.replace("ppt/slideLayouts/", ""),
    );
    const bare = files[slideLayout(files, 2)]!;
    expect(names(bare)).not.toContain("blank dot");
    expect(bare).not.toContain("<p:bg>");
    expect(Object.values(files).join("")).not.toContain('name="blank dot"');
  });

  test("网页不打开外壳文件：把它挪走，网页照样拼，和挪走之前一样", () => {
    const dir = shell({ "01-a.forge": own("a", { layout: BRAND }) }, { [BRAND]: { zh: [] } });
    expect(forge(dir, "build").code).toBe(0);
    const before = readFileSync(join(dir, "index.html"), "utf8");
    renameSync(join(dir, "base.pptx"), join(dir, "moved.pptx"));
    expect(forge(dir, "build").code).toBe(0);
    expect(readFileSync(join(dir, "index.html"), "utf8")).toBe(before);
  });
});

test("fmt 把版式里的块也整理成一块一行", () => {
  const dir = layered({ "01-a.forge": own("a", { layout: "内页" }) });
  expect(forge(dir, "fmt").code).toBe(0);
  const text = readFileSync(join(dir, "deck.forge"), "utf8");
  expect(text).toContain(
    '    "内页": {\n      "bg_color": "#222222",\n      "zh": [\n        {"id": "lband", "rect": ""',
  );
});

describe("没模板的稿子的中文字体", () => {
  const hans = (files: Record<string, string>) => {
    const theme = files["ppt/theme/theme1.xml"]!;
    return (["majorFont", "minorFont"] as const).map(
      tag =>
        /script="Hans" typeface="([^"]*)"/.exec(
          theme.slice(theme.indexOf(`<a:${tag}>`), theme.indexOf(`</a:${tag}>`)),
        )![1],
    );
  };

  test("deck.forge 写了 ea：PPTX 主题的中文脚本字体是它，网页也用它；只写了正文的，标题照旧", () => {
    const dir = layered(
      { "01-a.forge": { zh: { blocks: [{ id: "t", tbox: "中文", bbox: [0, 0, 200, 40] }] } } },
      { ...LAYERED, theme: { fonts: { minor: { ea: "测试黑体" } } } },
    );
    expect(hans(toPptx(dir))).toEqual(["微软雅黑", "测试黑体"]);
    expect(forge(dir, "build").code).toBe(0);
    expect(readFileSync(join(dir, "index.html"), "utf8")).toContain("&quot;测试黑体&quot;");
  });

  test("deck.forge 没写 ea：PPTX 主题的中文脚本字体照旧是微软雅黑", () => {
    expect(hans(toPptx(layered()))).toEqual(["微软雅黑", "微软雅黑"]);
  });
});
