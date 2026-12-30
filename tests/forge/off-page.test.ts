import { beforeAll, describe, expect, test } from "bun:test";
import { strFromU8, unzipSync } from "fflate";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import type { Raw } from "../../src/forge/deck.ts";
import { offPage, tooFar, turnedBox } from "../../src/forge/offpage.ts";
import { hasChrome, REPO, spawn, tempDir } from "../harness.ts";
import { readPptx } from "../pptx.ts";
import { exportDeck, importDeck } from "../roundtrip.ts";
import { box, withSlides, words } from "../slides.ts";
import { Service, SUMMARY } from "./service.ts";

const CLI = join(REPO, "src", "forge", "cli.ts");
const SECRET = "PARKEDWORD",
  IN_GROUP = "PARKEDMEMBER",
  IN_LAYOUT = "PARKEDLAYOUT",
  ON_PAGE = "ONTHEPAGE";
const PARKED_FILL = "AB12CD",
  PICTURE_FILL = "13579b";
const svg = (fill: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="80"><rect width="100" height="80" fill="#${fill}"/></svg>`;
const DECK = {
  schema: "deck.v1",
  width: 960,
  height: 540,
  langs: ["zh"],
  layouts: { plain: { zh: [{ id: "lay", tbox: IN_LAYOUT, bbox: [100, -60, 200, 40] }] } },
};
const BLOCKS: Raw[] = [
  { id: "seen", tbox: ON_PAGE, bbox: [56, 52, 600, 40] },
  { id: "word", tbox: SECRET, bbox: [1000, 100, 300, 40], step: 1 },
  { id: "spare", image: "assets/spare.svg", bbox: [-300, 200, 200, 160] },
  {
    id: "pair",
    group: [
      { id: "pair-a", tbox: IN_GROUP, bbox: [100, 600, 200, 30] },
      { id: "pair-b", rect: "", bbox: [100, 640, 200, 30], fill: `#${PARKED_FILL}` },
    ],
  },
];

function deck(blocks: readonly Raw[] = BLOCKS): string {
  const dir = tempDir("forge-off-");
  const files: Record<string, string> = {
    "deck.json": JSON.stringify({ title: "试稿" }),
    "deck.forge": JSON.stringify(DECK),
    "assets/spare.svg": svg(PICTURE_FILL),
    "pages/01-plan.forge": JSON.stringify({
      layout: "plain",
      zh: { blocks, notes: [{ text: "先说结论。" }] },
    }),
  };
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  return dir;
}
function forge(dir: string, ...args: string[]): string {
  const done = spawn([process.execPath, CLI, args[0]!, dir, ...args.slice(1)], dir);
  expect([done.code, done.err]).toEqual([0, ""]);
  return done.out;
}
const mentions = (text: string) =>
  [
    SECRET,
    IN_GROUP,
    IN_LAYOUT,
    PARKED_FILL,
    PICTURE_FILL,
    Buffer.from(svg(PICTURE_FILL)).toString("base64"),
    "data-off=",
  ].filter(word => text.toLowerCase().includes(word.toLowerCase()));

describe("一块算不算在页面外面", () => {
  const PAGE = [960, 540] as const;
  test.each([
    ["整个在右边", [961, 0, 100, 100], true],
    ["左边正好贴着页面右边线", [960, 0, 100, 100], true],
    ["伸进页面一点点", [959, 0, 100, 100], false],
    ["整个在左上角外面", [-200, -200, 100, 100], true],
    ["比页面大，把页面整个盖住", [-100, -100, 1200, 800], false],
    ["一条竖线正好压在页面右边线上", [960, 0, 0, 540], false],
    ["一条竖线在右边线外面", [980, 0, 0, 540], true],
  ] as const)("%s", (_, box, off) => expect(offPage(box, PAGE)).toBe(off));

  test("转过的块按转完占的地方算：平放时在外面，转 90 度就伸进页面", () => {
    const box = [970, 0, 40, 400] as const;
    expect([offPage(turnedBox(box), PAGE), offPage(turnedBox(box, 90), PAGE)]).toEqual([
      true,
      false,
    ]);
  });
  test("最远放到离页面一整页的地方", () => {
    expect(
      [
        [1920, 0, 50, 50],
        [1921, 0, 50, 50],
        [-1010, 0, 50, 50],
        [-1011, 0, 50, 50],
        [0, 1080, 50, 50],
        [0, -591, 50, 50],
      ].map(box => tooFar(box as unknown as [number, number, number, number], PAGE)),
    ).toEqual([false, true, false, true, false, true]);
  });
});

