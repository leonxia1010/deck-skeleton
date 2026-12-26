import { afterAll, describe, expect, test } from "bun:test";
import { unzipSync } from "fflate";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanUp, copyDemo, REPO, spawn, tempDir } from "../harness.ts";
import { makeTemplate, PNG_BASE64 } from "../template.ts";
import { DECK, LANGS, rewrite, Service, SUMMARY } from "./service.ts";

afterAll(cleanUp);

const CLI = join(REPO, "src", "forge", "cli.ts"), MARK = "THEIRPICTURE", THEIRS = Buffer.concat([Buffer.from(PNG_BASE64, "base64"), Buffer.from(MARK)]);
const cli = (dir: string, ...args: string[]) => spawn([process.execPath, CLI, ...args], dir);
const git = (dir: string, ...args: string[]) => spawn(["git", ...args], dir);

function outside(): string {
  const dir = tempDir("forge-outside-");
  writeFileSync(join(dir, "theirs.png"), THEIRS);
  return dir;
}

function demo(prepare: (dir: string) => void = () => {}): string {
  const dir = tempDir("forge-links-");
  copyDemo(dir);
  prepare(dir);
  return dir;
}

function filesUnder(dir: string): Record<string, string> {
  return Object.fromEntries(readdirSync(dir, { recursive: true, withFileTypes: true }).filter(e => e.isFile()).map(e => [join(e.parentPath, e.name), readFileSync(join(e.parentPath, e.name)).toString("base64")]));
}

const picture = (dir: string, image: string) => rewrite(dir, SUMMARY, raw => LANGS.forEach(lang => raw[lang].blocks.push({ id: "far", image, bbox: [10, 10, 40, 40] })));
const base64 = (text: string) => [0, 1, 2].map(skip => Buffer.from(`${"x".repeat(skip)}${text}`).toString("base64").slice(skip && 4, -4));
const holds = (bytes: Uint8Array) => Buffer.from(bytes).includes(MARK) || base64(MARK).some(part => Buffer.from(bytes).includes(part));

test("记号查得出来：图放在稿子里时，网页和 PPTX 里都有它", () => {
  const dir = demo(dir => {
    writeFileSync(join(dir, "assets/own.png"), THEIRS);
    picture(dir, "assets/own.png");
  });
  expect(cli(dir, "build").code).toBe(0);
  expect(holds(readFileSync(join(dir, "index.html")))).toBe(true);
  expect(cli(dir, "pptx", "--lang", "zh", "-o", join(dir, "out.pptx")).code).toBe(0);
  expect(Object.values(unzipSync(readFileSync(join(dir, "out.pptx")))).some(holds)).toBe(true);
});

describe.each([["文件", "assets/away.png", "theirs.png", "assets/away.png"], ["文件夹", "assets/away", "", "assets/away/theirs.png"]])("页面用的图是指到稿子外面的链接（%s）", (_, at, to, image) => {
  const linked = () => demo(dir => {
    symlinkSync(join(outside(), to), join(dir, at));
    picture(dir, image);
  });

  test("拼出来的网页、转出的 PPTX 都不带它，和图不在时一样画占位，说出是哪张", () => {
    const dir = linked();
    for (const args of [["build"], ["build", "--final"]]) {
      const done = cli(dir, ...args);
      expect([done.code, done.err]).toEqual([0, ""]);
      expect(done.out).toMatch(new RegExp(`image not found: '${image}'.*link`));
    }
    const pages = readdirSync(dir).filter(name => name.endsWith(".html"));
    expect(pages.length).toBeGreaterThan(1);
    for (const page of pages) expect([page, holds(readFileSync(join(dir, page)))]).toEqual([page, false]);
    const done = cli(dir, "pptx", "--lang", "zh", "-o", join(dir, "out.pptx"));
    expect([done.code, done.out]).toEqual([0, expect.stringContaining(image)]);
    expect(Object.entries(unzipSync(readFileSync(join(dir, "out.pptx")))).filter(([, bytes]) => holds(bytes))).toEqual([]);
  });

  test("底图也一样", () => {
    const dir = linked();
    rewrite(dir, DECK, raw => void (raw.master = { ...raw.master, bg_image: image }));
    const done = cli(dir, "build");
    expect([done.code, done.out]).toEqual([0, expect.stringMatching(new RegExp(`bg_image not found: "${image}".*link`))]);
    expect(holds(readFileSync(join(dir, "index.html")))).toBe(false);
  });

  test("存档里没有它的内容", () =>
    Service.use(async deck => {
      expect((await deck.call("GET", "/api/archives")).body.timeline.length).toBeGreaterThan(0);
      const listed = git(deck.dir, "ls-tree", "-r", "--name-only", "refs/deck-archive/main").out.split("\n");
      expect(listed).toContain("assets/logo.svg");
      expect(listed.filter(path => path.startsWith("assets/away"))).toEqual([]);
      const blob = git(deck.dir, "hash-object", "--no-filters", join(deck.dir, image)).out.trim();
      expect(git(deck.dir, "cat-file", "-e", blob).code).not.toBe(0);
    }, dir => {
      git(dir, "init", "-q");
      symlinkSync(join(outside(), to), join(dir, at));
      picture(dir, image);
    }));
});

