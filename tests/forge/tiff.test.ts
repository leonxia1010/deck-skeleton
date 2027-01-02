import { describe, expect, spyOn, test } from "bun:test";
import { strFromU8, unzipSync, unzlibSync } from "fflate";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadDeck } from "../../src/forge/deck.ts";
import { untouched } from "../../src/forge/template-read.ts";
import * as raster from "../../src/pptx/raster.ts";
import { svgToPng, tiffToPng } from "../../src/pptx/raster.ts";
import { spawn, tempDir } from "../harness.ts";
import { pixels } from "../png.ts";
import { exportDeck, FORGE_CLI, importDeck, type Imported, type Raw } from "../roundtrip.ts";
import { picture, rel, type SlideXml, sp, withSlides, xfrm } from "../slides.ts";
import { BRAND, editTemplate, makeTemplate, NIGHT, PNG_BASE64, twoMasters } from "../template.ts";
import { lzw, type Order, type Packing, type Picture, profile, tiff } from "../tiff.ts";

type Rgba = readonly [r: number, g: number, b: number, a: number];
type Media = Readonly<Record<string, Uint8Array>>;

const PNG = Uint8Array.from(atob(PNG_BASE64), char => char.charCodeAt(0));
const TIFF_TYPE =
  '<Default Extension="tif" ContentType="image/tiff"/><Default Extension="png" ContentType="image/png"/>';
const UNREADABLE = "读不了的 tiff 图片";
const W = 21,
  H = 17,
  SPOTS = Array.from({ length: W * H }, (_, k) => k);
const noise = (k: number) => ((k * 2654435761) >>> 7) & 255;
const noiseBytes = (length: number) => Array.from({ length }, (_, k) => noise(k));
const COLOURS: Rgba[] = SPOTS.map(k => [
  noise(k * 4),
  noise(k * 4 + 1),
  noise(k * 4 + 2),
  [255, 128, 3, 0, noise(k * 4 + 3)][k % 5]!,
]);
const CLEAR: Rgba = [0, 0, 0, 0];
const shown = (colour: Rgba): Rgba => (colour[3] === 0 ? CLEAR : colour);
const sample = (): Uint8Array =>
  tiff({ width: 4, height: 4, samples: Array.from({ length: 48 }, (_, k) => k * 5) });
const digest = (bytes: Uint8Array): string =>
  createHash("sha256").update(bytes).digest("hex").slice(0, 12);

const media = (files: Media) =>
  Object.fromEntries(
    Object.entries(files).map(
      ([name, bytes]) => [`ppt/media/${name}`, Uint8Array.from(bytes)] as const,
    ),
  );
const embed = (id: string, name: string) => rel(id, "image", `../media/${name}`);
const back = (id: string) =>
  `<p:bg><p:bgPr><a:blipFill><a:blip r:embed="${id}"/><a:stretch><a:fillRect/></a:stretch></a:blipFill><a:effectLst/></p:bgPr></p:bg>`;
const filled = (id: number, name: string, at: readonly number[], rId: string, geometry = "rect") =>
  sp(
    id,
    name,
    `${xfrm(at)}<a:prstGeom prst="${geometry}"><a:avLst/></a:prstGeom><a:blipFill><a:blip r:embed="${rId}"/><a:stretch><a:fillRect/></a:stretch></a:blipFill>`,
  );

function album(files: Media): Uint8Array {
  const names = Object.keys(files),
    pages = Array.from({ length: Math.ceil(names.length / 20) }, (_, k) =>
      names.slice(k * 20, k * 20 + 20),
    );
  const slides: SlideXml[] = pages.map(on => ({
    shapes: on
      .map((name, k) =>
        picture(k + 2, name, [(k % 5) * 100, Math.floor(k / 5) * 90, 80, 60], `rId${k + 10}`),
      )
      .join(""),
    rels: on.map((name, k) => embed(`rId${k + 10}`, name)).join(""),
  }));
  return withSlides(slides, makeTemplate(), media(files), TIFF_TYPE);
}

function carried(files: Media): Record<string, { path: string; bytes: Uint8Array } | null> {
  const got = importDeck(album(files));
  expect([got.code, got.err]).toEqual([0, ""]);
  const blocks: Raw[] = got.pages.flatMap(page => page.zh.blocks);
  return Object.fromEntries(
    Object.keys(files).map((name, k) => [
      name,
      blocks[k]!.image === undefined
        ? null
        : {
            path: blocks[k]!.image,
            bytes: new Uint8Array(readFileSync(join(got.dir, blocks[k]!.image))),
          },
    ]),
  );
}

function drawnAs(
  cases: readonly (readonly [name: string, bytes: Uint8Array, expected: readonly Rgba[]])[],
): void {
  const got = carried(Object.fromEntries(cases.map(([name, bytes]) => [`${name}.tif`, bytes])));
  const wrong = cases.flatMap(([name, , expected]) => {
    const file = got[`${name}.tif`];
    if (!file) return [`${name}：没搬过来`];
    const seen = pixels(file.bytes),
      at = expected.findIndex((colour, k) =>
        colour.some((value, c) => seen[k]?.[c] !== value && (colour[3] !== 0 || c === 3)),
      );
    return seen.length === expected.length && at < 0
      ? []
      : [`${name}：第 ${at} 个像素是 ${seen[at]}，应该是 ${expected[at]}`];
  });
  expect(wrong).toEqual([]);
}