describe("放在页面外面的块出现在哪些文件里", () => {
  let dir: string;
  beforeAll(() => {
    dir = deck();
  });

  test.each([[["--final"]], [["--with-notes"]], [["--version", "internal"]]])(
    "网页 build %p 里一个字、一张图都没有",
    args => {
      const before = readdirSync(dir),
        out = forge(dir, "build", ...args);
      const made = /已拼好 (\S+\.html)/.exec(out)![1]!,
        html = readFileSync(join(dir, made), "utf8");
      expect(before).not.toContain(made);
      expect(html).toContain(ON_PAGE);
      expect(mentions(html)).toEqual([]);
    },
  );

  const made = (out: string) => /已转好 (.+\.pptx)：/.exec(out)![1]!;
  const shapesIn = (path: string) =>
    Object.fromEntries(
      readPptx(path).slides[0]!.shapes.map(({ name, x, y, w, h }) => [name, [x, y, w, h]]),
    );

  test("对外的 PPTX 整个压缩包里都没有", () => {
    const path = made(forge(dir, "pptx"));
    const whole = Object.entries(unzipSync(readFileSync(path)))
      .map(([name, data]) => name + strFromU8(data, true))
      .join("\n");
    expect(whole).toContain(ON_PAGE);
    expect(mentions(whole)).toEqual([]);
    expect(Object.keys(shapesIn(path))).toEqual(["seen"]);
  });

  test.each([[["--version", "internal"]], [["--with-notes"]]])(
    "带讲稿的 PPTX %p 里还在页面外同样的位置，不占一次点击，也不报超出画布",
    args => {
      const out = forge(dir, "pptx", ...args),
        path = made(out),
        shapes = shapesIn(path),
        slide = strFromU8(unzipSync(readFileSync(path))["ppt/slides/slide1.xml"]!);
      expect(basename(path)).toMatch(/internal|with-notes/);
      expect(shapes).toMatchObject({
        seen: [56, 52, 600, 40],
        word: [1000, 100, 300, 40],
        spare: [-300, 200, 200, 160],
        "pair-a": [100, 600, 200, 30],
        "pair-b": [100, 640, 200, 30],
      });
      expect(slide).toContain(SECRET);
      expect(slide).not.toContain("<p:timing");
      expect(out).not.toContain("超出画布");
    },
  );

  const whole = (path: string) =>
    Object.entries(unzipSync(readFileSync(path)))
      .map(([name, data]) => name + strFromU8(data, true))
      .join("\n");
  const sent = (from: string) =>
    readFileSync(
      join(from, /已拼好 (\S+\.html)/.exec(forge(from, "build", "--final"))![1]!),
      "utf8",
    );
  const rect = (id: string, bbox: number[], more: Raw = {}): Raw => ({
    id,
    rect: "",
    bbox,
    fill: "#336699",
    ...more,
  });
  const word = (bbox: number[], more: Raw = {}): Raw => ({
    id: "out",
    tbox: SECRET,
    bbox,
    ...more,
  });

  test("组里只有一块在外面，整组够得着页面：外面那块哪份给人看的文件里都没有，页面上那块还在原处；带讲稿的 PPTX 里两块都在，也不报超出画布", () => {
    const half = deck([
      { id: "mix", group: [rect("in", [900, 0, 40, 40]), word([1000, 0, 100, 40])] },
    ]);
    expect([sent(half).includes('data-id="in"'), sent(half).includes(SECRET)]).toEqual([
      true,
      false,
    ]);
    const outgoing = made(forge(half, "pptx"));
    expect([whole(outgoing).includes(SECRET), shapesIn(outgoing)]).toEqual([
      false,
      { in: [900, 0, 40, 40] },
    ]);
    const ours = forge(half, "pptx", "--version", "internal");
    expect(shapesIn(made(ours))).toEqual({ in: [900, 0, 40, 40], out: [1000, 0, 100, 40] });
    expect(ours).not.toContain("超出画布");
    expect(readFileSync(join(half, (forge(half, "build"), "index.html")), "utf8")).toContain(
      SECRET,
    );
  });

  test("组里的几块都在外面，只是分在页面两边：整组都不进", () => {
    const apart = deck([
      rect("seen", [0, 0, 10, 10]),
      { id: "mix", group: [rect("left", [-200, 0, 100, 40]), word([1000, 0, 100, 40])] },
    ]);
    expect([sent(apart).includes(SECRET), sent(apart).includes('data-id="mix"')]).toEqual([
      false,
      false,
    ]);
    expect(Object.keys(shapesIn(made(forge(apart, "pptx"))))).toEqual(["seen"]);
  });

  test.each<[string, Raw, number[], boolean]>([
    ["整组一起缩放的组，块的位置从组的左上角算", {}, [100, 0, 100, 40], false],
    ["同一块，组往左放就在页面上", { bbox: [700, 100, 300, 200] }, [100, 0, 100, 40], true],
    ["组转了 180 度，右边那块转到左边，回到页面上", { rot: 180 }, [200, 160, 100, 40], true],
    ["组转了 180 度，左边那块转到右边外面", { rot: 180 }, [0, 0, 100, 40], false],
    ["组左右翻过，右边那块翻到左边，回到页面上", { flip: "h" }, [200, 0, 100, 40], true],
    ["组里再套一个组，位置一层层加", { nested: true }, [60, 0, 100, 40], false],
  ])("%s", (_, { nested, ...more }, bbox, inside) => {
    const out = word(bbox),
      kids = nested
        ? [{ id: "deep", local_coord: true, bbox: [50, 0, 200, 40], group: [out] }]
        : [out];
    const local = deck([
      {
        id: "mix",
        local_coord: true,
        bbox: [900, 100, 300, 200],
        group: [rect("in", [0, 80, 300, 40]), ...kids],
        ...more,
      },
    ]);
    expect(sent(local)).toContain('data-id="in"');
    expect([
      sent(local).includes(SECRET),
      whole(made(forge(local, "pptx"))).includes(SECRET),
    ]).toEqual([inside, inside]);
    expect(whole(made(forge(local, "pptx", "--version", "internal")))).toContain(SECRET);
  });

  test("写了 rot 的表格不转，按正着放的框算在不在外面：框整个在外面就不进，框在页面上就进", () => {
    const grid = (id: string, words: string, bbox: number[]): Raw => ({
      id,
      table: [[words]],
      row_heights: [bbox[3]!],
      bbox,
      rot: 90,
    });
    const turned = deck([
      grid("out", SECRET, [970, 100, 40, 300]),
      grid("in", ON_PAGE, [930, 100, 20, 300]),
    ]);
    for (const file of [sent(turned), whole(made(forge(turned, "pptx")))])
      expect([file.includes(SECRET), file.includes(ON_PAGE)]).toEqual([false, true]);
  });

  test("平滑切换：组里的一块在后一页挪到外面，剩下那块照样配成一对，从原来的位置滑过去", () => {
    const pages = deck([
      { id: "mix", group: [rect("in", [100, 100, 40, 40]), word([200, 100, 100, 40])] },
    ]);
    writeFileSync(
      join(pages, "pages/02-next.forge"),
      JSON.stringify({
        transition: "morph",
        zh: {
          blocks: [
            { id: "mix", group: [rect("in", [700, 100, 40, 40]), word([1000, 100, 100, 40])] },
          ],
        },
      }),
    );
    const slides = readPptx(made(forge(pages, "pptx"))).slides.map(({ shapes }) =>
      shapes.map(({ name, x }) => [name, x]),
    );
    expect(slides).toEqual([
      [
        ["!!in", 100],
        ["!!out", 200],
      ],
      [["!!in", 700]],
    ]);
    const [first, second] = sent(pages).split("<section ").slice(1);
    expect([
      first!.includes(SECRET),
      second!.includes(SECRET),
      second!.includes('data-id="in"'),
    ]).toEqual([true, false, true]);
  });

  test("停在英文页外面的中文提醒不算「英文页还有中文」：整块的、在组里的都不算；页面上的中文照旧提醒", () => {
    const from = tempDir("forge-off-en-"),
      blocks = [
        { id: "seen", tbox: "Plan", bbox: [56, 52, 600, 40] },
        { id: "word", tbox: "别忘了换图", bbox: [1000, 100, 300, 40] },
        {
          id: "mix",
          group: [
            rect("in", [900, 0, 40, 40]),
            { id: "note", tbox: "先问小王", bbox: [1000, 0, 100, 40] },
          ],
        },
      ];
    const write = (more: Raw[]) =>
      writeFileSync(
        join(from, "pages/01-plan.forge"),
        JSON.stringify({ zh: { blocks: [] }, en: { blocks: [...blocks, ...more] } }),
      );
    mkdirSync(join(from, "pages"));
    writeFileSync(join(from, "deck.json"), JSON.stringify({ title: "试稿" }));
    writeFileSync(
      join(from, "deck.forge"),
      JSON.stringify({ schema: "deck.v1", width: 960, height: 540, langs: ["zh", "en"] }),
    );
    write([]);
    expect(forge(from, "build")).not.toContain("还有中文");
    write([{ id: "left", tbox: "还剩中文", bbox: [56, 200, 300, 40] }]);
    expect(forge(from, "build").match(/还有中文：.*/g)).toEqual(["还有中文：还剩中文"]);
    expect(readFileSync(join(from, "index.html"), "utf8")).toContain("别忘了换图");
  });

  test.skipIf(!hasChrome())("PDF 里没有：同一段字放回页面里就搜得到", () => {
    const words = (from: string) => {
      forge(from, "pdf", "-o", join(from, "out.pdf"), "--lang", "zh");
      return spawn(["pdftotext", join(from, "out.pdf"), "-"], from).out;
    };
    const parked = words(dir),
      back = words(
        deck(BLOCKS.map(b => (b.id === "word" ? { ...b, bbox: [56, 200, 300, 40] } : b))),
      );
    expect([parked.includes(ON_PAGE), mentions(parked)]).toEqual([true, []]);
    expect(back).toContain(SECRET);
  });

  test.skipIf(!hasChrome())("查稿：整个在外面的不报，伸出去一半的照样报", () => {
    expect(
      forge(
        deck([...BLOCKS, { id: "blank", tbox: "第一条依据", bbox: [1000, 300, 200, 30] }]),
        "check",
      ),
    ).toContain("版面查完：没有字超出框、叠住、超出画布的");
    const half = forge(
      deck([...BLOCKS, { id: "half", tbox: "伸出去一半的一行字", bbox: [880, 300, 300, 40] }]),
      "check",
    );
    expect(half).toContain("的字有一部分在画布外面");
    expect(mentions(half)).toEqual([]);
  });
});

