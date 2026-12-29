import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanUp, REPO, spawn, until } from "../harness.ts";
import { readPptx } from "../pptx.ts";
import { type Block, named, rewrite, Service, STORES, SUMMARY } from "./service.ts";

afterAll(cleanUp);

const CLI = join(REPO, "src", "forge", "cli.ts"),
  PIC = "assets/pic.png",
  PICS = join(REPO, "skill-forge", "template", "assets", "web"),
  THEN = "2027 年开 12 家店，重心放在华东",
  NOW = "改过的标题",
  OK = 200,
  NO = 409;
const FORMATS = [
  { format: "sha1", length: 40, other: 64 },
  { format: "sha256", length: 64, other: 40 },
] as const;

const cli = (dir: string, ...args: string[]) => spawn([process.execPath, CLI, ...args], dir);
const git = (dir: string, ...args: string[]) => spawn(["git", ...args], dir).out.trim();
const retitle = (deck: Service, text: string) =>
  deck.outside(SUMMARY, raw => void (named(raw.zh.blocks, "title").tbox = text));
const picture = (dir: string, lang: string) =>
  writeFileSync(join(dir, PIC), readFileSync(join(PICS, `payback.${lang}.png`)));

class Trial {
  constructor(
    readonly deck: Service,
    readonly length: number,
    readonly other: number,
    readonly first: string,
    readonly last: string,
  ) {}

  get dir(): string {
    return this.deck.dir;
  }

  plain(text: string): string {
    return text
      .trim()
      .replace(new RegExp(`\\b[0-9a-f]{${this.length}}\\b`, "g"), "<id>")
      .replace(/\b(\d{4}-)?\d\d-\d\d \d\d:\d\d\b/g, "<时间>");
  }

  run(...args: string[]): [number, string] {
    const done = cli(this.dir, ...args);
    return [done.code, this.plain(done.out + done.err)];
  }

  async get(path: string): Promise<Block> {
    const { status, body } = await this.deck.call("GET", path);
    return { status, ...body };
  }

  async post(path: string, body: object = {}): Promise<[number, string?]> {
    const done = await this.deck.post(path, body);
    return done.body.error ? [done.status, this.plain(done.body.error)] : [done.status];
  }

  now(): [title: string, stores: boolean, picture: string] {
    const same = (lang: string) =>
      readFileSync(join(this.dir, PIC)).equals(readFileSync(join(PICS, `payback.${lang}.png`)));
    return [
      named(JSON.parse(this.deck.text(SUMMARY)).zh.blocks, "title").tbox,
      existsSync(join(this.dir, STORES)),
      same("zh") ? "旧图" : same("en") ? "新图" : "别的图",
    ];
  }

  async names(): Promise<(string | null)[]> {
    const { timeline } = await this.get("/api/archives");
    return timeline.map((kept: Block) => kept.name ?? null);
  }

  title(file: string): string | undefined {
    const path = join(this.dir, file);
    return existsSync(path)
      ? readPptx(path)
          .slides.flatMap(s => s.shapes)
          .map(s => s.text)
          .find(text => text === THEN || text === NOW)
      : undefined;
  }
}

async function trial(
  { format, length, other }: (typeof FORMATS)[number],
  run: (t: Trial) => Promise<void>,
): Promise<void> {
  await Service.use(
    async deck => {
      retitle(deck, NOW);
      rmSync(join(deck.dir, STORES));
      picture(deck.dir, "en");
      await deck.call("GET", "/api/mtime");
      const ids = git(deck.dir, "log", "--format=%H", "refs/deck-archive/main").split("\n");
      expect(ids.map(id => id.length)).toEqual([length, length]);
      await run(new Trial(deck, length, other, ids[1]!, ids[0]!));
    },
    dir => {
      expect(git(dir, "init", "-q", `--object-format=${format}`)).toBe("");
      mkdirSync(join(dir, "assets"), { recursive: true });
      picture(dir, "zh");
      rewrite(dir, SUMMARY, raw => {
        for (const lang of ["zh", "en"])
          raw[lang].blocks.push({ id: "pic", image: PIC, bbox: [700, 10, 200, 66] });
      });
    },
  );
}

const BEFORE = [NOW, false, "新图"],
  BACK = [THEN, true, "旧图"],
  NONE = "没有这一份存档";

