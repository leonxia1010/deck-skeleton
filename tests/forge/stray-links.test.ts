import { afterAll, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { cleanUp, hasChrome, REPO, spawn, tempDir } from "../harness.ts";
import { PNG_BASE64 } from "../template.ts";
import { LANGS, Service, SUMMARY } from "./service.ts";

afterAll(cleanUp);

const CLI = join(REPO, "src", "forge", "cli.ts"),
  DATA = `data:image/png;base64,${PNG_BASE64}`;
const DOT = `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>`;
const cli = (dir: string, args: string[], env: Record<string, string> = {}) =>
  spawn([process.execPath, CLI, ...args, dir], dir, { ...process.env, ...env });
const git = (dir: string, ...args: string[]) => expect(spawn(["git", ...args], dir).code).toBe(0);

function strayed(dir: string, outside: string): void {
  mkdirSync(join(dir, "assets/in"), { recursive: true });
  writeFileSync(join(dir, "assets/in/dot.svg"), DOT);
  symlinkSync(join(outside, "none.png"), join(dir, "assets/in/gone.png"));
  symlinkSync("loop.png", join(dir, "assets/loop.png"));
  symlinkSync("../in", join(dir, "assets/in/self"));
  symlinkSync(outside, join(dir, "assets/away"));
}
const STRAY = ["assets/away", "assets/in/gone.png", "assets/loop.png"];

describe("assets/ 里有链接指到稿子外面，或者指的文件不在", () => {
  test("本地服务照样起来，链接跳过，稿子自己的图改了照样重拼", () => {
    const outside = tempDir("forge-outside-");
    writeFileSync(join(outside, "theirs.svg"), DOT);
    return Service.use(
      async deck => {
        const first = (await deck.call("GET", "/api/mtime")).body;
        expect(first.error).toBe("");
        writeFileSync(join(outside, "theirs.svg"), `${DOT} `);
        expect((await deck.call("GET", "/api/mtime")).body.mtime).toBe(first.mtime);
        writeFileSync(join(deck.dir, "assets/in/dot.svg"), `${DOT} `);
        expect((await deck.call("GET", "/api/mtime")).body.mtime).not.toBe(first.mtime);
      },
      dir => strayed(dir, outside),
    );
  });

  test("拼、发出去的网页、转 PPTX 都照常，留得下存档", () =>
    Service.use(
      async deck => {
        for (const args of [
          ["build"],
          ["build", "--final"],
          ["pptx", "--lang", "zh", "-o", join(deck.dir, "out.pptx")],
        ]) {
          const done = cli(deck.dir, args, { CHROME: Bun.which("false")! });
          expect([args, done.code, done.err]).toEqual([args, 0, ""]);
        }
        expect((await deck.call("GET", "/api/archives")).body.timeline.length).toBeGreaterThan(0);
      },
      dir => {
        git(dir, "init", "-q");
        strayed(dir, tempDir("forge-outside-"));
      },
    ));

  test.skipIf(!hasChrome())(
    "check 用一行说出是哪几个",
    () =>
      Service.use(
        async deck => {
          const said = cli(deck.dir, ["check", "--lang", "zh"]);
          expect(said.code).toBe(0);
          const [line, ...more] = said.out
            .split("\n")
            .filter(text => STRAY.some(path => text.includes(path)));
          expect(more).toEqual([]);
          for (const path of STRAY) expect(line).toContain(path);
          expect(line).toStartWith("注意，");
          expect(line).not.toContain("assets/in/self");
          for (const path of ["in/gone.png", "loop.png", "away"])
            rmSync(join(deck.dir, "assets", path));
          expect(cli(deck.dir, ["check", "--lang", "zh"]).out).not.toContain("是链接");
        },
        dir => strayed(dir, tempDir("forge-outside-")),
      ),
    120_000,
  );
});

describe("存图不往稿子外面写", () => {
  const near = (deck: Service, path: string) =>
    deck.post("/api/asset", { data: DATA, name: "新图.png", near: path });

  test("旁边那张图所在的文件夹是指到外面的链接：不存，说出是哪个文件夹；换图也一样，页面不动", () => {
    const outside = tempDir("forge-outside-");
    writeFileSync(join(outside, "theirs.png"), Buffer.from(PNG_BASE64, "base64"));
    return Service.use(async deck => {
      symlinkSync(outside, join(deck.dir, "assets/away"));
      symlinkSync(join(outside, "none"), join(deck.dir, "assets/lost"));
      for (const [path, folder] of [
        ["assets/away/a.png", "assets/away"],
        ["assets/away/deep/a.png", "assets/away/deep"],
        ["assets/lost/a.png", "assets/lost"],
      ] as const) {
        const got = await near(deck, path);
        expect([path, got.status, got.body.error]).toEqual([
          path,
          409,
          expect.stringMatching(new RegExp(`${folder} .*指到稿子目录外面`)),
        ]);
      }
      for (const lang of LANGS)
        deck.outside(
          SUMMARY,
          raw =>
            void raw[lang].blocks.push({
              id: "far",
              image: "assets/away/theirs.png",
              bbox: [10, 10, 40, 40],
            }),
        );
      const before = deck.text(SUMMARY),
        swap = await deck.change(SUMMARY, "image", { id: "far", data: DATA, name: "新图.png" });
      expect([swap.status, swap.body.error, deck.text(SUMMARY)]).toEqual([
        409,
        expect.stringContaining("assets/away"),
        before,
      ]);
      expect(readdirSync(outside)).toEqual(["theirs.png"]);
    });
  });

  test("要存的名字被一个指到外面的链接占了：换个名字存在稿子里，外面不多出文件", () => {
    const outside = tempDir("forge-outside-");
    return Service.use(async deck => {
      symlinkSync(join(outside, "none.png"), join(deck.dir, "assets/新图.png"));
      expect((await near(deck, "assets/logo.svg")).body.src).toBe("assets/新图-2.png");
      expect(readFileSync(join(deck.dir, "assets/新图-2.png")).toString("base64")).toBe(PNG_BASE64);
      expect(readdirSync(outside)).toEqual([]);
    });
  });

  test("near 不是 assets/ 里的文件：存进 assets/，不存进稿子目录的别处", () =>
    Service.use(async deck => {
      for (const path of [
        "assets/",
        "assets/../pages/a.png",
        "pages/a.png",
        "../a.png",
        "/tmp/a.png",
      ])
        expect([path, (await near(deck, path)).body.src]).toEqual([path, "assets/新图.png"]);
      expect(existsSync(join(deck.dir, "新图.png"))).toBe(false);
    }));

  test("指到稿子里面的文件夹链接照样能存", () =>
    Service.use(
      async deck => {
        expect((await near(deck, "assets/same/a.png")).body.src).toBe("assets/same/新图.png");
        expect(existsSync(join(deck.dir, "assets/in/新图.png"))).toBe(true);
      },
      dir => {
        mkdirSync(join(dir, "assets/in"));
        symlinkSync("in", join(dir, "assets/same"));
      },
    ));
});

test("退回存档：图所在的文件夹后来换成了指到外面的链接，不退，说出是哪个文件，外面不多出文件", () => {
  const outside = tempDir("forge-outside-");
  return Service.use(
    async deck => {
      const { timeline } = (await deck.call("GET", "/api/archives")).body;
      rmSync(join(deck.dir, "assets/in"), { recursive: true });
      symlinkSync(outside, join(deck.dir, "assets/in"));
      const got = await deck.post("/api/archive/restore", { id: timeline.at(-1).id });
      expect(readdirSync(outside)).toEqual([]);
      expect([got.status, got.body.error]).toEqual([
        409,
        expect.stringContaining("assets/in/dot.svg"),
      ]);
    },
    dir => {
      git(dir, "init", "-q");
      mkdirSync(join(dir, "assets/in"));
      writeFileSync(join(dir, "assets/in/dot.svg"), DOT);
    },
  );
});