test("搬 PPTX 进来：原稿放在页面外面的形状照原来的位置留着，再远也留；转对外的没有，转对内的还在", () => {
  const near = [980, 100, 200, 60],
    far = [-3000, 0, 100, 60];
  const back = importDeck(
    withSlides([
      {
        shapes:
          box(2, "On", [40, 40, 200, 60]) +
          box(3, "Near", near, "00AA00", words(SECRET)) +
          box(4, "Far", far),
      },
    ]),
  );
  expect(back.pages[0]!.zh.blocks.map((b: Raw) => b.bbox)).toEqual([[40, 40, 200, 60], near, far]);
  const places = (version: string) => {
    const out = join(back.dir, `${version}.pptx`);
    exportDeck(back.dir, version);
    return readPptx(out).slides[0]!.shapes.map(({ x, y, w, h }) => [x, y, w, h]);
  };
  expect([places("external"), places("internal")]).toEqual([
    [[40, 40, 200, 60]],
    [[40, 40, 200, 60], near, far],
  ]);
});

describe("最远放到离页面一整页", () => {
  const FAR = "离页面太远了：上下左右各一页以内能放东西，往页面这边放一点";

  test("挪、加、改线、粘贴：一整页以内收下，再远就不收，文件不动", () =>
    Service.use(async deck => {
      const line = await deck.change(SUMMARY, "add", { value: { kind: "line" } }),
        id = line.body.change.block;
      const piece = (left: number) => ({ blocks: { zh: [{ rect: "", bbox: [left, 0, 50, 50] }] } });
      const tries = (left: number): [string, Record<string, unknown>][] => [
        ["bbox", { id: "c1", value: [left, 100, 300, 100] }],
        ["line", { id, value: [left, 0, left + 40, 0] }],
        ["add", { value: { kind: "tbox", bbox: [left, 0, 50, 50] } }],
        ["paste", { value: piece(left) }],
      ];
      for (const [op, more] of tries(1920))
        expect([op, (await deck.change(SUMMARY, op, more)).status]).toEqual([op, 200]);
      const before = deck.text(SUMMARY);
      for (const [op, more] of tries(1921)) {
        const { status, body } = await deck.change(SUMMARY, op, more),
          seen = await deck.post("/api/preview", {
            file: SUMMARY,
            ops: [{ file: SUMMARY, lang: "zh", op, ...more }],
          });
        expect([op, status, body.error, seen.body.failed?.error]).toEqual([op, 409, FAR, FAR]);
      }
      expect(deck.text(SUMMARY)).toBe(before);
    }));

  test("组里的一块挪得再远，只要整组还挨着页面就收", () =>
    Service.use(
      async deck => {
        const inside = deck.blocks(SUMMARY, "zh").find(b => b.group)!;
        expect(
          (await deck.change(SUMMARY, "bbox", { id: inside.group[0].id, value: [2500, 0, 50, 50] }))
            .status,
        ).toBe(200);
      },
      dir => rewriteGroup(dir),
    ));
});

function rewriteGroup(dir: string): void {
  const path = join(dir, SUMMARY),
    raw = JSON.parse(readFileSync(path, "utf8"));
  raw.zh.blocks.push({
    id: "pair",
    group: [
      { id: "pair-a", rect: "", bbox: [10, 10, 50, 50] },
      { id: "pair-b", rect: "", bbox: [100, 10, 50, 50] },
    ],
  });
  writeFileSync(path, JSON.stringify(raw));
}