const ROWS: [what: string, run: (t: Trial) => Promise<unknown>, outcome: unknown][] = [
  [
    "命令拼一次，改过就留一份，没改过不留",
    async t => {
      picture(t.dir, "zh");
      const said = [t.run("build"), t.run("build")].map(([code, out]) => [
        code,
        out.includes("留了一份"),
      ]);
      return [said, (await t.names()).length];
    },
    [
      [
        [0, true],
        [0, false],
      ],
      3,
    ],
  ],
  [
    "列出存档，写着动了什么",
    async t =>
      (await t.get("/api/archives")).timeline.map((k: Block) => [
        t.plain(k.id),
        k.first,
        k.pages,
        k.other,
      ]),
    [
      ["<id>", false, ["summary", "stores"], ["图"]],
      ["<id>", true, expect.arrayContaining(["summary", "stores"]), expect.arrayContaining(["图"])],
    ],
  ],
  [
    "看那时的整份和那时的一页",
    async t => {
      const whole = await fetch(`${t.deck.base}/api/archive/view?id=${t.first}`),
        text = await whole.text(),
        page = await t.get(`/api/archive/page?id=${t.first}&name=summary`);
      return [whole.status, text.includes(THEN), page.status, page.secs?.join("").includes(THEN)];
    },
    [OK, true, OK, true],
  ],
  [
    "和现在对比",
    async t => {
      const { status, error, pages, other, files } = await t.get(
        `/api/archive/compare?id=${t.first}`,
      );
      return { status, error, pages, other, files };
    },
    {
      status: OK,
      error: undefined,
      pages: ["summary", "stores"],
      other: ["图"],
      files: { summary: [PIC] },
    },
  ],
  [
    "整份退回，撤掉，重做",
    async t => [
      await t.post("/api/archive/restore", { id: t.first }),
      t.now(),
      await t.post("/api/undo"),
      t.now(),
      await t.post("/api/redo"),
      t.now(),
    ],
    [[OK], BACK, [OK], BEFORE, [OK], BACK],
  ],
  [
    "退回一页，它用的图跟着回去，撤掉又回来",
    async t => [
      await t.post("/api/archive/restore", { id: t.first, page: "summary" }),
      t.now(),
      await t.post("/api/undo"),
      t.now(),
    ],
    [[OK], [THEN, false, "旧图"], [OK], BEFORE],
  ],
  [
    "退回以后图被原样又存了一遍，照样撤得掉",
    async t => {
      const back = await t.post("/api/archive/restore", { id: t.first, page: "summary" });
      await t.get("/api/mtime");
      utimesSync(join(t.dir, PIC), new Date(), new Date(Date.now() - 60_000));
      return [back, await t.post("/api/undo"), t.now()];
    },
    [[OK], [OK], BEFORE],
  ],
  [
    "用命令起名，列名字",
    async t => [t.run("name", "第一版"), t.run("name", "--list"), await t.names()],
    [
      [0, "记下了：「第一版」，是 <时间> 的存档，id 是 <id>"],
      [0, "<时间> 「第一版」 <id>"],
      ["第一版", null],
    ],
  ],
  [
    "在网页上给以前的一份起名、改名、拿掉",
    async t => {
      const out: unknown[] = [];
      for (const name of ["第一版", "初稿", ""])
        out.push(await t.post("/api/archive/name", { id: t.first, name }), await t.names());
      return out;
    },
    [[OK], [null, "第一版"], [OK], [null, "初稿"], [OK], [null, null]],
  ],
  [
    "一个名字只给一份：已经给了就说是哪一份",
    async t => {
      const named = t.run("name", "第一版")[0];
      picture(t.dir, "zh");
      return [named, t.run("name", "第一版"), await t.names()];
    },
    [
      0,
      [1, "已经有一份叫「第一版」的存档了，是 <时间> 那份。换个名字，或者先把那份的名字拿掉"],
      [null, "第一版", null],
    ],
  ],
  [
    "起了名又接着改，按名字导出 PPT",
    async t => {
      const named = t.run("name", "第一版")[0];
      retitle(t.deck, "又改了");
      return [
        named,
        t.run("pptx", "--at", "第一版", "--lang", "zh", "-o", "out.pptx")[1].split("\n")[0],
        t.title("out.pptx"),
      ];
    },
    [0, "导出的是存档「第一版」（<时间>），不是现在的样子", NOW],
  ],
  [
    "按 id 导出 PPT",
    async t => [
      t.run("pptx", "--at", t.first, "--lang", "zh", "-o", "out.pptx")[1].split("\n")[0],
      t.title("out.pptx"),
    ],
    ["导出的是 <时间> 的存档，不是现在的样子", THEN],
  ],
  [
    "导出对外的网页，和导出前网页上问它有哪些版本",
    async t => {
      await t.post("/api/archive/name", { id: t.first, name: "第一版" });
      const cuts = await t.get(`/api/archive/cuts?id=${t.first}`),
        [code] = t.run("build", "--final", "--at", "第一版"),
        file = git(t.dir, "ls-files", "-o", "-z")
          .split("\0")
          .find(f => f.endsWith("-第一版.html"));
      return [
        cuts.status,
        cuts.at?.name,
        cuts.langs,
        code,
        file && readFileSync(join(t.dir, file), "utf8").includes(THEN),
      ];
    },
    [OK, "第一版", ["zh", "en"], 0, true],
  ],
  [
    "AI 干活时退回存档，AI 那次照样单独撤",
    async t => {
      const waiting = Bun.spawn([process.execPath, CLI, "wait", "--by", "Codex", t.dir], {
        cwd: t.dir,
        stdin: "ignore",
        stdout: "ignore",
        stderr: "ignore",
      });
      const review = async () => (await t.get("/api/review")).ai,
        msgs = [{ by: "", ts: "2026-01-01T09:00:00.000Z", text: "标题改短" }],
        mark = { id: "m1", kind: "page", lang: "zh", quote: "", msgs };
      try {
        await until("AI 在等", async () => (await review()).waiting.length > 0);
        await t.deck.call("PUT", "/api/review", {
          state: { v: 2, deck: "", all: [], choices: {}, pages: { summary: { marks: [mark] } } },
          md: "# 批注\n",
          rev: (await t.get("/api/review")).rev,
        });
        const { ask } = (await t.deck.post("/api/ask", { id: "m1", msgs })).body;
        await waiting.exited;
        const back = await t.post("/api/archive/restore", { id: t.first });
        retitle(t.deck, "明年开店");
        const [replied] = t.run("reply", ask.id, "好了"),
          told = (await review()).asks.find((a: Block) => a.id === ask.id);
        return [
          back,
          replied,
          told.did.map((d: Block) => [d.what, d.page, d.block]),
          t.now(),
          await t.post("/api/undo", { ask: ask.id }),
          t.now(),
        ];
      } finally {
        waiting.kill("SIGKILL");
      }
    },
    [[OK], 0, [["改字", "summary", "title"]], ["明年开店", true, "旧图"], [OK], BACK],
  ],
  [
    "不是这份稿子的存档，网页上一律不认",
    async t => {
      const stray = git(t.dir, "commit-tree", `${t.first}^{tree}`, "-m", "不在存档里"),
        out: unknown[] = [];
      for (const id of [
        stray,
        "0".repeat(t.length),
        "0".repeat(t.other),
        t.first.slice(0, 12),
        t.first.toUpperCase(),
        `${t.first}^`,
        "HEAD",
        "refs/deck-archive/main",
        "--all",
        `--output=${"a".repeat(t.length - 9)}`,
        "",
      ])
        out.push(
          await t.post("/api/archive/restore", { id }),
          (await t.get(`/api/archive/compare?id=${encodeURIComponent(id)}`)).error,
        );
      return [out, t.now()];
    },
    [Array.from({ length: 11 }, () => [[NO, NONE], NONE]).flat(), BEFORE],
  ],
  [
    "不是这份稿子的存档，命令也不认",
    async t => [
      t.run("pptx", "--at", "0".repeat(t.length)),
      t.run("pptx", "--at", "HEAD"),
      t.run("pptx", "--at=--all"),
      t.run("pptx", "--at", t.first.slice(0, 7))[1].replace(t.first.slice(0, 7), "<前 7 位>"),
    ],
    [
      [1, NONE],
      [1, expect.stringMatching(/^没有叫「HEAD」的存档，/)],
      [1, expect.stringMatching(/^没有叫「--all」的存档，/)],
      expect.stringMatching(/^没有叫「<前 7 位>」的存档，/),
    ],
  ],
];

