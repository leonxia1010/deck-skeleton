import { describe, expect, test } from "bun:test";
import { strFromU8, unzipSync } from "fflate";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, extname, join, posix } from "node:path";
import { draw } from "../../src/forge/compare.ts";
import { fromPair, PAIR_SIZE } from "../../src/forge/metafile.ts";
import { writePng } from "../../src/forge/png.ts";
import {
  type Done,
  NO_OFFICE,
  office,
  REPO,
  running,
  skipping,
  spawn,
  tempDir,
  until,
} from "../harness.ts";
import {
  type Bitmap,
  comment,
  drawing,
  emf,
  emfPlus,
  floats,
  type Mark,
  plus,
  type Plus,
  record,
  wmf,
} from "../metafile.ts";
import { pixels } from "../png.ts";
import { exportDeck, FORGE_CLI, importDeck, type Imported, type Raw } from "../roundtrip.ts";
import { picture, rel, type SlideXml, sp, withSlides, xfrm } from "../slides.ts";
import { BRAND, editTemplate, makeTemplate, NIGHT, PNG_BASE64, twoMasters } from "../template.ts";
import { tiff } from "../tiff.ts";
import { LANGS, ownRepo, rewrite, Service, SUMMARY } from "./service.ts";

type Rgba = readonly [r: number, g: number, b: number, a: number];
type Media = Readonly<Record<string, Uint8Array>>;

const OFFICE = office();
const SKIP = skipping("metafile.test.ts", { 真的画: OFFICE ? "" : "这台电脑上没有 LibreOffice" });
const PNG = Uint8Array.from(atob(PNG_BASE64), char => char.charCodeAt(0));
const TYPES =
  '<Default Extension="emf" ContentType="image/x-emf"/><Default Extension="wmf" ContentType="image/x-wmf"/><Default Extension="png" ContentType="image/png"/>';
const MISSING = "这台电脑上没有 LibreOffice。装了以后再导入一次就会搬";
const CLEAR: Rgba = [0, 0, 0, 0],
  RED: Rgba = [255, 0, 0, 255],
  WHITE: Rgba = [255, 255, 255, 255];
const digest = (bytes: Uint8Array): string =>
  createHash("sha256").update(bytes).digest("hex").slice(0, 12);
const shown = (colour: ArrayLike<number>): number[] =>
  colour[3] ? Array.from(colour) : [...CLEAR];

const MARKS: readonly Mark[] = [
  { shape: "rect", box: [20, 20, 100, 80], fill: [255, 0, 0] },
  { shape: "ellipse", box: [120, 20, 180, 80], fill: [255, 255, 255] },
];
const block = (red: number): readonly Mark[] => [
  { shape: "rect", box: [20, 20, 180, 80], fill: [red, 0, 0] },
];
const BITMAP: Bitmap = {
  width: 20,
  height: 10,
  pixels: Array.from(
    { length: 200 },
    (_, k) =>
      ([RED, [0, 255, 0, 128], [255, 255, 255, 51], CLEAR, [10, 20, 30, 255]] as const)[k % 5]!,
  ),
};

const media = (files: Media) =>
  Object.fromEntries(
    Object.entries(files).map(
      ([name, bytes]) => [`ppt/media/${name}`, Uint8Array.from(bytes)] as const,
    ),
  );
const embed = (id: string, name: string) => rel(id, "image", `../media/${name}`);
const back = (id: string) =>
  `<p:bg><p:bgPr><a:blipFill><a:blip r:embed="${id}"/><a:stretch><a:fillRect/></a:stretch></a:blipFill><a:effectLst/></p:bgPr></p:bg>`;
const filled = (id: number, name: string, at: readonly number[], rId: string) =>
  sp(
    id,
    name,
    `${xfrm(at)}<a:prstGeom prst="roundRect"><a:avLst/></a:prstGeom><a:blipFill><a:blip r:embed="${rId}"/><a:stretch><a:fillRect/></a:stretch></a:blipFill>`,
  );

function album(files: Media): Uint8Array {
  const names = Object.keys(files);
  return withSlides(
    [
      {
        shapes: names
          .map((name, k) =>
            picture(k + 2, name, [(k % 6) * 100, Math.floor(k / 6) * 60, 90, 45], `rId${k + 10}`),
          )
          .join(""),
        rels: names.map((name, k) => embed(`rId${k + 10}`, name)).join(""),
      },
    ],
    makeTemplate(),
    media(files),
    TYPES,
  );
}

function under<T>(soffice: string, run: () => T): T {
  const kept = process.env.SOFFICE;
  process.env.SOFFICE = soffice;
  try {
    return run();
  } finally {
    process.env.SOFFICE = kept;
  }
}

const importedBy = (soffice: string, pptx: Uint8Array): Imported =>
  under(soffice, () => importDeck(pptx));
const pictures = ({ pages }: Imported): (string | undefined)[] =>
  pages.flatMap(page => page.zh.blocks.map((b: Raw) => b.image));
const bytesOf = (dir: string, name: string) => new Uint8Array(readFileSync(join(dir, name)));
const LEFT = (count: number, why = MISSING) => `EMF、WMF 图片有 ${count} 张没搬过来：${why}\n`;

function standIn(dir: string, body: string): string {
  const file = join(dir, "stand-in.ts");
  writeFileSync(
    file,
    `#!${process.execPath}
import { basename } from "node:path";
import { appendFileSync } from "node:fs";
import { writePng } from "${join(REPO, "src", "forge", "png.ts")}";
const files = process.argv.filter(arg => arg.endsWith(".pptx")), out = process.argv[process.argv.indexOf("--outdir") + 1], [width, height] = ${JSON.stringify(PAIR_SIZE)};
const ours = files.every(file => /[0-9a-f]{12}\\.pptx$/.test(file)), red = Uint8Array.from({ length: width * height * 3 }, (_, k) => (k % 3 ? 0 : 255));
const paint = file => Bun.write(out + "/" + basename(file).replace(".pptx", ".png"), writePng({ width, height, rgb: red }));
if (ours) appendFileSync("${join(dir, "runs")}", files.length + "\\n");
${body}
`,
    { mode: 0o755 },
  );
  return file;
}

describe("不用 LibreOffice 就搬得过来的", () => {
  test("只装着一张位图的 EMF：每个像素连透明度都对得上，存成 PNG，文件名照 EMF 的内容起；分几段存的也一样", () => {
    const one = emfPlus(BITMAP),
      three = emfPlus(BITMAP, { pieces: 3 }),
      moved = emfPlus(BITMAP, {
        before: [
          comment(
            plus(0x402a, 0, floats(1, 0, 0, 1, 0, 0)),
            plus(0x4030, 2, floats(1)),
            plus(0x4009, 0, new Uint8Array(4)),
          ),
        ],
      });
    const got = importDeck(album({ "一段.emf": one, "三段.emf": three, "有别的设置.emf": moved }));
    expect([got.code, got.err]).toEqual([0, ""]);
    expect(pictures(got)).toEqual(
      [one, three, moved].map(bytes => `assets/pages/${digest(bytes)}.png`),
    );
    for (const name of pictures(got))
      expect(pixels(bytesOf(got.dir, name!)).map(shown)).toEqual(
        BITMAP.pixels.map(colour => [...colour]),
      );
    expect(got.out).not.toContain("没搬过来");
  });

  test("叫 emf、wmf 其实是 PNG、JPEG 的，原样搬", () => {
    const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]),
      got = importDeck(album({ "截图.emf": PNG, "照片.wmf": jpeg }));
    expect(pictures(got)).toEqual([
      `assets/pages/${digest(PNG)}.png`,
      `assets/pages/${digest(jpeg)}.jpg`,
    ]);
    expect(pictures(got).map(name => bytesOf(got.dir, name!))).toEqual([PNG, jpeg]);
  });
});

