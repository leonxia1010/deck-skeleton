import { describe, expect, test } from "bun:test";
import { strFromU8, unzipSync } from "fflate";
import { cpSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { REPO, spawn, tempDir } from "../harness.ts";

const CLI = join(REPO, "src", "forge", "cli.ts");
type Raw = Record<string, any>;

const forge = (dir: string, ...args: string[]) => spawn([process.execPath, CLI, ...args, dir], dir);
const readJson = (path: string): Raw => JSON.parse(readFileSync(path, "utf8"));

function demo(): string {
  const dir = tempDir("forge-layers-");
  cpSync(join(REPO, "skill-forge", "template"), dir, { recursive: true });
  return dir;
}

function parts(path: string): Record<string, string> {
  return Object.fromEntries(Object.entries(unzipSync(readFileSync(path))).filter(([name]) => name.endsWith(".xml") || name.endsWith(".rels")).map(([name, bytes]) => [name, strFromU8(bytes)]));
}

const names = (xml: string) => [...xml.matchAll(/<p:cNvPr id="\d+" name="([^"]*)"/g)].map(m => m[1]!).filter(Boolean);
const slide = (files: Record<string, string>, n: number) => files[`ppt/slides/slide${n}.xml`]!;

function toPptx(dir: string, lang = "zh"): Record<string, string> {
  const out = join(dir, "out.pptx");
  const done = forge(dir, "pptx", "--lang", lang, "-o", out);
  expect(done.err).toBe("");
  expect(done.code).toBe(0);
  return parts(out);
}

describe("没模板、只写了母版的稿子", () => {
  test("网页和把母版块抄到每页最前面一样，只多了 data-master", () => {
    const layered = demo(), copied = demo();
    const deck = readJson(join(copied, "deck.forge"));
    for (const file of readdirSync(join(copied, "pages"))) {
      const path = join(copied, "pages", file), page = readJson(path);
      if (page.master !== false) for (const lang of deck.langs) page[lang].blocks = [...deck.master[lang], ...page[lang].blocks];
      writeFileSync(path, JSON.stringify(page));
    }
    delete deck.master;
    writeFileSync(join(copied, "deck.forge"), JSON.stringify(deck));
    for (const args of [["build"], ["build", "--final"]]) {
      expect(forge(layered, ...args).code).toBe(0);
      expect(forge(copied, ...args).code).toBe(0);
    }
    const html = (dir: string, name: string) => readFileSync(join(dir, name), "utf8").replaceAll(" data-master", "").replaceAll(dir.split("/").pop()!, "");
    expect(readFileSync(join(layered, "index.html"), "utf8")).toContain(`data-id="logo" data-master`);
    for (const name of ["index.html", `${layered.split("/").pop()}.html`]) expect(html(layered, name)).toBe(html(copied, name.replace(layered.split("/").pop()!, copied.split("/").pop()!)));
  });

  test("PPTX 里母版块画在母版上，页上只有页面自己的块；页码字段在母版上，显示成 ‹#›", () => {
    const files = toPptx(demo());
    const master = files["ppt/slideMasters/slideMaster1.xml"]!;
    expect(names(master)).toEqual(expect.arrayContaining(["logo", "foot", "page"]));
    expect(master).toMatch(/<a:fld [^>]*type="slidenum">.*?<a:t>‹#›<\/a:t>/);
    expect(files["ppt/slideMasters/_rels/slideMaster1.xml.rels"]).toContain("../media/");
    const slides = Object.keys(files).filter(name => /^ppt\/slides\/slide\d+\.xml$/.test(name));
    for (const name of slides) expect(names(files[name]!)).not.toEqual(expect.arrayContaining(["logo"]));
    expect(slide(files, 1)).toContain('showMasterSp="0"');
    expect(slide(files, 2)).not.toContain("showMasterSp");
  });
});
