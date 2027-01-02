import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { compareTemplate } from "../../src/forge/compare.ts";
import { draw } from "../../src/forge/office.ts";
import { readPng, writePng } from "../../src/forge/png.ts";
import { office, running, skipping, spawn, tempDir } from "../harness.ts";
import { pixels } from "../png.ts";
import { FORGE_CLI, type Raw } from "../roundtrip.ts";
import { BRAND, editTemplate, emu, makeTemplate } from "../template.ts";

const OFFICE = office();
const SKIP = skipping("compare.test.ts", { 真的对照: OFFICE ? "" : "这台电脑上没有 LibreOffice" });
const FRAME = [255, 0, 128],
  RED = [230, 0, 0],
  PX = 1920 / 720;

const STAMP = `<p:sp><p:nvSpPr><p:cNvPr id="70" name="stamp"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${emu(100)}" y="${emu(100)}"/><a:ext cx="${emu(60)}" cy="${emu(40)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="FFCC00"/></a:solidFill><a:ln><a:noFill/></a:ln></p:spPr></p:sp>`;

function deck(
  change: (raw: Raw) => void = () => {},
  bytes = makeTemplate(),
): { dir: string; template: string } {
  const dir = tempDir("forge-compare-"),
    template = join(dir, "base.pptx"),
    file = join(dir, "deck.forge");
  mkdirSync(join(dir, "pages"));
  writeFileSync(join(dir, "deck.json"), JSON.stringify({ title: "试稿" }));
  writeFileSync(
    file,
    JSON.stringify({ schema: "deck.v1", width: 720, height: 405, langs: ["zh"] }),
  );
  writeFileSync(template, bytes);
  expect(spawn([process.execPath, FORGE_CLI, "import-template", "base.pptx"], dir).code).toBe(0);
  const raw = JSON.parse(readFileSync(file, "utf8"));
  change(raw);
  writeFileSync(file, JSON.stringify(raw));
  return { dir, template };
}

const named = (found: Awaited<ReturnType<typeof compareTemplate>>) =>
  found.filter(f => "image" in f && f.image !== null) as Extract<
    (typeof found)[number],
    { image: string | null }
  >[];
const same = (a: Uint8Array | undefined, b: readonly number[]) => b.every((v, k) => a?.[k] === v);

function spread(
  all: Uint8Array[],
  width: number,
  [from, to]: readonly [number, number],
  color: readonly number[],
): number[] {
  const at = all.flatMap((p, i) =>
    i % width >= from && i % width < to && same(p, color)
      ? [[(i % width) - from, Math.floor(i / width)] as const]
      : [],
  );
  const xs = at.map(([x]) => x),
    ys = at.map(([, y]) => y),
    least = (list: number[]) => list.reduce((a, b) => Math.min(a, b), Infinity),
    most = (list: number[]) => list.reduce((a, b) => Math.max(a, b), -Infinity);
  return [least(xs), least(ys), most(xs), most(ys)];
}