describe("搬不了的，说清为什么", () => {
  const said = (out: string, files: Readonly<Record<string, string>>) =>
    Object.entries(files)
      .filter(([name, why]) => !out.includes(`没搬：第 1 页的「${name}」，${why}\n`))
      .map(([name]) => name);

  test("没有 LibreOffice：照旧说 emf 图片、wmf 图片，清单最后一行写有几张、装了再导入就会搬；同一张用几次只算一张", () => {
    const line = drawing(200, 100, MARKS),
      got = importDeck(album({ "甲.emf": line, "乙.emf": line, "丙.wmf": wmf(200, 100, MARKS) }));
    expect([got.code, got.err]).toEqual([0, ""]);
    expect(
      said(got.out, { "甲.emf": "emf 图片", "乙.emf": "emf 图片", "丙.wmf": "wmf 图片" }),
    ).toEqual([]);
    expect(got.out).toContain(`，wmf 图片\n${LEFT(2)}已拼好 `);
    expect(got.out).not.toContain("正在把");
    expect(got.pages[0]!.zh.blocks.map((b: Raw) => b.rect)).toEqual([
      "emf 图片「甲.emf」没搬过来",
      "emf 图片「乙.emf」没搬过来",
      "wmf 图片「丙.wmf」没搬过来",
    ]);
  });

  test("空的、整张透明的、超过 32 MB 的、不是 EMF 也不是 WMF 的：有没有 LibreOffice 都搬不了，不算进最后那一行", () => {
    const large = new Uint8Array(32 * 1024 * 1024 + 1);
    large.set(drawing(200, 100, MARKS));
    const files = {
      "空的.emf": emf(200, 100, []),
      "空的.wmf": wmf(200, 100, []),
      "透明.emf": emfPlus({ width: 20, height: 10, pixels: Array(200).fill(CLEAR) }),
      "大的.emf": large,
      "乱的.emf": Uint8Array.from({ length: 400 }, (_, k) => (k * 7) & 255),
      "没字节.wmf": new Uint8Array(0),
    };
    const got = importDeck(album(files));
    expect([got.code, got.err]).toEqual([0, ""]);
    expect(
      said(got.out, {
        "空的.emf": "空的 emf 图片",
        "空的.wmf": "空的 wmf 图片",
        "透明.emf": "空的 emf 图片",
        "大的.emf": "太大的 emf 图片（33 MB）",
        "乱的.emf": "读不了的 emf 图片",
        "没字节.wmf": "读不了的 wmf 图片",
      }),
    ).toEqual([]);
    expect(got.out).not.toContain("EMF、WMF 图片有");
  });

  test("不只是一张完整的位图：不当位图取，留给 LibreOffice", () => {
    const half = floats(0, 0, 20, 10),
      dot = record(43, new Uint8Array(16)),
      again = comment(plus(0x401a, 0, new Uint8Array([...new Uint8Array(8), ...half, ...half])));
    const cases: Readonly<Record<string, Plus>> = {
      只画一角: { source: [0, 0, 10, 10] },
      画了两次: { after: [again] },
      还画了别的: { after: [comment(plus(0x400a, 0x8000, new Uint8Array(24)))] },
      也有老式的图形: { classic: [dot] },
      只占画框一半: { at: [0, 0, 10, 5] },
      压扁了: { at: [0, 0, 20, 5] },
      倒着画: { at: [0, 10, 20, -10] },
      转过: { before: [comment(plus(0x402f, 0, floats(30)))] },
      铺过底色: { before: [comment(plus(0x4009, 0, Uint8Array.of(0, 0, 255, 255)))] },
      像素比文件多: { claims: [30000, 30000] },
      负的大小: { claims: [-20, 10] },
      别的存法: { format: 0x0026200a },
      被裁过: { before: [comment(plus(0x4032, 0, floats(0, 0, 5, 5)))] },
    };
    const got = importDeck(
      album(
        Object.fromEntries(
          Object.entries(cases).map(([name, how]) => [`${name}.emf`, emfPlus(BITMAP, how)]),
        ),
      ),
    );
    expect([got.code, got.err]).toEqual([0, ""]);
    expect(
      said(
        got.out,
        Object.fromEntries(Object.keys(cases).map(name => [`${name}.emf`, "emf 图片"])),
      ),
    ).toEqual([]);
    expect(got.out).toContain(LEFT(Object.keys(cases).length));
  });

  test("记录写的长度装不下自己的数据、一条叠着一条的：不照着读，1 MB 的文件读下来不多占几百 MB 内存", () => {
    const count = 500,
      inside = new Uint8Array(count * 12 + (1 << 20)),
      view = new DataView(inside.buffer),
      dir = tempDir("forge-metafile-"),
      file = join(dir, "叠着.emf");
    for (let k = 0; k < count; k++) {
      view.setUint16(k * 12, 0x4008, true);
      view.setUint16(k * 12 + 2, 0x8500, true);
      view.setUint32(k * 12 + 4, 12, true);
      view.setUint32(k * 12 + 8, inside.length - (k + 1) * 12, true);
    }
    writeFileSync(file, emfPlus(BITMAP, { before: [comment(inside)] }));
    const read = `import { readFileSync } from "node:fs"; import { readMetafile } from ${JSON.stringify(join(REPO, "src", "forge", "metafile.ts"))}; const before = process.resourceUsage().maxRSS, got = readMetafile(new Uint8Array(readFileSync(process.argv.at(-1)))); console.log(JSON.stringify([typeof got, (process.resourceUsage().maxRSS - before) >> 10]));`;
    const done = spawn([process.execPath, "-e", read, file], dir),
      [got, grown] = JSON.parse(done.out || "[]") as [string, number];
    expect([done.code, done.err, got]).toEqual([0, "", "object"]);
    expect(grown).toBeLessThan(100);
  });

  test("坏掉的：截断的、记录写着零长或超出文件的，导入照样成功，好的照搬", () => {
    const whole = emfPlus(BITMAP),
      first = (value: number) => {
        const out = drawing(200, 100, MARKS);
        new DataView(out.buffer).setUint32(112, value, true);
        return out;
      };
    const broken = {
      ...Object.fromEntries(
        [1, 2, 3, 4, 5, 6, 7].flatMap(k => [
          [`位图八分之${k}.emf`, whole.slice(0, (whole.length * k) >> 3)],
          [
            `图形八分之${k}.wmf`,
            wmf(200, 100, MARKS).slice(0, (wmf(200, 100, MARKS).length * k) >> 3),
          ],
        ]),
      ),
      "零长.emf": first(0),
      "超出.emf": first(0xffffffff),
    };
    const got = importDeck(album({ ...broken, "好的.emf": whole }));
    expect([got.code, got.err]).toEqual([0, ""]);
    expect(pictures(got)).toEqual([
      ...Object.keys(broken).map(() => undefined),
      `assets/pages/${digest(whole)}.png`,
    ]);
  });
});

describe("白底、黑底各画一张，算出透明度", () => {
  const [width, height] = PAIR_SIZE,
    half = width / 2;
  const seen = (colours: readonly Rgba[]) => {
    const rgb = new Uint8Array(width * height * 3).fill(0);
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const [r, g, b, a] = colours[((x % half) >> 3) % colours.length]!,
          ground = x < half ? 255 : 0;
        rgb.set(
          [r, g, b].map(value => Math.round((value * a + ground * (255 - a)) / 255)),
          (y * width + x) * 3,
        );
      }
    return fromPair({ width, height, rgb }, 4);
  };

  test("实色、半透明、白色笔画、全透明都还原，长边 2048", () => {
    const colours: readonly Rgba[] = [
        RED,
        WHITE,
        [255, 255, 255, 51],
        [0, 0, 255, 128],
        CLEAR,
        [0, 0, 0, 255],
        [0, 0, 0, 51],
      ],
      got = seen(colours);
    if (got === "empty") throw new Error("什么都没有");
    const all = pixels(got.bytes);
    expect(all.length).toBe(2048 * 512);
    expect(new DataView(got.bytes.buffer, got.bytes.byteOffset).getUint32(16)).toBe(2048);
    expect(new Set(all.slice(0, 2048).map(colour => shown(colour).join()))).toEqual(
      new Set(colours.map(colour => colour.join())),
    );
  });

  test("一个看得见的像素都没有：不是图", () => expect(seen([CLEAR])).toBe("empty"));

  test("透明的地方存的是旁边看得见的颜色：把颜色和透明度分开缩小的程序，在浅色笔画旁边画不出深色的边", () => {
    const got = seen([WHITE, CLEAR, CLEAR, [255, 255, 255, 51], CLEAR, CLEAR]);
    if (got === "empty") throw new Error("什么都没有");
    const all = pixels(got.bytes),
      wide = 2048,
      step = 3,
      onWhite: number[] = [];
    for (let x = 0; x + step <= wide; x += step) {
      const sum = [0, 0, 0, 0];
      for (let y = 0; y < step; y++)
        for (let k = 0; k < step; k++)
          all[y * wide + x + k]!.forEach((value, c) => (sum[c]! += value / step / step));
      onWhite.push(
        Math.round(
          Math.min(
            ...sum.slice(0, 3).map(value => (value * sum[3]! + 255 * (255 - sum[3]!)) / 255),
          ),
        ),
      );
    }
    expect(Math.min(...onWhite)).toBe(255);
  });
});

const LAYOUT = (n: number) => `ppt/slideLayouts/slideLayout${n}.xml`,
  RELS = (n: number) => `ppt/slideLayouts/_rels/slideLayout${n}.xml.rels`;
const MASTER = (n: number) => `ppt/slideMasters/slideMaster${n}.xml`,
  MASTER_RELS = (n: number) => `ppt/slideMasters/_rels/slideMaster${n}.xml.rels`;
const insert = (inside: string) => (text: string) =>
  text.replace("</p:spTree>", `${inside}</p:spTree>`);
const relate = (inside: string) => (text: string) =>
  text.replace("</Relationships>", `${inside}</Relationships>`);
const ground = (id: string) => (text: string) =>
  text.replace(/<p:bg>.*?<\/p:bg>/s, "").replace(/(<p:cSld[^>]*>)/, `$1${back(id)}`);
const typed = {
  "[Content_Types].xml": (text: string) => text.replace("</Types>", `${TYPES}</Types>`),
};
const readDeck = (dir: string): Raw => JSON.parse(readFileSync(join(dir, "deck.forge"), "utf8"));
const writeDeck = (dir: string, raw: Raw) =>
  writeFileSync(join(dir, "deck.forge"), JSON.stringify(raw));
const forge = (dir: string, soffice: string, ...args: string[]): Done =>
  spawn([process.execPath, FORGE_CLI, ...args], dir, { ...process.env, SOFFICE: soffice });

const branded = (name: string, bytes: Uint8Array): Uint8Array =>
  editTemplate(
    makeTemplate(),
    {
      ...typed,
      [MASTER(1)]: insert(picture(70, "标志", [600, 10, 60, 30], "rId95")),
      [MASTER_RELS(1)]: relate(embed("rId95", name)),
      [LAYOUT(6)]: insert(picture(71, "花边", [10, 300, 60, 30], "rId95")),
      [RELS(6)]: relate(embed("rId95", name)),
      [LAYOUT(1)]: ground("rId95"),
      [RELS(1)]: relate(embed("rId95", name)),
    },
    media({ [name]: bytes }),
  );

