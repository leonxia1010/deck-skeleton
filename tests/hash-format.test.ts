import { describe, expect, test } from "bun:test";
import { type Deck, newDeck, type Server } from "./harness.ts";

const THEN = "不用图片或符号字符冒充项目符号",
  NOW = "改过的一条",
  OK = 200,
  NO = 409,
  NONE = "没有这一份存档";
const FORMATS = [
  { format: "sha1", length: 40, other: 64 },
  { format: "sha256", length: 64, other: 40 },
] as const;

type Trial = {
  deck: Deck;
  server: Server;
  length: number;
  other: number;
  first: string;
  now: () => [line: string, table: boolean];
  post: (path: string, body: object) => Promise<[number, string?]>;
};

async function trial(
  { format, length, other }: (typeof FORMATS)[number],
  run: (t: Trial) => Promise<void>,
): Promise<void> {
  await using deck = newDeck();
  deck.remove(".git");
  deck.git("init", "-q", `--object-format=${format}`);
  deck.runOk("build");
  const server = await deck.serve();
  deck.swap("text", THEN, NOW);
  deck.remove("pages/03-table.html");
  deck.runOk("build");
  const ids = deck.git("log", "--format=%H", "refs/deck-archive/main").trim().split("\n");
  expect(ids.map(id => id.length)).toEqual([length, length]);
  await run({
    deck,
    server,
    length,
    other,
    first: ids[1]!,
    now: () => [deck.page("text").includes(THEN) ? THEN : NOW, deck.has("pages/03-table.html")],
    post: async (path, body) => {
      const done = await server.post(path, body);
      return done.body.error ? [done.status, done.body.error] : [done.status];
    },
  });
}

const BEFORE = [NOW, false],
  BACK = [THEN, true];

const ROWS: [what: string, run: (t: Trial) => Promise<unknown>, outcome: unknown][] = [
  [
    "拼一次，改过就留一份，没改过不留",
    async ({ deck }) => {
      deck.swap("text", NOW, "又改了");
      return [deck.runOk("build"), deck.runOk("build")].map(out => out.includes("留了一份"));
    },
    [true, false],
  ],
  [
    "列出存档，写着动了什么",
    async ({ server, length }) =>
      (await server.get("/api/archives")).body.timeline.map((k: any) => [
        k.id.length === length,
        k.first,
        k.pages,
        k.other,
      ]),
    [
      [true, false, ["text", "table"], []],
      [true, true, expect.arrayContaining(["text", "table"]), expect.arrayContaining(["母版"])],
    ],
  ],
  [
    "看那时的整份",
    async ({ server, first }) => {
      const { status, body } = await server.get(`/api/archive/view?id=${first}`);
      return [status, body.includes(THEN), body.includes('data-page="table"')];
    },
    [OK, true, true],
  ],
  [
    "和现在对比，拼出来的网页带着那时的样子，再结束对比",
    async ({ deck, server, first, post }) => {
      const held = async () => (await server.get("/api/archives")).body.comparing,
        shown = () => deck.read("index.html").includes('"compareArchive":');
      const started = await post("/api/archive/compare", { id: first }),
        during = await held();
      return [
        started,
        during?.id === first,
        during?.differs,
        shown(),
        await post("/api/archive/compare", { id: null }),
        await held(),
        shown(),
      ];
    },
    [
      [OK],
      true,
      { pages: ["text", "table"], other: [], reordered: false },
      true,
      [OK],
      null,
      false,
    ],
  ],
  [
    "整份退回，再退回到退之前留的那一份",
    async ({ server, first, now, post }) => {
      const out: unknown[] = [await post("/api/archive/restore", { id: first }), now()],
        { timeline } = (await server.get("/api/archives")).body,
        before = timeline.find((k: any) => k.kept_at !== "after-restore")!.id;
      return [...out, await post("/api/archive/restore", { id: before }), now()];
    },
    [[OK], BACK, [OK], BEFORE],
  ],
  [
    "只退一页",
    async ({ first, now, post }) => [
      await post("/api/archive/restore", { id: first, page: "text" }),
      now(),
    ],
    [[OK], [THEN, false]],
  ],
  [
    "问得到那时有、现在删掉的页，拿得回来",
    async ({ server, first, now, post }) => [
      (await server.get(`/api/archive/pages?id=${first}`)).body,
      await post("/api/archive/restore", { id: first, page: "table", deleted: true }),
      now(),
    ],
    [{ pages: ["table"] }, [OK], [NOW, true]],
  ],
  [
    "不是这份稿子的存档，一律不认",
    async ({ deck, server, first, length, other, now, post }) => {
      const stray = deck.git("commit-tree", `${first}^{tree}`, "-m", "不在存档里").trim(),
        out: unknown[] = [];
      for (const id of [
        stray,
        "0".repeat(length),
        "0".repeat(other),
        first.slice(0, 12),
        first.toUpperCase(),
        `${first}^`,
        "HEAD",
        "refs/deck-archive/main",
        "--all",
        `--output=${"a".repeat(length - 9)}`,
      ])
        out.push([
          await post("/api/archive/restore", { id }),
          await post("/api/archive/compare", { id }),
          (await server.get(`/api/archive/view?id=${encodeURIComponent(id)}`)).body,
          (await server.get(`/api/archive/pages?id=${encodeURIComponent(id)}`)).body.error,
        ]);
      return [out, now()];
    },
    [Array.from({ length: 10 }, () => [[NO, NONE], [NO, NONE], NONE, NONE]), BEFORE],
  ],
];

describe.each(FORMATS)("稿子的 git 仓库用 $format", format => {
  test.each(ROWS)("%s", (_, run, outcome) =>
    trial(format, async t => expect(await run(t)).toEqual(outcome)),
  );
});

test("稿子目录还不是 git 仓库：按地址要哪一份存档，都说为什么留不了，不把 git 的原话甩出来", async () => {
  await using deck = newDeck();
  deck.remove(".git");
  const server = await deck.serve(),
    why = "稿子目录还不是 git 仓库，留不了存档。在稿子目录里跑一次 git init 就有了",
    out: unknown[] = [];
  for (const id of ["abc", "0".repeat(40), "0".repeat(64)]) {
    const said = async (path: string, body: object) => {
      const done = await server.post(path, body);
      return [done.status, done.body.error];
    };
    out.push([
      (await server.get(`/api/archive/view?id=${id}`)).body,
      (await server.get(`/api/archive/pages?id=${id}`)).body.error,
      await said("/api/archive/restore", { id }),
      await said("/api/archive/compare", { id }),
    ]);
  }
  expect(out).toEqual(Array.from({ length: 3 }, () => [why, why, [NO, why], [NO, why]]));
});
