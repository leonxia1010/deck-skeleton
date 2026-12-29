import { describe, expect, test } from "bun:test";
import { gzipSync } from "node:zlib";
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  attempt,
  children,
  FIXTURES,
  find,
  forge,
  parse,
  readRendered,
  renderSource,
  shapes,
  text,
  workdir,
} from "./forge.ts";

function deck(blocks: object[], header: object = {}): string {
  return JSON.stringify({
    schema_version: "forge.v1",
    unit: "pt",
    width: 960,
    height: 540,
    margin: [0, 0, 0, 0],
    ...header,
    panels: [{ blocks }],
  });
}

describe("转 PPT 的整份文档", () => {
  test("形状不重复声明页上已有的命名空间，讲稿页和讲稿母版里没有缩进用的空白", () => {
    const rendered = renderSource(
      deck(
        [
          { tbox: "字", bbox: [0, 0, 100, 20] },
          { rect: "", bbox: [0, 30, 50, 50] },
          { group: [{ rect: "", bbox: [0, 0, 5, 5] }], bbox: [100, 100, 50, 50] },
        ],
        { title: "t" },
      ).replace('"panels":[{', '"panels":[{"memo":"讲稿",'),
    );
    const xml = (name: string) =>
      new TextDecoder().decode(rendered.files[name]!).replace(/^<\?xml[^>]*\?>\n/, "");
    expect(xml("ppt/slides/slide1.xml").match(/xmlns:/g)).toHaveLength(3);
    for (const name of [
      "ppt/notesSlides/notesSlide1.xml",
      "ppt/notesMasters/notesMaster1.xml",
      "ppt/theme/theme2.xml",
    ])
      expect({ name, blank: />\s+</.test(xml(name)) }).toEqual({ name, blank: false });
  });

  test("讲稿、隐藏页和切换效果", () => {
    const rendered = renderSource(
      JSON.stringify({
        width: 960,
        height: 540,
        panels: [
          { memo: "Say hello", transition: { effect: "fade" }, blocks: [] },
          { hidden: true, transition: { effect: "warp" }, blocks: [] },
        ],
      }),
    );
    const [first, second] = rendered.slides;
    const notesTarget = Object.values(rendered.rels(1)).find(rel =>
      rel.target.includes("notesSlide"),
    )!.target;
    const notes = parse(rendered.files[`ppt/${notesTarget.replace("../", "")}`]!);
    const body = shapes(notes).find(
      shape => find(children(shape)[0], "p:nvPr/p:ph")?.getAttribute("type") === "body",
    );
    expect(text(body!)).toBe("Say hello");
    expect(children(find(first, "p:transition"))[0]!.localName).toBe("fade");
    expect(children(first).map(kid => kid.localName)).toEqual(["cSld", "clrMapOvr", "transition"]);
    expect(second!.getAttribute("show")).toBe("0");
    expect(rendered.warnings).toEqual([
      "[slide 2] blocks: transition effect 'warp' is not supported; skipped",
    ]);
  });

  test("gzip 压过的输入、多个文件合成一份", () => {
    const dir = workdir();
    writeFileSync(
      join(dir, "slides-01.forge"),
      deck([{ tbox: "one", bbox: [0, 0, 100, 20] }], { width: 800, height: 450 }),
    );
    writeFileSync(
      join(dir, "slides-02.kr"),
      gzipSync(deck([{ tbox: "two", bbox: [0, 0, 100, 20] }])),
    );
    const output = join(dir, "nested", "out.pptx");
    const done = forge(
      [join(dir, "slides-01.forge"), join(dir, "slides-02.kr"), "-o", output],
      dir,
    );
    expect(done.code).toBe(0);
    expect(done.out).toContain("(2 slides)");
    const rendered = readRendered(output, done);
    expect(rendered.slides.map(slide => text(shapes(slide)[0]!))).toEqual(["one", "two"]);
    expect(
      find(parse(rendered.files["ppt/presentation.xml"]!), "p:sldSz")!.getAttribute("cx"),
    ).toBe(String(800 * 12700));
    const merged = JSON.parse(readFileSync(join(dir, "merged.forge"), "utf8"));
    expect([merged.width, merged.panels.length]).toEqual([800, 2]);
  });

  test.each([
    ["{not json", "is not valid JSON"],
    ["[]", "top level must be a JSON object"],
    ['{"width": 960}', "`panels` is missing or not a list"],
    ['{"panels": [{"blocks": ["text"]}]}', "panels/0/blocks/0"],
    [
      '{"panels": [{"blocks": [{"group": ["text"]}]}]}',
      "panels/0/blocks/0/group/0: a block must be a JSON object",
    ],
    ['{"unit": "px", "panels": []}', "unit"],
  ])("写坏的文档报错，不出文件：%s", (content, expected) => {
    const done = attempt(content);
    expect(done.code).toBe(1);
    expect(done.err).toMatch(/^error: /);
    expect(done.err).toContain(expected);
    expect(done.wrote).toBe(false);
  });

  test("旧的 .kr 文件和旧版本号照样读", () => {
    const dir = workdir();
    writeFileSync(
      join(dir, "legacy.kr"),
      deck([{ tbox: "old", bbox: [0, 0, 100, 20] }], { schema_version: "krl.v1.4" }),
    );
    const legacy = forge([join(dir, "legacy.kr"), "-o", join(dir, "legacy.pptx")], dir);
    expect([legacy.code, legacy.out.trim(), legacy.err]).toEqual([
      0,
      `wrote ${join(dir, "legacy.pptx")} (1 slides)`,
      "",
    ]);

    writeFileSync(join(dir, "unversioned.forge"), JSON.stringify({ panels: [{ blocks: [] }] }));
    expect(
      forge([join(dir, "unversioned.forge"), "-o", join(dir, "unversioned.pptx")], dir).out,
    ).toContain("(1 slides)");

    writeFileSync(join(dir, "unknown.forge"), deck([], { schema_version: "forge.v9" }));
    const unknown = forge([join(dir, "unknown.forge"), "-o", join(dir, "unknown.pptx")], dir);
    expect(unknown.code).toBe(1);
    expect(unknown.err).toContain("schema_version: Input should be 'forge.v1' or 'krl.v1.4'");
  });

  test("页面超出 PowerPoint 的大小、标题超过 255 个字：整份失败，不出文件", () => {
    for (const header of [{ width: 4032.1 }, { height: 71.9 }, { title: "长".repeat(256) }]) {
      const done = attempt(deck([], header));
      expect(done.code).toBe(1);
      expect(done.wrote).toBe(false);
    }
  });

  test("页面超界、标题超长报一句话，不报堆栈", () => {
    const wide = attempt(deck([], { width: 4032.1 }));
    expect(wide.err).toBe(
      "error: slide width 4032.1pt is outside the 72-4032pt PowerPoint allows\n",
    );
    const long = attempt(deck([], { title: "长".repeat(256) }));
    expect(long.err).toBe(
      "error: the document title is 256 characters long; PowerPoint allows 255\n",
    );
  });
});