const nights = (bytes: Uint8Array, file = "p.emf"): Uint8Array =>
  editTemplate(
    twoMasters(),
    {
      ...typed,
      [LAYOUT(12)]: text => text.replace(/<p:sp><p:nvSpPr><p:cNvPr id="40".*?<\/p:sp>/s, ""),
      [LAYOUT(6)]: insert(picture(71, "花边", [10, 300, 60, 30], "rId95")),
      [RELS(6)]: relate(embed("rId95", file)),
      [LAYOUT(1)]: ground("rId95"),
      [RELS(1)]: relate(embed("rId95", file)),
      [MASTER(2)]: insert(picture(72, "夜标", [600, 10, 60, 30], "rId95")),
      [MASTER_RELS(2)]: relate(embed("rId95", file)),
    },
    media({ [file]: bytes }),
  );

function templated(
  template: Uint8Array,
  soffice = NO_OFFICE,
): { dir: string; out: string; raw: Raw } {
  const dir = tempDir("forge-metafile-");
  mkdirSync(join(dir, "pages"));
  writeFileSync(
    join(dir, "deck.json"),
    JSON.stringify({ title: "试稿", pptx: { template: "base.pptx" } }),
  );
  writeDeck(dir, { schema: "deck.v1", width: 720, height: 405, langs: ["zh"], master: { zh: [] } });
  writeFileSync(
    join(dir, "pages", "01-a.forge"),
    JSON.stringify({ layout: "Title Slide", zh: { blocks: [] } }),
  );
  writeFileSync(join(dir, "base.pptx"), template);
  const done = forge(dir, soffice, "import-template", "base.pptx");
  expect([done.code, done.err]).toEqual([0, ""]);
  return { dir, out: done.out, raw: readDeck(dir) };
}

function exported(dir: string, soffice = NO_OFFICE): Record<string, string> {
  const done = forge(dir, soffice, "pptx", "--lang", "zh", "-o", join(dir, "out.pptx"));
  expect([done.code, done.err]).toEqual([0, ""]);
  return Object.fromEntries(
    Object.entries(unzipSync(readFileSync(join(dir, "out.pptx")))).map(([name, bytes]) => [
      name,
      /\.(xml|rels)$/.test(name)
        ? strFromU8(bytes).replace(/\{[0-9A-F-]{36}\}(?=" type="slidenum")/g, "{}")
        : digest(bytes),
    ]),
  );
}

const partOf = (files: Readonly<Record<string, string>>, name: string) =>
  Object.entries(files).find(
    ([file, xml]) =>
      /^ppt\/slideLayouts\/[^/]+\.xml$/.test(file) && xml.includes(`<p:cSld name="${name}"`),
  )!;
const beside = (files: Readonly<Record<string, string>>, part: string) =>
  files[part.replace("slideLayouts/", "slideLayouts/_rels/") + ".rels"]!;

describe("模板怎么导入的，转 PPTX 时就怎么读", () => {
  const onNight = (raw: Raw) =>
    Object.keys(raw.layouts).find(
      name =>
        name !== NIGHT &&
        raw.layouts[name].from !== undefined &&
        raw.layouts[name].zh.some((b: Raw) => b.from === 72),
    )!;

  test.each<[string, string[] | undefined]>([
    ["没有 converted 的", undefined],
    ["只转过 TIFF 的", ["tiff"]],
  ])(
    "以前导入的稿子（%s）：版式上没搬过来的 EMF 底图，PPTX 里还在；第二个母版上有 EMF 的版式不重画",
    (_, converted) => {
      const { dir, raw } = templated(nights(emfPlus(BITMAP))),
        name = onNight(raw);
      expect(raw.layouts["Title Slide"].bg_image).toBe(
        `assets/master/${digest(emfPlus(BITMAP))}.png`,
      );
      const before = exported(dir);
      if (converted) raw.converted = converted;
      else delete raw.converted;
      delete raw.layouts["Title Slide"].bg_image;
      raw.layouts[name].zh = raw.layouts[name].zh.filter((b: Raw) => b.from !== 72);
      raw.layouts[BRAND].zh = raw.layouts[BRAND].zh.map((b: Raw) =>
        b.from === 71 ? { id: b.id, keep: 71, name: "花边", bbox: [10, 300, 60, 30] } : b,
      );
      writeDeck(dir, raw);
      const after = exported(dir),
        [title, xml] = partOf(after, "Title Slide"),
        [brand, own] = partOf(after, BRAND);
      expect(xml).toMatch(/<p:bg><p:bgPr><a:blipFill/);
      expect(beside(after, title)).toContain(".emf");
      expect(own).toContain('name="花边"');
      expect(beside(after, brand)).toContain(".emf");
      expect(partOf(after, name)[1]).toBe(partOf(before, name)[1]);
    },
  );

  test("没有 LibreOffice 时导入的稿子，转出的 PPTX 和以前导入的一模一样", () => {
    const { dir, raw } = templated(nights(drawing(200, 100, MARKS)));
    expect(raw.converted).toEqual(["tiff", "emf", "wmf"]);
    expect(raw.layouts["Title Slide"].bg_image).toBeUndefined();
    expect(raw.layouts[BRAND].zh.find((b: Raw) => b.keep === 71)).toMatchObject({ name: "花边" });
    const now = exported(dir);
    delete raw.converted;
    writeDeck(dir, raw);
    expect(now).toEqual(exported(dir));
    expect(beside(now, partOf(now, "Title Slide")[0])).toContain(".emf");
  });

  test("搬过来的：只有占位符的版式没改过，底图还是模板里的 EMF；底图用户拿掉了，PPTX 里也没有；转 PPTX 不启动 LibreOffice", () => {
    const work = tempDir("forge-metafile-"),
      tool = standIn(work, "for (const file of files) await paint(file);"),
      { dir, raw } = templated(nights(drawing(200, 100, MARKS)), tool);
    expect(raw.layouts["Title Slide"].bg_image).toBe(
      `assets/master/${digest(drawing(200, 100, MARKS))}.png`,
    );
    const kept = exported(dir, tool),
      [title, xml] = partOf(kept, "Title Slide");
    expect(xml).toMatch(/<p:bg><p:bgPr><a:blipFill/);
    expect(beside(kept, title)).toContain(".emf");
    delete raw.layouts["Title Slide"].bg_image;
    raw.layouts["Title Slide"].bg_color = "#FFFFFF";
    writeDeck(dir, raw);
    expect(partOf(exported(dir, tool), "Title Slide")[1]).not.toContain("<p:bgPr><a:blipFill");
    expect(readFileSync(join(work, "runs"), "utf8")).toBe("1\n");
  });

  test("用 LibreOffice 搬过一次、后来没有它了，再导入：用稿子里已经画好的那张", () => {
    const work = tempDir("forge-metafile-"),
      { dir, raw } = templated(
        branded("p.emf", drawing(200, 100, MARKS)),
        standIn(work, "for (const file of files) await paint(file);"),
      );
    const again = forge(dir, NO_OFFICE, "import-template", "base.pptx", "--replace");
    expect([again.code, again.err]).toEqual([0, ""]);
    expect(again.out).not.toContain("EMF、WMF 图片有");
    expect(raw.layouts["Title Slide"].bg_image).toBe(
      `assets/master/${digest(drawing(200, 100, MARKS))}.png`,
    );
    expect([readDeck(dir).master, readDeck(dir).layouts]).toEqual([raw.master, raw.layouts]);
  });

  test("画好的那张 PNG 被手换成了别的图，没有 LibreOffice 时再导入：块上不再写 vector，PPTX 里母版和版式上这张图放的也是换上的那张；有它时再导入，照模板重画，vector 又写上", () => {
    const work = tempDir("forge-metafile-"),
      tool = standIn(work, "for (const file of files) await paint(file);"),
      bytes = drawing(200, 100, MARKS),
      { dir, raw } = templated(branded("p.emf", bytes), tool);
    const held = `assets/master/${digest(bytes)}.png`,
      own = png(77);
    const marked = (deck: Raw) =>
      [deck.master.zh, ...Object.values<Raw>(deck.layouts).map(layer => layer.zh)]
        .flat()
        .filter((b: Raw) => b.image === held)
        .map((b: Raw) => "vector" in b);
    expect(marked(raw)).toEqual([true, true]);
    writeFileSync(join(dir, held), own);
    const again = forge(dir, NO_OFFICE, "import-template", "base.pptx", "--replace");
    expect([again.code, again.err]).toEqual([0, ""]);
    expect(marked(readDeck(dir))).toEqual([false, false]);
    const { out, files } = written(dir),
      drawn = [...shownIn(files, MASTER(1)), ...shownIn(files, layoutIn(files, BRAND))];
    expect(out).not.toContain("original");
    expect(shownIn(files, MASTER(1)).map(({ media }) => digest(files[media]!))).toEqual([
      digest(own),
    ]);
    expect(drawn.filter(({ media }) => digest(files[media]!) === digest(own)).length).toBe(2);
    expect(drawn.some(({ media }) => media.endsWith(".emf"))).toBe(false);
    const painted = forge(dir, tool, "import-template", "base.pptx", "--replace");
    expect([painted.code, painted.err]).toEqual([0, ""]);
    expect([readDeck(dir).master, readDeck(dir).layouts]).toEqual([raw.master, raw.layouts]);
    expect(digest(bytesOf(dir, held))).toBe(
      raw.master.zh.find((b: Raw) => b.image === held).vector.of,
    );
  });

  test("画好的那张 PNG 没动、稿子里的原图丢了，没有 LibreOffice 时再导入：原图从模板里补回来，块上的 vector 照旧", () => {
    const work = tempDir("forge-metafile-"),
      bytes = drawing(200, 100, MARKS),
      { dir, raw } = templated(
        branded("p.emf", bytes),
        standIn(work, "for (const file of files) await paint(file);"),
      );
    const original = join(dir, "assets", "master", `${digest(bytes)}.emf`);
    rmSync(original);
    const again = forge(dir, NO_OFFICE, "import-template", "base.pptx", "--replace");
    expect([again.code, again.err]).toEqual([0, ""]);
    expect([readDeck(dir).master, readDeck(dir).layouts]).toEqual([raw.master, raw.layouts]);
    expect(
      Buffer.from(bytesOf(dir, `assets/master/${digest(bytes)}.emf`)).equals(Buffer.from(bytes)),
    ).toBe(true);
  });

  test("标志画在第二个母版上、只有占位符的版式：PNG 被手换过，没有 LibreOffice 时再导入，PPTX 里这个版式放的是换上的那张", () => {
    const work = tempDir("forge-metafile-"),
      bytes = drawing(200, 100, MARKS),
      { dir, raw } = templated(
        nights(bytes),
        standIn(work, "for (const file of files) await paint(file);"),
      );
    const name = onNight(raw),
      held = `assets/master/${digest(bytes)}.png`,
      own = png(77);
    const shown = () => {
      const { files } = written(dir);
      return shownIn(files, layoutIn(files, name)).map(({ media }) => digest(files[media]!));
    };
    expect(shown()).toEqual([]);
    writeFileSync(join(dir, held), own);
    const again = forge(dir, NO_OFFICE, "import-template", "base.pptx", "--replace");
    expect([again.code, again.err]).toEqual([0, ""]);
    expect(shown()).toEqual([digest(own)]);
  });

  test("只有占位符的版式没改过，稿子里它用的那张 PNG 被手换成了同名的另一张：PPTX 里它的底图、它所在的第二个母版上的标志，放的都是换上的那张；没换的时候照模板留着；文件删了，PPTX 里也没有这张图，并说哪个文件找不到；再导入一次，图从模板里补回来", () => {
    const first = png(11),
      own = png(77),
      { dir, raw } = templated(nights(first, "p.png")),
      name = onNight(raw),
      held = `assets/master/${digest(first)}.png`;
    expect(raw.layouts["Title Slide"].bg_image).toBe(held);
    const shown = () => {
      const { out, files } = written(dir),
        title = layoutIn(files, "Title Slide");
      return {
        ground: Object.values(targetsOf(files, title))
          .filter(part => part.startsWith("ppt/media/"))
          .map(part => digest(files[part]!)),
        mark: shownIn(files, layoutIn(files, name)).map(({ media }) => digest(files[media]!)),
        missing: out.includes(`layouts/Title Slide: bg_image not found: "${held}"`),
      };
    };
    expect(shown()).toEqual({ ground: [digest(first)], mark: [], missing: false });
    writeFileSync(join(dir, held), own);
    expect(shown()).toEqual({ ground: [digest(own)], mark: [digest(own)], missing: false });
    rmSync(join(dir, held));
    expect(shown()).toEqual({ ground: [], mark: [], missing: true });
    const again = forge(dir, NO_OFFICE, "import-template", "base.pptx", "--replace");
    expect([again.code, again.err]).toEqual([0, ""]);
    expect(shown()).toEqual({ ground: [digest(first)], mark: [], missing: false });
  });
});

const cropped = (id: number, name: string, rId: string) =>
  picture(id, name, [10, 100, 80, 40], rId).replace(
    "<a:stretch>",
    '<a:srcRect l="10000" t="20000" r="5000" b="0"/><a:stretch>',
  );
const faded = (id: number, name: string, rId: string) =>
  picture(id, name, [110, 100, 80, 40], rId)
    .replace(/<a:blip ([^>]*)\/>/, '<a:blip $1><a:alphaModFix amt="40000"/></a:blip>')
    .replace('prst="rect"', 'prst="hexagon"');
const page = (file: string): SlideXml => ({
  shapes: `${picture(2, "图", [10, 10, 80, 40], "rId9")}${cropped(3, "裁过", "rId9")}${faded(4, "半透明", "rId9")}${filled(5, "框", [210, 10, 80, 40], "rId9")}`,
  bg: back("rId9"),
  rels: embed("rId9", file),
  layout: 6,
});

type Vector = Readonly<{ file: string; of: string }>;
type Written = Readonly<Record<string, Uint8Array>>;

const everyBlock = (blocks: readonly Raw[]): Raw[] =>
  blocks.flatMap(b => [b, ...(b.group ? everyBlock(b.group) : [])]);
const vectorFor = (dir: string, image: string, bytes: Uint8Array, kind: string): Vector => ({
  file: `${image.slice(0, image.lastIndexOf("/"))}/${digest(bytes)}.${kind}`,
  of: digest(bytesOf(dir, image)),
});
const painter = () =>
  standIn(tempDir("forge-metafile-"), "for (const file of files) await paint(file);");
const png = (red: number) =>
  new Uint8Array(writePng({ width: 20, height: 10, rgb: new Uint8Array(600).fill(red) }));
const written = (dir: string): { out: string; files: Written } => {
  const done = forge(
    dir,
    NO_OFFICE,
    "pptx",
    "--version",
    "internal",
    "--lang",
    "zh",
    "-o",
    join(dir, "out.pptx"),
    dir,
  );
  expect([done.code, done.err]).toEqual([0, ""]);
  return { out: done.out, files: unzipSync(readFileSync(join(dir, "out.pptx"))) };
};
const xmlOf = (files: Written, name: string) => strFromU8(files[name]!);
const layoutIn = (files: Written, name: string) =>
  Object.keys(files).find(
    file =>
      /^ppt\/slideLayouts\/[^/]+\.xml$/.test(file) &&
      xmlOf(files, file).includes(`<p:cSld name="${name}"`),
  )!;
const relsOf = (part: string) => part.replace(/([^/]+)$/, "_rels/$1.rels");
const targetsOf = (files: Written, part: string): Record<string, string> =>
  Object.fromEntries(
    [...xmlOf(files, relsOf(part)).matchAll(/<Relationship\b[^>]*>/g)].map(([tag]) => [
      / Id="([^"]*)"/.exec(tag)![1]!,
      posix.join(posix.dirname(part), / Target="([^"]*)"/.exec(tag)![1]!),
    ]),
  );
