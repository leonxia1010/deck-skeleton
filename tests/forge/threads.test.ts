import { describe, expect, test } from "bun:test";
import { carried, joined, reviewMd, type ReviewState } from "../../src/forge/threads.ts";

type Line = [time: number, by: string, text: string];
type Thread = {
  id: string;
  page: string;
  msgs: Line[];
  resolved?: boolean | undefined;
  to?: string | undefined;
};
type Case = [name: string, got: unknown, want: unknown];

const at = (time: number) => `2026-12-28T00:00:${String(time).padStart(2, "0")}.000Z`;
const threadOf = ({ id, page, msgs, resolved = false, to = "people" }: Thread) => ({
  id,
  kind: page ? "page" : "deck",
  lang: "zh",
  quote: "",
  msgs: msgs.map(([time, by, text]) => ({ by, ts: at(time), text })),
  resolved,
  to,
});
const stateOf = (threads: readonly Thread[]): ReviewState => ({
  v: 2,
  deck: "",
  pages: Object.fromEntries(
    [...new Set(threads.map(({ page }) => page).filter(Boolean))].map(page => [
      page,
      { marks: threads.filter(thread => thread.page === page).map(threadOf) },
    ]),
  ),
  all: threads.filter(({ page }) => !page).map(threadOf),
  choices: {},
});
const read = (state: ReviewState): Thread[] => {
  const { pages, all } = state as unknown as {
    pages: Record<string, { marks: ReturnType<typeof threadOf>[] }>;
    all: ReturnType<typeof threadOf>[];
  };
  return [
    ["", all] as const,
    ...Object.entries(pages).map(([page, { marks }]) => [page, marks] as const),
  ].flatMap(([page, marks]) =>
    marks.map(({ id, msgs, resolved, to }) => ({
      id,
      page,
      msgs: msgs.map(({ by, ts, text }): Line => [new Date(ts).getUTCSeconds(), by, text]),
      resolved,
      to,
    })),
  );
};

const T = (id: string, page: string, ...msgs: Line[]): Thread => ({ id, page, msgs });
const solved = (thread: Thread): Thread => ({ ...thread, resolved: true });
const forAi = (thread: Thread): Thread => ({ ...thread, to: "ai" });
const same = (page: string): string | null => page;

function join(
  mine: readonly Thread[],
  theirs: readonly Thread[] | ReviewState,
  known: readonly (readonly Thread[] | ReviewState)[],
  by = "王",
  nameOf = same,
  only?: readonly string[],
) {
  const state = (one: readonly Thread[] | ReviewState) =>
      Array.isArray(one) ? stateOf(one as readonly Thread[]) : (one as ReviewState),
    { state: next, ...told } = joined(stateOf(mine), {
      theirs: state(theirs),
      known: known.map(state),
      by,
      nameOf,
      only,
    });
  const now = read(next),
    of = (id: string) => now.find(thread => thread.id === id);
  return { now, ids: now.map(({ id }) => id).sort(), of, ...told };
}

function table(title: string, cases: readonly Case[]): void {
  test(title, () => {
    expect(cases.map(([name, got]) => [name, got])).toEqual(
      cases.map(([name, , want]) => [name, want]),
    );
  });
}

const a = T("a", "p1", [1, "李", "标题大一点"]),
  b = T("b", "p2", [2, "李", "数对吗"]),
  c = T("c", "p3", [3, "李", "换张图"]),
  b2 = T("b", "p2", [2, "李", "数对吗"], [5, "王", "对的"]),
  d = T("d", "p2", [6, "王", "这里加一页？"]),
  base = [a, b, c],
  his = [a, b2, c, d];