describe.skipIf(!!SKIP.真的对照)("把版式和原模板对照", () => {
  test("导入后没动过的稿子：每个版式都比过，一个都不点名", async () => {
    const { dir, template } = deck(),
      found = await compareTemplate(template, dir, OFFICE!);
    expect(found).toHaveLength(11);
    expect(found.filter(f => "why" in f)).toEqual([]);
    expect(named(found)).toEqual([]);
  });

  test("一个版式里的一块偏了画布宽的 5%：只点名这个版式，图上的框套住这块原来的和现在的位置，第三格把差的地方标红", async () => {
    const { dir, template } = deck(raw => {
      const block = raw.layouts[BRAND].zh.find((b: Raw) => b.from === 4);
      expect(block.bbox).toEqual([0, 0, 100, 50]);
      block.bbox = [36, 0, 100, 50];
    });
    const [one, ...rest] = named(await compareTemplate(template, dir, OFFICE!));
    expect([one!.name, rest]).toEqual([BRAND, []]);
    const image = new Uint8Array(readFileSync(join(dir, one!.image!))),
      all = pixels(image),
      width = new DataView(image.buffer).getUint32(16),
      gap = (width - 3 * 1920) / 2;
    for (const panel of [0, 1]) {
      const from = panel * (1920 + gap),
        [left, top, right, bottom] = spread(all, width, [from, from + 1920], FRAME) as [
          number,
          number,
          number,
          number,
        ];
      expect(left).toBeLessThanOrEqual(2);
      expect(top).toBeLessThanOrEqual(2);
      expect(right).toBeGreaterThanOrEqual(136 * PX - 2);
      expect(right).toBeLessThan(150 * PX);
      expect(bottom).toBeGreaterThanOrEqual(50 * PX - 2);
      expect(bottom).toBeLessThan(60 * PX);
    }
    const [left, , right, bottom] = spread(all, width, [width - 1920, width], RED) as [
      number,
      number,
      number,
      number,
    ];
    expect(left).toBeLessThanOrEqual(2);
    expect(Math.abs(right - 136 * PX)).toBeLessThan(4);
    expect(Math.abs(bottom - 50 * PX)).toBeLessThan(4);
  });

  test("版式唯一的一块没了，画出来只有一种颜色：点名，附图", async () => {
    const { dir, template } = deck(
      raw => {
        expect([
          raw.layouts["Title and Content"].master,
          raw.layouts["Title and Content"].zh.length,
        ]).toEqual([false, 1]);
        raw.layouts["Title and Content"].zh = [];
      },
      editTemplate(makeTemplate(), {
        "ppt/slideLayouts/slideLayout2.xml": xml =>
          xml.replace("</p:spTree>", `${STAMP}</p:spTree>`),
      }),
    );
    const [one, ...rest] = named(await compareTemplate(template, dir, OFFICE!));
    expect([one!.name, rest]).toEqual(["Title and Content", []]);
    const image = new Uint8Array(readFileSync(join(dir, one!.image!))),
      width = new DataView(image.buffer).getUint32(16),
      gap = (width - 3 * 1920) / 2;
    const middle = pixels(image).filter(
      (p, i) => i % width >= 1920 + gap && i % width < 2 * 1920 + gap && !same(p, FRAME),
    );
    expect(new Set(middle.map(p => p.join())).size).toBe(1);
  });

  test("LibreOffice 写的 PNG，读出来每个像素都对", async () => {
    const { dir } = deck(),
      out = join(dir, "out.pptx");
    writeFileSync(
      join(dir, "pages", "01-a.forge"),
      JSON.stringify({
        layout: BRAND,
        zh: { blocks: [{ rect: "", bbox: [100, 200, 300, 100], fill: "#FF0000, #0000FF @45" }] },
      }),
    );
    expect(spawn([process.execPath, FORGE_CLI, "pptx", "-o", out], dir).code).toBe(0);
    expect(await draw(OFFICE!, dir, ["out.pptx"], [1920, 1080], 100)).toBeNull();
    const bytes = new Uint8Array(readFileSync(join(dir, "out.png"))),
      read = readPng(bytes);
    expect([read.width, read.height]).toEqual([1920, 1080]);
    expect(
      Buffer.from(read.rgb).equals(Buffer.concat(pixels(bytes).map(p => p.subarray(0, 3)))),
    ).toBe(true);
    expect([...read.rgb.subarray((10 * 1920 + 10) * 3, (10 * 1920 + 10) * 3 + 3)]).toEqual([
      0x13, 0x25, 0x55,
    ]);
  });
});

test("写出的 PNG 读回来一样，别的读法读出来也一样", () => {
  const rgb = Uint8Array.from({ length: 7 * 5 * 3 }, (_, k) => (k * 37) % 256),
    bytes = writePng({ width: 7, height: 5, rgb });
  expect(readPng(bytes)).toEqual({ width: 7, height: 5, rgb });
  expect(Buffer.concat(pixels(bytes)).equals(Buffer.from(rgb))).toBe(true);
});

test("出图的程序一直不结束：到时间停掉它和它启动的程序，每个版式写明为什么没比", async () => {
  const { dir, template } = deck(),
    stuck = join(dir, "stuck.sh"),
    note = join(dir, "pid");
  writeFileSync(stuck, `#!/bin/sh\nsleep 300 &\necho $! > '${note}'\nwait\n`, { mode: 0o755 });
  const found = await compareTemplate(template, dir, stuck, null, 2);
  expect(found).toHaveLength(11);
  expect(found.every(f => "why" in f && f.why.includes("2 秒"))).toBe(true);
  expect(running(readFileSync(note, "utf8").trim())).toBe(false);
});
