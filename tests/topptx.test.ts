import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { cpSync, existsSync, mkdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, relative } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { SAMPLES as SAMPLES_FILE } from "../scripts/decks.ts";
import { Deck, hasChrome, newDeck, REPO, skipping, tempDir, upgrade, ZH, EN } from "./harness.ts";
import {
  compare,
  kind,
  norm,
  pairs,
  readPptx,
  squash,
  textStyle,
  zip,
  type Pptx,
  type Shape,
} from "./pptx.ts";

const SHOWN_PAGES = 7;
const TEST_PAGE = "转 PPT 的测试页";
const SHAPES_PAGE = "转 PPT 的形状测试页";
const LOGO = '<img data-m="logo" src="assets/mark.svg" alt="">';
const DEFAULT_GUIDES = [
  ["v", 37.5],
  ["v", 922.5],
  ["h", 34],
  ["h", 147],
  ["h", 497.5],
  ["h", 502.5],
];
const GRID = {
  "bleed-x": 100,
  "title-top": 60,
  "body-top": 300,
  "body-bottom": 980,
  "foot-top": 1000,
};
const MED = ["triangle", "med", "med"];

const NO_CHROME = hasChrome() ? "" : "没有 Chrome";

type Samples = {
  sample?: string;
  ref?: string;
  round1?: string;
  round1_ref?: string;
  sample_pptx?: Record<string, unknown>;
};

const SAMPLES: Samples = existsSync(SAMPLES_FILE)
  ? JSON.parse(readFileSync(SAMPLES_FILE, "utf8"))
  : {};
const onDisk = (p?: string) => (p ?? "").replace(/^~(?=\/|$)/, homedir());
const isDir = (p: string) => !!p && existsSync(p) && statSync(p).isDirectory();
const isFile = (p: string) => !!p && existsSync(p) && statSync(p).isFile();
const SAMPLE = onDisk(SAMPLES.sample);
const SAMPLE_REF = onDisk(SAMPLES.ref);
const ROUND1 = onDisk(SAMPLES.round1);
const ROUND1_REF = onDisk(SAMPLES.round1_ref);
const realWhy = (deck: string, ref: string, keys: string) =>
  NO_CHROME ||
  (!existsSync(SAMPLES_FILE)
    ? "没有真稿子清单 tests/samples.local.json"
    : isDir(deck) && isFile(ref)
      ? ""
      : `清单里的 ${keys} 不在`);
const SKIP = skipping("topptx.test.ts", {
  Measure: NO_CHROME,
  Render: NO_CHROME,
  Sample: realWhy(SAMPLE, SAMPLE_REF, "sample、ref"),
  Round1: realWhy(ROUND1, ROUND1_REF, "round1、round1_ref"),
});
const ROUND1_PAGES = ["02-brief", "06-method", "07-houses", "08-mxt", "13-roadmap"];