describe("同事的批注并进我的", () => {
  const first = join(base, his, [base]),
    again = join(first.now, his, [base]);
  table("同事发回，头一次并进来", [
    ["我有 3 串，他答了一串、新写一串：变成 4 串", first.ids, ["a", "b", "c", "d"]],
    ["同上：算 2 条新的，在第 p2 页", [first.added, first.pages], [2, ["p2"]]],
    [
      "他的回话接在我那一串后面",
      first.of("b")?.msgs,
      [
        [2, "李", "数对吗"],
        [5, "王", "对的"],
      ],
    ],
    ["进来的新串放在留言里，不交给 AI", first.of("d")?.to, "people"],
    [
      "同一份再并一次：一条也不多",
      [again.ids, again.added, again.now],
      [["a", "b", "c", "d"], 0, first.now],
    ],
  ]);

  const a2 = T("a", "p1", [1, "李", "标题大一点"], [7, "王", "改好了"]),
    closed = [a, solved(b), c];
  table("我这边后来删了、解决了", [
    ["我删了 a，他没碰 a：a 不回来", join([b, c], his, [base]).of("a"), undefined],
    [
      "我删了 a，他在 a 里回了话：a 整串回来，带着他的回话",
      join([b, c], [a2, b, c], [base]).of("a")?.msgs,
      [
        [1, "李", "标题大一点"],
        [7, "王", "改好了"],
      ],
    ],
    [
      "我把 b 解决了，他在 b 里回了话：b 重新打开",
      join(closed, his, [base]).of("b")?.resolved,
      false,
    ],
    ["我把 b 解决了，他没碰：还是解决了", join(closed, base, [base]).of("b")?.resolved, true],
  ]);

  table("他那边解决了、删了", [
    ["他把 c 标成解决：我这边不变", join(base, [a, b, solved(c)], [base]).of("c")?.resolved, false],
    ["他删了 c：我这边还在", join(base, [a, b], [base]).ids, ["a", "b", "c"]],
  ]);

  const packed = carried(stateOf(base), { a: [{ by: "Codex", ts: at(4), text: "改大了" }] }),
    back = join(base, packed, [packed]),
    hisAi = join(
      base,
      carried(stateOf(base), { c: [{ by: "Codex", ts: at(8), text: "换好了" }] }),
      [base],
    );
  table("AI 的回话", [
    [
      "打包时 AI 的回话变成一句留言，署名 AI",
      read(packed).find(({ id }) => id === "a")?.msgs,
      [
        [1, "李", "标题大一点"],
        [4, "AI", "改大了"],
      ],
    ],
    [
      "我自己的 AI 回过的话跟着稿子出去又回来：不算新的，一条不加",
      [back.added, back.of("a")?.msgs],
      [0, [[1, "李", "标题大一点"]]],
    ],
    [
      "他的 AI 回的话：进来是一句署名 AI 的留言",
      hisAi.of("c")?.msgs,
      [
        [3, "李", "换张图"],
        [8, "AI", "换好了"],
      ],
    ],
    ["同上：这一串还是留言，不交给 AI", hisAi.of("c")?.to, "people"],
  ]);

  const handed = [a, forAi(b), c];
  table("我交给 AI 的批注", [
    [
      "我交给 AI 的一串，他在里面回了话：这一串挪到留言",
      join(handed, his, [base]).of("b")?.to,
      "people",
    ],
    ["我交给 AI 的一串，他没碰：还是交给 AI 的", join(handed, base, [base]).of("b")?.to, "ai"],
  ]);

  const x = T("x1", "appendix", [9, "王", "这页要不要"]),
    waits = (page: string) => (page === "appendix" ? null : page),
    lands = (page: string) => (page === "appendix" ? "appendix-2" : page),
    before = join(base, [...his, x], [base], "王", waits),
    mineNow = before.now.filter(({ id }) => id !== "d"),
    after = join(mineNow, [...his, x], [base], "王", lands, ["appendix"]);
  table("他加的页上的批注", [
    ["那一页我还没收：这一串先不进来", [before.of("x1"), before.added], [undefined, 2]],
    [
      "收了那一页（落地叫 appendix-2）：这一串进来，挂在 appendix-2 上",
      [after.of("x1")?.page, after.added, after.pages],
      ["appendix-2", 1, ["appendix-2"]],
    ],
    ["同上：我在这之间删掉的 d 不跟着回来", after.of("d"), undefined],
  ]);

  const p1Taken = join(base, his, [base]).now,
    b3 = T("b", "p2", [2, "李", "数对吗"], [5, "王", "对的"], [10, "王", "又核了一遍"]),
    second = join(
      p1Taken.filter(({ id }) => id !== "d"),
      [a, b3, c, d],
      [base, his],
    ),
    zhao = [a, T("b", "p2", [2, "李", "数对吗"], [6, "赵", "我也看了"]), c];
  table("第二次发回、两位同事", [
    ["第一次进来的 d 我删了，第二次发回里还有 d：不回来", second.of("d"), undefined],
    [
      "第二次发回里 b 多了一句：只加这一句",
      [second.added, second.of("b")?.msgs.at(-1)],
      [1, [10, "王", "又核了一遍"]],
    ],
    [
      "两位同事都在 b 里回了话：两句都在，按时间排",
      join(p1Taken, zhao, [base], "赵").of("b")?.msgs,
      [
        [2, "李", "数对吗"],
        [5, "王", "对的"],
        [6, "赵", "我也看了"],
      ],
    ],
  ]);

  const m3 = T("m3", "p1", [11, "李", "我后写的"]),
    m3His = T("m3", "p1", [12, "王", "他后写的"]),
    m3Reply = T("m3", "p1", [12, "王", "他后写的"], [14, "王", "再补一句"]),
    clash = join([...base, m3], [...base, m3His], [base]),
    clashAgain = join(clash.now, [...base, m3Reply], [base, [...base, m3His]]),
    n1 = T("n1", "p1", [13, "", "没写名字"]),
    n1Reply = T("n1", "p1", [13, "", "没写名字"], [15, "", "又一句"]),
    unsigned = join(base, [...base, n1], [base], "王总"),
    unsignedAgain = join(unsigned.now, [...base, n1Reply], [base, [...base, n1]], "王总"),
    own = T("o1", "p1", [1, "", "我没署名"]),
    ownBack = T("o1", "p1", [1, "", "我没署名"], [9, "王", "看到了"]);
  table("编号撞了、没署名", [
    [
      "两边各新写了一串，编号一样、内容不一样：两串都在",
      clash.now.filter(({ id }) => id.startsWith("m3")).map(({ msgs }) => msgs),
      [[[11, "李", "我后写的"]], [[12, "王", "他后写的"]]],
    ],
    [
      "同上，他第二次发回时在他那一串里又补了一句：接在他那一串后面，不多出第三串",
      clashAgain.now.filter(({ id }) => id.startsWith("m3")).map(({ msgs }) => msgs),
      [
        [[11, "李", "我后写的"]],
        [
          [12, "王", "他后写的"],
          [14, "王", "再补一句"],
        ],
      ],
    ],
    ["没署名的一句：记成发回的人", unsigned.of("n1")?.msgs, [[13, "王总", "没写名字"]]],
    [
      "同上，他第二次发回时又补了一句：接在那一串后面，不多出一串",
      [
        unsignedAgain.now.filter(({ msgs }) => msgs[0]![2] === "没写名字").length,
        unsignedAgain.of("n1")?.msgs,
      ],
      [
        1,
        [
          [13, "王总", "没写名字"],
          [15, "王总", "又一句"],
        ],
      ],
    ],
    [
      "我没署名的一串我删了，他回了话带着它回来：我那一句不记成他说的",
      join(base, [...base, ownBack], [[...base, own]]).of("o1")?.msgs,
      [
        [1, "", "我没署名"],
        [9, "王", "看到了"],
      ],
    ],
  ]);

  const early = T("b", "p2", [20, "李", "数对吗"], [5, "王", "对的"]),
    late = T("b", "p2", [20, "李", "数对吗"], [5, "王", "对的"], [6, "王", "又一句"]),
    mineLate = [T("b", "p2", [20, "李", "数对吗"])],
    skewed = join(mineLate, [early], [mineLate]),
    skewedAgain = join(skewed.now, [late], [mineLate, [early]]);
  table("他电脑上的钟慢了", [
    [
      "他的回话比我开头那一句还早：开头那一句还是开头",
      skewed.of("b")?.msgs,
      [
        [20, "李", "数对吗"],
        [5, "王", "对的"],
      ],
    ],
    [
      "同上，再发回一次：还是那一串，不多出一串",
      skewedAgain.now.map(({ msgs }) => msgs),
      [
        [
          [20, "李", "数对吗"],
          [5, "王", "对的"],
          [6, "王", "又一句"],
        ],
      ],
    ],
  ]);

  const wide = T("w1", "", [9, "王", "整体再紧凑些"]),
    whole = join(base, [...base, wide], [base]);
  table("对整份稿子说的", [
    ["并进来，不算在哪一页", [whole.of("w1")?.page, whole.added, whole.pages], ["", 1, []]],
    [
      "收他加的一页时不再并一次",
      join(base, [...base, wide], [base], "王", same, ["appendix"]).added,
      0,
    ],
  ]);

  const review = join(
    base,
    [T("r1", "p2", [14, "王总", "这个数太保守"]), T("r2", "p3", [15, "王总", "图换掉"])],
    [[]],
    "王总",
  );
  table("只有浏览器的人发回的批注", [
    ["导出的网页里没带批注，他写了 2 串：都进来", [review.added, review.pages], [2, ["p2", "p3"]]],
  ]);
});