describe("转 PPT 的命令行", () => {
  test("平常打一行字，--json 打一段 JSON", () => {
    const dir = workdir();
    const plain = forge([join(FIXTURES, "simple.forge"), "-o", "./cli.pptx"], dir);
    expect(plain.code).toBe(0);
    expect(plain.out).toBe("wrote cli.pptx (3 slides)\n");
    const json = forge([join(FIXTURES, "macros.forge"), "-o", "./cli.pptx", "--json"], dir);
    expect(json.code).toBe(0);
    const payload = JSON.parse(json.out);
    expect(payload.ok).toBe(true);
    expect(payload.data.op).toBe("render");
    expect(payload.data.slideCount).toBe(2);
    expect(payload.data.pptxPath).toBe(realpathSync(join(dir, "cli.pptx")));
    expect([payload.data.title, payload.data.changes, payload.data.changeCount]).toEqual([
      "",
      [],
      0,
    ]);
    expect(payload.data.warnings).toHaveLength(1);
  });

  test("出错时退出码 1，平常写到标准错误，--json 写到标准输出", () => {
    const dir = workdir();
    const args = [join(dir, "missing.forge"), "-o", join(dir, "out.pptx")];
    const plain = forge(args, dir);
    expect(plain.code).toBe(1);
    expect(plain.err).toContain("error: cannot read");
    const json = forge([...args, "--json"], dir);
    expect(json.code).toBe(1);
    expect(JSON.parse(json.out).ok).toBe(false);
    expect(existsSync(join(dir, "out.pptx"))).toBe(false);
  });
});
