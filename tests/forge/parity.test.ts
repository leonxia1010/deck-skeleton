import { afterAll, describe, expect, test } from "bun:test";
import { strFromU8, unzipSync } from "fflate";
import { readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { asUri, Chrome, evaluate, openPage } from "../../src/deck/chrome.ts";
import { cleanUp, copyDemo, hasChrome, REPO, spawn, tempDir } from "../harness.ts";

afterAll(cleanUp);

const FORGE = join(REPO, "src", "forge", "cli.ts"),
  PAGE = "pages/01-only.forge",
  EMU = 12700;
type Point = readonly [x: number, y: number];

function deckOf(blocks: object[]): string {
  const dir = tempDir("forge-parity-");
  copyDemo(dir);
  for (const file of readdirSync(join(dir, "pages"))) rmSync(join(dir, "pages", file));
  writeFileSync(
    join(dir, PAGE),
    JSON.stringify({ master: false, zh: { title: "页", blocks }, en: { title: "页", blocks } }),
  );
  return dir;
}

function forge(dir: string, ...args: string[]): string {
  const done = spawn([process.execPath, FORGE, ...args], dir);
  expect([done.code, done.err]).toEqual([0, ""]);
  return done.out;
}

async function inBrowser<T>(blocks: object[], script: string, dir = deckOf(blocks)): Promise<T> {
  forge(dir, "build", dir);
  const chrome = Chrome.open(tempDir("forge-parity-chrome-"));
  try {
    const s = await openPage(chrome);
    await chrome.call("Page.navigate", { url: asUri(join(dir, "index.html")) }, s);
    await chrome.wait("Page.loadEventFired", s);
    await evaluate(chrome, s, "document.fonts.ready");
    return await evaluate(chrome, s, script);
  } finally {
    await chrome.close();
  }
}

function inPptx(dir: string): Record<string, string> {
  const out = join(dir, "zh.pptx");
  forge(dir, "pptx", dir, "--lang", "zh", "-o", out);
  const slide = strFromU8(unzipSync(readFileSync(out))["ppt/slides/slide1.xml"]!);
  return Object.fromEntries(
    [...slide.matchAll(/<p:(sp|cxnSp|graphicFrame)[ >].*?<\/p:\1>/gs)].map(([shape]) => [
      /<p:cNvPr id="\d+" name="([^"]*)"/.exec(shape)![1]!,
      shape,
    ]),
  );
}

function connectorEnds(shape: string): [Point, Point] {
  const given = /<a:xfrm([^>]*)><a:off x="(-?\d+)" y="(-?\d+)"\/><a:ext cx="(\d+)" cy="(\d+)"/.exec(
      shape,
    )!,
    attributes = given[1]!,
    [x, y, w, h] = given.slice(2).map(v => Number(v) / EMU) as [number, number, number, number];
  const angle = ((Number(/rot="(\d+)"/.exec(attributes)?.[1] ?? 0) / 60000) * Math.PI) / 180,
    side = (name: string) => (attributes.includes(`${name}="1"`) ? -1 : 1);
  const end = (way: number): Point => {
    const [dx, dy] = [(way * side("flipH") * w) / 2, (way * side("flipV") * h) / 2];
    return [
      x + w / 2 + dx * Math.cos(angle) - dy * Math.sin(angle),
      y + h / 2 + dx * Math.sin(angle) + dy * Math.cos(angle),
    ];
  };
  return [end(-1), end(1)];
}