test("指到稿子里面的图片链接照样用", () => {
  const dir = demo(dir => {
    writeFileSync(join(dir, "assets/own.png"), THEIRS);
    symlinkSync("own.png", join(dir, "assets/same.png"));
    picture(dir, "assets/same.png");
  });
  const done = cli(dir, "build");
  expect([done.code, done.out.includes("not found")]).toEqual([0, false]);
  expect(holds(readFileSync(join(dir, "index.html")))).toBe(true);
});

describe("导入模板不往稿子外面写", () => {
  test.each([["assets/master"], ["assets"]])("%s 是指到外面的链接：不导入，说出是哪个文件，稿子和外面都不变", folder => {
    const away = outside(), dir = demo(dir => {
      writeFileSync(join(dir, "base.pptx"), makeTemplate(960, 540));
      rmSync(join(dir, folder), { recursive: true, force: true });
      symlinkSync(away, join(dir, folder));
    });
    const before = [filesUnder(join(dir, "pages")), readFileSync(join(dir, DECK), "utf8"), readFileSync(join(dir, "deck.json"), "utf8"), filesUnder(away)];
    const done = cli(dir, "import-template", "base.pptx");
    expect([done.code, done.err]).toEqual([1, expect.stringMatching(/assets\/master\/.*是个链接.*指到稿子目录外面/)]);
    expect([filesUnder(join(dir, "pages")), readFileSync(join(dir, DECK), "utf8"), readFileSync(join(dir, "deck.json"), "utf8"), filesUnder(away)]).toEqual(before);
  });

  test("要写的那张图自己是指到外面的链接：外面的文件不被盖掉", () => {
    const away = outside(), dir = demo(dir => writeFileSync(join(dir, "base.pptx"), makeTemplate(960, 540)));
    expect(cli(dir, "import-template", "base.pptx").code).toBe(0);
    const [name] = readdirSync(join(dir, "assets/master"));
    rmSync(join(dir, "assets/master", name!));
    symlinkSync(join(away, "theirs.png"), join(dir, "assets/master", name!));
    const done = cli(dir, "import-template", "base.pptx", "--replace");
    expect([done.code, done.err]).toEqual([1, expect.stringContaining(`assets/master/${name}`)]);
    expect(readFileSync(join(away, "theirs.png")).equals(THEIRS)).toBe(true);
  });

  test("模板自己是指到外面的链接：不导入，也不拿它转 PPTX", () => {
    const away = tempDir("forge-outside-"), dir = demo(dir => {
      writeFileSync(join(away, "base.pptx"), makeTemplate(960, 540));
      symlinkSync(join(away, "base.pptx"), join(dir, "assets/base.pptx"));
    });
    const said = expect.stringMatching(/assets\/base\.pptx.*是个链接.*指到稿子目录外面/);
    const done = cli(dir, "import-template", "assets/base.pptx");
    expect([done.code, done.err]).toEqual([1, said]);
    rmSync(join(dir, "assets/base.pptx"));
    writeFileSync(join(dir, "assets/base.pptx"), makeTemplate(960, 540));
    expect(cli(dir, "import-template", "assets/base.pptx").code).toBe(0);
    rmSync(join(dir, "assets/base.pptx"));
    symlinkSync(join(away, "base.pptx"), join(dir, "assets/base.pptx"));
    const made = cli(dir, "pptx", "--lang", "zh");
    expect([made.code, made.err]).toEqual([1, said]);
  });
});

test("字体文件是指到外面的链接：不装进网页，说出是哪个", () => {
  const away = outside(), dir = demo(dir => {
    writeFileSync(join(away, "f.ttf"), "x");
    symlinkSync(join(away, "f.ttf"), join(dir, "assets/f.ttf"));
    rewrite(dir, "deck.json", raw => void (raw.fonts = [{ family: "F", file: "assets/f.ttf" }]));
  });
  const done = cli(dir, "build");
  expect([done.code, done.err]).toEqual([1, expect.stringMatching(/assets\/f\.ttf.*是个链接.*指到稿子目录外面/)]);
});