describe.each(FORMATS)("稿子的 git 仓库用 $format", format => {
  test.each(ROWS)("%s", (_, run, outcome) =>
    trial(format, async t => expect(await run(t)).toEqual(outcome)),
  );

  test("还没有存档起过名：说 id 要写全几位，说的是这份稿子的位数", () =>
    trial(format, async t =>
      expect(t.run("pptx", "--at", "第一版")).toEqual([
        1,
        `没有叫「第一版」的存档，这份稿子的存档都还没起名。也可以写存档的 id，要写全 ${format.length} 位`,
      ]),
    ));
});

test("稿子目录还不是 git 仓库：按地址要哪一份存档，都说为什么留不了，不把 git 的原话甩出来", () =>
  Service.use(async deck => {
    const why = "稿子目录还不是 git 仓库，留不了存档。在稿子目录里跑一次 git init 就有了",
      out: unknown[] = [];
    for (const id of ["abc", "0".repeat(40), "0".repeat(64)]) {
      const view = await fetch(`${deck.base}/api/archive/view?id=${id}`),
        page = await deck.call("GET", `/api/archive/page?id=${id}&page=summary`),
        restore = await deck.post("/api/archive/restore", { id }),
        asked = cli(deck.dir, "pptx", "--lang", "zh", "--at", id);
      out.push([
        [view.status, await view.text()],
        [page.status, page.body.error],
        [restore.status, restore.body.error],
        [asked.code, asked.err.trim()],
      ]);
    }
    expect(out).toEqual(
      Array.from({ length: 3 }, () => [
        [NO, why],
        [NO, why],
        [NO, why],
        [1, why],
      ]),
    );
  }));