function chunk(png: Uint8Array, kind: string): Uint8Array | null {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  for (let at = 8; at < png.length; at += view.getUint32(at) + 12) {
    if (strFromU8(png.subarray(at + 4, at + 8)) === kind)
      return png.subarray(at + 8, at + 8 + view.getUint32(at));
  }
  return null;
}

const premultiplied = (colour: Rgba) => [
  ...colour.slice(0, 3).map(value => Math.round((value * colour[3]) / 255)),
  colour[3],
];
const unmultiplied = (colour: Rgba): Rgba =>
  colour[3] === 0
    ? CLEAR
    : ([
        ...premultiplied(colour)
          .slice(0, 3)
          .map(value => Math.min(255, Math.round((value * 255) / colour[3]))),
        colour[3],
      ] as unknown as Rgba);
const opaque = ([r, g, b]: Rgba): Rgba => [r, g, b, 255];
const grey = ([r]: Rgba): Rgba => [r, r, r, 255];
const greyClear = ([r, , , a]: Rgba): Rgba => shown([r, r, r, a]);
const greyUnmultiplied = (colour: Rgba): Rgba => greyClear(unmultiplied(colour));
const ink = ([c, m, y, k]: Rgba): Rgba =>
  [
    ...[c, m, y].map(value => Math.round(255 * (1 - value / 255) * (1 - k / 255))),
    255,
  ] as unknown as Rgba;
const KINDS: Readonly<
  Record<
    string,
    readonly [
      how: Partial<Picture>,
      write: (colour: Rgba) => readonly number[],
      read: (colour: Rgba) => Rgba,
    ]
  >
> = {
  彩色: [{}, colour => colour.slice(0, 3), opaque],
  乘过透明度: [{ extra: [1] }, premultiplied, unmultiplied],
  没乘过透明度: [{ extra: [2] }, colour => colour, shown],
  四个数没说明: [{}, colour => colour, shown],
  灰度: [{ photometric: 1 }, colour => [colour[0]], grey],
  反着写的灰度: [{ photometric: 0 }, colour => [255 - colour[0]], grey],
  灰度带透明: [{ photometric: 1, extra: [2] }, colour => [colour[0], colour[3]], greyClear],
  灰度乘过透明度: [
    { photometric: 1, extra: [1] },
    colour => [premultiplied(colour)[0]!, colour[3]],
    greyUnmultiplied,
  ],
  印刷四色: [{ photometric: 5 }, colour => colour, ink],
};
const ORDERS: readonly Order[] = ["II", "MM"];
const made = (kind: string, how: Partial<Picture>) => {
  const [usual, write] = KINDS[kind]!,
    scale = how.bits === 16 ? 257 : 1;
  return tiff({
    width: W,
    height: H,
    samples: COLOURS.flatMap(colour => write(colour).map(value => value * scale)),
    rows: 5,
    ...usual,
    ...how,
  });
};
const cases = (
  kinds: readonly string[],
  hows: readonly (readonly [name: string, how: Partial<Picture>])[],
) =>
  kinds.flatMap(kind =>
    ORDERS.flatMap(order =>
      hows.map(
        ([name, how]) =>
          [
            `${kind}-${name}-${order}`,
            made(kind, { ...how, order }),
            COLOURS.map(KINDS[kind]![2]),
          ] as const,
      ),
    ),
  );

