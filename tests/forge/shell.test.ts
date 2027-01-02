import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  builtConfig,
  cleanUp,
  copyDemo,
  freePort,
  hasChrome,
  REPO,
  spawn,
  tempDir,
  until,
} from "../harness.ts";
import { pageOnly } from "../../src/forge/pageonly.ts";
import { select } from "./web/web.ts";

afterAll(cleanUp);

const CLI = join(REPO, "src", "forge", "cli.ts");
const cli = (dir: string, ...args: string[]) => spawn([process.execPath, CLI, ...args], dir);

function template(): string {
  const dir = tempDir("forge-shell-");
  copyDemo(dir);
  return dir;
}

function built(dir: string, ...args: string[]): string {
  const done = cli(dir, "build", dir, ...args);
  expect([done.code, done.err]).toEqual([0, ""]);
  const name = args.length
    ? readdirSync(dir).find(f => f.endsWith(".html") && f !== "index.html")!
    : "index.html";
  return readFileSync(join(dir, name), "utf8");
}

const page = (dir: string, file: string) =>
  JSON.parse(readFileSync(join(dir, "pages", file), "utf8"));
const writePage = (dir: string, file: string, raw: unknown) =>
  writeFileSync(join(dir, "pages", file), JSON.stringify(raw));
const slides = (html: string) =>
  select(html, "section.slide").filter(s => !("data-layer" in s.attrs));

describe("forge 版拼工作版", () => {
  test("工作版一次画出所有语言和版本：块带 data-id 和 data-for，整页带 data-page-for 和 data-hidden", () => {
    const dir = template();
    const next = page(dir, "05-next.forge");
    writePage(dir, "05-next.forge", { ...next, for: ["internal"] });
    const cover = page(dir, "01-cover.forge");
    writePage(dir, "01-cover.forge", { ...cover, hidden: true });
    const html = built(dir);
    const all = slides(html);
    expect(all.map(s => `${s.attrs["data-page"]}/${s.attrs.lang}`)).toEqual(
      ["zh", "en"].flatMap(l =>
        ["cover", "summary", "stores", "sales", "next"].map(n => `${n}/${l}`),
      ),
    );
    expect(all.find(s => s.attrs["data-page"] === "next")!.attrs["data-page-for"]).toBe("internal");
    expect("data-hidden" in all.find(s => s.attrs["data-page"] === "cover")!.attrs).toBe(true);
    const marked = select(html, "[data-for]");
    expect(marked.map(b => [b.attrs["data-id"], b.attrs["data-for"]])).toEqual([
      ["check", "internal"],
      ["check", "internal"],
    ]);
    expect(select(html, '[data-id="c1-body"]').length).toBe(2);
  });

  test("讲稿按页名和语言进 window.DECK.notes，只给自己人的一条带 data-for；版本清单和块 id 锚点也在里面", () => {
    const dir = template();
    const deck = builtConfig(built(dir));
    expect(deck.anchor).toBe("data-id");
    expect(deck.pages).toEqual(["cover", "summary", "stores", "sales", "next"]);
    expect(deck.notes.summary.zh).toBe(
      '<p>先说结论：明年开 12 家，八家在华东。</p><p data-for="internal">回本月数是估算，被问到就说按 2026 年数据算的。</p>',
    );
    expect(
      deck.versions.map((v: { id: string; audience: string; notes: string | false }) => [
        v.id,
        v.audience,
        v.notes,
      ]),
    ).toEqual([
      ["internal", "internal", "internal"],
      ["external", "external", false],
    ]);
  });

  test("页码写成字段，工作版里能按版本重排", () => {
    const html = built(template());
    const numbers = select(html, '[data-field="page"]');
    expect(numbers.length).toBeGreaterThan(0);
  });

  test("deck.forge 的参考线按像素进 window.DECK.guides；没写参考线就是空的；对外版里没有", () => {
    const dir = template();
    expect(builtConfig(built(dir)).guides).toEqual([
      { orient: "v", at: "112px" },
      { orient: "v", at: "1808px" },
      { orient: "h", at: "104px" },
      { orient: "h", at: "984px" },
    ]);
    expect(builtConfig(built(dir, "--final")).guides).toBeUndefined();
    const { guides: _, ...deck } = JSON.parse(readFileSync(join(dir, "deck.forge"), "utf8"));
    writeFileSync(join(dir, "deck.forge"), JSON.stringify(deck));
    expect(builtConfig(built(dir)).guides).toEqual([]);
  });

  test("用了 node:fs 这类内置模块的文件打不进网页：打包当场失败并说出是哪个文件，只引类型的照常打", async () => {
    const dir = tempDir("forge-page-only-");
    const put = (name: string, text: string) => writeFileSync(join(dir, name), text);
    put("disk.ts", 'import { existsSync } from "node:fs";\nexport const there = existsSync;\n');
    put(
      "typed.ts",
      'import type { Stats } from "node:fs";\nexport const size = (s: Stats) => s.size;\n',
    );
    put("bad.js", 'import { there } from "./disk.ts";\nconsole.log(there);\n');
    put("good.js", 'import { size } from "./typed.ts";\nconsole.log(size);\n');
    const pack = (name: string) =>
      Bun.build({
        entrypoints: [join(dir, name)],
        target: "browser",
        plugins: [pageOnly],
        throw: false,
      });
    const good = await pack("good.js"),
      bad = await pack("bad.js");
    expect([good.success, good.outputs.length]).toEqual([true, 1]);
    expect(bad.success).toBe(false);
    expect(bad.logs.map(log => log.message).join("\n")).toMatch(
      /disk\.ts 用了 node:fs，浏览器里没有这些模块，它不能打进网页/,
    );
  });
});