const typeOf = (files: Written, part: string) => {
  const types = xmlOf(files, "[Content_Types].xml"),
    own =
      new RegExp(`<Override [^>]*PartName="/${part}"[^>]*>`).exec(types) ??
      new RegExp(`<Default [^>]*Extension="${extname(part).slice(1)}"[^>]*>`).exec(types);
  return own && /ContentType="([^"]*)"/.exec(own[0])![1];
};
const FILLED = /<p:(pic|sp)>.*?<\/p:\1>/gs;
const shownIn = (files: Written, part: string) =>
  [...xmlOf(files, part).matchAll(FILLED)].flatMap(([xml]) => {
    const id = /<a:blip [^>]*r:embed="([^"]*)"/.exec(xml)?.[1];
    return id === undefined ? [] : [{ xml, media: targetsOf(files, part)[id]! }];
  });
const numbers = (xml: string) => {
  const at = (tag: string, names: readonly string[]) => {
    const found = new RegExp(`<a:${tag}\\b[^>]*>`).exec(xml)?.[0] ?? "";
    return names.map(name =>
      Number(
        new RegExp(` ${name}="([^"]*)"`).exec(found)?.[1] ?? (tag === "alphaModFix" ? 100000 : 0),
      ),
    );
  };
  return [
    ...at("off", ["x", "y"]),
    ...at("ext", ["cx", "cy"]),
    ...at("srcRect", ["l", "t", "r", "b"]),
    ...at("alphaModFix", ["amt"]),
  ];
};
const rewritten = (dir: string, touch: (block: Raw) => void) => {
  for (const file of [
    "deck.forge",
    ...readdirSync(join(dir, "pages")).map(name => `pages/${name}`),
  ]) {
    const raw: Raw = JSON.parse(readFileSync(join(dir, file), "utf8")),
      layers: Raw[] =
        file === "deck.forge"
          ? [raw.master, ...Object.values(raw.layouts ?? {})]
          : [{ zh: raw.zh.blocks }];
    for (const layer of layers) everyBlock(layer.zh).forEach(touch);
    writeFileSync(join(dir, file), JSON.stringify(raw));
  }
};
const KINDS: readonly [string, string, Uint8Array][] = [
  ["画出来的 EMF", "emf", drawing(200, 100, MARKS)],
  ["画出来的 WMF", "wmf", wmf(200, 100, MARKS)],
  ["装着一张位图的 EMF", "emf", emfPlus(BITMAP)],
];