describe("PPTX 里的 TIFF 图片搬过来，存成 PNG，每个像素都对得上", () => {
  test("真实稿子里有的几种：彩色、带透明、灰度，不压缩和 LZW，两种字节顺序", () => {
    drawnAs(
      cases(
        ["彩色", "乘过透明度", "没乘过透明度", "四个数没说明", "灰度", "灰度带透明"],
        [
          ["不压缩", {}],
          ["LZW", { packing: "lzw" }],
          ["LZW 存差值", { packing: "lzw", predictor: true }],
        ],
      ),
    );
  });

  test("Photoshop 常存的几种：Deflate、PackBits、分块存、印刷四色、反着写的灰度", () => {
    const packings: [string, Partial<Picture>][] = [
      ["Deflate", { packing: "deflate" }],
      ["Deflate 存差值", { packing: "deflate", predictor: true }],
      ["PackBits", { packing: "packbits" }],
      ["Deflate 的旧编号", { packing: "deflate", tags: { 259: [32946] } }],
      ["分块", { tile: 16 }],
      ["分块 Deflate 存差值", { tile: 16, packing: "deflate", predictor: true }],
    ];
    drawnAs([
      ...cases(["彩色", "乘过透明度", "没乘过透明度"], packings),
      ...cases(
        ["印刷四色", "反着写的灰度", "灰度乘过透明度"],
        [
          ["不压缩", {}],
          ["LZW 存差值", { packing: "lzw", predictor: true }],
        ],
      ),
    ]);
  });

  test("一个颜色用两个字节存的，变成一个字节", () => {
    const packings: Packing[] = ["none", "lzw", "deflate"];
    drawnAs(
      cases(
        ["彩色", "没乘过透明度", "灰度", "印刷四色"],
        packings.map(packing => [packing, { packing, bits: 16, predictor: packing !== "none" }]),
      ),
    );
  });

  test("调色板的", () => {
    const table = Array.from(
        { length: 256 },
        (_, k) => [noise(k), noise(k + 300), noise(k + 600), 255] as const,
      ),
      map = [0, 1, 2].flatMap(c => table.map(colour => colour[c]! * 257));
    const samples = SPOTS.map(k => noise(k + 900));
    const maps = { 两个字节的: map, 一个字节的: map.map(value => value / 257) };
    drawnAs(
      ORDERS.flatMap(order =>
        (["none", "lzw"] as const).flatMap(packing =>
          Object.entries(maps).map(
            ([name, colours]) =>
              [
                `${name}-${packing}-${order}`,
                tiff({
                  width: W,
                  height: H,
                  samples,
                  photometric: 3,
                  order,
                  packing,
                  predictor: packing === "lzw",
                  rows: 5,
                  tags: { 320: colours },
                }),
                samples.map(index => table[index]!),
              ] as const,
          ),
        ),
      ),
    );
  });

  test("没写一条有几行、写着一条有无数行、压缩内容比一次读的多：照样读得全", () => {
    const [width, height] = [300, 200],
      colours = Array.from({ length: width * height }, (_, k): Rgba => [
        noise(k * 3),
        noise(k * 3 + 1),
        noise(k * 3 + 2),
        255,
      ]),
      samples = colours.flatMap(colour => colour.slice(0, 3));
    drawnAs(
      [
        ["没写", { 278: null }],
        ["无数行", { 278: [2 ** 32 - 1] }],
      ].map(
        ([name, tags]) =>
          [
            name as string,
            tiff({ width, height, samples, packing: "lzw", tags: tags as Picture["tags"] }),
            colours,
          ] as const,
      ),
    );
  });

  test("半透明的红在两种存法里都是正红；全透明的地方不留它自己的颜色，存的是旁边看得见的颜色", () => {
    const [half, blue]: Rgba[] = [
        [255, 0, 0, 128],
        [0, 0, 255, 255],
      ],
      hidden = [90, 80, 70, 0],
      size = { width: 3, height: 2 };
    const got = carried(
      Object.fromEntries(
        [1, 2].map(extra => [
          `${extra}.tif`,
          tiff({
            ...size,
            samples: [
              ...(extra === 1 ? premultiplied(half!) : half!),
              ...hidden,
              ...hidden,
              ...hidden,
              ...hidden,
              ...blue!,
            ],
            extra: [extra],
            tags: { 34675: profile() },
          }),
        ]),
      ),
    );
    const beside = (colour: Rgba) => [...colour.slice(0, 3), 0];
    for (const file of Object.values(got)) {
      const seen = pixels(file!.bytes).map(pixel => [...pixel]);
      expect([seen[0], seen[5]]).toEqual([[...half!], [...blue!]]);
      expect([seen[1], seen[3]]).toEqual([beside(half!), beside(half!)]);
      expect([seen[2], seen[4]]).toEqual([beside(blue!), beside(blue!)]);
      const inside = chunk(file!.bytes, "iCCP")!;
      expect(unzlibSync(inside.subarray(inside.indexOf(0) + 2))).toEqual(profile());
    }
  });

  test("没有全透明像素的、整张都透明的：转出来的文件和以前一个字节不差", () => {
    const got = carried({
      "不透明.tif": made("彩色", {}),
      "半透明.tif": tiff({
        width: 2,
        height: 1,
        samples: [255, 0, 0, 128, 0, 9, 0, 1],
        extra: [2],
      }),
      "全透明.tif": tiff({ width: 2, height: 1, samples: [9, 9, 9, 0, 7, 7, 7, 0], extra: [2] }),
    });
    expect(Object.entries(got).map(([name, file]) => [name, digest(file!.bytes)])).toEqual([
      ["不透明.tif", "692c92f0b74e"],
      ["半透明.tif", "299dd1a617af"],
      ["全透明.tif", "4e754b6398ee"],
    ]);
  });

  test("存法少见、转出来颜色可能不对的，不搬，说读不了", () => {
    const files = {
      "颜色分开存.tif": made("彩色", { tags: { 284: [2] } }),
      "第四个数不是透明度.tif": made("四个数没说明", {
        extra: [0],
        packing: "lzw",
        predictor: true,
      }),
      "分块 LZW.tif": made("彩色", { tile: 16, packing: "lzw" }),
      "小数.tif": made("彩色", { bits: 16, tags: { 339: [3, 3, 3] } }),
      "里面是 JPEG.tif": made("彩色", { tags: { 259: [7] } }),
      "黑白两色.tif": made("灰度", { tags: { 258: [1] } }),
      "比特倒着排.tif": made("灰度", { tags: { 266: [2] } }),
      "Lab 颜色.tif": made("彩色", { tags: { 262: [8] } }),
    };
    const { out } = importDeck(album(files));
    expect(
      Object.keys(files).filter(name => !out.includes(`没搬：第 1 页的「${name}」，${UNREADABLE}`)),
    ).toEqual([]);
  });

  test("文件里有第二张图、写着要转向：取第一张，照存的样子", () => {
    const first = made("彩色", {}),
      view = new DataView(first.buffer),
      at = view.getUint32(4, true),
      size = 2 + view.getUint16(at, true) * 12,
      second = first.slice(at, at + size + 4);
    new DataView(second.buffer).setUint32(2 + 8, 1, true);
    view.setUint32(at + size, first.length, true);
    drawnAs([
      ["转向", made("彩色", { tags: { 274: [6] } }), COLOURS.map(opaque)],
      ["第二张", Uint8Array.from([...first, ...second]), COLOURS.map(opaque)],
    ]);
  });

  test("颜色特性文件：彩色图的原样放进 PNG；灰度的、超过 1 MB 的、印刷四色的不放", () => {
    const own = profile();
    const got = carried({
      "彩色.tif": made("彩色", { tags: { 34675: own } }),
      "没有.tif": made("彩色", {}),
      "灰度的.tif": made("灰度", { tags: { 34675: profile("GRAY") } }),
      "彩色图带灰度的.tif": made("彩色", { tags: { 34675: profile("GRAY") } }),
      "刚好.tif": made("彩色", { tags: { 34675: profile("RGB ", 2 ** 20) } }),
      "太大.tif": made("彩色", { tags: { 34675: profile("RGB ", 2 ** 20 + 2) } }),
      "四色.tif": made("印刷四色", { tags: { 34675: profile("CMYK") } }),
    });
    const held = Object.fromEntries(
      Object.entries(got).map(([name, file]) => {
        const inside = chunk(file!.bytes, "iCCP");
        return [name, inside && unzlibSync(inside.subarray(inside.indexOf(0) + 2)).length];
      }),
    );
    expect(held).toEqual({
      "彩色.tif": own.length,
      "没有.tif": null,
      "灰度的.tif": null,
      "彩色图带灰度的.tif": null,
      "刚好.tif": 2 ** 20,
      "太大.tif": null,
      "四色.tif": null,
    });
    const inside = chunk(got["彩色.tif"]!.bytes, "iCCP")!;
    expect(unzlibSync(inside.subarray(inside.indexOf(0) + 2))).toEqual(own);
  });

  test("叫 tif 其实是 JPEG、PNG 的，原样搬，用它本来的扩展名；别的读不了", () => {
    const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, ...noiseBytes(60)]);
    const got = carried({
      "照片.tif": jpeg,
      "截图.tif": PNG,
      "别的.tif": Uint8Array.from([0x49, 0x49, 0xbc, 1, ...noiseBytes(60)]),
    });
    expect([got["照片.tif"]!.path, got["照片.tif"]!.bytes]).toEqual([
      `assets/pages/${digest(jpeg)}.jpg`,
      jpeg,
    ]);
    expect([got["截图.tif"]!.path, got["截图.tif"]!.bytes]).toEqual([
      `assets/pages/${digest(PNG)}.png`,
      PNG,
    ]);
    expect(got["别的.tif"]).toBeNull();
  });
});