const HELPERS = `
  const mine = () => [...document.querySelectorAll('.slide[data-page="only"][lang="zh"] .b')];
  const block = (id, lang = 'zh') => document.querySelector('.slide[lang="' + lang + '"] .b[data-id="' + id + '"]');
  const onSlide = (n, x, y) => {
    const slide = n.closest('.slide'), s = slide.getBoundingClientRect(), k = s.width / slide.offsetWidth * 2;
    const p = new DOMPoint(x, y).matrixTransform(n.getScreenCTM());
    return [(p.x - s.left) / k, (p.y - s.top) / k];
  };
  const ink = async (svg, points) => {
    const PAD = 20, K = 8, copy = svg.cloneNode(true), box = svg.viewBox.baseVal, [w, h] = [box.width + 2 * PAD, box.height + 2 * PAD];
    copy.removeAttribute('style');
    copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    copy.setAttribute('viewBox', [-PAD, -PAD, w, h].join(' '));
    copy.setAttribute('width', w * K);
    copy.setAttribute('height', h * K);
    const picture = new Image();
    picture.src = 'data:image/svg+xml,' + encodeURIComponent(copy.outerHTML);
    await picture.decode();
    const canvas = document.createElement('canvas');
    canvas.width = w * K;
    canvas.height = h * K;
    const pen = canvas.getContext('2d');
    pen.drawImage(picture, 0, 0);
    return points.map(([x, y]) => {
      const [r, g, b, a] = pen.getImageData(Math.round((x + PAD) * K), Math.round((y + PAD) * K), 1, 1).data;
      return a ? '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('') : '';
    });
  };
`;
const page = (script: string) => `(async () => { ${HELPERS} ${script} })()`;

