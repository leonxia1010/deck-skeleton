import { describe, expect, test } from "bun:test";
import { strFromU8, unzipSync } from "fflate";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";
import { hasChrome, REPO, spawn, tempDir, until } from "../harness.ts";
import { readPptx } from "../pptx.ts";
import { Service, STORES, SUMMARY } from "./service.ts";

const CLI = join(REPO, "src", "forge", "cli.ts");
const EVERYONE = "先说结论",
  OURS = "回本月数是估算";
const order = (more: object = {}) => ({
  kind: "pptx",
  version: "external",
  lang: "zh",
  withNotes: false,
  ...more,
});
const cli = (dir: string, ...args: string[]) =>
  spawn([process.execPath, CLI, args[0]!, dir, ...args.slice(1)], dir);
const RANDOM = /(<a:fld id=")\{[0-9A-F-]{36}\}/g;
const partsOf = (bytes: Uint8Array) =>
  Object.entries(unzipSync(bytes)).map(([name, data]): [string, string] => [
    name,
    /\.(xml|rels)$/.test(name) ? strFromU8(data).replace(RANDOM, "$1") : Bun.hash(data).toString(),
  ]);

const ended = (deck: Service) =>
  until(
    "导出完",
    async () => {
      const { body } = await deck.call("GET", "/api/export");
      return body.state !== "running" && body;
    },
    90,
  );
async function exported(deck: Service, more: object = {}): Promise<Record<string, any>> {
  const started = await deck.post("/api/export", order(more));
  expect([started.status, started.body.error]).toEqual([200, undefined]);
  return ended(deck);
}
function onPath(name: string, script: string): string {
  const bin = tempDir("forge-bin-"),
    file = join(bin, name);
  writeFileSync(file, `#!/bin/sh\n${script}\n`);
  chmodSync(file, 0o755);
  return bin;
}
async function having<T>(env: Record<string, string>, run: () => Promise<T>): Promise<T> {
  const before = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  Object.assign(process.env, env);
  try {
    return await run();
  } finally {
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

describe("从网页导出", () => {
  test.each([
    ["对外版", {}, [], ".pptx"],
    ["对外版带讲稿", { withNotes: true }, ["--with-notes"], "-with-notes.pptx"],
    [
      "英文对内版",
      { version: "internal", lang: "en" },
      ["--version", "internal"],
      "-en-internal.pptx",
    ],
  ])("PPTX %s：和命令行转的是同一个文件，除了页码、日期框里每次现起的编号", (_, more, flags, end) =>
    Service.use(async deck => {
      const file = join(deck.dir, basename(deck.dir) + end),
        made = await exported(deck, more);
      expect([made.state, made.name, made.file]).toEqual(["done", basename(file), file]);
      const page = readFileSync(file);
      rmSync(file);
      expect(
        cli(deck.dir, "pptx", "--lang", (more as { lang?: string }).lang ?? "zh", ...flags).code,
      ).toBe(0);
      expect(partsOf(page)).toEqual(partsOf(readFileSync(file)));
    }),
  );

  test("带讲稿：备注里有讲稿，回话里有命令行那句提醒；不带：整个文件里找不到讲稿，也不提醒", () =>
    Service.use(async deck => {
      const plain = await exported(deck),
        noted = await exported(deck, { withNotes: true });
      expect([plain.ours, noted.ours]).toEqual([
        null,
        `${noted.name} 里带着讲稿，只给自己人。发给客户的用不带讲稿的对外版`,
      ]);
      expect(readPptx(noted.file).slides[1]!.notes).toContain(EVERYONE);
      expect(partsOf(readFileSync(noted.file)).filter(([, text]) => text.includes(OURS))).toEqual(
        [],
      );
      const bare = partsOf(readFileSync(plain.file));
      expect(
        bare.filter(
          ([name, text]) =>
            /notesSlide/.test(name) || text.includes(EVERYONE) || text.includes(OURS),
        ),
      ).toEqual([]);
    }));

  test("对内版关了讲稿、里面有只给对内看的块：导出的 PPTX 和网页，回话里都有不要发给客户那一句；对外版没有", () =>
    Service.use(async deck => {
      const config = JSON.parse(readFileSync(join(deck.dir, "deck.json"), "utf8"));
      writeFileSync(
        join(deck.dir, "deck.json"),
        JSON.stringify({
          ...config,
          versions: {
            external: { name: "对外", audience: "external", notes: false },
            internal: { name: "对内", audience: "internal", notes: false },
          },
        }),
      );
      const said: unknown[] = [];
      for (const kind of ["pptx", "web"])
        for (const version of ["external", "internal"])
          said.push((await exported(deck, { kind, version })).ours);
      expect(said).toEqual([
        null,
        "这一份带着只给对内看的内容，不要发给客户",
        null,
        "这一份带着只给对内看的内容，不要发给客户",
      ]);
    }));

  test("发出去的网页：和命令行拼的一个字节不差，带讲稿的也是", () =>
    Service.use(async deck => {
      for (const [withNotes, flag] of [
        [false, "--final"],
        [true, "--with-notes"],
      ] as const) {
        const made = await exported(deck, { kind: "web", withNotes }),
          page = readFileSync(made.file, "utf8");
        expect([made.name, made.ours === null, page.includes(EVERYONE)]).toEqual([
          `${basename(deck.dir)}${withNotes ? "-with-notes" : ""}.html`,
          !withNotes,
          withNotes,
        ]);
        rmSync(made.file);
        expect(cli(deck.dir, "build", flag).code).toBe(0);
        expect(page).toBe(readFileSync(made.file, "utf8"));
      }
    }));

  test.skipIf(!hasChrome())(
    "PDF：存在命令行存的那个地方，对内版里有只给对内看的块，提醒不要发给客户",
    () =>
      Service.use(async deck => {
        const made = await exported(deck, { kind: "pdf", version: "internal" });
        expect([made.state, made.name, made.ours]).toEqual([
          "done",
          `${basename(deck.dir)}-internal.pdf`,
          "这一份带着只给对内看的内容，不要发给客户",
        ]);
        expect(readFileSync(made.file).subarray(0, 5).toString()).toBe("%PDF-");
      }),
  );

  test("导出的时候照样能改、能存；再点一份会说等一等；转不出来时说原因", async () => {
    const go = join(tempDir("forge-go-"), "go"),
      stuck = join(onPath("browser", `while [ ! -e "${go}" ]; do sleep 0.1; done`), "browser");
    await having({ CHROME: stuck }, () =>
      Service.use(async deck => {
        const started = await deck.post("/api/export", order({ kind: "pdf" }));
        expect([started.status, started.body.state]).toEqual([200, "running"]);
        try {
          const saved = await deck.change(SUMMARY, "text", { id: "title", value: "边导出边改" });
          expect([saved.status, deck.block(SUMMARY, "zh", "title")!.tbox]).toEqual([
            200,
            "边导出边改",
          ]);
          expect((await deck.call("GET", "/api/export")).body).toMatchObject({
            state: "running",
            kind: "pdf",
          });
          const second = await deck.post("/api/export", order());
          expect([second.status, second.body.error]).toEqual([
            409,
            "正在导出 PDF，好了再导出下一份",
          ]);
        } finally {
          writeFileSync(go, "");
        }
        expect(await ended(deck)).toEqual({
          state: "failed",
          kind: "pdf",
          error: "Chrome 意外退出了",
        });
        expect((await exported(deck)).state).toBe("done");
      }),
    );
  });

  test("刚存的、刚在外面改的都在里面；导出不动源文件，也不记进改动历史", () =>
    Service.use(async deck => {
      await deck.change(SUMMARY, "text", { id: "title", value: "刚存的标题" });
      deck.outside(
        STORES,
        raw =>
          (raw.zh.blocks.find((b: { id: string }) => b.id === "title").tbox = "外面刚改的标题"),
      );
      const files = [
          "deck.forge",
          "deck.json",
          SUMMARY,
          STORES,
          "review/changes.json",
          "review/changes.md",
        ],
        before = files.map(deck.text, deck);
      const made = await exported(deck),
        text = JSON.stringify(readPptx(made.file).slides);
      expect([text.includes("刚存的标题"), text.includes("外面刚改的标题")]).toEqual([true, true]);
      expect(files.map(deck.text, deck)).toEqual(before);
    }));

  test("图片不见了：文件照出，回话里有命令行打印的那几条注意；写不了文件：说的原因也和命令行一样", () =>
    Service.use(async deck => {
      deck.outside(SUMMARY, raw =>
        raw.zh.blocks.push({ id: "gone", image: "assets/gone.png", bbox: [0, 0, 10, 10] }),
      );
      const made = await exported(deck),
        noted = cli(deck.dir, "pptx", "--lang", "zh")
          .out.split("\n")
          .filter(line => line.startsWith("转 PPTX 时注意，"));
      expect([made.state, made.warnings.length > 0]).toEqual(["done", true]);
      expect(made.warnings.map((m: string) => `转 PPTX 时注意，${m}`)).toEqual(noted);
      rmSync(made.file);
      mkdirSync(made.file);
      const failed = await exported(deck),
        refused = cli(deck.dir, "pptx", "--lang", "zh");
      expect([failed.state, refused.code, `${failed.error}\n`]).toEqual(["failed", 1, refused.err]);
    }));

  test("没说清要什么的不导出：说哪里不对", () =>
    Service.use(async deck => {
      for (const [more, status, said] of [
        [{ kind: "docx" }, 400, "kind"],
        [{ version: "nobody" }, 409, "没有叫 nobody 的版本"],
        [{ lang: "fr" }, 400, "没有 fr 这种语言"],
        [{ kind: "pdf", withNotes: true }, 400, "PDF 里不带讲稿"],
        [{ withNotes: "yes" }, 400, "withNotes"],
      ] as const) {
        const { status: code, body } = await deck.post("/api/export", order(more));
        expect([code, body.error]).toEqual([status, expect.stringContaining(said)]);
      }
      expect((await deck.call("GET", "/api/export")).body).toEqual({ state: "idle" });
    }));

  test("别的电脑不能导出，也不能叫访达", () =>
    Service.use(
      async deck => {
        for (const [method, path] of [
          ["POST", "/api/export"],
          ["GET", "/api/export"],
          ["POST", "/api/export/reveal"],
        ] as const) {
          const { status, body } = await deck.call(
            method,
            path,
            method === "POST" ? order() : undefined,
          );
          expect([path, status, body.error]).toEqual([
            path,
            403,
            expect.stringContaining("只能在开着这个服务的那台电脑上"),
          ]);
        }
        expect(existsSync(join(deck.dir, `${basename(deck.dir)}.pptx`))).toBe(false);
      },
      undefined,
      "192.168.1.20",
    ));

  test("在访达里显示：选中刚导出的那个文件；还没导出、文件挪走了、访达没打开，都说清楚", async () => {
    const log = join(tempDir("forge-open-"), "log"),
      bin = onPath("open", `printf '%s\\n' "$@" >> "${log}"; [ ! -e "${log}.fail" ]`);
    await having({ PATH: `${bin}:${process.env.PATH}` }, () =>
      Service.use(async deck => {
        const reveal = async () => {
          const { status, body } = await deck.post("/api/export/reveal");
          return [status, body.error ?? body.name];
        };
        expect(await reveal()).toEqual([409, "还没有导出好的文件"]);
        const { file, name } = await exported(deck);
        expect(await reveal()).toEqual([200, name]);
        expect(readFileSync(log, "utf8")).toBe(`-R\n${file}\n`);
        writeFileSync(`${log}.fail`, "");
        expect(await reveal()).toEqual([409, `访达没打开。文件在 ${file}`]);
        renameSync(file, `${file}.moved`);
        expect(await reveal()).toEqual([409, `${name} 不在稿子目录里了，再导出一次`]);
      }),
    );
  });
});
