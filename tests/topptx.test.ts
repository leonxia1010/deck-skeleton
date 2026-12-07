import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { hasChrome, IMPL, newDeck, REPO, ZH, EN, type Deck } from "./harness.ts";
import { readPptx, type Pptx, type Shape } from "./pptx.ts";

const SHOWN_PAGES = 7;
const TEST_PAGE = "转 PPT 的测试页";
const SHAPES_PAGE = "转 PPT 的形状测试页";
const LOGO = '<img data-m="logo" src="assets/mark.svg" alt="">';
const DEFAULT_GUIDES = [["v", 37.5], ["v", 922.5], ["h", 34], ["h", 147], ["h", 497.5], ["h", 502.5]];
const GRID = { "bleed-x": 100, "title-top": 60, "body-top": 300, "body-bottom": 980, "foot-top": 1000 };
const MED = ["triangle", "med", "med"];
const SETUP_TIMEOUT = 300_000;

function hasPptxForge(): boolean {
  const named = [process.env.PPTX_FORGE, Bun.which("pptx-forge"), join(homedir(), "Documents/DevSpace/Projects/pptx-forge")];
  return named.some(c => {
    if (!c || !existsSync(c)) return false;
    if (statSync(c).isFile()) return true;
    return existsSync(join(c, "pyproject.toml")) && !!Bun.which("uv");
  });
}

const READY = hasChrome() && (IMPL !== "python" || hasPptxForge());

function png(w: number, h: number): Buffer {
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: w }, () => [200, 80, 40]).flat())]);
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
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", head),
    chunk("IDAT", deflateSync(Buffer.concat(Array.from({ length: h }, () => row)))), chunk("IEND", Buffer.alloc(0))]);
}

type Converted = { out: string; forge: Record<string, any> };

function convert(deck: Deck, ...args: string[]): Converted {
  const out = deck.runOk("pptx", "--keep", ...args);
  const work = /^中间文件在 (.+)$/m.exec(out)?.[1];
  if (!work) throw new Error(`pptx --keep 没说中间文件在哪：\n${out}`);
  const forge = Object.fromEntries([ZH, EN].filter(l => existsSync(join(work, `${l}.forge`))).map(l => [l, JSON.parse(readFileSync(join(work, `${l}.forge`), "utf8"))]));
  return { out, forge };
}

function warnings(out: string, lang: string): string[] {
  const part = out.split(/^(?=已转好 )/m).find(p => p.split("\n")[0]!.endsWith(`（${lang}）`));
  if (!part) throw new Error(`输出里没有 ${lang} 的那一份：\n${out}`);
  return part.split("\n").filter(l => l.startsWith("注意，")).map(l => l.slice(3));
}

type Made = { deck: Deck; plain: Converted; presenter: Converted; templated: Converted; zh: Pptx; en: Pptx; presenterPptx: Pptx };
let made: Made | undefined;

function setUp(): Made {
  if (made) return made;
  const deck = newDeck({ name: "deck" });
  for (const f of ["50-pptx.html", "51-pptx-shapes.html"]) deck.write(`pages/${f}`, readFileSync(join(REPO, "tests", "fixtures", f)));
  deck.write("assets/t-photo.png", png(800, 200));
  deck.write("master.html", deck.read("master.html").replaceAll(`<!-- ${LOGO} -->`, LOGO));
  const plain = convert(deck);
  const presenter = convert(deck, "--presenter", "--lang", ZH);
  const pptx = { zh: readPptx(deck.path("deck.pptx")), en: readPptx(deck.path("deck-en.pptx")), presenterPptx: readPptx(deck.path("deck-presenter.pptx")) };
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
  const paras = ["tbox", "rect", "text", "chevron", "home_plate"].map(k => block[k]).find(Array.isArray) ?? [];
  return paras.map((p: any) => p.runs.map((r: any) => r.text).join(""));
}

const panel = (doc: any, title: string) => doc.panels.find((p: any) => p.title === title);
const logos = (doc: any, k: number) => [...walk(doc.panels[k].blocks)].filter(b => typeof b.image === "string" && b.image.endsWith("mark.svg")).length;