describe.skipIf(!hasChrome())("forge 网页和 PowerPoint 一样", () => {
  test("翻过、转过的形状里的字和没翻没转的折在一样的地方", async () => {
    const text = "上下翻的箭头里一段要折好几行的字";
    const S = { fill: "#accent1", st: "11pt, #bg1", alignment: "center", v_alignment: "center" };
    const lines = await inBrowser<Record<string, number>>(
      [
        { id: "plain", arrow: text, direction: "up", bbox: [40, 40, 90, 160], ...S },
        { id: "flip", arrow: text, direction: "down", flip: "v", bbox: [160, 40, 90, 160], ...S },
        { id: "turn", arrow: text, direction: "up", rot: 30, bbox: [280, 40, 90, 160], ...S },
        {
          id: "group",
          group: [{ id: "inner", arrow: text, direction: "up", bbox: [0, 0, 90, 160], ...S }],
          local_coord: true,
          flip: "h",
          bbox: [400, 40, 90, 160],
        },
      ],
      `Object.fromEntries([...document.querySelectorAll('.slide[lang="zh"] .b[data-kind="arrow"]')].map(b => [b.dataset.id, b.querySelectorAll('.p br').length]))`,
    );
    expect(lines.plain).toBeGreaterThan(1);
    expect(lines).toEqual({
      plain: lines.plain!,
      flip: lines.plain!,
      turn: lines.plain!,
      inner: lines.plain!,
    });
  }, 60_000);

  test("lines 和 path 两头的箭头：尖落在端点上，顺着路径末尾的方向，颜色和线一样；两种语言各画各的；PPTX 里同一头也有", async () => {
    const S = { stroke: "#FF0000", line_width: 2 },
      end = { ...S, line_ends: ["none", "triangle"] };
    const blocks = [
      { id: "bent", lines: "0,0 100,0 160,80", bbox: [40, 40, 160, 80], ...end },
      { id: "twice", lines: "0,0 100,0 160,80 160,80", bbox: [40, 40, 160, 80], ...end },
      { id: "shut", lines: "0,0 60,0 60,80 0,0", bbox: [240, 40, 60, 80], ...end },
      {
        id: "curve",
        path: "M0,80 Q60,0 120,80",
        bbox: [340, 40, 120, 80],
        ...S,
        line_ends: ["triangle", "triangle"],
      },
      { id: "arch", path: "M0,50 A50,50 0 0 1 100,50", bbox: [500, 40, 100, 50], ...end },
      { id: "flat", lines: "0,0 100,0", bbox: [640, 40, 100, 0], ...end },
      { id: "ring", path: "M0,0 L60,0 L60,80 Z", bbox: [760, 40, 60, 80], ...end },
      {
        id: "bare",
        path: "M0,0 L60,0",
        bbox: [40, 200, 60, 40],
        fill: "#00FF00",
        line_ends: ["none", "triangle"],
      },
    ];
    const HEADS: Record<string, readonly (readonly [tip: Point, way: Point])[]> = {
      bent: [
        [
          [160, 80],
          [0.6, 0.8],
        ],
      ],
      twice: [
        [
          [160, 80],
          [0.6, 0.8],
        ],
      ],
      shut: [
        [
          [0, 0],
          [-0.6, -0.8],
        ],
      ],
      curve: [
        [
          [120, 80],
          [0.6, 0.8],
        ],
        [
          [0, 80],
          [-0.6, 0.8],
        ],
      ],
      arch: [
        [
          [100, 50],
          [0, 1],
        ],
      ],
      flat: [
        [
          [100, 0],
          [1, 0],
        ],
      ],
    };
    const around = ([tip, way]: readonly [Point, Point]): Point[] =>
      (
        [
          [-0.8, 0],
          [-4.5, 1.8],
          [-4.5, -1.8],
          [0.5, 0],
          [-4.5, 3],
          [-4.5, -3],
        ] as const
      ).map(([along, across]) => [
        tip[0] + way[0] * along - way[1] * across,
        tip[1] + way[1] * along + way[0] * across,
      ]);
    const dir = deckOf(blocks);
    const seen = await inBrowser<Record<string, string[]>>(
      blocks,
      page(`
        const at = ${JSON.stringify(Object.entries(HEADS).map(([id, heads]) => [id, heads.map(around)]))}, out = {};
        for (const lang of ['zh', 'en'])
          for (const [id, heads] of at)
            for (const points of heads)
              (out[id + ' ' + lang] ??= []).push((await ink(block(id, lang).querySelector('svg.g'), points)).join(' '));
        const urls = [...document.querySelectorAll('.slide path')].flatMap(p => ['marker-start', 'marker-end'].flatMap(side => { const id = /#([^)]+)/.exec(p.getAttribute(side) || '')?.[1]; return id ? [p.closest('svg').contains(document.getElementById(id))] : []; }));
        out.own = urls.map(String);
        out.none = ['ring', 'bare'].map(id => String(block(id).querySelectorAll('marker').length));
        return out;`),
      dir,
    );
    const head = "#ff0000 #ff0000 #ff0000   ";
    expect(seen).toEqual({
      ...Object.fromEntries(
        ["zh", "en"].flatMap(lang =>
          Object.entries(HEADS).map(([id, heads]) => [`${id} ${lang}`, heads.map(() => head)]),
        ),
      ),
      own: Array(14).fill("true"),
      none: ["0", "0"],
    });
    const shapes = inPptx(dir);
    for (const [id, heads] of Object.entries(HEADS))
      expect([id, shapes[id]!.match(/<a:(head|tail)End type="triangle"\/>/g)?.length]).toEqual([
        id,
        heads.length,
      ]);
  }, 60_000);

  test("横平竖直的 lines 和 path：网页上看得见，两头和 PPTX 落在同一处", async () => {
    const S = { stroke: "#FF0000", line_width: 2, line_ends: ["none", "triangle"] };
    const blocks = [
      { id: "across", lines: "0,0 100,0", bbox: [40, 60, 100, 0], ...S },
      { id: "down", path: "M0,0 L0,100", bbox: [200, 60, 0, 100], ...S },
    ];
    const dir = deckOf(blocks);
    const web = await inBrowser<Record<string, readonly [boolean, Point]>>(
      blocks,
      page(`return Object.fromEntries(mine().map(b => {
        const line = b.querySelector('svg.g > path'), start = line.getPointAtLength(0), half = line.getPointAtLength(line.getTotalLength() / 2);
        const at = new DOMPoint(half.x, half.y).matrixTransform(line.getScreenCTM());
        return [b.dataset.id, [document.elementsFromPoint(at.x, at.y).includes(line), onSlide(line, start.x + (b.dataset.id === 'across' ? 100 : 0), start.y + (b.dataset.id === 'down' ? 100 : 0)).map(Math.round)]];
      }));`),
      dir,
    );
    const shapes = inPptx(dir);
    const ends = Object.fromEntries(
      blocks.map(({ id }) => [id, connectorEnds(shapes[id]!)[1].map(Math.round)]),
    );
    expect(ends).toEqual({ across: [140, 60], down: [200, 160] });
    expect(web).toEqual({ across: [true, [140, 60]], down: [true, [200, 160]] });
  }, 60_000);

  test("横平竖直的线和不到 1pt 厚的形状写了 flip：网页上还在原地，和 PPTX 占的是同一块", async () => {
    const S = { stroke: "#FF0000", line_width: 2 };
    const blocks = [
      { id: "across", lines: "0,0 100,0", bbox: [40, 200, 100, 0], flip: "v", ...S },
      { id: "down", path: "M0,0 L0,100", bbox: [300, 60, 0, 100], flip: "h", ...S },
      { id: "sliver", rect: "", bbox: [40, 300, 100, 0.4], flip: "v", fill: "#FF0000" },
    ];
    const dir = deckOf(blocks);
    const web = await inBrowser<Record<string, number[]>>(
      blocks,
      page(`return Object.fromEntries(mine().map(b => {
        const drawn = b.querySelector('svg.g > path'), box = drawn.getBBox();
        const [a, z] = [onSlide(drawn, box.x, box.y), onSlide(drawn, box.x + box.width, box.y + box.height)];
        return [b.dataset.id, [Math.min(a[0], z[0]), Math.min(a[1], z[1]), Math.max(a[0], z[0]), Math.max(a[1], z[1])].map(v => Math.round(v * 10) / 10)];
      }));`),
      dir,
    );
    const shapes = inPptx(dir);
    const placed = Object.fromEntries(
      blocks.map(({ id }) => {
        const [x, y, w, h] = /<a:off x="(-?\d+)" y="(-?\d+)"\/><a:ext cx="(\d+)" cy="(\d+)"/
          .exec(shapes[id]!)!
          .slice(1)
          .map(v => Number(v) / EMU) as [number, number, number, number];
        return [id, [x, y, x + w, y + h].map(v => Math.round(v * 10) / 10)];
      }),
    );
    expect(placed).toEqual({
      across: [40, 200, 140, 200],
      down: [300, 60, 300, 160],
      sliver: [40, 300, 140, 300.4],
    });
    expect(web).toEqual(placed);
  }, 60_000);

  test("带 rot 的线：PPTX 和网页两个端点落在同一处，差不到 1pt；写不写 flip、从右往左画都一样", async () => {
    const S = { stroke: "#FF0000", line_width: 2 };
    const blocks = [0, 30, 90, 200].flatMap((rot, k) =>
      ["0,0->100,40", "100,0->0,40", "0,40->100,0"].flatMap((line, j) =>
        [undefined, "h", "v"].map((flip, i) => ({
          id: `l${rot}-${j}-${flip ?? "n"}`,
          line,
          bbox: [40 + 200 * k + 20 * i, 60 + 160 * j, 100, 40],
          rot,
          ...(flip ? { flip } : {}),
          ...S,
        })),
      ),
    );
    const dir = deckOf(blocks);
    const web = await inBrowser<Record<string, [Point, Point]>>(
      blocks,
      page(
        `return Object.fromEntries(mine().map(b => { const l = b.querySelector('line'), v = n => l.getAttribute(n); return [b.dataset.id, [onSlide(l, v('x1'), v('y1')), onSlide(l, v('x2'), v('y2'))]]; }));`,
      ),
      dir,
    );
    const shapes = inPptx(dir);
    expect(Object.keys(web)).toHaveLength(36);
    const apart = Object.entries(web).flatMap(([id, ends]) =>
      connectorEnds(shapes[id]!).map((p, k) => [
        id,
        Math.hypot(p[0] - ends[k]![0], p[1] - ends[k]![1]),
      ]),
    );
    expect(apart.filter(([, far]) => Number(far) >= 1)).toEqual([]);
    const [turned, plain] = ["l90-0-n", "l0-0-n"].map(id => web[id]!);
    expect([turned![0][0] > turned![1][0], plain![0][0] < plain![1][0]]).toEqual([true, true]);
  }, 60_000);

  test("写了 rot 的表格和图表：两边都正着放；build、check、pptx 各说一次是哪一页的哪一块，别的块不提", async () => {
    const chart = {
      type: "bar",
      data: {
        table: [
          ["", "一"],
          ["甲", 1],
        ],
      },
    };
    const blocks = [
      { id: "grid", table: [["1", "2"]], row_heights: [40], bbox: [40, 40, 200, 40], rot: 20 },
      { id: "bars", chart, bbox: [300, 40, 200, 140], rot: 200 },
      { id: "in", group: [{ id: "deep", table: [["1"]], bbox: [40, 200, 90, 30], rot: 5 }] },
      { id: "still", chart, bbox: [300, 240, 200, 140] },
      { id: "card", rect: "", bbox: [600, 40, 100, 40], fill: "#accent1", rot: 20 },
    ];
    const dir = deckOf(blocks);
    const web = await inBrowser<Record<string, string>>(
      blocks,
      page(
        `return Object.fromEntries(mine().map(b => [b.dataset.id, getComputedStyle(b).transform === 'none' ? 'upright' : 'turned']));`,
      ),
      dir,
    );
    expect(web).toEqual({
      grid: "upright",
      bars: "upright",
      in: "upright",
      deep: "upright",
      still: "upright",
      card: "turned",
    });
    const shapes = inPptx(dir);
    expect(["grid", "bars", "deep"].filter(id => shapes[id]!.includes("rot="))).toEqual([]);
    expect(shapes.card).toContain('rot="1200000"');
    const said = (kind: string, id: string) =>
      `${PAGE} 的块 ${id}：写了 rot，可是${kind}转不了，网页和 PPTX 里都正着放。删掉 rot`;
    const all = [said("表格", "grid"), said("图表", "bars"), said("表格", "deep")];
    const heard = (...args: string[]) =>
      forge(dir, ...args)
        .split("\n")
        .filter(line => line.includes("rot"));
    expect(heard("build", dir)).toEqual(all.map(line => `注意，${line}`));
    expect(heard("check", dir)).toEqual(all.map(line => `注意，${line}`));
    expect(heard("pptx", dir)).toEqual(all.map(line => `转 PPTX 时注意，${line}`));
  }, 120_000);

  test("三种线的阴影：网页和 PPTX 的偏移、模糊、颜色一样；线和形状转了，影子还是朝原来的方向落", async () => {
    const S = {
      stroke: "#FF0000",
      line_width: 3,
      shadow: { blur: 6, dist: 10, angle: 90, color: "#80000000" },
    };
    const blocks = [
      { id: "line", line: "0,0->100,40", bbox: [40, 40, 100, 40], ...S },
      { id: "card", rect: "", bbox: [520, 40, 100, 40], rot: 30, ...S },
      { id: "lines", lines: "0,0 50,40 100,0", bbox: [200, 40, 100, 40], ...S },
      { id: "path", path: "M0,40 Q50,0 100,40", bbox: [360, 40, 100, 40], ...S },
      { id: "line-turned", line: "0,0->100,0", bbox: [40, 200, 100, 0], rot: 30, ...S },
      {
        id: "line-flipped",
        line: "0,0->100,0",
        bbox: [40, 300, 100, 0],
        rot: 30,
        flip: "h",
        ...S,
      },
      { id: "path-turned", path: "M0,0 L100,0", bbox: [200, 200, 100, 0], rot: 30, ...S },
      {
        id: "path-flipped",
        path: "M0,0 L100,0",
        bbox: [360, 200, 100, 0],
        rot: 30,
        flip: "h",
        ...S,
      },
    ];
    const dir = deckOf(blocks);
    const web = await inBrowser<Record<string, number[] | null>>(
      blocks,
      page(`
        const falls = b => {
          const svg = b.querySelector('svg.g'), found = /rgba\\(0, 0, 0, ([\\d.]+)\\) (-?[\\d.e-]+)px (-?[\\d.e-]+)px ([\\d.]+)px/.exec(getComputedStyle(svg).filter);
          if (!found) return null;
          const [alpha, x, y, soft] = found.slice(1).map(Number);
          const m = new DOMMatrix(getComputedStyle(b).transform).multiply(new DOMMatrix(getComputedStyle(svg).transform));
          return [(m.a * x + m.c * y) / 2, (m.b * x + m.d * y) / 2, soft, alpha].map(v => Math.round(v * 10) / 10 + 0);
        };
        return Object.fromEntries(mine().map(b => [b.dataset.id, falls(b)]));`),
      dir,
    );
    expect(web).toEqual(Object.fromEntries(blocks.map(({ id }) => [id, [0, 10, 6, 0.5]])));
    const shapes = inPptx(dir);
    for (const { id } of blocks)
      expect(shapes[id]).toContain(
        '<a:outerShdw blurRad="76200" dist="127000" dir="5400000" algn="ctr" rotWithShape="0"><a:srgbClr val="000000"><a:alpha val="50196"/>',
      );
  }, 60_000);

  test("整圈的饼、弧、圆环：sweep_angle 写 360、0、差一点到 360，网页都画满；PPTX 起点和终点是同一个角度", async () => {
    const kinds = ["pie", "arc", "barc"],
      sweeps = [350, 359.9999, 360, 0, 720];
    const blocks = kinds.flatMap((kind, j) =>
      sweeps.map((sweep, k) => ({
        id: `${kind} ${sweep}`,
        [kind]: "",
        sweep_angle: sweep,
        bbox: [20 + 180 * k, 20 + 120 * j, 160, 100],
        ...(kind === "arc" ? { stroke: "#FF0000", line_width: 4 } : { fill: "#FF0000" }),
      })),
    );
    const dir = deckOf(blocks);
    const seen = await inBrowser<Record<string, string>>(
      blocks,
      page(`
        const spots = { pie: [[40, 50], [120, 50], [80, 20], [80, 80]], arc: [[1, 50], [159, 50], [80, 99]], barc: [[12, 50], [148, 50], [80, 88]] }, hole = [[70, 45], [90, 55]], out = {};
        for (const b of mine()) {
          const kind = b.dataset.kind, got = await ink(b.querySelector('svg.g'), [...spots[kind], ...(kind === 'pie' ? [] : hole)]);
          out[b.dataset.id] = got.map(c => (c ? 'x' : '.')).join('');
        }
        return out;`),
      dir,
    );
    const full = { pie: "xxxx", arc: "xxx..", barc: "xxx.." };
    expect(seen).toEqual(
      Object.fromEntries(
        Object.entries(full).flatMap(([kind, drawn]) =>
          sweeps.map(sweep => [`${kind} ${sweep}`, drawn]),
        ),
      ),
    );
    const shapes = inPptx(dir);
    for (const kind of kinds)
      expect(shapes[`${kind} 360`]).toContain(
        '<a:gd name="adj1" fmla="val 16200000"/><a:gd name="adj2" fmla="val 16200000"/>',
      );
  }, 60_000);

  test("扇形、弧、圆环、深的燕尾箭头里的字：框在 PowerPoint 公式算出的那一块里", async () => {
    const sizes = [
      [200, 100],
      [90, 160],
    ] as const;
    const S = { fill: "#accent1", margin: [0, 0, 0, 0] };
    const HALF = Math.SQRT1_2;
    const rooms: Record<string, [object, (w: number, h: number) => number[]]> = {
      pie: [
        { pie: "字" },
        (w, h) => [(w / 2) * (1 - HALF), (h / 2) * (1 - HALF), w * HALF, h * HALF],
      ],
      arc: [{ arc: "字" }, (w, h) => [w / 2, 0, w / 2, h / 2]],
      quarter: [
        { arc: "字", start_angle: 0, sweep_angle: 90 },
        (w, h) => [w / 2, h / 2, w / 2, h / 2],
      ],
      barc: [{ barc: "字" }, (w, h) => [0, 0, w, h / 2]],
      deep: [{ chevron: "字", tip_depth: 0.7 }, (w, h) => [0, 0, w, h]],
      shallow: [{ chevron: "字", tip_depth: 0.25 }, (w, h) => [w / 4, 0, w / 2, h]],
      usual: [{ chevron: "字" }, (w, h) => (w > h ? [h / 2, 0, w - h, h] : [0, 0, w, h])],
    };
    const blocks = Object.entries(rooms).flatMap(([id, [shape]], k) =>
      sizes.map(([w, h], j) => ({
        id: `${id} ${w}x${h}`,
        ...shape,
        bbox: [10 + 130 * k, 20 + 200 * j, w, h],
        ...S,
      })),
    );
    const seen = await inBrowser<Record<string, number[]>>(
      blocks,
      page(
        `return Object.fromEntries(mine().map(b => { const o = b.getBoundingClientRect(), t = b.querySelector('.tb').getBoundingClientRect(), k = b.offsetWidth / o.width / 2; return [b.dataset.id, [t.left - o.left, t.top - o.top, t.width, t.height].map(v => Math.round(v * k))]; }));`,
      ),
    );
    expect(seen).toEqual(
      Object.fromEntries(
        Object.entries(rooms).flatMap(([id, [, room]]) =>
          sizes.map(([w, h]) => [`${id} ${w}x${h}`, room(w, h).map(Math.round)]),
        ),
      ),
    );
  }, 60_000);
});