test("六万串批注并进六万串里，其中一百串是接着旧的往下说：半分钟内并完，一串不少", () => {
  const many = (tag: string) =>
      Array.from({ length: 60_000 }, (_, k) =>
        T(`${tag}${k}`, k % 2 ? "p2" : "", [k % 60, "李", `第 ${k} 串`]),
      ),
    mine = stateOf(many("a")),
    more = many("a")
      .slice(0, 100)
      .map(thread => ({ ...thread, msgs: [...thread.msgs, [59, "王", "再补一句"] as Line] })),
    { state, added, dropped } = joined(mine, {
      theirs: stateOf([...many("b"), ...more]),
      known: [mine],
      by: "王",
      nameOf: same,
    });
  expect([added, dropped, read(state).length]).toEqual([60_100, 0, 120_000]);
  expect(read(state).filter(({ msgs }) => msgs.length === 2).length).toBe(100);
});

test("同一串批注在发来的文件里重复两万遍，每遍多一句：半分钟内并完，并成一串两万零一句", () => {
  const said = (k: number): Line => [k % 60, "王", `第 ${k} 句`],
    repeated = Array.from({ length: 20_000 }, (_, k) => T("m1", "p2", said(0), said(k + 1))),
    { now, added } = join([], repeated, [[]]);
  expect([added, now.length, now[0]!.msgs.length]).toEqual([20_000, 1, 20_001]);
});