const importedPages = (back: Imported, files: Media) =>
  back.pages.map(page =>
    JSON.parse(
      Object.entries(files).reduce(
        (text, [name, bytes]) =>
          text.replaceAll(`${digest(bytes)}.png`, name.replace(/\.\w+$/, "")),
        JSON.stringify(page),
      ),
    ),
  );

describe("TIFF 在页面上和 PNG 一样用", () => {
  const cropped = (id: number, name: string, rId: string) =>
    picture(id, name, [10, 100, 80, 60], rId)
      .replace("<a:stretch>", '<a:srcRect l="10000" t="20000" r="5000" b="0"/><a:stretch>')
      .replace('prst="rect"', 'prst="ellipse"');
  const faded = (id: number, name: string, rId: string) =>
    picture(id, name, [110, 100, 80, 60], rId)
      .replace(/<a:blip ([^>]*)\/>/, '<a:blip $1><a:alphaModFix amt="40000"/></a:blip>')
      .replace('prst="rect"', 'prst="hexagon"');
  const page = (file: string): SlideXml => ({
    shapes: `${picture(2, "图", [10, 10, 80, 60], "rId9")}${cropped(3, "裁过", "rId9")}${faded(4, "半透明", "rId9")}${filled(5, "框", [210, 10, 80, 60], "rId9", "roundRect")}`,
    bg: back("rId9"),
    rels: embed("rId9", file),
  });
  const deck = (name: string, bytes: Uint8Array) =>
    importDeck(
      withSlides(
        [page(name), page(name), page(name)],
        makeTemplate(),
        media({ [name]: bytes }),
        TIFF_TYPE,
      ),
    );

  test("裁剪、半透明、裁成别的形状、填在形状里、铺底，写出来的块和 PNG 的一样；三页用同一张只存一份，文件名照 TIFF 的内容起", () => {
    const image = sample(),
      asTiff = deck("p.tif", image),
      asPng = deck("p.png", PNG);
    expect([asTiff.code, asTiff.err]).toEqual([0, ""]);
    expect(asTiff.out).not.toContain("tiff 图片");
    expect(importedPages(asTiff, { "p.tif": image })).toEqual(
      importedPages(asPng, { "p.png": PNG }),
    );
    expect(readdirSync(join(asTiff.dir, "assets", "pages"))).toEqual([`${digest(image)}.png`]);
  });

  test("转出的 PPTX 里是 PNG，没有 TIFF；网页里也是 PNG", () => {
    const image = sample(),
      { dir } = deck("p.tif", image);
    const png = Uint8Array.from(readFileSync(join(dir, "assets", "pages", `${digest(image)}.png`)));
    const files = exportDeck(dir).files,
      inside = Object.keys(files).filter(name => name.startsWith("ppt/media/"));
    expect(inside.filter(name => /\.tiff?$/.test(name))).toEqual([]);
    expect(inside.some(name => Buffer.from(files[name]!).equals(png))).toBe(true);
    expect(spawn([process.execPath, FORGE_CLI, "build", dir], dir).code).toBe(0);
    const web = readFileSync(join(dir, "index.html"), "utf8");
    expect(web).toContain(Buffer.from(png).toString("base64"));
    expect(web).not.toContain("image/tiff");
  });

  test("读不了的 TIFF：图片点名、留虚线框，底图和填充各说一句，别的照搬", () => {
    const got = importDeck(
      withSlides(
        [
          {
            ...page("p.tif"),
            shapes: `${picture(2, "坏图", [10, 10, 80, 60], "rId9")}${filled(5, "框", [210, 10, 80, 60], "rId9")}${picture(6, "好图", [310, 10, 80, 60], "rId8")}`,
            rels: embed("rId9", "p.tif") + embed("rId8", "q.tif"),
          },
        ],
        makeTemplate(),
        media({ "p.tif": sample().slice(0, 40), "q.tif": sample() }),
        TIFF_TYPE,
      ),
    );
    expect([got.code, got.err]).toEqual([0, ""]);
    for (const said of [
      `没搬：第 1 页的「坏图」，${UNREADABLE}`,
      `第 1 页的底色是${UNREADABLE}，没搬`,
      "「框」用图片填充，填充没搬",
    ])
      expect(got.out).toContain(said);
    expect(got.pages[0]!.zh.blocks.map((b: Raw) => [b.rect, b.for])).toContainEqual([
      `${UNREADABLE}「坏图」没搬过来`,
      ["internal"],
    ]);
    expect(got.pages[0]!.zh.blocks.at(-1).image).toBe(`assets/pages/${digest(sample())}.png`);
  });
});

