import { describe, expect, test } from "bun:test";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import {
  attempt,
  children,
  find,
  findAll,
  forge,
  parse,
  readRendered,
  render,
  renderSource,
  shapes,
  workdir,
} from "./forge.ts";
import { type Done, REPO, spawn, tempDir } from "./harness.ts";

const IMAGES = join(REPO, "tests", "fixtures", "images");
const PHOTO = readFileSync(join(IMAGES, "photo.png"));
const EMPTY_TEMPLATE = join(REPO, "src", "pptx", "pptx-defaults", "default.pptx");
const CHECK =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5" stroke="currentColor" fill="none"/></svg>';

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

function oneSentence(done: Done): string {
  expect(done.code).toBe(1);
  const lines = done.err.trim().split("\n");
  expect(lines).toHaveLength(1);
  expect(lines[0]).toStartWith("error: ");
  return lines[0]!;
}

function installedWithout(missing: string): (args: string[], cwd: string) => Done {
  const root = tempDir("forge-install-");
  cpSync(join(REPO, "src"), join(root, "src"), { recursive: true });
  symlinkSync(join(REPO, "node_modules"), join(root, "node_modules"));
  rmSync(join(root, "src", "pptx", missing), { recursive: true });
  return (args, cwd) =>
    spawn([process.execPath, join(root, "src", "cli.ts"), "forge", ...args], cwd);
}

function template(edit: (entries: Record<string, Uint8Array>) => void): Uint8Array {
  const entries = unzipSync(readFileSync(EMPTY_TEMPLATE));
  edit(entries);
  return zipSync(entries);
}

describe("转 PPT 缺技能文件", () => {
  test.each([
    ["raster.wasm", "raster.wasm"],
    ["pptx-defaults", "pptx-defaults/"],
  ])("缺 %s：一句话说哪个不在、重装技能", (missing, named) => {
    const run = installedWithout(missing);
    const dir = workdir();
    writeFileSync(
      join(dir, "in.forge"),
      deck([
        { image: "check.svg", bbox: [0, 0, 40, 40] },
        { tbox: "字", bbox: [0, 50, 100, 20] },
      ]),
    );
    writeFileSync(join(dir, "check.svg"), CHECK);
    const line = oneSentence(run([join(dir, "in.forge"), "-o", join(dir, "out.pptx")], dir));
    expect(line).toContain(named);
    expect(line).toEndWith("不在，重装技能");
    expect(existsSync(join(dir, "out.pptx"))).toBe(false);
  });
});

describe("转 PPT 写不了输出", () => {
  test("输出路径是个文件夹", () => {
    const dir = workdir();
    writeFileSync(join(dir, "in.forge"), deck([]));
    mkdirSync(join(dir, "out.pptx"));
    const line = oneSentence(forge([join(dir, "in.forge"), "-o", join(dir, "out.pptx")], dir));
    expect(line).toBe(`error: 写不了 ${join(dir, "out.pptx")}：这是一个文件夹，换一个输出路径`);
  });

  test("输出的文件夹没有写权限", () => {
    const dir = workdir();
    writeFileSync(join(dir, "in.forge"), deck([]));
    const locked = join(dir, "locked");
    mkdirSync(locked);
    chmodSync(locked, 0o555);
    try {
      const line = oneSentence(forge([join(dir, "in.forge"), "-o", join(locked, "out.pptx")], dir));
      expect(line).toBe(`error: 写不了 ${join(locked, "out.pptx")}：没有写权限，换一个输出路径`);
    } finally {
      chmodSync(locked, 0o755);
    }
  });

  test("输出路径上一级是个文件", () => {
    const dir = workdir();
    writeFileSync(join(dir, "in.forge"), deck([]));
    writeFileSync(join(dir, "file"), "");
    const line = oneSentence(
      forge([join(dir, "in.forge"), "-o", join(dir, "file", "out.pptx")], dir),
    );
    expect(line).toBe(
      `error: 写不了 ${join(dir, "file", "out.pptx")}：上级路径里有一段是文件，换一个输出路径`,
    );
  });

  test("多个输入时，第一个输入的文件夹不能写，照样出 PPTX，提醒没留下合并稿", () => {
    const dir = workdir();
    const inputs = join(dir, "inputs");
    mkdirSync(inputs);
    writeFileSync(join(inputs, "a.forge"), deck([{ tbox: "one", bbox: [0, 0, 100, 20] }]));
    writeFileSync(join(inputs, "b.forge"), deck([{ tbox: "two", bbox: [0, 0, 100, 20] }]));
    chmodSync(inputs, 0o555);
    try {
      const output = join(dir, "out.pptx");
      const done = forge([join(inputs, "a.forge"), join(inputs, "b.forge"), "-o", output], dir);
      expect(done.code).toBe(0);
      expect(done.out).toContain("(2 slides)");
      expect(readRendered(output, done).warnings).toEqual([
        `the merged input was not kept: [Errno 13] Permission denied: '${join(inputs, "merged.forge")}'`,
      ]);
    } finally {
      chmodSync(inputs, 0o755);
    }
  });
});