describe("forge 版拼发出去的文件", () => {
  test("对外版先按版本过滤再画：没有只给自己人的块和页，不留标记，不带讲稿", () => {
    const dir = template();
    writePage(dir, "05-next.forge", { ...page(dir, "05-next.forge"), for: ["internal"] });
    const html = built(dir, "--final");
    expect(html).not.toMatch(/data-(page-)?for=|data-hidden/);
    expect(select(html, '[data-id="check"]')).toEqual([]);
    expect(slides(html).map(s => s.attrs["data-page"])).toEqual([
      "cover",
      "summary",
      "stores",
      "sales",
      "cover",
      "summary",
      "stores",
      "sales",
    ]);
    expect(builtConfig(html).notes).toBeUndefined();
    expect(html).not.toContain("回本月数是估算");
  });

  test("对外版带讲稿：网页里有讲稿，只给自己人的那条不在，不留标记", () => {
    const html = built(template(), "--with-notes");
    const notes = builtConfig(html).notes;
    expect(notes.summary.zh).toBe("<p>先说结论：明年开 12 家，八家在华东。</p>");
    expect(html).not.toContain("回本月数是估算");
    expect(html).not.toMatch(/data-(page-)?for=/);
  });
});

describe("forge 版的命令", () => {
  test("new 用示范稿建稿子，带 git 和拼好的 index.html；--langs 只留选的语言", () => {
    const tmp = tempDir("forge-new-");
    const deck = join(tmp, "稿子");
    const done = cli(tmp, "new", deck, "--title", "试稿", "--langs", "zh");
    expect([done.code, done.err]).toEqual([0, ""]);
    expect(JSON.parse(readFileSync(join(deck, "deck.forge"), "utf8")).langs).toEqual(["zh"]);
    expect(Object.keys(page(deck, "02-summary.forge"))).toEqual(["zh"]);
    expect(JSON.parse(readFileSync(join(deck, "deck.json"), "utf8")).title).toBe("试稿");
    expect(builtConfig(readFileSync(join(deck, "index.html"), "utf8")).langs).toEqual(["zh"]);
    expect(spawn(["git", "status", "--porcelain"], deck).out).toBe("");
    expect(existsSync(join(deck, "skeleton", "forge-edit.js"))).toBe(true);
  });

  test("技能里的 skill-forge/skeleton 是现在的 src 和 skill/skeleton 打出来的；改了要重跑 bun scripts/bundle.ts --forge skill-forge/skeleton", () => {
    const fresh = tempDir("forge-bundle-");
    expect(
      spawn([process.execPath, join(REPO, "scripts", "bundle.ts"), "--forge", fresh], REPO).code,
    ).toBe(0);
    const files = (dir: string) =>
      readdirSync(dir, { recursive: true, encoding: "utf8" })
        .filter(f => statSync(join(dir, f)).isFile() && f !== ".DS_Store")
        .sort();
    const shipped = join(REPO, "skill-forge", "skeleton");
    expect(files(shipped)).toEqual(files(fresh));
    for (const name of files(fresh))
      expect({
        name,
        same: readFileSync(join(fresh, name)).equals(readFileSync(join(shipped, name))),
      }).toEqual({ name, same: true });
  });

  test("不认识的命令给出用法，退出码 2", () => {
    const done = cli(REPO, "nope");
    expect(done.code).toBe(2);
    expect(done.err).toContain("用法");
  });
});