describe.skipIf(!READY)("Measure", () => {
  let m: Made;
  let zh: any;
  let shapes: any;
  beforeAll(() => {
    m = setUp();
    zh = panel(m.plain.forge[ZH], TEST_PAGE);
    shapes = panel(m.plain.forge[ZH], SHAPES_PAGE);
  }, SETUP_TIMEOUT);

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
    close(pairs(m.templated.forge[ZH]), [["v", GRID["bleed-x"] / 2], ["v", 960 - GRID["bleed-x"] / 2], ...(["title-top", "body-top", "body-bottom", "foot-top"] as const).map(k => ["h", GRID[k] / 2])]);
  });

  test("标了跳过的什么都不留", () => {
    expect(JSON.stringify(m.plain.forge[ZH])).not.toContain("这段不进 PPT");
    expect(JSON.stringify(m.plain.forge[EN])).not.toContain("Not in the PPTX");
  });

  test("标了截图的和自动截图的", () => {
    const shots = [...walk(zh.blocks)].filter(b => typeof b.image === "string" && b.image.includes("-raster-"));
    expect(shots).toHaveLength(3);
    for (const b of shots) expect(readFileSync(b.image).subarray(0, 4)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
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
    const img = [...walk(zh.blocks)].find(b => typeof b.image === "string" && b.image.endsWith("t-photo.png"));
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
    const box = [...walk(zh.blocks)].find(b => JSON.stringify(texts(b)) === JSON.stringify(["第一条", "第二条"]));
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
    const box = shapes.blocks.find((b: any) => b.rect === "" && b.fill === "#FFFFFF");
    expect(box.line_width).toBe(0.75);
    expect(box.bbox.slice(2)).toEqual([149.25, 49.25]);
  });

  test("预设形状", () => {
    const pres = [...walk(shapes.blocks)].filter(b => "preset" in b);
    expect(pres.map(b => [b.preset, b.rot ?? 0])).toEqual([["triangle", 0], ["diamond", 0], ["triangle", 90]]);
    expect(pres[0].fill).toBe("#132555");
    expect(pres[2].bbox.slice(2)).toEqual([50, 30]);
    expect(warnings(m.plain.out, ZH).join("\n")).toContain("切出来的不是 PPT 认得的");
  });

  test("字放进形状里", () => {
    const blocks = [...walk(shapes.blocks)];
    const chev = blocks.find(b => "chevron" in b);
    expect(texts(chev)).toEqual(["诊断", "洞察"]);
    expect(chev.tip_depth).toBeCloseTo(75 / 360, 4);
    expect([chev.line_width, chev.v_alignment, chev.margin.slice(0, 2)]).toEqual([0.75, "center", [4, 4]]);
    const dark = blocks.find(b => JSON.stringify(texts(b)) === JSON.stringify(["后期", "解决方案"]));
    expect([dark.fill, dark.margin.slice(0, 2)]).toEqual(["#132555", [10, 10]]);
    const plate = blocks.find(b => JSON.stringify(texts(b)) === JSON.stringify(["前期", "清洁机器人"]));
    expect([plate.fill, plate.line_width, plate.bbox.slice(2)]).toEqual(["#FFFFFF", 0.75, [200, 75]]);
    expect(blocks.filter(b => "tbox" in b && texts(b).some(t => ["诊断", "后期", "前期"].includes(t)))).toEqual([]);
  });

  test("被盖住的字会提醒", () => {
    const warns = warnings(m.plain.out, ZH).filter(w => w.includes("盖住"));
    expect(warns).toHaveLength(1);
    expect(warns[0]).toContain("被盖住的字");
  });

  test("箭头头是线的两端", () => {
    const blocks = shapes.blocks;
    const lines = new Map<string, any>(blocks.filter((b: any) => "line_ends" in b).map((b: any) => [b.line_ends.join(","), b]));
    expect([...lines.keys()].sort()).toEqual(["none,triangle", "triangle,triangle"]);
    expect(blocks.filter((b: any) => "line_ends" in b)).toHaveLength(2);
    expect([lines.get("triangle,triangle").line, lines.get("triangle,triangle").line_width]).toEqual(["0,0->100.0,0.0", 1.25]);
    expect(lines.get("none,triangle").line).toBe("0,0->0.0,60.0");
    expect(blocks.filter((b: any) => "group" in b)).toEqual([]);
  });

  test("讲稿只进讲者版", () => {
    expect(Object.values(m.plain.forge).flatMap((d: any) => d.panels).filter((p: any) => p.memo)).toEqual([]);
    expect(panel(m.presenter.forge[ZH], SHAPES_PAGE).memo).toBe("第一段讲稿，有 粗体 和 & 号。\n第二段\v换了一行。");
  });

  test("表格和图表", () => {
    const blocks = m.plain.forge[ZH].panels.flatMap((p: any) => [...walk(p.blocks)]);
    expect(blocks.some((b: any) => "table" in b)).toBe(true);
    const charts = blocks.filter((b: any) => "chart" in b).map((b: any) => b.chart);
    expect(charts.map((c: any) => c.type).sort()).toEqual(["column", "doughnut"]);
    expect(Number.isInteger(charts.find((c: any) => c.type === "column").bar_gap)).toBe(true);
  });
});

