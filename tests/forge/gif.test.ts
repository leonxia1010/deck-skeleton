import { describe, expect, test } from "bun:test";
import { strFromU8, unzipSync } from "fflate";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { exportDeck, importDeck } from "../roundtrip.ts";
import { picture, rel, withSlides } from "../slides.ts";
import { makeTemplate } from "../template.ts";

const GIF = Uint8Array.from(
  atob(
    "R0lGODlhAgACAIEAAMgeHgAAAAAAAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQAFAAAACwAAAAAAgACAAAIBgABCAQQEAAh+QQBFAABACwAAAAAAgACAIEeHsgAAAAAAAAAAAAIBgABCAQQEAA7",
  ),
  char => char.charCodeAt(0),
);
const FRAMES = 2;

const frames = (bytes: Uint8Array) =>
  Buffer.from(bytes).toString("latin1").split("\x21\xf9\x04").length - 1;
const same = (bytes: Uint8Array) => Buffer.from(bytes).equals(GIF);

function imported() {
  const source = withSlides(
    [
      {
        shapes: picture(2, "动图", [100, 100, 200, 200], "rId9"),
        rels: rel("rId9", "image", "../media/moving.gif"),
      },
    ],
    makeTemplate(),
    { "ppt/media/moving.gif": GIF },
    '<Default Extension="gif" ContentType="image/gif"/>',
  );
  const back = importDeck(source);
  expect([back.code, back.err]).toEqual([0, ""]);
  return back;
}

describe("GIF 动图原样走完导入、网页、转 PPTX", () => {
  test("素材本身是两帧的动图", () => {
    expect(frames(GIF)).toBe(FRAMES);
  });

  test("导入 PPTX：稿子里存的是原来那份 GIF，页面上的图块指着它", () => {
    const back = imported();
    const kept = readdirSync(join(back.dir, "assets/pages"));
    expect(kept).toHaveLength(1);
    expect(kept[0]).toEndWith(".gif");
    expect(same(readFileSync(join(back.dir, "assets/pages", kept[0]!)))).toBe(true);
    expect(JSON.stringify(back.pages[0])).toContain(`assets/pages/${kept[0]}`);
    expect(back.out).toContain("第 1 页：搬了 1 块");
    expect(back.out).not.toMatch(/没搬：第 1 页/);
  });

  test("网页：嵌进单文件的是原来那份 GIF，两帧都在", () => {
    const back = imported();
    const page = readFileSync(join(back.dir, "index.html"), "utf8");
    const embedded = [...page.matchAll(/data:image\/gif;base64,([A-Za-z0-9+/=]+)/g)].map(match =>
      Uint8Array.from(atob(match[1]!), char => char.charCodeAt(0)),
    );
    expect(embedded.length).toBeGreaterThan(0);
    expect(embedded.every(same)).toBe(true);
  });

  test("转 PPTX：写进去的是原来那份 GIF，类型是 image/gif，页面指着它", () => {
    const back = imported();
    exportDeck(back.dir);
    const files = unzipSync(readFileSync(join(back.dir, "internal.pptx")));
    const gifs = Object.keys(files).filter(name => /^ppt\/media\/.+\.gif$/.test(name));
    expect(gifs).toHaveLength(1);
    expect(same(files[gifs[0]!]!)).toBe(true);
    expect(frames(files[gifs[0]!]!)).toBe(FRAMES);
    expect(strFromU8(files["[Content_Types].xml"]!)).toContain(
      'Extension="gif" ContentType="image/gif"',
    );
    expect(strFromU8(files["ppt/slides/_rels/slide1.xml.rels"]!)).toContain(
      gifs[0]!.replace("ppt/", "../"),
    );
  });
});
