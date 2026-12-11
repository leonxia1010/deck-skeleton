import { expect, test } from "bun:test";
import { strFromU8, unzipSync } from "fflate";
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { REPO, spawn, tempDir } from "../harness.ts";
import { readPptx } from "../pptx.ts";

const CLI = join(REPO, "src", "forge", "cli.ts");
const DECK = {
  schema: "deck.v1", width: 960, height: 540, langs: ["zh", "en"],
  theme: { colors: { accent1: "#216E3B" } }, styles: { title: "22pt, bold" },
};
const PAGE = {
  zh: {
    title: "今天定的事",
    blocks: [{ tbox: "今天定三件事", bbox: [56, 52, 600, 40], st: "@title, #accent1" }, { id: "box", rect: "", bbox: [56, 120, 200, 100], fill: "#accent1" }],
    notes: [{ text: "先说结论。" }],
  },
  en: { blocks: [{ tbox: "Three things today", bbox: [56, 52, 600, 40], st: "@title" }] },
};

function deck(): string {
  const dir = tempDir("forge-cli-");
  mkdirSync(join(dir, "pages"));
  writeFileSync(join(dir, "deck.json"), JSON.stringify({ title: "试稿" }));
  writeFileSync(join(dir, "deck.forge"), JSON.stringify(DECK));
  writeFileSync(join(dir, "pages", "01-plan.forge"), JSON.stringify(PAGE));
  return dir;
}

const run = (dir: string, ...args: string[]) => spawn([process.execPath, CLI, "pptx", dir, ...args], dir);
const accent = (path: string) => /<a:accent1>\s*<a:srgbClr val="([0-9A-F]+)"/.exec(strFromU8(unzipSync(readFileSync(path))["ppt/theme/theme1.xml"]!))?.[1];

test("一条命令转成 PPTX：形状名是块的 id，讲者版带讲稿", () => {
  const dir = deck();
  const done = run(dir, "--lang", "zh", "--presenter", "-o", join(dir, "out.pptx"));
  expect(done.err).toBe("");
  expect(done.code).toBe(0);
  const ids = JSON.parse(readFileSync(join(dir, "pages", "01-plan.forge"), "utf8")).zh.blocks.map((b: { id: string }) => b.id);
  const [slide] = readPptx(join(dir, "out.pptx")).slides;
  expect(slide!.shapes.map(s => s.name)).toEqual(ids);
  expect(slide!.shapes[0]!.paras![0]!.runs[0]!.sz).toBe("2200");
  expect(slide!.notes).toBe("先说结论。");
});

test("不加 --lang 每种语言出一个文件，对外版不带讲稿", () => {
  const dir = deck();
  expect(run(dir).code).toBe(0);
  const zh = join(dir, `${dir.split("/").pop()}.pptx`), en = zh.replace(/\.pptx$/, "-en.pptx");
  expect([existsSync(zh), existsSync(en)]).toEqual([true, true]);
  expect(readPptx(zh).slides[0]!.notes).toBe("");
});

test("换主色只改 deck.forge 一行，用主色的块跟着变", () => {
  const dir = deck();
  expect(run(dir, "--lang", "zh", "-o", join(dir, "green.pptx")).code).toBe(0);
  writeFileSync(join(dir, "deck.forge"), JSON.stringify({ ...DECK, theme: { colors: { accent1: "#C0392B" } } }));
  expect(run(dir, "--lang", "zh", "-o", join(dir, "red.pptx")).code).toBe(0);
  expect([accent(join(dir, "green.pptx")), accent(join(dir, "red.pptx"))]).toEqual(["216E3B", "C0392B"]);
  const [green, red] = ["green.pptx", "red.pptx"].map(f => strFromU8(unzipSync(readFileSync(join(dir, f)))["ppt/slides/slide1.xml"]!));
  expect(red).toBe(green!);
  expect(red).toContain('<a:schemeClr val="accent1"');
  expect(red).not.toContain("216E3B");
});

test("示范稿已经整理好，中英文都转得干净，对外版不带只给自己人的块", () => {
  const dir = tempDir("forge-template-");
  cpSync(join(REPO, "skill-forge", "template"), dir, { recursive: true });
  const tidy = spawn([process.execPath, CLI, "fmt", dir], dir);
  expect(tidy.out).not.toContain(".forge");
  const done = run(dir);
  expect(done.code).toBe(0);
  expect(done.err).toBe("");
  expect(done.out).not.toContain("注意");
  const zh = join(dir, `${dir.split("/").pop()}.pptx`), en = zh.replace(/\.pptx$/, "-en.pptx");
  for (const path of [zh, en]) {
    const { slides } = readPptx(path);
    expect(slides.length).toBe(5);
    expect(slides.flatMap(s => s.shapes.map(x => x.name))).not.toContain("check");
  }
});

test("稿子写错了，说清哪里错，不出文件", () => {
  const dir = deck();
  writeFileSync(join(dir, "pages", "02-more.forge"), JSON.stringify({ zh: { blocks: [] } }));
  const done = run(dir, "--lang", "zh", "-o", join(dir, "out.pptx"));
  expect(done.code).toBe(1);
  expect(done.err).toContain("pages/02-more.forge 缺 en");
  expect(existsSync(join(dir, "out.pptx"))).toBe(false);
});