const LAYOUT = (n: number) => `ppt/slideLayouts/slideLayout${n}.xml`,
  RELS = (n: number) => `ppt/slideLayouts/_rels/slideLayout${n}.xml.rels`;
const MASTER = "ppt/slideMasters/slideMaster1.xml",
  MASTER_RELS = "ppt/slideMasters/_rels/slideMaster1.xml.rels";
const insert = (inside: string) => (text: string) =>
  text.replace("</p:spTree>", `${inside}</p:spTree>`);
const relate = (inside: string) => (text: string) =>
  text.replace("</Relationships>", `${inside}</Relationships>`);
const ground = (id: string) => (text: string) =>
  text.replace(/<p:bg>.*?<\/p:bg>/s, "").replace(/(<p:cSld[^>]*>)/, `$1${back(id)}`);
const typed = {
  "[Content_Types].xml": (text: string) => text.replace("</Types>", `${TIFF_TYPE}</Types>`),
};
const readDeck = (dir: string): Raw => JSON.parse(readFileSync(join(dir, "deck.forge"), "utf8"));
const writeDeck = (dir: string, raw: Raw) =>
  writeFileSync(join(dir, "deck.forge"), JSON.stringify(raw));
const forge = (dir: string, ...args: string[]) =>
  spawn([process.execPath, FORGE_CLI, ...args], dir);

function branded(name: string, bytes: Uint8Array): Uint8Array {
  return editTemplate(
    makeTemplate(),
    {
      ...typed,
      [MASTER]: text =>
        insert(picture(70, "标志", [600, 10, 60, 40], "rId95"))(ground("rId95")(text)),
      [MASTER_RELS]: relate(embed("rId95", name)),
      [LAYOUT(6)]: text =>
        insert(picture(71, "花边", [10, 300, 60, 40], "rId95"))(ground("rId95")(text)),
      [RELS(6)]: relate(embed("rId95", name)),
      [LAYOUT(1)]: ground("rId95"),
      [RELS(1)]: relate(embed("rId95", name)),
    },
    media({ [name]: bytes }),
  );
}

function templated(template: Uint8Array): { dir: string; out: string; raw: Raw } {
  const dir = tempDir("forge-tiff-");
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
  const done = forge(dir, "import-template", "base.pptx");
  expect([done.code, done.err]).toEqual([0, ""]);
  return { dir, out: done.out, raw: readDeck(dir) };
}