function png(w: number, h: number): Buffer {
  const row = Buffer.concat([
    Buffer.from([0]),
    Buffer.from(Array.from({ length: w }, () => [200, 80, 40]).flat()),
  ]);
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([len, body, crc]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", head),
    chunk("IDAT", deflateSync(Buffer.concat(Array.from({ length: h }, () => row)))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

type Converted = { out: string; forge: Record<string, any> };

function convert(deck: Deck, ...args: string[]): Converted {
  const out = deck.runOk("pptx", "--keep", ...args);
  const work = /^中间文件在 (.+)$/m.exec(out)?.[1];
  if (!work) throw new Error(`pptx --keep 没说中间文件在哪：\n${out}`);
  const forge = Object.fromEntries(
    [ZH, EN]
      .filter(l => existsSync(join(work, `${l}.forge`)))
      .map(l => [l, JSON.parse(readFileSync(join(work, `${l}.forge`), "utf8"))]),
  );
  return { out, forge };
}

function warnings(out: string, lang: string): string[] {
  const part = out.split(/^(?=已转好 )/m).find(p => p.split("\n")[0]!.endsWith(`（${lang}）`));
  if (!part) throw new Error(`输出里没有 ${lang} 的那一份：\n${out}`);
  return part
    .split("\n")
    .filter(l => l.startsWith("注意，"))
    .map(l => l.slice(3));
}

type Made = {
  deck: Deck;
  plain: Converted;
  presenter: Converted;
  templated: Converted;
  zh: Pptx;
  en: Pptx;
  presenterPptx: Pptx;
};
let made: Made | undefined;

function setUp(): Made {
  if (made) return made;
  const deck = newDeck({ name: "deck" });
  for (const f of ["50-pptx.html", "51-pptx-shapes.html"])
    deck.write(`pages/${f}`, readFileSync(join(REPO, "tests", "fixtures", f)));
  deck.write("assets/t-photo.png", png(800, 200));
  deck.write(
    "master.html",
    deck.read("master.html").replaceAll("</section>", `  ${LOGO}\n</section>`),
  );
  const plain = convert(deck);
  const presenter = convert(deck, "--presenter", "--lang", ZH);
  const pptx = {
    zh: readPptx(deck.path("deck.pptx")),
    en: readPptx(deck.path("deck-en.pptx")),
    presenterPptx: readPptx(deck.path("deck-presenter.pptx")),
  };
  deck.write("template.pptx", deck.bytes("deck.pptx"));
  deck.setConfig({ pptx: { template: "template.pptx" }, grid: GRID });
  const templated = convert(deck, "--lang", ZH, "-o", join(deck.tmp, "templated.pptx"));
  made = { deck, plain, presenter, templated, ...pptx };
  return made;
}

afterAll(async () => {
  await made?.deck[Symbol.asyncDispose]();
});

function* walk(blocks: any[]): Generator<any> {
  for (const b of blocks) {
    yield b;
    if (b.group) yield* walk(b.group);
  }
}

function texts(block: any): string[] {
  const paras =
    ["tbox", "rect", "text", "chevron", "home_plate"].map(k => block[k]).find(Array.isArray) ?? [];
  return paras.map((p: any) => p.runs.map((r: any) => r.text).join(""));
}

const panel = (doc: any, title: string) => doc.panels.find((p: any) => p.title === title);
const logos = (doc: any, k: number) =>
  [...walk(doc.panels[k].blocks)].filter(
    b => typeof b.image === "string" && b.image.endsWith("mark.svg"),
  ).length;

describe.skipIf(!!SKIP.Measure)("Measure", () => {
  let m: Made;
  let zh: any;
  let shapes: any;
  beforeAll(() => {
    m = setUp();
    zh = panel(m.plain.forge[ZH], TEST_PAGE);
    shapes = panel(m.plain.forge[ZH], SHAPES_PAGE);
  });

  test("显示的页一页一张", () => {
    for (const doc of Object.values(m.plain.forge)) expect(doc.panels).toHaveLength(SHOWN_PAGES);
    expect(Object.keys(m.plain.forge).sort()).toEqual([EN, ZH]);
    expect(JSON.stringify(m.plain.forge[ZH])).not.toContain("隐藏的备用页");
  });

  test("每个文件标上自己的语言", () => {
    expect(m.plain.forge[ZH].lang).toBe("zh-CN");
    expect(m.plain.forge[EN].lang).toBe("en-US");
    expect(m.plain.forge[EN].panels.at(-2).title).toBe("A test page for PPTX export");
  });

  test("默认参考线跟着出血线走", () => {
    const pairs = (doc: any) => doc.guides.map((g: any) => [g.orient, g.pos]);
    const close = (got: [string, number][], want: (string | number)[][]) => {
      expect(got).toHaveLength(6);
      got.forEach(([o, p], k) => {
        expect(o).toBe(want[k]![0] as string);
        expect(p).toBeCloseTo(want[k]![1] as number, 2);
      });
    };
    close(pairs(m.plain.forge[ZH]), DEFAULT_GUIDES);
    close(pairs(m.templated.forge[ZH]), [
      ["v", GRID["bleed-x"] / 2],
      ["v", 960 - GRID["bleed-x"] / 2],
      ...(["title-top", "body-top", "body-bottom", "foot-top"] as const).map(k => [
        "h",
        GRID[k] / 2,
      ]),
    ]);
  });

  test("标了跳过的什么都不留", () => {
    expect(JSON.stringify(m.plain.forge[ZH])).not.toContain("这段不进 PPT");
    expect(JSON.stringify(m.plain.forge[EN])).not.toContain("Not in the PPTX");
  });

  test("标了截图的和自动截图的", () => {
    const shots = [...walk(zh.blocks)].filter(
      b => typeof b.image === "string" && b.image.includes("-raster-"),
    );
    expect(shots).toHaveLength(3);
    for (const b of shots)
      expect(readFileSync(b.image).subarray(0, 4)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    const allText = [...walk(zh.blocks)].flatMap(texts);
    expect(allText).toContain("渐变底上的字");
    expect(allText).not.toContain("整块截成图");
    expect(allText).not.toContain("斜着放的字");
    const warns = warnings(m.plain.out, ZH).join("\n");
    expect(warns).toContain("渐变");
    expect(warns).toContain("旋转");
    expect(warns).not.toContain("整块截成图");
  });

  test("组合套组合", () => {
    const outer = zh.blocks.filter((b: any) => b.group);
    expect(outer).toHaveLength(1);
    const inner = outer[0].group.filter((b: any) => b.group);
    expect(inner).toHaveLength(1);
    expect(inner[0].local_coord).toBe(true);
    expect(inner[0].group.map(texts)).toContainEqual(["里层"]);
  });

  test("图片用原文件，铺满时照样裁", () => {
    const img = [...walk(zh.blocks)].find(
      b => typeof b.image === "string" && b.image.endsWith("t-photo.png"),
    );
    expect(realpathSync(img.image)).toBe(realpathSync(m.deck.path("assets/t-photo.png")));
    const [x, y, w, h] = img.clip.bbox;
    expect([w, h]).toEqual([200, 100]);
    expect(img.bbox).toEqual([x - 100, y, 400, 100]);
    expect(img.desc).toBe("横图");
  });

  test("细长的块变成线", () => {
    const lines = [...walk(zh.blocks)].filter(b => "line" in b);
    expect(lines.some(b => b.line_width === 0.75 && b.line === "0,0->300.0,0.0")).toBe(true);
  });

  test("列表是真的项目符号", () => {
    const box = [...walk(zh.blocks)].find(
      b => JSON.stringify(texts(b)) === JSON.stringify(["第一条", "第二条"]),
    );
    for (const p of box.tbox) {
      expect(p.list.type).toBe("bullet");
      expect(p.list.marker.text).toBe("•");
      expect(p.list.list_indent).toBeGreaterThan(0);
    }
    expect(box.tbox[0].space_after).toBeGreaterThan(0);
  });

  test("母版只在不用底版时画到每页上", () => {
    expect(logos(m.plain.forge[ZH], 1)).toBe(1);
    expect(logos(m.templated.forge[ZH], 1)).toBe(0);
  });

  test("边框照写的宽度", () => {
    const box = shapes.blocks.find((b: any) => b.rect === "" && b.fill === "#bg1");
    expect(box.line_width).toBe(0.75);
    expect(box.bbox.slice(2)).toEqual([149.25, 49.25]);
  });

  test("预设形状", () => {
    const pres = [...walk(shapes.blocks)].filter(b => "preset" in b);
    expect(pres.map(b => [b.preset, b.rot ?? 0])).toEqual([
      ["triangle", 0],
      ["diamond", 0],
      ["triangle", 90],
    ]);
    expect(pres[0].fill).toBe("#132555");
    expect(pres[2].bbox.slice(2)).toEqual([50, 30]);
    expect(warnings(m.plain.out, ZH).join("\n")).toContain("切出来的不是 PPT 认得的");
  });

  test("字放进形状里", () => {
    const blocks = [...walk(shapes.blocks)];
    const chev = blocks.find(b => "chevron" in b);
    expect(texts(chev)).toEqual(["诊断", "洞察"]);
    expect(chev.tip_depth).toBeCloseTo(75 / 360, 4);
    expect([chev.line_width, chev.v_alignment, chev.margin.slice(0, 2)]).toEqual([
      0.75,
      "center",
      [4, 4],
    ]);
    const dark = blocks.find(
      b => JSON.stringify(texts(b)) === JSON.stringify(["后期", "解决方案"]),
    );
    expect([dark.fill, dark.margin.slice(0, 2)]).toEqual(["#132555", [10, 10]]);
    const plate = blocks.find(
      b => JSON.stringify(texts(b)) === JSON.stringify(["前期", "清洁机器人"]),
    );
    expect([plate.fill, plate.line_width, plate.bbox.slice(2)]).toEqual(["#bg1", 0.75, [200, 75]]);
    expect(
      blocks.filter(b => "tbox" in b && texts(b).some(t => ["诊断", "后期", "前期"].includes(t))),
    ).toEqual([]);
  });

  test("被盖住的字会提醒", () => {
    const warns = warnings(m.plain.out, ZH).filter(w => w.includes("盖住"));
    expect(warns).toHaveLength(1);
    expect(warns[0]).toContain("被盖住的字");
  });

  test("箭头头是线的两端", () => {
    const blocks = shapes.blocks;
    const lines = new Map<string, any>(
      blocks.filter((b: any) => "line_ends" in b).map((b: any) => [b.line_ends.join(","), b]),
    );
    expect([...lines.keys()].sort()).toEqual(["none,triangle", "triangle,triangle"]);
    expect(blocks.filter((b: any) => "line_ends" in b)).toHaveLength(2);
    expect([
      lines.get("triangle,triangle").line,
      lines.get("triangle,triangle").line_width,
    ]).toEqual(["0,0->100.0,0.0", 1.25]);
    expect(lines.get("none,triangle").line).toBe("0,0->0.0,60.0");
    expect(blocks.filter((b: any) => "group" in b)).toEqual([]);
  });

  test("讲稿只进讲者版", () => {
    expect(
      Object.values(m.plain.forge)
        .flatMap((d: any) => d.panels)
        .filter((p: any) => p.memo),
    ).toEqual([]);
    expect(panel(m.presenter.forge[ZH], SHAPES_PAGE).memo).toBe(
      "第一段讲稿，有 粗体 和 & 号。\n第二段\v换了一行。",
    );
  });

  test("表格和图表", () => {
    const blocks = m.plain.forge[ZH].panels.flatMap((p: any) => [...walk(p.blocks)]);
    expect(blocks.some((b: any) => "table" in b)).toBe(true);
    const charts = blocks.filter((b: any) => "chart" in b).map((b: any) => b.chart);
    expect(charts.map((c: any) => c.type).sort()).toEqual(["column", "doughnut"]);
    expect(Number.isInteger(charts.find((c: any) => c.type === "column").bar_gap)).toBe(true);
  });
});

describe.skipIf(!!SKIP.Render)("Render", () => {
  let m: Made;
  beforeAll(() => {
    m = setUp();
  });

  const runs = (d: Pptx) =>
    d.slides.flatMap(s =>
      s.shapes.flatMap(sh => (sh.paras ?? []).flatMap(p => p.runs.filter(r => r.text.trim()))),
    );
  const slide = (d: Pptx, k: number): Shape[] => d.slides[k]!.shapes;
  const log = () => m.plain.out + m.presenter.out;

  test("每段字标上语言", () => {
    for (const [d, lang] of [
      [m.zh, "zh-CN"],
      [m.en, "en-US"],
    ] as const) {
      const all = runs(d);
      expect(all.length).toBeGreaterThan(0);
      for (const r of all) expect([r.text, r.lang, r.altLang]).toEqual([r.text, lang, "en-US"]);
    }
  });

  test("参考线显示出来", () => {
    expect(m.zh.guides).toHaveLength(6);
    expect(m.zh.showGuides).toBe("1");
  });

  test("原图和裁切", () => {
    const want = new Bun.CryptoHasher("md5")
      .update(m.deck.bytes("assets/t-photo.png"))
      .digest("hex")
      .slice(0, 10);
    const pic = slide(m.zh, 5).find(sh => sh.kind === "pic" && sh.image === want)!;
    expect(pic.crop!.l).toBeCloseTo(25, 1);
    expect(pic.crop!.r).toBeCloseTo(25, 1);
    expect(pic.w).toBeCloseTo(200, 1);
  });

  test("组合套组合", () => {
    expect(
      slide(m.zh, 5)
        .filter(sh => sh.kind === "grpSp")
        .map(g => g.depth)
        .sort(),
    ).toEqual([0, 1]);
  });

  test("项目符号", () => {
    const sh = slide(m.zh, 5).find(sh => sh.text === "第一条\n第二条")!;
    for (const p of sh.paras!) expect(p.buChar).toBe("•");
  });

  test("预设形状", () => {
    const got = slide(m.zh, 6)
      .filter(sh => ["triangle", "diamond", "chevron"].includes(sh.geom ?? ""))
      .map(sh => [sh.geom, sh.rot, sh.line ? sh.line[0] : null]);
    expect(got).toEqual([
      ["triangle", 0, null],
      ["diamond", 0, null],
      ["triangle", 90, null],
      ["chevron", 0, 0.75],
    ]);
    const chev = slide(m.zh, 6).find(sh => sh.geom === "chevron")!;
    expect(chev.text).toBe("诊断\n洞察");
    expect(Math.abs(chev.adj!.adj! - (75 / 150) * 100000)).toBeLessThanOrEqual(10);
  });

  test("箭头头", () => {
    const ends = slide(m.zh, 6)
      .filter(sh => sh.kind === "cxnSp" && (sh.ends ?? []).some(Boolean))
      .map(sh => JSON.stringify(sh.ends));
    expect(ends.sort()).toEqual([JSON.stringify([null, MED]), JSON.stringify([MED, MED])].sort());
  });

  test("讲稿只在讲者版里", () => {
    expect([m.zh, m.en].flatMap(d => d.slides).filter(s => s.notes)).toEqual([]);
    expect(m.presenterPptx.slides[6]!.notes).toBe(
      "第一段讲稿，有 粗体 和 & 号。\n第二段\n换了一行。",
    );
    expect(m.presenter.out).toContain("只给自己人");
  });

  test.skipIf(!Bun.which("officecli"))("三个文件都过校验", () => {
    expect(log().split("Validation passed")).toHaveLength(4);
  });

  test("底版里没有的版式名，转的时候提醒这页用了空白版式", () => {
    m.deck.setConfig({ pptx: { template: "template.pptx", layout: "没有这个版式" } });
    const out = m.deck.runOk("pptx", "--lang", ZH, "-o", join(m.deck.tmp, "no-layout.pptx"));
    m.deck.setConfig({ pptx: { template: "template.pptx" } });
    const told = out.split("\n").filter(l => l.startsWith("转 PPTX 时注意，"));
    expect(told).toHaveLength(SHOWN_PAGES);
    expect(told[0]).toBe(
      "转 PPTX 时注意，[slide 1] layout '没有这个版式' not found; used the blank layout",
    );
  });

  test("底版打不开，报一句话，退出码 1，不出文件", () => {
    m.deck.write("broken.pptx", "不是 PPTX");
    m.deck.setConfig({ pptx: { template: "broken.pptx" } });
    const out = join(m.deck.tmp, "broken-out.pptx");
    const done = m.deck.run("pptx", "--lang", ZH, "-o", out);
    m.deck.setConfig({ pptx: { template: "template.pptx" } });
    expect(done.code).toBe(1);
    expect(done.err).toStartWith("转 PPTX 出错：cannot open template ");
    expect(done.err).not.toContain("    at ");
    expect(existsSync(out)).toBe(false);
  });

  test("不认 --forge", () => {
    const done = m.deck.run("pptx", "--forge", "x");
    expect(done.code).toBe(2);
    expect(done.err).toContain("--forge");
  });
});

type Sampled = { deck: Deck; log: string; ref: Pptx; out: Pptx };

const junk = (rel: string) => basename(rel) === ".DS_Store";
const builtOutputs = (rel: string) =>
  junk(rel) ||
  (!rel.includes("/") &&
    (rel.endsWith(".pptx") || (rel.endsWith(".html") && rel !== "master.html")));

function convertSample(
  src: string,
  refPath: string,
  skip: (rel: string) => boolean,
  prepare: (deck: Deck) => void,
  ...args: string[]
): Sampled {
  const tmp = tempDir();
  mkdirSync(join(tmp, "t"));
  cpSync(src, join(tmp, "sample"), { recursive: true, filter: from => !skip(relative(src, from)) });
  const deck = new Deck(join(tmp, "sample"), tmp);
  const git = (...more: string[]) =>
    deck.git("-c", "user.name=test", "-c", "user.email=test@example.com", ...more);
  if (!deck.has(".git")) git("init", "-q");
  git("add", "-A");
  git("commit", "-q", "--allow-empty", "-m", "test");
  const up = upgrade(deck.dir);
  if (up.code !== 0) throw new Error(`升级骨架失败，退出码 ${up.code}\n${up.err || up.out}`);
  prepare(deck);
  const outPath = join(tmp, "out.pptx");
  const done = deck.run("pptx", "-o", outPath, "--lang", deck.config().langs[0], ...args);
  const log = done.out + done.err;
  if (done.code !== 0) throw new Error(`转 PPT 退出码 ${done.code}\n${log}`);
  return { deck, log, ref: readPptx(refPath), out: readPptx(outPath) };
}

function upgradeRound1(deck: Deck): void {
  for (const name of ROUND1_PAGES) {
    const file = `pages/${name}.html`;
    deck.write(
      file,
      deck
        .read(file)
        .replaceAll(' data-ppt="raster"', "")
        .replace(/(class="arrow[^"]*"[^>]*) data-ppt="group"/g, '$1 data-ppt="arrow"'),
    );
  }
  deck.write(
    "theme.css",
    deck.read("theme.css") + "\n.box>.paras{position:relative}\n.arrow>b{margin:0}\n",
  );
}

describe.skipIf(!!SKIP.Sample)("Sample", () => {
  let s: Sampled;
  beforeAll(() => {
    s = convertSample(SAMPLE, SAMPLE_REF, junk, deck =>
      deck.setConfig({ pptx: SAMPLES.sample_pptx ?? {} }),
    );
  });

  afterAll(async () => {
    await s?.deck[Symbol.asyncDispose]();
  });

  test("每个形状和对照差不到半磅", () => {
    expect(compare(s.ref, s.out)).toEqual([]);
  });

  test("版式和参考线和对照一样", () => {
    expect(s.out.slides.map(x => x.layout)).toEqual(s.ref.slides.map(x => x.layout));
    expect(s.out.guides).toEqual(s.ref.guides);
    expect(s.out.showGuides).toBe("1");
  });

  test("字和对照一样", () => {
    const paras = (d: Pptx) =>
      d.slides.map(x =>
        x.shapes
          .flatMap(sh => (sh.paras ?? []).filter(p => p.text.trim()).map(p => norm(p.text)))
          .sort(),
      );
    expect(paras(s.out)).toEqual(paras(s.ref));
  });

  test("字的样式和对照一样", () => {
    const diffs = pairs(s.ref, s.out).flatMap(([r, o]) =>
      !r.paras?.length || !o
        ? []
        : zip(textStyle(r.paras), textStyle(o.paras ?? [])).flatMap(([pa, pb]) => [
            ...(pa.lnSpc && pa.lnSpc !== pb.lnSpc
              ? [{ text: pa.text, ref: pa.lnSpc, out: pb.lnSpc }]
              : []),
            ...zip(pa.runs, pb.runs)
              .filter(([ra, rb]) => !Bun.deepEquals(ra, rb))
              .map(([ra, rb]) => ({ text: pa.text, ref: ra, out: rb })),
          ]),
    );
    expect(diffs).toEqual([]);
  });

  test("项目符号后的字从 12.9 磅开始", () => {
    const bullets = s.out.slides.flatMap(x =>
      x.shapes.flatMap(sh => (sh.paras ?? []).filter(p => p.buChar)),
    );
    expect(bullets.length).toBeGreaterThan(0);
    for (const p of bullets) {
      expect(Math.abs(Number(p.marL) / 12700 - 12.9)).toBeLessThanOrEqual(0.1);
      expect(Number(p.indent)).toBe(-Number(p.marL));
    }
  });

  test("图片用原文件，裁切和对照一样", () => {
    for (const [r, o] of pairs(s.ref, s.out)) {
      if (r.kind !== "pic") continue;
      expect(o?.image).toBe(r.image);
      for (const k of new Set([...Object.keys(r.crop ?? {}), ...Object.keys(o?.crop ?? {})])) {
        expect(Math.abs((r.crop?.[k] ?? 0) - (o?.crop?.[k] ?? 0))).toBeLessThanOrEqual(0.05);
      }
    }
  });

  test.skipIf(!Bun.which("officecli"))("过校验", () => {
    expect(s.log).toContain("Validation passed");
  });
});

describe.skipIf(!!SKIP.Round1)("Round1", () => {
  let s: Sampled;
  let ref: Pptx;
  beforeAll(() => {
    s = convertSample(ROUND1, ROUND1_REF, builtOutputs, upgradeRound1, "--presenter");
    ref = { ...s.ref, slides: s.ref.slides.filter(x => !x.hidden) };
  });

  afterAll(async () => {
    await s?.deck[Symbol.asyncDispose]();
  });

  test("形状、边线、箭头头和对照一样，对照里画成椭圆的编号圆点不比", () => {
    expect(
      compare(s.ref, s.out).filter(p => p.kind === "形状" && !p.diff.includes("ellipse")),
    ).toEqual([]);
  });

  test("预设形状和 13 根带箭头头的线都在", () => {
    const matched = pairs(ref, s.out);
    const geoms = matched
      .filter(([r]) => ["triangle", "diamond", "chevron", "homePlate"].includes(r.geom ?? ""))
      .map(([, o]) => o?.geom);
    expect(geoms.sort()).toEqual([
      ...Array(4).fill("chevron"),
      ...Array(4).fill("diamond"),
      "homePlate",
      ...Array(4).fill("triangle"),
    ]);
    const ends = matched
      .filter(([r]) => r.kind === "cxnSp" && (r.ends ?? []).some(Boolean))
      .map(([, o]) => o?.ends ?? null);
    expect(ends).toHaveLength(13);
    expect(ends).not.toContain(null);
  });

  test("带几段字的色块转出来是一个形状", () => {
    const filled = pairs(ref, s.out).filter(
      ([r]) =>
        kind(r) === "shape" && (r.paras ?? []).filter(p => p.text.trim()).length >= 2 && r.fill,
    );
    expect(filled).toHaveLength(21);
    for (const [r, o] of filled)
      expect([r.name, o && kind(o), o?.text]).toEqual([r.name, "shape", r.text]);
  });

  test("讲稿和对照一样", () => {
    expect(s.out.slides.map(x => squash(x.notes))).toEqual(ref.slides.map(x => squash(x.notes)));
    expect(s.out.slides.filter(x => x.notes)).toHaveLength(9);
  });

  test("没有字被形状盖住", () => {
    expect(s.log).not.toContain("盖住");
  });

  test.skipIf(!Bun.which("officecli"))("过校验", () => {
    expect(s.log).toContain("Validation passed");
  });
});