describe("原来的 EMF、WMF 留着，PPTX 里还是它", () => {
  test.each(KINDS)(
    "%s：页面上原样的、裁过的、半透明的、填在形状里的，版式和母版上的，块上记着原图，三页一张 PNG 一份原图；PPTX 里每一处都是原来的字节，别的和去掉 vector 时一样；再导入一次还是这样",
    (_, kind, bytes) => {
      const name = `p.${kind}`,
        source = withSlides([page(name), page(name), page(name)], branded(name, bytes)),
        office = painter(),
        got = importedBy(office, source),
        mark = digest(bytes);
      expect([got.code, got.err]).toEqual([0, ""]);
      expect(got.out).toContain("图片：2 张存进了 assets/master/\n");
      const deck = readDeck(got.dir),
        layers = [deck.master, ...Object.values<Raw>(deck.layouts)].flatMap(layer =>
          everyBlock(layer.zh),
        ),
        pasted = got.pages.flatMap(({ zh }) => everyBlock(zh.blocks));
      expect(
        layers
          .filter(b => b.vector)
          .map(b => b.from)
          .sort(),
      ).toEqual([70, 71]);
      expect(deck.layouts["Title Slide"].bg_image).toBe(`assets/master/${mark}.png`);
      expect(pasted.filter(b => b.vector)).toHaveLength(12);
      expect(pasted.filter(b => b.image && !b.vector).map(b => b.bbox)).toEqual(
        Array(3).fill([0, 0, 720, 405]),
      );
      for (const { image, vector } of [...layers, ...pasted].filter(b => b.vector))
        expect(vector).toEqual(vectorFor(got.dir, image, bytes, kind));
      for (const folder of ["assets/pages", "assets/master"]) {
        expect(readdirSync(join(got.dir, folder)).filter(file => file.startsWith(mark))).toEqual(
          [`${mark}.${kind}`, `${mark}.png`].sort(),
        );
        expect(bytesOf(got.dir, `${folder}/${mark}.${kind}`)).toEqual(new Uint8Array(bytes));
      }

      const { out, files } = written(got.dir),
        before = unzipSync(source);
      expect(out).not.toContain("original");
      const masters = Object.keys(files).filter(file =>
          /^ppt\/slide(Master|Layout)s\/[^/]+\.xml$/.test(file),
        ),
        originals = Object.keys(files).filter(file =>
          Buffer.from(files[file]!).equals(Buffer.from(bytes)),
        );
      expect(originals).toHaveLength(1);
      expect([extname(originals[0]!), typeOf(files, originals[0]!)]).toEqual([
        `.${kind}`,
        `image/x-${kind}`,
      ]);
      expect(
        masters
          .flatMap(part => shownIn(files, part))
          .filter(({ media }) => media === originals[0])
          .map(
            ({ xml }) =>
              xml.includes('name="标志"') ||
              xml.includes('name="花边"') ||
              numbers(xml).slice(0, 2).join(),
          ),
      ).toHaveLength(2);
      for (const part of [1, 2, 3].map(n => `ppt/slides/slide${n}.xml`)) {
        const now = shownIn(files, part).filter(({ media }) => media === originals[0]),
          then = shownIn(before, part);
        expect([now.length, then.length]).toEqual([4, 4]);
        const apart = now.map(({ xml }, k) =>
          numbers(xml).map((value, n) => Math.abs(value - numbers(then[k]!.xml)[n]!)),
        );
        expect(apart.flatMap(all => [...all.slice(0, 4), all[8]])).toEqual(Array(20).fill(0));
        expect(Math.max(...apart.flatMap(all => all.slice(4, 8)))).toBeLessThanOrEqual(5);
      }

      const back = importedBy(office, readFileSync(join(got.dir, "out.pptx")));
      expect([back.code, back.err]).toEqual([0, ""]);
      const kept = ({ dir, pages }: Imported) =>
        [
          readDeck(dir).master.zh,
          readDeck(dir).layouts[BRAND].zh,
          ...pages.map(({ zh }) => zh.blocks),
        ].map(blocks =>
          everyBlock(blocks)
            .filter(b => b.vector)
            .map(({ image, vector, opacity, clip }) => ({ image, vector, opacity, clip })),
        );
      expect(kept(back).map(list => list.length)).toEqual([1, 1, 4, 4, 4]);
      expect(kept(back)).toEqual(kept(got));

      rewritten(got.dir, block => void delete block.vector);
      const plain = written(got.dir).files,
        bare = (all: Written) =>
          Object.fromEntries(
            Object.keys(all)
              .filter(file => /^ppt\/slide.*\.xml$/.test(file))
              .map(file => [
                file,
                xmlOf(all, file)
                  .replace(/r:embed="[^"]*"/g, "")
                  .replace(/\{[0-9A-F-]{36}\}/g, ""),
              ]),
          );
      expect(shownIn(plain, "ppt/slides/slide1.xml").map(({ media }) => extname(media))).toEqual(
        Array(5).fill(".png"),
      );
      expect(bare(files)).toEqual(bare(plain));
    },
  );

  test("只有 EMF、WMF 留原图：叫这两个名字的 PNG、JPEG，还有 TIFF，都不留；模板里没有这张的，PPTX 里新存一份，扩展名看内容", () => {
    const line = wmf(20, 10, MARKS),
      square = tiff({ width: 4, height: 4, samples: Array.from({ length: 48 }, (_, k) => k * 5) });
    const got = importedBy(
      painter(),
      withSlides(
        [
          {
            shapes: ["a.emf", "b.emf", "c.wmf", "d.tif", "e.emf"]
              .map((file, k) => picture(k + 2, file, [k * 100, 10, 90, 45], `rId${k + 10}`))
              .join(""),
            rels: ["a.emf", "b.emf", "c.wmf", "d.tif", "e.emf"]
              .map((file, k) => embed(`rId${k + 10}`, file))
              .join(""),
          },
        ],
        makeTemplate(),
        media({
          "a.emf": emfPlus(BITMAP),
          "b.emf": PNG,
          "c.wmf": Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 1, 2, 3),
          "d.tif": square,
          "e.emf": line,
        }),
        `${TYPES}<Default Extension="tif" ContentType="image/tiff"/>`,
      ),
    );
    expect([got.code, got.err]).toEqual([0, ""]);
    expect(got.pages[0]!.zh.blocks.map((b: Raw) => b.vector?.file)).toEqual([
      `assets/pages/${digest(emfPlus(BITMAP))}.emf`,
      undefined,
      undefined,
      undefined,
      `assets/pages/${digest(line)}.wmf`,
    ]);
    expect(
      readdirSync(join(got.dir, "assets", "pages")).filter(file => /\.[ew]mf$/.test(file)),
    ).toHaveLength(2);
    rewritten(got.dir, block => {
      if (block.image?.endsWith(".jpg")) delete block.image;
    });
    const { files } = written(got.dir),
      shown = shownIn(files, "ppt/slides/slide1.xml").map(({ media }) => media);
    expect(shown.map(part => [extname(part), typeOf(files, part)])).toEqual([
      [".emf", "image/x-emf"],
      [".png", "image/png"],
      [".png", "image/png"],
      [".wmf", "image/x-wmf"],
    ]);
    expect([shown[0]!, shown[3]!].map(part => digest(files[part]!))).toEqual(
      [emfPlus(BITMAP), line].map(digest),
    );
  });

  test("图换过了就用现在这张，一句不说；原图该在却不在、指到稿子外面、不是 EMF 也不是 WMF，用 PNG，说一句；别的写法都当没写，转 PPTX 不会停", () => {
    const { dir } = templated(makeTemplate()),
      whole = emfPlus(BITMAP),
      old = png(10),
      fresh = png(200),
      outside = join(tempDir("forge-metafile-"), "外面.emf");
    writeFileSync(outside, whole);
    mkdirSync(join(dir, "assets", "p"), { recursive: true });
    const put = (name: string, bytes: Uint8Array) =>
      writeFileSync(join(dir, "assets", "p", name), bytes);
    put("旧.png", old);
    put("盖掉.png", fresh);
    put("另一张.png", fresh);
    put("真.emf", whole);
    put("假.emf", PNG);
    symlinkSync(outside, join(dir, "assets", "p", "链接.emf"));
    const of = digest(old),
      real = "assets/p/真.emf",
      lost = (file: string, why: string) =>
        `the original of image 'assets/p/旧.png' ${why}: '${file}'; the image itself was written instead`;
    const missing = "was not found",
      away = "is not a path inside the deck folder";
    const cases: readonly (readonly [
      name: string,
      image: string,
      vector: unknown,
      original: boolean,
      said?: string,
    ])[] = [
      ["好的", "旧", { file: real, of }, true],
      ["盖掉了 PNG", "盖掉", { file: real, of }, false],
      ["指到另一张", "另一张", { file: real, of }, false],
      ["换过图、原图也删了", "另一张", { file: "assets/p/没有.emf", of }, false],
      [
        "原图删了",
        "旧",
        { file: "assets/p/没有.emf", of },
        false,
        lost("assets/p/没有.emf", missing),
      ],
      ["没写 file", "旧", { of }, false, lost("", missing)],
      ["是个文件夹", "旧", { file: "assets/p", of }, false, lost("assets/p", missing)],
      [
        "名字太长",
        "旧",
        { file: "长".repeat(2000), of },
        false,
        lost("长".repeat(2000), "could not be read"),
      ],
      [
        "原图成了 PNG",
        "旧",
        { file: "assets/p/假.emf", of },
        false,
        lost("assets/p/假.emf", "is not an EMF or WMF file"),
      ],
      [
        "链接指到外面",
        "旧",
        { file: "assets/p/链接.emf", of },
        false,
        lost("assets/p/链接.emf", away),
      ],
      ["绝对路径", "旧", { file: join(dir, real), of }, false, lost(join(dir, real), away)],
      ["带两个点", "旧", { file: `assets/../${real}`, of }, false, lost(`assets/../${real}`, away)],
      ["没写 of", "旧", { file: real }, false],
      ["of 是空的", "旧", { file: real, of: "" }, false],
      ...["字", 7, null, {}, [], true].map(
        vector => [`写成 ${JSON.stringify(vector)}`, "旧", vector, false] as const,
      ),
    ];
    const blocks = [
      ...cases.map(([, image, vector], k) => ({
        id: `p${k}`,
        image: `assets/p/${image}.png`,
        vector,
        bbox: [(k % 8) * 85, Math.floor(k / 8) * 50, 80, 40],
      })),
      { id: "框", rect: "", vector: { file: real, of }, bbox: [0, 300, 80, 40] },
    ];
    writeFileSync(join(dir, "pages", "01-a.forge"), JSON.stringify({ zh: { blocks } }));
    const { out, files } = written(dir),
      shown = shownIn(files, "ppt/slides/slide1.xml").map(({ media }) => digest(files[media]!));
    expect(Object.fromEntries(cases.map(([name], k) => [name, shown[k]]))).toEqual(
      Object.fromEntries(
        cases.map(([name, image, , original]) => [
          name,
          digest(original ? whole : image === "旧" ? old : fresh),
        ]),
      ),
    );
    expect(shown).toHaveLength(cases.length);
    expect(out.split("\n").filter(line => line.includes("original"))).toEqual(
      cases.flatMap(([, , , , said], k) =>
        said ? [`转 PPTX 时注意，[slide 1] blocks/${k}: ${said}`] : [],
      ),
    );
  });

  test("只有占位符、标志画在第二个母版上的版式：照模板原样留着；没存原图、块上也没写 vector 的稿子一样；手删了 vector、原图不在了、PNG 换过了，都照块重画，用 PNG", () => {
    const { dir, raw } = templated(nights(emfPlus(BITMAP))),
      mark = digest(emfPlus(BITMAP)),
      name = Object.keys(raw.layouts).find(
        n => n !== NIGHT && raw.layouts[n].zh.some((b: Raw) => b.from === 72),
      )!;
    expect(raw.layouts[name].zh.find((b: Raw) => b.from === 72).vector).toEqual(
      vectorFor(dir, `assets/master/${mark}.png`, emfPlus(BITMAP), "emf"),
    );
    const layout = () => partOf(exported(dir), name),
      kept = layout()[1];
    expect(kept).not.toContain("<p:pic>");
    const seen = () => {
      const { out, files } = written(dir);
      return {
        out,
        shown: shownIn(files, layoutIn(files, name)).map(({ media }) => digest(files[media]!)),
      };
    };
    const drawn = digest(bytesOf(dir, `assets/master/${mark}.png`));
    rewritten(dir, block => void delete block.vector);
    const bare = seen();
    expect([bare.shown, bare.out.includes("original")]).toEqual([[drawn], false]);
    rmSync(join(dir, "assets", "master", `${mark}.emf`));
    expect(layout()[1]).toBe(kept);
    writeDeck(dir, raw);
    const { out, shown } = seen();
    expect(shown).toEqual([drawn]);
    writeFileSync(join(dir, "assets", "master", `${mark}.emf`), emfPlus(BITMAP));
    writeFileSync(join(dir, "assets", "master", `${mark}.png`), png(200));
    expect(seen().shown).toEqual([digest(png(200))]);
    expect(out).toContain(
      `the original of image 'assets/master/${mark}.png' was not found: 'assets/master/${mark}.emf'`,
    );
  });

  test("网页和发出去的网页里没有原图的名字，也没有它的字节；fmt 留着 vector", () => {
    const bytes = emfPlus(BITMAP),
      got = importedBy(NO_OFFICE, withSlides([page("p.emf")], branded("p.emf", bytes))),
      pages = () =>
        readdirSync(join(got.dir, "pages")).map(file =>
          JSON.parse(readFileSync(join(got.dir, "pages", file), "utf8")),
        );
    const vectors = pages()[0]
      .zh.blocks.filter((b: Raw) => b.vector)
      .map((b: Raw) => b.vector);
    expect(vectors).toHaveLength(4);
    for (const args of [["fmt"], ["build"], ["build", "--final"]])
      expect(forge(got.dir, NO_OFFICE, ...args).code).toBe(0);
    expect(
      pages()[0]
        .zh.blocks.filter((b: Raw) => b.vector)
        .map((b: Raw) => b.vector),
    ).toEqual(vectors);
    const webs = readdirSync(got.dir).filter(file => file.endsWith(".html")),
      inside = Buffer.from(bytes).toString("base64");
    expect(webs.length).toBeGreaterThan(1);
    for (const file of webs) {
      const web = readFileSync(join(got.dir, file), "utf8");
      expect([
        file,
        web.includes(bytesOf(got.dir, pictures(got).find(Boolean)!).toBase64()),
        /\.[ew]mf\b/.test(web),
        web.includes('"vector"'),
        web.includes(inside.slice(0, 60)),
        web.includes(vectors[0].of),
      ]).toEqual([file, true, false, false, false, false]);
    }
  });

  test("和原模板对照的时候画的是网页上那张 PNG，不是原图", () => {
    const work = tempDir("forge-metafile-"),
      copy =
        "for (const file of files) { if (ours) await paint(file); else await Bun.write(" +
        JSON.stringify(work) +
        ' + "/" + basename(file), Bun.file(file)); }';
    const { dir, raw } = templated(branded("p.emf", drawing(200, 100, MARKS)), standIn(work, copy));
    expect(raw.master.zh.find((b: Raw) => b.from === 70).vector).toEqual(
      vectorFor(
        dir,
        `assets/master/${digest(drawing(200, 100, MARKS))}.png`,
        drawing(200, 100, MARKS),
        "emf",
      ),
    );
    const media = (side: string) =>
      readdirSync(work)
        .filter(file => file.endsWith(`-${side}.pptx`))
        .map(file => unzipSync(readFileSync(join(work, file))))
        .flatMap(files =>
          shownIn(
            files,
            Object.keys(files).find(part => /^ppt\/slideMasters\/[^/]+\.xml$/.test(part))!,
          ).map(({ media }) => extname(media)),
        );
    expect([new Set(media("original")), new Set(media("imported"))]).toEqual([
      new Set([".emf"]),
      new Set([".png"]),
    ]);
  });

  test("check 说哪一块的原图不在了；图换过的、原图在的，不说", () => {
    const { dir } = templated(makeTemplate()),
      whole = emfPlus(BITMAP),
      of = digest(png(10));
    mkdirSync(join(dir, "assets", "p"), { recursive: true });
    for (const [name, bytes] of [
      ["旧.png", png(10)],
      ["新.png", png(200)],
      ["真.emf", whole],
      ["假.emf", PNG],
    ] as const)
      writeFileSync(join(dir, "assets", "p", name), bytes);
    const at = (id: string, image: string, file: string) => ({
      id,
      image: `assets/p/${image}.png`,
      vector: { file: `assets/p/${file}.emf`, of },
      bbox: [10, 10, 80, 40],
    });
    writeFileSync(
      join(dir, "pages", "01-a.forge"),
      JSON.stringify({
        zh: {
          blocks: [
            at("a", "旧", "真"),
            { id: "g", group: [at("b", "旧", "没有")] },
            at("c", "旧", "假"),
            at("d", "新", "没有"),
          ],
        },
      }),
    );
    const done = spawn([process.execPath, FORGE_CLI, "check"], dir, {
      ...process.env,
      SOFFICE: NO_OFFICE,
      CHROME: join(REPO, "tests", "fake-browser.ts"),
      EVALUATES: "[]",
    });
    expect([done.code, done.err]).toEqual([0, ""]);
    expect(done.out.split("\n").filter(line => line.includes("原图"))).toEqual([
      "注意，第 1 页 a（zh）：块 b 的原图 assets/p/没有.emf 找不到，转 PPTX 时放的是 PNG",
      "注意，第 1 页 a（zh）：块 c 的原图 assets/p/假.emf 不是 EMF、WMF 图片，转 PPTX 时放的是 PNG",
    ]);
  });
});