function layoutPart(dir: string, name: string): { xml: string; media: string[] } {
  const done = forge(dir, "pptx", "--lang", "zh", "-o", join(dir, "out.pptx"));
  expect([done.code, done.err]).toEqual([0, ""]);
  const files = unzipSync(readFileSync(join(dir, "out.pptx")));
  const part = Object.keys(files).find(
    file =>
      /^ppt\/slideLayouts\/[^/]+\.xml$/.test(file) &&
      strFromU8(files[file]!).includes(`<p:cSld name="${name}"`),
  )!;
  const rels = files[part.replace("slideLayouts/", "slideLayouts/_rels/") + ".rels"];
  return {
    xml: strFromU8(files[part]!),
    media: rels
      ? [...strFromU8(rels).matchAll(/Target="\.\.\/media\/([^"]+)"/g)].map(m => m[1]!)
      : [],
  };
}

describe("母版和版式上的 TIFF 成了普通图片", () => {
  test("import-template：图片和底图和 PNG 的一样写进母版、版式，不再是原件；网页上看得见", () => {
    const image = sample(),
      asTiff = templated(branded("p.tif", image)),
      asPng = templated(branded("p.png", PNG));
    const plain = (raw: Raw, bytes: Uint8Array) =>
      JSON.parse(
        JSON.stringify([raw.master, raw.layouts])
          .replaceAll(digest(bytes), "图")
          .replaceAll(digest(PNG), "图"),
      );
    expect(plain(asTiff.raw, image)).toEqual(plain(asPng.raw, PNG));
    expect(asTiff.raw.master.zh.find((b: Raw) => b.from === 70).image).toBe(
      `assets/master/${digest(image)}.png`,
    );
    expect(asTiff.raw.layouts["Title Slide"].bg_image).toBe(`assets/master/${digest(image)}.png`);
    expect(asTiff.out).not.toContain("tiff 图片");
    expect(forge(asTiff.dir, "build").code).toBe(0);
    expect(readFileSync(join(asTiff.dir, "index.html"), "utf8")).toContain(
      Buffer.from(tiffToPng(image)).toString("base64"),
    );
  });

  test("new --from：页面、版式、母版的 TIFF 图片和底图都搬，转出的 PPTX 里都是 PNG", () => {
    const image = sample(),
      other = tiff({ width: 2, height: 2, samples: [9, 8, 7, 6, 5, 4, 3, 2, 1, 0, 1, 2] });
    const got = importDeck(
      withSlides(
        [
          {
            shapes: picture(2, "图", [10, 10, 80, 60], "rId9"),
            bg: back("rId9"),
            rels: embed("rId9", "q.tif"),
            layout: 6,
          },
        ],
        branded("p.tif", image),
        media({ "q.tif": other }),
      ),
    );
    expect([got.code, got.err]).toEqual([0, ""]);
    const raw = readDeck(got.dir);
    expect([raw.master.bg_image, raw.layouts[BRAND].bg_image]).toEqual([
      `assets/master/${digest(image)}.png`,
      `assets/master/${digest(image)}.png`,
    ]);
    expect(got.pages[0]!.zh.blocks.map((b: Raw) => b.image)).toEqual([
      `assets/pages/${digest(other)}.png`,
      `assets/pages/${digest(other)}.png`,
    ]);
    const files = exportDeck(got.dir).files,
      used = Object.entries(files)
        .filter(([name]) =>
          /^ppt\/slides\/_rels\/|^ppt\/slideLayouts\/_rels\/slideLayout6|^ppt\/slideMasters\/_rels\//.test(
            name,
          ),
        )
        .map(([, bytes]) => strFromU8(bytes))
        .join("");
    expect(used).toContain(".png");
    expect(used).not.toContain(".tif");
  });

  test("读不了的 TIFF 在版式上还是原件，PPTX 里原样保留；做底图的说一句", () => {
    const { dir, out, raw } = templated(branded("p.tif", sample().slice(0, 40)));
    expect(raw.layouts[BRAND].zh.find((b: Raw) => b.keep === 71)).toMatchObject({
      keep: 71,
      name: "花边",
    });
    expect(raw.layouts["Title Slide"].bg_image).toBeUndefined();
    expect(out).toContain(`模板版式「Title Slide」的底色是${UNREADABLE}，没搬`);
    expect(layoutPart(dir, BRAND).xml).toContain('name="花边"');
  });
});