describe("review/、pages/、deck.json 换成了指到外面的链接", () => {
  const swapped = async (deck: Service, name: string, act: () => Promise<{ status: number; body: Record<string, any> }>) => {
    const away = tempDir("forge-outside-"), at = join(deck.dir, name), kept = existsSync(at) ? filesUnder(at) : {};
    for (const [file, body] of Object.entries(kept)) {
      mkdirSync(join(away, file.slice(at.length), ".."), { recursive: true });
      writeFileSync(join(away, file.slice(at.length)), Buffer.from(body, "base64"));
    }
    rmSync(at, { recursive: true, force: true });
    symlinkSync(away, at);
    const before = filesUnder(away), got = await act();
    expect(got.status).toBeGreaterThanOrEqual(400);
    expect(got.body.error).toMatch(new RegExp(`${name}/.*是个链接.*指到稿子目录外面`));
    expect(filesUnder(away)).toEqual(before);
  };

  test("存批注、改字、改页面都不写到外面，说出是哪个文件", () =>
    Service.use(async deck => {
      const target = deck.blocks(SUMMARY, "zh").find(b => b.tbox)!.id;
      const summary = deck.text(SUMMARY);
      await swapped(deck, "review", () => fetch(`${deck.base}/api/review`, { method: "PUT", body: JSON.stringify({ state: {}, md: "# 批注\n" }) }).then(async res => ({ status: res.status, body: { error: await res.text() } })));
      await swapped(deck, "review", () => deck.change(SUMMARY, "bbox", { id: target, value: [5, 5, 90, 90] }));
      expect(deck.text(SUMMARY)).toBe(summary);
      rmSync(join(deck.dir, "review"));
      await swapped(deck, "pages", () => deck.change(SUMMARY, "bbox", { id: target, value: [5, 5, 90, 90] }));
      expect(deck.text(SUMMARY)).toBe(summary);
    }));

  test("整理排版不顺着链接改外面的文件", () => {
    const away = tempDir("forge-outside-"), dir = demo(dir => {
      writeFileSync(join(away, "deck.forge"), JSON.stringify(JSON.parse(readFileSync(join(dir, DECK), "utf8"))));
      rmSync(join(dir, DECK));
      symlinkSync(join(away, "deck.forge"), join(dir, DECK));
    });
    const before = filesUnder(away), done = cli(dir, "fmt");
    expect([done.code, done.err]).toEqual([1, expect.stringMatching(/deck\.forge.*是个链接.*指到稿子目录外面/)]);
    expect(filesUnder(away)).toEqual(before);
  });
});

test("等话的记录放在指到稿子外面的链接里：不等，那边的文件一个不删", () => {
  const dir = demo(), there = tempDir("forge-outside-"), old = JSON.stringify({ id: "w1", by: "别人", since: "2020-01-01T00:00:00.000Z", beat: "2020-01-01T00:00:00.000Z" });
  writeFileSync(join(there, "w1.json"), old);
  mkdirSync(join(dir, "review/ai"), { recursive: true });
  symlinkSync(there, join(dir, "review/ai/waiting"));
  const done = cli(dir, "wait", "--by", "帮手");
  expect([done.code, filesUnder(there)]).toEqual([1, { [join(there, "w1.json")]: expect.any(String) }]);
  expect(done.err).toContain("review/ai/waiting 是个链接，或者在链接里，指到稿子目录外面");
});

test("pages/ 是指到稿子外面的链接：复制一页写不了，那边的文件连名字带时间都不动", () =>
  Service.use(async deck => {
    const there = realpathSync(join(deck.dir, "pages")), times = () => readdirSync(there).map(name => [name, statSync(join(there, name)).ctimeMs]);
    const before = times(), pages = readdirSync(there).sort().map(name => `pages/${name}`), of = SUMMARY;
    const done = await deck.change("pages/02-SUMMARY.forge", "page-copy", { of, rev: await deck.rev(of), pages });
    expect([done.status, done.body.error]).toEqual([409, expect.stringContaining("指到稿子目录外面")]);
    expect(times()).toEqual(before);
  }, dir => {
    const there = tempDir("forge-outside-");
    cpSync(join(dir, "pages"), there, { recursive: true });
    rmSync(join(dir, "pages"), { recursive: true });
    symlinkSync(there, join(dir, "pages"));
  }));