describe("原图跟着图走", () => {
  const IMAGE = "assets/pages/标志.png",
    FILE = "assets/pages/标志.emf",
    PAGE = SUMMARY,
    whole = emfPlus(BITMAP),
    old = png(10),
    vector = { file: FILE, of: digest(old) };
  const logo = { id: "logo", image: IMAGE, vector, bbox: [10, 10, 80, 40] };
  const put = (dir: string, files: Media) =>
    Object.entries(files).forEach(([name, bytes]) => {
      mkdirSync(dirname(join(dir, name)), { recursive: true });
      writeFileSync(join(dir, name), bytes);
    });
  const held = (dir: string) => {
    put(dir, { [IMAGE]: old, [FILE]: whole });
    rewrite(dir, PAGE, raw => LANGS.forEach(lang => raw[lang].blocks.push(structuredClone(logo))));
  };
  const originals = (dir: string) =>
    Object.values(written(dir).files).filter(bytes => Buffer.from(bytes).equals(Buffer.from(whole)))
      .length;

  test(
    "带到另一份稿子：原图一起带来，file 指着它现在的名字，那份稿子的 PPTX 里是原图；那边有同名的别的文件，另起名字",
    () =>
      Service.use(
        from =>
          Service.use(
            async to => {
              const got = await to.post("/api/bring", { from: from.base, blocks: { zh: [logo] } });
              expect([got.status, got.body.error]).toEqual([200, undefined]);
              const [block] = got.body.blocks.zh;
              expect(block).toEqual({
                ...logo,
                vector: { ...vector, file: "assets/pages/标志-2.emf" },
              });
              expect(bytesOf(to.dir, block.vector.file)).toEqual(new Uint8Array(whole));
              expect(originals(to.dir)).toBe(0);
              const pasted = await to.change(PAGE, "paste", { value: { blocks: { zh: [block] } } });
              expect([pasted.status, pasted.body.error]).toEqual([200, undefined]);
              expect(originals(to.dir)).toBe(1);
            },
            dir => put(dir, { [FILE]: PNG }),
          ),
        held,
      ),
    240_000,
  );

  test(
    "原图不见了：这块照样能在这份稿子里粘贴，也能带到另一份稿子，带过去的不再写 vector；图当原图写的也带不过去",
    () =>
      Service.use(
        from =>
          Service.use(async to => {
            rmSync(join(from.dir, FILE));
            await from.call("GET", "/api/mtime");
            const here = await from.change(PAGE, "paste", { value: { blocks: { zh: [logo] } } });
            expect([here.status, here.body.error]).toEqual([200, undefined]);
            const { vector: _, ...bare } = logo;
            const got = await to.post("/api/bring", {
              from: from.base,
              blocks: {
                zh: [logo, { ...logo, id: "odd", vector: { ...vector, file: "notes/标志.emf" } }],
              },
            });
            expect([got.status, got.body.error]).toEqual([200, undefined]);
            expect(got.body.blocks.zh).toEqual([bare, { ...bare, id: "odd" }]);
            expect(bytesOf(to.dir, IMAGE)).toEqual(new Uint8Array(old));
            expect(existsSync(join(to.dir, FILE))).toBe(false);
            const wrong = await to.post("/api/bring", {
              from: from.base,
              blocks: { zh: [{ id: "as-image", image: FILE, bbox: [10, 10, 80, 40] }] },
            });
            expect([wrong.status, wrong.body.error]).toEqual([
              409,
              `没粘贴：${FILE} 不是图片，也不是网页，带不过来`,
            ]);
          }),
        held,
      ),
    240_000,
  );

  test("退回存档：块上的 vector 和原图都回来，PPTX 里又是原图", () =>
    Service.use(
      async deck => {
        const kept = async () => (await deck.call("GET", "/api/archives")).body.timeline;
        const { id } = (await kept()).at(-1);
        deck.outside(PAGE, raw => LANGS.forEach(lang => raw[lang].blocks.pop()));
        for (const file of [IMAGE, FILE]) rmSync(join(deck.dir, file));
        await deck.call("GET", "/api/mtime");
        expect(await deck.post("/api/archive/restore", { id, page: "summary" })).toMatchObject({
          status: 200,
        });
        expect(LANGS.map(lang => deck.block(PAGE, lang, "logo"))).toEqual([logo, logo]);
        expect(bytesOf(deck.dir, FILE)).toEqual(new Uint8Array(whole));
        expect(originals(deck.dir)).toBe(1);
      },
      dir => (ownRepo(dir), held(dir)),
    ));

  test("挪、裁、改透明度，原图还在；换一张图，两种语言的 vector 一起去掉，撤销一起回来；换成同一张不动它", () =>
    Service.use(async deck => {
      const both = () => LANGS.map(lang => deck.block(PAGE, lang, "logo")!);
      await deck.change(PAGE, "bbox", { id: "logo", value: [50, 60, 160, 80] });
      await deck.change(PAGE, "set", { id: "logo", key: "opacity", value: 0.5 });
      await deck.change(PAGE, "set", { id: "logo", key: "corner_radius", value: 6 });
      expect(both().map(b => [b.vector, b.bbox, b.opacity, b.clip?.corner_radius])).toEqual(
        Array(2).fill([vector, [50, 60, 160, 80], 0.5, 6]),
      );
      const before = deck.text(PAGE);
      expect((await deck.change(PAGE, "image", { id: "logo", src: IMAGE })).status).toBe(200);
      expect(both().map(b => b.vector)).toEqual([vector, vector]);
      expect(
        (
          await deck.change(PAGE, "image", {
            id: "logo",
            data: `data:image/png;base64,${png(200).toBase64()}`,
            name: "新标志.png",
          })
        ).status,
      ).toBe(200);
      expect(both().map(b => [b.image, "vector" in b])).toEqual(
        Array(2).fill(["assets/pages/新标志.png", false]),
      );
      expect((await deck.post("/api/undo")).status).toBe(200);
      expect(deck.text(PAGE)).toBe(before);
      expect((await deck.post("/api/redo")).status).toBe(200);
      expect(both().map(b => "vector" in b)).toEqual([false, false]);
    }, held));
});