describe("模板怎么导入的，转 PPTX 时就怎么读", () => {
  const nights = () =>
    editTemplate(
      twoMasters(),
      {
        ...typed,
        [LAYOUT(12)]: text => text.replace(/<p:sp><p:nvSpPr><p:cNvPr id="40".*?<\/p:sp>/s, ""),
        "ppt/slideMasters/slideMaster2.xml": insert(
          picture(72, "夜标", [600, 10, 60, 40], "rId95"),
        ),
        "ppt/slideMasters/_rels/slideMaster2.xml.rels": relate(embed("rId95", "p.tif")),
      },
      media({ "p.tif": sample() }),
    );

  test("deck.forge 记下导入时转过哪几种图片；手写坏了会说", () => {
    const { dir, raw } = templated(branded("p.tif", sample()));
    expect(raw.converted).toContain("tiff");
    expect(readDeck(importDeck(album({ "p.tif": sample() })).dir).converted).toContain("tiff");
    writeDeck(dir, { ...raw, converted: "tiff" });
    const done = forge(dir, "build");
    expect(done.code).not.toBe(0);
    expect(done.err).toContain("converted 是导入模板时记下的，别手改");
  });

  test("以前导入的稿子没有这一项：版式上没搬过来的 TIFF 底图，PPTX 里还在", () => {
    const { dir, raw } = templated(branded("p.tif", sample()));
    expect(raw.layouts["Title Slide"].bg_image).toBeString();
    delete raw.converted;
    delete raw.layouts["Title Slide"].bg_image;
    writeDeck(dir, raw);
    const { xml, media } = layoutPart(dir, "Title Slide");
    expect(xml).toMatch(/<p:bg><p:bgPr><a:blipFill/);
    expect(media.some(name => name.endsWith(".tif"))).toBe(true);
  });

  test("以前导入的稿子，第二个母版上有 TIFF：只有占位符的版式不重画", () => {
    const { dir, raw } = templated(nights());
    const name = Object.keys(raw.layouts).find(
      name => name !== NIGHT && raw.layouts[name].zh.some((b: Raw) => b.from === 72),
    )!;
    const before = layoutPart(dir, name);
    delete raw.converted;
    raw.layouts[name].zh = raw.layouts[name].zh.filter((b: Raw) => b.from !== 72);
    writeDeck(dir, raw);
    const after = layoutPart(dir, name);
    expect(after.xml).toBe(before.xml);
    expect(after.xml).not.toContain("<p:pic>");
  });

  test("以前导入的稿子再导入一次、加 --replace：原件换成图片，记下转过 TIFF", () => {
    const image = sample(),
      { dir, raw } = templated(branded("p.tif", image)),
      box = [10, 300, 60, 40];
    delete raw.converted;
    raw.layouts[BRAND].zh = raw.layouts[BRAND].zh.map((b: Raw) =>
      b.from === 71 ? { id: b.id, keep: 71, name: "花边", bbox: box } : b,
    );
    writeDeck(dir, raw);
    expect(forge(dir, "import-template", "base.pptx", "--replace").code).toBe(0);
    const now = readDeck(dir);
    expect(now.converted).toContain("tiff");
    expect(now.layouts[BRAND].zh.filter((b: Raw) => b.keep === 71 || b.from === 71)).toMatchObject([
      { from: 71, image: `assets/master/${digest(image)}.png`, bbox: box },
    ]);
  });

  test("转 PPTX 再读模板时，用稿子里存着的那张转好的图，不再转一遍；这张图删了也不转，用到它的版式不再照模板留着", () => {
    const image = sample(),
      { dir, raw } = templated(nights()),
      deck = loadDeck(dir),
      template = join(dir, "base.pptx"),
      file = join(dir, "assets", "master", `${digest(image)}.png`);
    const name = Object.keys(raw.layouts).find(
      name => name !== NIGHT && raw.layouts[name].zh.some((b: Raw) => b.from === 72),
    )!;
    const converted = spyOn(raster, "tiffToPng");
    try {
      const held = untouched(deck, template);
      rmSync(file);
      const again = untouched(deck, template);
      expect(converted.mock.calls.length).toBe(0);
      expect(held).toContain(name);
      expect(again).toEqual(held.filter(kept => kept !== name));
    } finally {
      converted.mockRestore();
    }
  });

  test("新导入的稿子：底图在网页和 PPTX 里都有；用户拿掉的，PPTX 里也没有", () => {
    const image = sample(),
      { dir, raw } = templated(branded("p.tif", image));
    expect(layoutPart(dir, "Title Slide").xml).toMatch(/<p:bg><p:bgPr><a:blipFill/);
    expect(forge(dir, "build").code).toBe(0);
    expect(
      readFileSync(join(dir, "index.html"), "utf8").match(/<img alt="" data-bg [^>]*>/)![0],
    ).toContain(`data:image/png;base64,${Buffer.from(tiffToPng(image)).toString("base64")}`);
    delete raw.layouts["Title Slide"].bg_image;
    raw.layouts["Title Slide"].bg_color = "#FFFFFF";
    writeDeck(dir, raw);
    expect(layoutPart(dir, "Title Slide")).toMatchObject({
      xml: expect.not.stringContaining("<p:bgPr><a:blipFill"),
      media: [],
    });
  });
});