describe("forge 版的本地服务", () => {
  test("改了源文件，下一次问 mtime 时重拼；批注按块 id 挂，块还在就找得到，删了就标成找不到", async () => {
    const dir = template();
    const port = await freePort();
    const proc = Bun.spawn([process.execPath, CLI, "serve", dir, "--port", String(port)], {
      cwd: dir,
      stdout: "pipe",
      stderr: "pipe",
    });
    try {
      const base = `http://127.0.0.1:${port}`;
      const get = (path: string) =>
        fetch(base + path).then(r => r.json() as Promise<Record<string, any>>);
      const first = await until("服务起来", () => get("/api/mtime").catch(() => null));
      const marks = (e: string) => ({
        v: 2,
        deck: "",
        all: [],
        choices: {},
        pages: {
          summary: {
            marks: [
              {
                id: `m-${e}`,
                kind: "el",
                lang: "zh",
                quote: "",
                at: { e, tag: "div", text: "" },
                msgs: [{ by: "", ts: "2026-01-01T00:00:00Z", text: "改短" }],
              },
            ],
          },
        },
      });
      const { rev } = await get("/api/review");
      const put = await fetch(base + "/api/review", {
        method: "PUT",
        body: JSON.stringify({ state: marks("c1-body"), md: "# 批注\n", rev }),
      });
      expect(put.status).toBe(200);
      expect((await get("/api/review")).where).toEqual({ "m-c1-body": "c1-body" });

      const raw = page(dir, "02-summary.forge");
      raw.zh.blocks = raw.zh.blocks.filter((b: { id: string }) => b.id !== "c1-body");
      raw.zh.blocks[0].tbox = "改过的标题";
      writePage(dir, "02-summary.forge", raw);
      const after = await until("重拼", () =>
        get("/api/mtime").then(j => j.mtime !== first.mtime && j),
      );
      expect(after.error).toBe("");
      expect(readFileSync(join(dir, "index.html"), "utf8")).toContain("改过的标题");
      expect((await get("/api/review")).where).toEqual({ "m-c1-body": null });
      expect(readFileSync(join(dir, "review", "review.md"), "utf8")).toBe("# 批注\n");
    } finally {
      proc.kill();
    }
  });
});

describe.skipIf(!hasChrome())("forge 版查版面和转 PDF", () => {
  test("字比框高时报出页、块 id 和超出多少；示范稿一处都不报", async () => {
    const dir = template();
    const clean = cli(dir, "check", dir);
    expect([clean.code, clean.err]).toEqual([0, ""]);
    expect(clean.out).toContain("版面查完：没有字超出框");
    const raw = page(dir, "02-summary.forge");
    raw.zh.blocks.find((b: { id: string }) => b.id === "c2-body").tbox =
      "这一段故意写得太长。".repeat(20);
    writePage(dir, "02-summary.forge", raw);
    const done = cli(dir, "check", dir);
    expect(done.code).toBe(0);
    expect(done.out).toMatch(
      /注意，第 2 页 summary（zh）：块 c2-body 的字超出自己的框：比框高 \d+(\.5)? pt\n/,
    );
    expect(done.out).not.toContain("（en）");
  }, 120_000);

  test("表格的格被字撑高、整张表比框高时报出块 id 和高出多少", () => {
    const dir = template();
    const raw = page(dir, "03-stores.forge");
    const table = raw.zh.blocks.find((b: { id: string }) => b.id === "stores");
    table.table[1].tr[3] = "这一格的字特别多，多到一行放不下，要折成好几行。".repeat(4);
    writePage(dir, "03-stores.forge", raw);
    const done = cli(dir, "check", dir);
    expect(done.code).toBe(0);
    expect(done.out).toMatch(
      /注意，第 3 页 stores（zh）：块 stores 的表格被字撑高，比框高 \d+(\.5)? pt\n/,
    );
    expect(done.out).not.toContain("（en）");
  }, 120_000);

  test("预设形状里的字超出形状的文字区域也报出来", () => {
    const dir = template();
    const raw = page(dir, "03-stores.forge");
    raw.zh.blocks.push({
      id: "star",
      preset: "star5",
      text: "这一段故意写得太长。".repeat(6),
      bbox: [480, 400, 120, 60],
      st: "@small",
    });
    writePage(dir, "03-stores.forge", raw);
    const done = cli(dir, "check", dir, "--lang", "zh");
    expect(done.code).toBe(0);
    expect(done.out).toMatch(/块 star 的字超出自己的框：比框高 \d+(\.5)? pt/);
  }, 120_000);

  test("PDF 一种语言一个文件，每页一张", () => {
    const dir = template();
    const done = cli(dir, "pdf", dir, "--lang", "zh");
    expect([done.code, done.err]).toEqual([0, ""]);
    const pdf = readdirSync(dir).find(f => f.endsWith(".pdf"))!;
    expect(readFileSync(join(dir, pdf), "latin1").match(/\/Type\s*\/Page\b/g)!.length).toBe(5);
    expect(statSync(join(dir, pdf)).size).toBeGreaterThan(10_000);
  }, 120_000);
});