describe("LibreOffice 出毛病", () => {
  const three = () => ({
    "甲.emf": drawing(200, 100, block(10)),
    "乙.emf": drawing(200, 100, block(20)),
    "丙.emf": drawing(200, 100, block(30)),
  });
  const NOTHING = /EMF、WMF 图片有 3 张没搬过来：LibreOffice 没出图（.+）。再导入一次试试\n已拼好 /;

  test.each<[string, string]>([
    ["一张图都没写", "/usr/bin/true"],
    ["一启动就退出", "/usr/bin/false"],
  ])("%s：三张都照旧写 emf 图片，最后一行写原因，导入照样成功", (_, soffice) => {
    const got = importedBy(soffice, album(three()));
    expect([got.code, got.err]).toEqual([0, ""]);
    expect(got.out).toMatch(NOTHING);
    for (const name of Object.keys(three()))
      expect(got.out).toContain(`没搬：第 1 页的「${name}」，emf 图片\n`);
  });

  test("画到第二张就崩：只有那一张画不出来，另外两张都搬过来", () => {
    const work = tempDir("forge-metafile-"),
      files = three(),
      bad = digest(files["乙.emf"]);
    const got = importedBy(
      standIn(
        work,
        `for (const file of files) { if (file.includes("${bad}")) process.exit(77); await paint(file); }`,
      ),
      album(files),
    );
    expect([got.code, got.err]).toEqual([0, ""]);
    expect(got.out).toContain("没搬：第 1 页的「乙.emf」，LibreOffice 画不出来的 emf 图片\n");
    expect(got.out).not.toContain("EMF、WMF 图片有");
    expect(pictures(got)).toEqual([
      `assets/pages/${digest(files["甲.emf"])}.png`,
      undefined,
      `assets/pages/${digest(files["丙.emf"])}.png`,
    ]);
  });

  test("后两张一画就崩：两张都说画不出来，前面那张照样搬过来", () => {
    const work = tempDir("forge-metafile-"),
      files = three(),
      bad = [digest(files["乙.emf"]), digest(files["丙.emf"])];
    const got = importedBy(
      standIn(
        work,
        `for (const file of files) { if (${JSON.stringify(bad)}.some(mark => file.includes(mark))) process.exit(77); await paint(file); }`,
      ),
      album(files),
    );
    expect([got.code, got.err]).toEqual([0, ""]);
    for (const name of ["乙.emf", "丙.emf"])
      expect(got.out).toContain(`没搬：第 1 页的「${name}」，LibreOffice 画不出来的 emf 图片\n`);
    expect(got.out).not.toContain("EMF、WMF 图片有");
    expect(pictures(got)).toEqual([
      `assets/pages/${digest(files["甲.emf"])}.png`,
      undefined,
      undefined,
    ]);
  });

  test.each<[string, Media]>([
    ["三张", three()],
    ["只有一张", { "甲.emf": drawing(200, 100, block(10)) }],
  ])(
    "第一次一启动就退出、再启动就好了（%s）：都搬过来，不说哪一张画不出来；中间说一句还要再画",
    (_, files) => {
      const work = tempDir("forge-metafile-"),
        once = `if ((await Bun.file(${JSON.stringify(join(work, "runs"))}).text()).split("\\n").length === 2) process.exit(3);`;
      const got = importedBy(
        standIn(work, `${once}\nfor (const file of files) await paint(file);`),
        album(files),
      );
      expect([got.code, got.err]).toEqual([0, ""]);
      expect(pictures(got)).toEqual(
        Object.values(files).map(bytes => `assets/pages/${digest(bytes)}.png`),
      );
      expect(got.out).toContain(
        `…\nLibreOffice 没画完（程序中途退出，退出码 3），剩下的 ${Object.keys(files).length} 张再画一次…\n`,
      );
      expect(got.out).not.toMatch(/画不出来|没搬过来/);
    },
  );

  test("有一张没画出来、程序说成功：说那一张 LibreOffice 画不出来", () => {
    const work = tempDir("forge-metafile-"),
      got = importedBy(
        standIn(work, "for (const file of files.slice(1)) await paint(file);"),
        album(three()),
      );
    expect(pictures(got).filter(Boolean)).toHaveLength(2);
    expect(got.out).toContain("LibreOffice 画不出来的 emf 图片");
    expect(readFileSync(join(work, "runs"), "utf8")).toBe("3\n");
  });

  test("一直没有新的图出来：停掉它，说等了多久；还在一张张出图就接着等", async () => {
    const work = tempDir("forge-metafile-"),
      stuck = join(work, "stuck.sh"),
      slow = join(work, "slow.sh"),
      made = () => readdirSync(work).length;
    writeFileSync(stuck, `#!/bin/sh\necho $$ > '${join(work, "pid")}'\nexec sleep 300\n`, {
      mode: 0o755,
    });
    writeFileSync(slow, `#!/bin/sh\nfor k in 1 2 3 4 5 6; do sleep 1; touch '${work}'/$k; done\n`, {
      mode: 0o755,
    });
    expect(await draw(stuck, work, [], PAIR_SIZE, 3, made)).toBe("等了 3 秒还没画完，停掉了");
    expect(running(readFileSync(join(work, "pid"), "utf8").trim())).toBe(false);
    expect(await draw(slow, work, [], PAIR_SIZE, 3, made)).toBeNull();
  });

  test.each<[string, NodeJS.Signals]>([
    ["按 Ctrl+C", "SIGINT"],
    ["关掉终端窗口", "SIGHUP"],
  ])("new --from 画到一半%s：出图的程序停掉，不留稿子也不留临时文件", async (_, end) => {
    const work = tempDir("forge-metafile-"),
      tmp = tempDir("forge-metafile-tmp-"),
      dir = join(work, "稿子"),
      note = join(work, "pid"),
      stuck = join(work, "stuck.sh");
    writeFileSync(join(work, "原稿.pptx"), album(three()));
    writeFileSync(stuck, `#!/bin/sh\nsleep 300 &\necho $! > '${note}'\nwait\n`, { mode: 0o755 });
    const proc = Bun.spawn([process.execPath, FORGE_CLI, "new", dir, "--from", "原稿.pptx"], {
      cwd: work,
      env: { ...process.env, SOFFICE: stuck, TMPDIR: tmp },
      stdout: "pipe",
      stderr: "ignore",
    });
    const pid = await until(
      "出图的程序启动",
      async () => existsSync(note) && readFileSync(note, "utf8").trim(),
      60,
    );
    proc.kill(end);
    expect(await proc.exited).toBe(130);
    expect(running(String(pid))).toBe(false);
    expect(readdirSync(tmp).filter(name => name.startsWith("deck-"))).toEqual([]);
    expect(existsSync(dir)).toBe(false);
    expect(await new Response(proc.stdout).text()).toMatch(
      /^正在把 3 张 EMF、WMF 图片画成 PNG，大约要 \d+ 秒…\n$/,
    );
  });

  test("import-template 画到一半按 Ctrl+C：稿子一个字都没动", async () => {
    const { dir } = templated(makeTemplate()),
      tmp = tempDir("forge-metafile-tmp-"),
      note = join(dir, "pid"),
      stuck = join(dir, "stuck.sh"),
      kept = () => [
        readFileSync(join(dir, "deck.forge"), "utf8"),
        readdirSync(join(dir, "assets", "master")),
      ],
      before = kept();
    writeFileSync(join(dir, "base.pptx"), branded("p.emf", drawing(200, 100, MARKS)));
    writeFileSync(stuck, `#!/bin/sh\nsleep 300 &\necho $! > '${note}'\nwait\n`, { mode: 0o755 });
    const proc = Bun.spawn(
      [process.execPath, FORGE_CLI, "import-template", "base.pptx", "--replace"],
      {
        cwd: dir,
        env: { ...process.env, SOFFICE: stuck, TMPDIR: tmp },
        stdout: "ignore",
        stderr: "ignore",
      },
    );
    const pid = await until(
      "出图的程序启动",
      async () => existsSync(note) && readFileSync(note, "utf8").trim(),
      60,
    );
    proc.kill("SIGINT");
    expect(await proc.exited).toBe(130);
    expect(running(String(pid))).toBe(false);
    expect(kept()).toEqual(before);
    expect(readdirSync(tmp).filter(name => name.startsWith("deck-"))).toEqual([]);
  });
});