describe("坏掉的、有意做坏的 TIFF 不会让导入停下", () => {
  test("截断的、写着很大的、指到文件外面的、没有内容的、压缩内容坏了的，各说一句，好的照搬", () => {
    const whole = made("没乘过透明度", { packing: "lzw", predictor: true });
    const endless = Uint8Array.from({ length: 4000 }, (_, k) => noise(k) | 128);
    const tag = (bytes: Uint8Array, id: number, value: number) => {
      const out = bytes.slice(),
        view = new DataView(out.buffer),
        at = view.getUint32(4, true);
      for (let k = at + 2; k < at + 2 + view.getUint16(at, true) * 12; k += 12)
        if (view.getUint16(k, true) === id) view.setUint32(k + 8, value, true);
      return out;
    };
    const one = tiff({
      width: 8,
      height: 8,
      samples: Array(192).fill(7),
      tags: { 34675: profile() },
    });
    const broken: Record<string, Uint8Array> = {
      ...Object.fromEntries(
        [1, 2, 3, 4, 5, 6, 7].map(k => [
          `截到八分之${k}.tif`,
          whole.slice(0, Math.floor((whole.length * k) / 8)),
        ]),
      ),
      "空的.tif": new Uint8Array(0),
      "指到外面.tif": tag(one, 273, 1_000_000),
      "一条都没有.tif": tiff({
        width: 8,
        height: 8,
        samples: Array(192).fill(7),
        strips: [],
        tags: { 273: [], 279: [] },
      }),
      "每条零行.tif": tag(one, 278, 0),
      "不收尾.tif": tiff({
        width: 90,
        height: 90,
        samples: Array(90 * 90 * 3).fill(0),
        packing: "lzw",
        strips: [endless],
      }),
      "半截压缩.tif": tiff({
        width: 90,
        height: 90,
        samples: Array(90 * 90 * 3).fill(0),
        packing: "lzw",
        strips: [lzw(new Uint8Array(500), false)],
      }),
    };
    const huge = [256, 257, 278].reduce(
      (bytes, id) => tag(bytes, id, 100_000),
      tiff({ width: 4, height: 4, samples: Array(48).fill(7) }),
    );
    expect(huge.length).toBeLessThan(300);
    const files = {
      ...broken,
      "很大.tif": huge,
      "特性在外面.tif": tag(one, 34675, 1_000_000),
      "好的.tif": sample(),
    };
    const got = importDeck(album(files));
    expect([got.code, got.err]).toEqual([0, ""]);
    for (const name of Object.keys(broken))
      expect(got.out).toContain(`没搬：第 1 页的「${name}」，${UNREADABLE}`);
    expect(got.out).toContain("没搬：第 1 页的「很大.tif」，太大的 tiff 图片（100000 × 100000）");
    expect(got.pages[0]!.zh.blocks.map((b: Raw) => b.image !== undefined)).toEqual(
      Object.keys(files).map(name => ["特性在外面.tif", "好的.tif"].includes(name)),
    );
  });

  test("每一条都指向同一大段没有内容的压缩数据：很快就说读不了，不会一直读下去", () => {
    const empty = new Uint8Array(270_000),
      height = 5000;
    for (let k = 0; k < empty.length; k += 9) empty.set([128, 64, 32, 16, 8, 4, 2, 1, 0], k);
    const strip = Uint8Array.from([...empty, ...lzw(new Uint8Array(3))]);
    const bytes = tiff({
      width: 1,
      height,
      samples: Array(height * 3).fill(0),
      packing: "lzw",
      rows: 1,
      strips: [strip],
      tags: { 273: Array(height).fill(8), 279: Array(height).fill(strip.length) },
    });
    const got = importDeck(album({ "重复.tif": bytes, "好的.tif": sample() }));
    expect(got.out).toContain(`没搬：第 1 页的「重复.tif」，${UNREADABLE}`);
    expect(got.pages[0]!.zh.blocks[1].image).toBe(`assets/pages/${digest(sample())}.png`);
  });

  test("一张图让解码的程序中途垮掉：说这张读不了，下一张照常转，SVG 里的字照常画", () => {
    const svg =
        '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="30"><text x="4" y="22" font-size="20">Text</text></svg>',
      before = svgToPng(svg, 160),
      good = tiffToPng(sample());
    expect(pixels(before).some(([, , , alpha]) => alpha! > 0)).toBe(true);
    expect(() => tiffToPng(new Uint8Array(2 ** 31))).toThrow(
      expect.objectContaining({ name: "ValueError" }),
    );
    expect(tiffToPng(sample())).toEqual(good);
    expect(svgToPng(svg, 160)).toEqual(before);
  });
});

describe("稿子里直接写了 .tif", () => {
  test("浏览器画不出 TIFF：build 和 check 说是哪一页、哪张图、怎么办；PPTX 照样带着它", () => {
    const { dir, raw } = templated(makeTemplate());
    mkdirSync(join(dir, "assets"), { recursive: true });
    for (const name of ["a.tif", "b.TIFF"]) writeFileSync(join(dir, "assets", name), sample());
    writeFileSync(
      join(dir, "pages", "01-a.forge"),
      JSON.stringify({
        zh: { blocks: [{ id: "p", image: "assets/a.tif", bbox: [10, 10, 80, 60] }] },
      }),
    );
    delete raw.master.bg_color;
    writeDeck(dir, { ...raw, master: { ...raw.master, bg_image: "assets/b.TIFF" } });
    for (const command of ["build", "check"]) {
      const { out, err } = forge(dir, command),
        said = out + err;
      expect(said).toContain(
        "[slide 1] blocks/0: image 'assets/a.tif' is a TIFF, which browsers cannot draw; save it as PNG or JPEG",
      );
      expect(said).toMatch(
        /\[slide 1\].*: bg_image "assets\/b\.TIFF" is a TIFF, which browsers cannot draw; save it as PNG or JPEG/,
      );
    }
    expect(forge(dir, "pptx", "--lang", "zh", "-o", join(dir, "out.pptx")).out).not.toContain(
      "TIFF",
    );
    expect(existsSync(join(dir, "out.pptx"))).toBe(true);
  });
});