describe("写坏了的、带着怪东西的批注", () => {
  const good = threadOf(d),
    brought = (...marks: unknown[]) => {
      const { state, dropped, added } = joined(stateOf(base), {
        theirs: { v: 2, pages: { p2: { marks } } } as ReviewState,
        known: [stateOf(base)],
        by: "王",
        nameOf: same,
      });
      return { dropped, added, state };
    };

  test("不成样子的不收，数得出几串；好的照收", () => {
    const bad = [
      "一句话",
      { ...good, msgs: [] },
      { ...good, msgs: [{ by: "王", text: "没有时间" }] },
      { ...good, id: "constructor" },
      { ...good, id: '"]' },
      { ...good, kind: "别的" },
      { ...good, kind: "area" },
      { ...good, blocks: 5 },
      { ...good, at: { e: 5, text: "x" } },
    ];
    for (const thread of bad)
      expect([thread, brought(thread).dropped, brought(thread).added]).toEqual([thread, 1, 0]);
    const { dropped, added } = brought(...bad, good);
    expect([dropped, added]).toEqual([bad.length, 1]);
  });

  test("名字和引的字里的换行、终端控制符写成看得见的样子；说的话里换行留着", () => {
    const { state } = brought({
      ...good,
      quote: "数\n## 第 9 页",
      msgs: [{ by: "王\n- 编号", ts: at(6), text: "第一行\n第二行\u001b[31m" }],
    });
    const { pages } = state as unknown as { pages: { p2: { marks: Record<string, unknown>[] } } };
    expect(pages.p2.marks.at(-1)).toMatchObject({
      quote: "数\\x0a## 第 9 页",
      msgs: [{ by: "王\\x0a- 编号", ts: at(6), text: "第一行\n第二行\\x1b[31m" }],
    });
  });
});

describe("review.md 的字", () => {
  const given = {
    title: "开店计划",
    langs: ["zh"],
    pages: ["p1", "p2"],
    compare: null,
    done: [],
    replies: {},
    lost: () => false,
  };
  test("只写交给 AI 的、还等着回的；进来的留言不在里面，交给 AI 以后才在", () => {
    const { now } = join([forAi(a), forAi(b), c], his, [base]),
      md = reviewMd(stateOf(now), given);
    expect(md).toStartWith("# 批注：开店计划\n\n## 第 1 页 p1\n\n- 编号 a｜位置：整页\n");
    expect(md).not.toContain("数对吗");
    expect(md).not.toContain("这里加一页？");
    const handed = reviewMd(
      stateOf(now.map(thread => (thread.id === "d" ? forAi(thread) : thread))),
      given,
    );
    expect(handed).toContain("## 第 2 页 p2\n\n- 编号 d｜位置：整页\n  - 王（");
    expect(handed).toContain("）：这里加一页？\n");
  });
});