describe.skipIf(!!SKIP.真的画)("用本机的 LibreOffice 画", () => {
  const at = (png: Uint8Array, x: number, y: number) => {
    const view = new DataView(png.buffer, png.byteOffset),
      [width, height] = [view.getUint32(16), view.getUint32(20)];
    return shown(pixels(png)[Math.floor(y * height) * width + Math.floor(x * width)]!);
  };
  const rightly = (png: Uint8Array) => [
    at(png, 0.3, 0.5),
    at(png, 0.75, 0.5),
    at(png, 0.55, 0.5),
    at(png, 0.01, 0.02),
  ];
  const DRAWN = [[...RED], [...WHITE], [...CLEAR], [...CLEAR]];
  test.each<[string, Uint8Array]>([
    ["emf", drawing(200, 100, MARKS)],
    ["wmf", wmf(200, 100, MARKS)],
  ])(
    "%s：页面上原样的、裁过的、半透明的、裁成别的形状的、填在形状里的、铺底的，版式和母版上的，除了 vector 都和 PNG 的一样；三页用同一张只画一次、只存一份",
    (kind, bytes) => {
      const deck = (name: string, given: Uint8Array) =>
        importedBy(OFFICE!, withSlides([page(name), page(name), page(name)], branded(name, given)));
      const got = deck(`p.${kind}`, bytes),
        usual = deck("p.png", PNG),
        mark = digest(bytes);
      expect([got.code, got.err]).toEqual([0, ""]);
      expect(got.out).toMatch(/^正在把 1 张 EMF、WMF 图片画成 PNG，大约要 \d+ 秒…\n/);
      expect(got.out.replace("「vector」（空的 emf 图片）", "")).not.toMatch(/[ew]mf 图片/);
      const plain = (back: Imported, name: string) =>
        JSON.parse(
          JSON.stringify(
            [back.pages, readDeck(back.dir).master, readDeck(back.dir).layouts],
            (key, value) => (key === "vector" ? undefined : value),
          )
            .replaceAll(name, "图")
            .replaceAll(digest(PNG), "图"),
        );
      expect(plain(got, mark)).toEqual(plain(usual, digest(PNG)));
      expect(readdirSync(join(got.dir, "assets", "pages")).sort()).toEqual(
        [`${mark}.${kind}`, `${mark}.png`].sort(),
      );
      const png = bytesOf(got.dir, `assets/pages/${mark}.png`);
      expect(rightly(png)).toEqual(DRAWN);
      expect(bytesOf(got.dir, `assets/master/${mark}.png`)).toEqual(png);
      expect(readFileSync(join(got.dir, "index.html"), "utf8")).toContain(
        Buffer.from(png).toString("base64"),
      );
      const inside = exportDeck(got.dir).files,
        used = Object.entries(inside)
          .filter(([name]) => name.startsWith("ppt/slides/_rels/"))
          .map(([, xml]) => strFromU8(xml))
          .join("");
      expect([".png", `.${kind}`].filter(end => !used.includes(end))).toEqual([]);
    },
  );

  test("圆的边是渐渐变透明的，白色的圆在透明底上也在", () => {
    const got = importedBy(
      OFFICE!,
      album({
        "圆.emf": drawing(200, 200, [
          { shape: "ellipse", box: [20, 20, 180, 180], fill: [255, 255, 255] },
        ]),
      }),
    );
    const all = pixels(bytesOf(got.dir, pictures(got)[0]!)),
      alphas = new Set(all.map(colour => colour[3]!));
    expect([alphas.has(0), alphas.has(255)]).toEqual([true, true]);
    expect([...alphas].filter(alpha => alpha > 0 && alpha < 255).length).toBeGreaterThan(20);
    expect(
      all
        .filter(colour => colour[3]! > 40)
        .every(colour => colour.slice(0, 3).every(value => value > 245)),
    ).toBe(true);
  });

  test("坏掉的、有意做坏的和好的一起导入：都不停下，好的都搬过来", () => {
    const whole = drawing(200, 100, MARKS),
      wide = wmf(200, 100, MARKS),
      changed = (at: number, value: number) => {
        const out = whole.slice();
        new DataView(out.buffer).setUint32(at, value, true);
        return out;
      };
    const files: Media = {
      ...Object.fromEntries(
        [1, 2, 3, 4, 5, 6, 7].flatMap(k => [
          [`emf 八分之${k}.emf`, whole.slice(0, (whole.length * k) >> 3)],
          [`wmf 八分之${k}.wmf`, wide.slice(0, (wide.length * k) >> 3)],
        ]),
      ),
      "画框是零.emf": drawing(200, 100, MARKS, [0, 0, 0, 0]),
      "画框一公里.emf": drawing(200, 100, MARKS, [0, 0, 100_000_000, 100_000_000]),
      "零长.emf": changed(112, 0),
      "超出.emf": changed(112, 0xffffffff),
      "像素比文件多.emf": emfPlus(BITMAP, { claims: [30000, 30000] }),
      "什么都没画.emf": emf(200, 100, [record(37, new Uint8Array(4))]),
      "好的.emf": whole,
      "好的.wmf": wide,
    };
    const got = importedBy(OFFICE!, album(files));
    expect([got.code, got.err]).toEqual([0, ""]);
    expect(got.out).toContain(
      "没搬：第 1 页的「什么都没画.emf」，LibreOffice 画不出来的 emf 图片\n",
    );
    expect(got.out).not.toContain("EMF、WMF 图片有");
    expect(
      pictures(got)
        .slice(-2)
        .map(name => rightly(bytesOf(got.dir, name!))),
    ).toEqual([DRAWN, DRAWN]);
  });

  test("版式上的标志搬过来以后，和原模板对照得上", () => {
    const { out, raw } = templated(branded("p.emf", drawing(200, 100, MARKS)), OFFICE!),
      mark = digest(drawing(200, 100, MARKS));
    expect(raw.layouts[BRAND].zh.find((b: Raw) => b.from === 71).image).toBe(
      `assets/master/${mark}.png`,
    );
    expect(raw.master.zh.find((b: Raw) => b.from === 70).image).toBe(`assets/master/${mark}.png`);
    expect(out.trimEnd().split("\n").at(-1)).toBe("和原模板对照过：11 个版式，都对得上");
  });
});