describe("转 PPT 不因一块内容整次失败", () => {
  test("图表数字格式带 & 和 <", () => {
    const chart = {
      type: "column",
      data: {
        table: [
          ["", "Spend"],
          ["Q1", 1],
          ["Q2", 2],
        ],
        col_formats: ["", '"R&D "0" <x>"'],
      },
    };
    const { files, warnings } = render([{ chart, chart_engine: "mso", bbox: [0, 0, 400, 300] }]);
    expect(warnings).toEqual([]);
    const space = parse(files["ppt/charts/chart1.xml"]!);
    expect(findAll(space, ".//c:formatCode").map(node => node.textContent)).toEqual([
      '"R&D "0" <x>"',
    ]);
  });

  test("块里的值类型不对，跳过这块，警告里写 TypeError", () => {
    const { slide, warnings } = render([
      { tbox: "x", columns: "two", bbox: [0, 0, 100, 20] },
      { tbox: "ok", bbox: [0, 30, 100, 20] },
    ]);
    expect(warnings).toEqual([
      "[slide 1] blocks/0: tbox could not be rendered (TypeError: '>=' not supported between instances of 'str' and 'int'); skipped",
    ]);
    expect(shapes(slide)).toHaveLength(1);
  });

  test("图片文件名带双引号", () => {
    const { slide, warnings } = render(
      [{ image: 'say "hi".png', bbox: [0, 0, 80, 40] }],
      {},
      { 'say "hi".png': PHOTO },
    );
    expect(warnings).toEqual([]);
    const picture = shapes(slide).find(shape => shape.localName === "pic");
    expect(find(picture, "p:nvPicPr/p:cNvPr")!.hasAttribute("descr")).toBe(false);
  });

  test("带多张图的 JPEG（MPO）照常放进去", () => {
    const { slide, warnings, rels } = render(
      [{ image: "two-views.jpg", bbox: [0, 0, 40, 40] }],
      {},
      { "two-views.jpg": readFileSync(join(IMAGES, "two-views.jpg")) },
    );
    expect(warnings).toEqual([]);
    const picture = shapes(slide).find(shape => shape.localName === "pic")!;
    const embed = find(picture, "p:blipFill/a:blip")!.getAttributeNS(
      "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
      "embed",
    )!;
    expect(rels(1)[embed]!.target).toMatch(/media\/image1\.jpg$/);
  });

  test("读图片碰到不认识的系统错误，跳过这块，别的照出", () => {
    const dir = workdir();
    writeFileSync(
      join(dir, "in.forge"),
      deck([
        { image: "huge.png", bbox: [0, 0, 40, 40] },
        { tbox: "字", bbox: [0, 50, 100, 20] },
      ]),
    );
    writeFileSync(join(dir, "huge.png"), "");
    truncateSync(join(dir, "huge.png"), 5 * 2 ** 30);
    const done = forge([join(dir, "in.forge"), "-o", join(dir, "out.pptx")], dir);
    expect(done.code).toBe(0);
    const rendered = readRendered(join(dir, "out.pptx"), done);
    expect(rendered.warnings).toHaveLength(1);
    expect(rendered.warnings[0]).toStartWith(
      "[slide 1] blocks/0: image could not be rendered (OSError: [Errno 12] ",
    );
    expect(rendered.warnings[0]).toEndWith(`'${join(dir, "huge.png")}'); skipped`);
    expect(shapes(rendered.slides[0]!).map(shape => shape.localName)).toEqual(["sp"]);
  });
});

describe("转 PPT 的底版", () => {
  test("底版是 .potx：一句话说打不开", () => {
    const potx = template(entries => {
      entries["[Content_Types].xml"] = strToU8(
        strFromU8(entries["[Content_Types].xml"]!).replace(
          "presentationml.presentation.main+xml",
          "presentationml.template.main+xml",
        ),
      );
    });
    const done = attempt(deck([], { template: "base.potx" }), { "base.potx": potx });
    expect(oneSentence(done)).toStartWith("error: cannot open template ");
    expect(done.wrote).toBe(false);
  });

  test("底版没有视图设置部件，写参考线时补上", () => {
    const base = template(entries => {
      const name = "ppt/_rels/presentation.xml.rels";
      entries[name] = strToU8(
        strFromU8(entries[name]!).replace(/<Relationship [^>]*\/viewProps"[^>]*\/>/, ""),
      );
    });
    const rendered = renderSource(
      deck([], { template: "base.pptx", width: 720, guides: [{ orient: "v", pos: 100 }] }),
      { "base.pptx": base },
    );
    expect(rendered.warnings).toEqual([]);
    const view = parse(rendered.files["ppt/viewProps.xml"]!);
    const slideView = find(view, "p:slideViewPr/p:cSldViewPr")!;
    expect(slideView.getAttribute("showGuides")).toBe("1");
    expect(children(find(slideView, "p:guideLst")).map(guide => guide.getAttribute("pos"))).toEqual(
      ["800"],
    );
    expect(strFromU8(rendered.files["[Content_Types].xml"]!)).toContain(
      '<Override PartName="/ppt/viewProps.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.viewProps+xml"/>',
    );
  });
});