describe.skipIf(!READY)("Render", () => {
  let m: Made;
  beforeAll(() => {
    m = setUp();
  }, SETUP_TIMEOUT);

  const runs = (d: Pptx) => d.slides.flatMap(s => s.shapes.flatMap(sh => (sh.paras ?? []).flatMap(p => p.runs.filter(r => r.text.trim()))));
  const slide = (d: Pptx, k: number): Shape[] => d.slides[k]!.shapes;
  const log = () => m.plain.out + m.presenter.out;

  test("每段字标上语言", () => {
    for (const [d, lang] of [[m.zh, "zh-CN"], [m.en, "en-US"]] as const) {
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
    const want = new Bun.CryptoHasher("md5").update(m.deck.bytes("assets/t-photo.png")).digest("hex").slice(0, 10);
    const pic = slide(m.zh, 5).find(sh => sh.kind === "pic" && sh.image === want)!;
    expect(pic.crop!.l).toBeCloseTo(25, 1);
    expect(pic.crop!.r).toBeCloseTo(25, 1);
    expect(pic.w).toBeCloseTo(200, 1);
  });

  test("组合套组合", () => {
    expect(slide(m.zh, 5).filter(sh => sh.kind === "grpSp").map(g => g.depth).sort()).toEqual([0, 1]);
  });

  test("项目符号", () => {
    const sh = slide(m.zh, 5).find(sh => sh.text === "第一条\n第二条")!;
    for (const p of sh.paras!) expect(p.buChar).toBe("•");
  });

  test("预设形状", () => {
    const got = slide(m.zh, 6).filter(sh => ["triangle", "diamond", "chevron"].includes(sh.geom ?? "")).map(sh => [sh.geom, sh.rot, sh.line ? sh.line[0] : null]);
    expect(got).toEqual([["triangle", 0, null], ["diamond", 0, null], ["triangle", 90, null], ["chevron", 0, 0.75]]);
    const chev = slide(m.zh, 6).find(sh => sh.geom === "chevron")!;
    expect(chev.text).toBe("诊断\n洞察");
    expect(Math.abs(chev.adj!.adj! - (75 / 150) * 100000)).toBeLessThanOrEqual(10);
  });

  test("箭头头", () => {
    const ends = slide(m.zh, 6).filter(sh => sh.kind === "cxnSp" && (sh.ends ?? []).some(Boolean)).map(sh => JSON.stringify(sh.ends));
    expect(ends.sort()).toEqual([JSON.stringify([null, MED]), JSON.stringify([MED, MED])].sort());
  });

  test("讲稿只在讲者版里", () => {
    expect([m.zh, m.en].flatMap(d => d.slides).filter(s => s.notes)).toEqual([]);
    expect(m.presenterPptx.slides[6]!.notes).toBe("第一段讲稿，有 粗体 和 & 号。\n第二段\n换了一行。");
    expect(m.presenter.out).toContain("只给自己人");
  });

  test.skipIf(!Bun.which("officecli"))("三个文件都过校验", () => {
    expect(log().split("Validation passed")).toHaveLength(4);
  });
});
