import { afterAll, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { builtConfig, cleanUp, spawn, tempDir, until } from "../harness.ts";
import {
  answered,
  type Ask,
  copied,
  COVER,
  Desk,
  handedOut,
  NEXT,
  pic,
  RECEIVED,
  SALES,
  served,
  STORES,
  SUMMARY,
  type Team,
  team,
} from "./desks.ts";
import {
  altered,
  CLI,
  deckIn,
  GIVEN,
  PARCEL,
  picture,
  put,
  refs,
  relist,
  run,
  TITLE,
  unchecked,
} from "./parcels.ts";
import { spokenIn } from "../../src/forge/threads.ts";
import type { Block } from "./service.ts";

type Spoken = Parameters<typeof spokenIn>[0];

afterAll(cleanUp);

const COMMENTS = "review/comments.json",
  REVIEW = "review/review.md",
  APPENDIX = "pages/06-appendix.forge",
  WHEN = "\\d\\d-\\d\\d \\d\\d:\\d\\d";

const at = (minute: number) => new Date(Date.UTC(2026, 11, 20, 1, minute)).toISOString();
const said = (by: string, minute: number, text: string) => ({ by, ts: at(minute), text });
const thread = (id: string, ...msgs: Block[]): Block => ({
  id,
  kind: "page",
  lang: "zh",
  quote: "",
  msgs,
  to: "people",
});
const onPages = (pages: Record<string, Block[]>, all: Block[] = []): Block => ({
  v: 2,
  deck: "",
  pages: Object.fromEntries(Object.entries(pages).map(([page, marks]) => [page, { marks }])),
  all,
  choices: {},
});

const stateOf = (desk: Desk): Block =>
  existsSync(join(desk.dir, COMMENTS)) ? desk.json(COMMENTS) : onPages({});
const marksOf = (desk: Desk, page: string): Block[] => stateOf(desk).pages[page]?.marks ?? [];
const words = (one: Block): string[] => one.msgs.map(({ text }: Block) => text);
const threads = (desk: Desk): Record<string, string[]> =>
  Object.fromEntries(
    [
      ["", stateOf(desk).all] as const,
      ...Object.entries(stateOf(desk).pages as Record<string, Block>).map(
        ([page, { marks }]) => [page, marks] as const,
      ),
    ].flatMap(([page, marks]) =>
      marks.map((one: Block) => [`${page}/${one.id}`, words(one)] as const),
    ),
  );

function writes(desk: Desk, change: (state: Block) => void): void {
  const state = stateOf(desk);
  change(state);
  put(desk.dir, COMMENTS, `${JSON.stringify(state, null, 2)}\n`);
}
const adds = (desk: Desk, page: string, ...more: Block[]) =>
  writes(desk, state => void (state.pages[page] ??= { marks: [] }).marks.push(...more));
const replies = (desk: Desk, page: string, id: string, ...more: Block[]) =>
  writes(
    desk,
    state => void state.pages[page].marks.find((one: Block) => one.id === id).msgs.push(...more),
  );
const removes = (desk: Desk, page: string, id: string) =>
  writes(desk, state => {
    state.pages[page].marks = state.pages[page].marks.filter((one: Block) => one.id !== id);
  });
const first = (desk: Desk, parcel: string) => desk.does("take", parcel).out.split("\n")[0]!;
const bare = new RegExp(`^小王发回的，${WHEN}$`);
const with2 = (rest: string) => new RegExp(`^小王发回的，${WHEN}。${rest}$`);

const THREE = {
  summary: [thread("m1", said("小李", 1, "标题短一点")), thread("m2", said("小李", 2, "数对吗"))],
  sales: [thread("m3", said("小李", 3, "换张图"))],
};
let asked: Team | undefined;
function talking(): Team {
  asked ??= handedOut(dir => put(dir, COMMENTS, JSON.stringify(onPages(THREE))));
  const { li, wang, chen } = asked;
  return {
    li: new Desk(copied(li.dir), li.name),
    wang: new Desk(copied(wang.dir), wang.name),
    chen: new Desk(copied(chen.dir), chen.name),
  };
}

describe("同事的批注跟着发回来的稿子进来", () => {
  test("我有 3 串，他答了一串、在第 5 页新写一串：变成 4 串；再收一次一条不多", () => {
    const { li, wang } = talking();
    replies(wang, "summary", "m2", said("小王", 5, "对的"));
    adds(wang, "next", thread("m9", said("小王", 6, "这里加一页？")));
    const parcel = wang.back(li);
    expect(first(li, parcel)).toMatch(with2("带来 2 条批注，在第 2、5 页"));
    const four = {
      "summary/m1": ["标题短一点"],
      "summary/m2": ["数对吗", "对的"],
      "sales/m3": ["换张图"],
      "next/m9": ["这里加一页？"],
    };
    expect(threads(li)).toEqual(four);
    const after = li.kept();
    expect(first(li, parcel)).toMatch(bare);
    expect(li.kept()).toEqual(after);
  });

  test("没带新批注的：第一行到时间为止，批注文件一个字都没动", () => {
    const { li, wang } = talking();
    wang.writes(SUMMARY, "小王的");
    const parcel = wang.back(li),
      before = li.text(COMMENTS);
    expect(first(li, parcel)).toMatch(bare);
    expect(li.text(COMMENTS)).toBe(before);
    expect(existsSync(join(li.dir, REVIEW))).toBe(false);
  });

  test("我删掉的一串：他没碰就不回来，第一次进来我删了的第二次也不回来；他回了话，整串回来", () => {
    const { li, wang } = talking();
    adds(wang, "next", thread("m9", said("小王", 6, "这里加一页？")));
    removes(li, "summary", "m1");
    li.does("take", wang.back(li));
    expect(Object.keys(threads(li))).toEqual(["summary/m2", "sales/m3", "next/m9"]);
    removes(li, "next", "m9");
    wang.writes(SUMMARY, "小王的");
    expect(first(li, wang.back(li))).toMatch(bare);
    expect(Object.keys(threads(li))).toEqual(["summary/m2", "sales/m3"]);
    replies(wang, "summary", "m1", said("小王", 8, "改好了"));
    expect(first(li, wang.back(li))).toMatch(with2("带来 1 条批注，在第 2 页"));
    expect(threads(li)["summary/m1"]).toEqual(["标题短一点", "改好了"]);
  });

  test("我解决了的一串，他又回了话：重新打开；他没碰的还是解决了", () => {
    const { li, wang } = talking();
    writes(li, state => {
      for (const { marks } of Object.values(state.pages as Record<string, Block>))
        for (const one of marks) one.resolved = true;
    });
    replies(wang, "summary", "m2", said("小王", 5, "对的"));
    li.does("take", wang.back(li));
    expect(marksOf(li, "summary").map(({ id, resolved }) => [id, resolved])).toEqual([
      ["m1", true],
      ["m2", false],
    ]);
  });

  test("我的 AI 回过的话跟着稿子出去又回来：不算新的，也不多出一句；他的 AI 回的进来署名 AI", () => {
    const { li, wang } = handedOut(dir => {
      put(dir, COMMENTS, JSON.stringify(onPages(THREE)));
      put(dir, "review/replies.json", JSON.stringify({ m1: [said("Codex", 4, "改短了")] }));
    });
    expect(marksOf(wang, "summary")[0]!.msgs.at(-1)).toEqual(said("AI", 4, "改短了"));
    put(wang.dir, "review/replies.json", JSON.stringify({ m3: [said("Codex", 7, "换好了")] }));
    const parcel = wang.back(li);
    expect(first(li, parcel)).toMatch(with2("带来 1 条批注，在第 4 页"));
    expect(threads(li)["summary/m1"]).toEqual(["标题短一点"]);
    expect(marksOf(li, "sales")[0]!.msgs.at(-1)).toEqual(said("AI", 7, "换好了"));
  });

  test("我删掉的一串里有我的 AI 回过的话，他回了话整串回来：AI 那一句在页面上只有一次", () => {
    const { li, wang } = handedOut(dir => {
      put(dir, COMMENTS, JSON.stringify(onPages(THREE)));
      put(dir, "review/replies.json", JSON.stringify({ m1: [said("Codex", 4, "改短了")] }));
    });
    removes(li, "summary", "m1");
    replies(wang, "summary", "m1", said("小王", 8, "还是长"));
    expect(first(li, wang.back(li))).toMatch(with2("带来 1 条批注，在第 2 页"));
    const back = marksOf(li, "summary").find(({ id }) => id === "m1")!;
    expect(
      spokenIn(back as Spoken, li.json("review/replies.json")).map(({ by, text }) => [by, text]),
    ).toEqual([
      ["小李", "标题短一点"],
      ["Codex", "改短了"],
      ["小王", "还是长"],
    ]);
  });

  test("两边各新写了一串，编号碰巧一样：两串都在；他在他那一串里再补一句，接在他那一串后面", () => {
    const { li, wang } = talking();
    adds(li, "summary", thread("m9", said("小李", 5, "我后写的")));
    adds(wang, "summary", thread("m9", said("小王", 6, "他后写的")));
    li.does("take", wang.back(li));
    const ids = marksOf(li, "summary").map(({ id }) => id);
    expect([ids.length, new Set(ids).size]).toEqual([4, 4]);
    replies(wang, "summary", "m9", said("小王", 7, "再补一句"));
    li.does("take", wang.back(li));
    expect(marksOf(li, "summary").slice(2).map(words)).toEqual([
      ["我后写的"],
      ["他后写的", "再补一句"],
    ]);
  });

  test("两位同事都答了同一串：两句都在，按时间排", () => {
    const { li, wang, chen } = talking();
    replies(wang, "summary", "m2", said("小王", 5, "对的"));
    replies(chen, "summary", "m2", said("小陈", 4, "我也看了"));
    li.does("take", wang.back(li));
    li.does("take", chen.back(li));
    expect(threads(li)["summary/m2"]).toEqual(["数对吗", "我也看了", "对的"]);
  });

  test("对整份稿子说的也进来；我删掉的那一页上的，记在那一页的名下", () => {
    const { li, wang } = talking();
    writes(wang, state =>
      state.all.push({ ...thread("m8", said("小王", 5, "整体再紧凑些")), kind: "deck" }),
    );
    const parcel = wang.back(li);
    expect(first(li, parcel)).toMatch(with2("带来 1 条批注"));
    expect(threads(li)["/m8"]).toEqual(["整体再紧凑些"]);
    li.drops(NEXT);
    adds(wang, "next", thread("m9", said("小王", 6, "这一页留着吧")));
    expect(first(li, wang.back(li))).toMatch(with2("带来 1 条批注，在删掉的页"));
    expect(threads(li)["next/m9"]).toEqual(["这一页留着吧"]);
  });

  test("他后来又发过一份的，和从别的稿子来的：批注不进来", () => {
    const { li, wang } = talking();
    adds(wang, "next", thread("m9", said("小王", 6, "这里加一页？")));
    const old = wang.back(li);
    removes(wang, "next", "m9");
    wang.writes(SUMMARY, "小王的");
    li.does("take", wang.back(li));
    li.does("take", old);
    const other = new Desk(
      deckIn(tempDir("forge-talk-"), dir =>
        put(
          dir,
          COMMENTS,
          JSON.stringify(onPages({ next: [thread("m7", said("小赵", 1, "别的"))] })),
        ),
      ),
      "小赵",
    );
    other.does("pack", "--by", "小赵");
    li.does("take", join(other.dir, PARCEL));
    expect(Object.keys(threads(li))).toEqual(["summary/m1", "summary/m2", "sales/m3"]);
  });

  test("名字、说的话里有换行和终端控制符：存下来是看得见的样子；写坏了的几串不收，说一声", () => {
    const { li, wang } = talking();
    adds(
      wang,
      "next",
      thread("m9", said("小\u001b[31m王\n", 6, "第一行\n第二行\u001b[2J")),
      { ...thread("m10", said("小王", 7, "坏的")), blocks: 5 },
      thread("constructor", said("小王", 8, "坏的")),
    );
    const out = li.does("take", wang.back(li)).out.split("\n");
    expect(out[0]).toMatch(with2("带来 1 条批注，在第 5 页"));
    expect(out[1]).toBe("有 2 串批注写坏了，没收进来");
    expect(marksOf(li, "next").map(({ msgs }) => msgs)).toEqual([
      [said("小\\x1b[31m王\\x0a", 6, "第一行\n第二行\\x1b[2J")],
    ]);
  });
});

describe("他加的页上的批注", () => {
  const added = (talk: Team) => {
    talk.wang.adds(APPENDIX, "附录");
    adds(talk.wang, "appendix", thread("m9", said("小王", 6, "这页要不要")));
    return talk;
  };

  test("没收那一页就先不进来；收了那一页跟着来，说带着几条；我在这之间删掉的不跟着回来", () => {
    const { li, wang } = added(talking());
    adds(wang, "next", thread("m8", said("小王", 5, "这里加一页？")));
    const parcel = wang.back(li);
    expect(first(li, parcel)).toMatch(with2("带来 1 条批注，在第 5 页"));
    expect(threads(li)["appendix/m9"]).toBeUndefined();
    removes(li, "next", "m8");
    expect(li.takes(parcel, "appendix")).toBe("收了 appendix（第 6 页），带着 1 条批注");
    expect(marksOf(li, "appendix")).toEqual([
      { ...thread("m9", said("小王", 6, "这页要不要")), resolved: false },
    ]);
    expect(marksOf(li, "next")).toEqual([]);
  });

  test("第一次发回没收那一页，第二次才收：那一串照样跟着来", () => {
    const { li, wang } = added(talking());
    li.does("take", wang.back(li));
    wang.writes(SUMMARY, "小王的");
    const second = wang.back(li);
    expect(first(li, second)).toMatch(bare);
    expect(li.takes(second, "summary", "appendix")).toBe(
      "收了 summary（第 2 页）\n收了 appendix（第 6 页），带着 1 条批注",
    );
    expect(threads(li)["appendix/m9"]).toEqual(["这页要不要"]);
  });

  test("没收那一页，他后来把那一页删了再发回：那一串还是进来，记在那一页的名下，说一声；再收一次不多，我删掉以后他再发回也不回来", () => {
    const { li, wang } = added(talking());
    li.does("take", wang.back(li));
    expect(threads(li)["appendix/m9"]).toBeUndefined();
    wang.drops(APPENDIX);
    wang.writes(SALES, "小王的");
    const second = wang.back(li);
    expect(first(li, second)).toMatch(with2("带来 1 条批注，在删掉的页"));
    expect(threads(li)["appendix/m9"]).toEqual(["这页要不要"]);
    expect(first(li, second)).toMatch(bare);
    expect(threads(li)["appendix/m9"]).toEqual(["这页要不要"]);
    removes(li, "appendix", "m9");
    wang.writes(SUMMARY, "小王再改");
    expect(first(li, wang.back(li))).toMatch(bare);
    expect(threads(li)["appendix/m9"]).toBeUndefined();
  });

  test("那一页在这里叫 appendix-2：跟着来的、以后再写的，都挂在 appendix-2 上", () => {
    const { li, wang } = added(talking());
    li.adds(APPENDIX, "我的附录");
    const parcel = wang.back(li);
    expect(li.takes(parcel, "appendix")).toBe(
      "收了 appendix（第 6 页，在这里叫 appendix-2），带着 1 条批注",
    );
    adds(wang, "appendix", thread("m10", said("小王", 7, "再加一条")));
    expect(first(li, wang.back(li))).toMatch(with2("带来 1 条批注，在第 6 页"));
    expect(marksOf(li, "appendix-2").map(({ id }) => id)).toEqual(["m9", "m10"]);
    expect(marksOf(li, "appendix")).toEqual([]);
  });

  test("撤掉再收那一页：那一串不会变成两串", async () => {
    const { li, wang } = added(talking());
    const parcel = wang.back(li);
    li.takes(parcel, "appendix");
    await li.undoes();
    expect(li.takes(parcel, "appendix")).toBe("收了 appendix（第 6 页）");
    expect(marksOf(li, "appendix").map(({ id }) => id)).toEqual(["m9"]);
  });

  test("网页上收：回答里有带来几条、在哪几页、几串写坏了；收下那一页时说带着几条", async () => {
    const { li, wang } = added(talking());
    replies(wang, "summary", "m2", said("小王", 5, "对的"));
    adds(wang, "next", { id: "m10" });
    const file = readFileSync(join(li.dir, wang.back(li)));
    await served(li.dir, async ask => {
      const posts = async (path: string, body: unknown) => {
        const reply = await ask("POST", path, body);
        expect([reply.status, reply.body.error]).toEqual([200, undefined]);
        return reply.body;
      };
      const was = (await ask("GET", "/api/mtime")).body.review,
        came = await posts("/api/receive", file);
      expect(came.comments).toEqual({ added: 1, pages: ["summary"], dropped: 1 });
      expect((await ask("GET", "/api/mtime")).body.review).not.toBe(was);
      expect((await posts("/api/receive", file)).comments).toEqual({
        added: 0,
        pages: [],
        dropped: 0,
      });
      const took = await posts("/api/take", {
        id: came.id,
        items: [{ item: "page/appendix" }],
        by: "小李",
      });
      expect(took.comments).toEqual({ "page/appendix": 1 });
    });
    expect(threads(li)["appendix/m9"]).toEqual(["这页要不要"]);
  });
});

const asks = async (desk: Desk, path: string, body: unknown = {}) => {
  const { status, body: reply } = await served(desk.dir, ask => ask("POST", path, body));
  expect([path, status, reply.error]).toEqual([path, 200, undefined]);
};
const beforeTake = (desk: Desk): string =>
  desk.history().find(({ op }) => op === "take")!.take.kept;

describe("他的一页和我的一页一模一样，没有要收的", () => {
  const EXTRA = "pages/06-extra.forge";
  const same = (mine = EXTRA) => {
    const talk = talking();
    talk.li.adds(mine, "一样的页");
    talk.wang.adds(EXTRA, "一样的页");
    adds(talk.wang, "extra", thread("m9", said("小王", 6, "这页的数要核一下")));
    return talk;
  };

  test("他写在那一页上的当场进到我那一页，条数和他那边说的一样；我删掉的不回来，他新写的照样来", () => {
    const { li, wang } = same();
    adds(wang, "next", thread("m8", said("小王", 5, "这里加一页？")));
    const packed = wang.does("pack", "--back", "--by", "小王").out;
    expect(packed).toContain("新写了 2 条批注");
    const parcel = wang.back(li);
    expect(first(li, parcel)).toMatch(with2("带来 2 条批注，在第 5、6 页"));
    expect(li.list(parcel)).toEqual([]);
    expect(threads(li)["extra/m9"]).toEqual(["这页的数要核一下"]);
    expect(first(li, parcel)).toMatch(bare);
    removes(li, "extra", "m9");
    adds(wang, "extra", thread("m10", said("小王", 7, "标题也换一个")));
    expect(first(li, wang.back(li))).toMatch(with2("带来 1 条批注，在第 6 页"));
    expect(marksOf(li, "extra").map(({ id }) => id)).toEqual(["m10"]);
  });

  test("那一页在我这里叫别的名字：批注记在我的名字下面", () => {
    const { li, wang } = same("pages/06-more.forge");
    expect(first(li, wang.back(li))).toMatch(with2("带来 1 条批注，在第 6 页"));
    expect(threads(li)["more/m9"]).toEqual(["这页的数要核一下"]);
    expect(marksOf(li, "extra")).toEqual([]);
  });

  test("先收到、后来我自己加了一样的一页：再收一次批注才进来，只进来一次；被拦下的那一次不算", () => {
    const { li, wang } = talking();
    for (const desk of [li, wang]) desk.writes(SALES, `${desk.name}的`);
    wang.adds(EXTRA, "一样的页");
    adds(wang, "extra", thread("m9", said("小王", 6, "这页的数要核一下")));
    const parcel = wang.back(li);
    expect(first(li, parcel)).toMatch(bare);
    li.adds(EXTRA, "一样的页");
    const talk = threads(li);
    expect(li.take(parcel, "sales").code).toBe(1);
    expect(threads(li)).toEqual(talk);
    expect(first(li, parcel)).toMatch(with2("带来 1 条批注，在第 6 页"));
    expect(threads(li)["extra/m9"]).toEqual(["这页的数要核一下"]);
    removes(li, "extra", "m9");
    expect(first(li, parcel)).toMatch(bare);
    expect(marksOf(li, "extra")).toEqual([]);
  });

  test("他后来又改了那一页，我收下：收过的批注不来第二遍，新写的跟着那一页来", () => {
    const { li, wang } = same();
    adds(wang, "extra", thread("m10", said("小王", 7, "标题也换一个")));
    li.does("take", wang.back(li));
    removes(li, "extra", "m9");
    wang.writes(EXTRA, "他又改了");
    adds(wang, "extra", thread("m11", said("小王", 8, "改好了，再看看")));
    const second = wang.back(li);
    expect(first(li, second)).toMatch(bare);
    expect(li.takes(second, "extra")).toBe(
      "收了 extra（第 6 页，在这里叫 extra-2），带着 1 条批注",
    );
    expect(marksOf(li, "extra").map(({ id }) => id)).toEqual(["m10"]);
    expect(marksOf(li, "extra-2").map(({ id }) => id)).toEqual(["m11"]);
  });
});

describe("收一页，我的方案换了编号", () => {
  const ASIDE = "pages/summary~2.forge",
    mineAt = (n: number, more: Block = {}) => ({
      ...thread("mv", said("小李", 1, "我这个方案再短一点")),
      variant: n,
      ...more,
    }),
    his = (id: string, by: string) => ({ ...thread(id, said(by, 2, `${by}说方案 2`)), variant: 2 });
  const WAITS = "等着";
  const numbers = (desk: Desk): Record<string, number | string> =>
    Object.fromEntries(
      marksOf(desk, "summary").map(({ id, variant, waits }) => [
        id,
        waits === undefined ? variant : [WAITS, variant].filter(Boolean).join("，写着方案 "),
      ]),
    );
  const varied = (...desks: Desk[]) => {
    for (const desk of desks) {
      desk.does("variant", "add", "summary");
      desk.writes(ASIDE, `${desk.name}的方案 2`);
    }
  };
  const both = () => {
    const { li, wang, chen } = team();
    varied(li, wang);
    adds(li, "summary", mineAt(2, { to: "ai" }));
    adds(wang, "summary", his("w", "小王"));
    return { li, wang, chen, parcel: wang.back(li) };
  };

  test("我写在自己方案上的批注跟着走，他的留在他的方案 2 上；撤销、重做都跟着", async () => {
    const { li, parcel } = both();
    expect(first(li, parcel)).toMatch(with2("带来 1 条批注，在第 2 页"));
    expect(numbers(li)).toEqual({ mv: 2, w: WAITS });
    const before = li.json(COMMENTS);
    expect(li.takes(parcel, "summary", "--theirs")).toContain(
      "summary 里你加的方案 2 改成了方案 3",
    );
    expect(li.title("pages/summary~3.forge")).toBe("小李的方案 2");
    expect(numbers(li)).toEqual({ mv: 3, w: 2 });
    expect(li.text(REVIEW)).toContain("- 编号 mv｜zh，位置：方案 3，");
    await li.undoes();
    expect(li.title(ASIDE)).toBe("小李的方案 2");
    expect(li.json(COMMENTS)).toEqual(before);
    expect(li.text(REVIEW)).toContain("- 编号 mv｜zh，位置：方案 2，");
    await asks(li, "/api/redo");
    expect(numbers(li)).toEqual({ mv: 3, w: 2 });
  });

  test("收了以后我在方案 3 上又写了一串，再撤掉那一条：两串都回到方案 2", async () => {
    const { li, parcel } = both();
    li.takes(parcel, "summary", "--theirs");
    adds(li, "summary", { ...mineAt(3), id: "later" });
    await li.undoes(li.history().at(-1)!.id);
    expect(numbers(li)).toEqual({ mv: 2, w: WAITS, later: 2 });
  });

  test("整份退回到收之前，批注回到方案 2；撤掉这次退回、或者再退到退回之前，又是方案 3", async () => {
    const { li, parcel } = both();
    li.takes(parcel, "summary", "--theirs");
    const back = { id: beforeTake(li), by: "小李" };
    await asks(li, "/api/archive/restore", back);
    expect(li.title(ASIDE)).toBe("小李的方案 2");
    expect(numbers(li)).toEqual({ mv: 2, w: WAITS });
    await li.undoes();
    expect(li.title("pages/summary~3.forge")).toBe("小李的方案 2");
    expect(numbers(li)).toEqual({ mv: 3, w: 2 });
    await asks(li, "/api/archive/restore", back);
    expect(numbers(li)).toEqual({ mv: 2, w: WAITS });
    const { kept } = li.history().at(-1)!.restore;
    await asks(li, "/api/archive/restore", { id: kept, by: "小李" });
    expect(li.title("pages/summary~3.forge")).toBe("小李的方案 2");
    expect(numbers(li)).toEqual({ mv: 3, w: 2 });
  });

  test("两位同事都加了方案 2，先后收下：每一串都跟着它说的那个方案", () => {
    const { li, wang, chen } = both();
    varied(chen);
    adds(chen, "summary", his("c", "小陈"));
    const [one, two] = [wang.back(li), chen.back(li)];
    li.does("take", one);
    li.does("take", two);
    li.takes(one, "summary", "--theirs");
    expect(numbers(li)).toEqual({ mv: 3, w: 2, c: WAITS });
    li.takes(two, "summary", "--theirs");
    expect([2, 3, 4].map(n => li.title(`pages/summary~${n}.forge`))).toEqual([
      "小陈的方案 2",
      "小王的方案 2",
      "小李的方案 2",
    ]);
    expect(numbers(li)).toEqual({ mv: 4, w: 3, c: 2 });
  });

  const toldAi = async (desk: Desk): Promise<string> => {
    const waiting = Bun.spawn([process.execPath, CLI, "wait", "--by", "Codex", desk.dir], {
      cwd: desk.dir,
      stdout: "pipe",
    });
    try {
      await waiting.exited;
      return await new Response(waiting.stdout).text();
    } finally {
      waiting.kill();
    }
  };

  test("交给了 AI、还没人接的那一句：收完再接，说的是我那个方案现在的编号", async () => {
    const { li, parcel } = both();
    await served(li.dir, async ask => {
      const { msgs } = marksOf(li, "summary")[0]!;
      expect((await ask("POST", "/api/ask", { id: "mv", msgs })).status).toBe(200);
      li.takes(parcel, "summary", "--theirs");
      expect(await toldAi(li)).toContain("在哪：第 2 页 summary 的方案 3（pages/summary~3.forge）");
    });
  }, 60_000);

  test("我的批注文件写坏了：那一页不收，稿子和历史都没动；改好再收，批注跟着走", () => {
    const { li, parcel } = both();
    li.does("take", parcel);
    const talk = li.text(COMMENTS);
    put(li.dir, COMMENTS, "{");
    const before = [li.sources(), li.history(), li.text(REVIEW)],
      done = li.take(parcel, "summary", "--theirs");
    expect([done.code, done.out]).toEqual([1, ""]);
    expect(done.err).toContain("review/comments.json 写坏了");
    expect([li.sources(), li.history(), li.text(REVIEW)]).toEqual(before);
    put(li.dir, COMMENTS, talk);
    li.takes(parcel, "summary", "--theirs");
    expect(numbers(li)).toEqual({ mv: 3, w: 2 });
  });

  const bodies = (desk: Desk): Record<string, string> =>
    Object.fromEntries(
      desk.pages().flatMap(file => {
        const n = /^summary~(\d+)\.forge$/.exec(file)?.[1];
        return n ? [[n, desk.title(`pages/${file}`)]] : [];
      }),
    );
  const newest = (desk: Desk) =>
    spawn(["git", "rev-parse", "refs/deck-archive/main"], desk.dir).out.trim();
  const backTo = (desk: Desk, id: string, more: Block = {}) =>
    asks(desk, "/api/archive/restore", { id, by: "小李", ...more });
  const three = (mine = true) => {
    const { li, wang, chen } = team();
    varied(...(mine ? [li] : []), wang, chen);
    if (mine) adds(li, "summary", mineAt(2, { to: "ai" }));
    adds(wang, "summary", his("w", "小王"));
    adds(chen, "summary", his("c", "小陈"));
    const parcels = { wang: wang.back(li), chen: chen.back(li) };
    li.does("take", parcels.wang);
    li.does("take", parcels.chen);
    return { li, wang, chen, parcels };
  };

  test.each([
    ["我自己也加了一个", true],
    ["我自己没有加", false],
  ])(
    "两位同事的都收了，整份退回到收之前，再收小王的、小陈的：每一串都在它说的那个方案上（%s）",
    async (_, mine) => {
      const { li, parcels } = three(mine),
        own = (n: number): Record<string, number> => (mine ? { mv: n } : {}),
        ours = (n: number): Record<string, string> => (mine ? { [n]: "小李的方案 2" } : {});
      li.takes(parcels.wang, "summary", "--theirs");
      li.takes(parcels.chen, "summary", "--theirs");
      expect(numbers(li)).toEqual({ ...own(4), w: 3, c: 2 });
      await backTo(li, beforeTake(li));
      expect(bodies(li)).toEqual(ours(2));
      expect(numbers(li)).toEqual({ ...own(2), w: WAITS, c: WAITS });
      await li.undoes();
      expect(numbers(li)).toEqual({ ...own(4), w: 3, c: 2 });
      await asks(li, "/api/redo");
      expect(numbers(li)).toEqual({ ...own(2), w: WAITS, c: WAITS });
      li.takes(parcels.wang, "summary", "--theirs");
      expect(bodies(li)).toEqual({ 2: "小王的方案 2", ...ours(3) });
      expect(numbers(li)).toEqual({ ...own(3), w: 2, c: WAITS });
      li.takes(parcels.chen, "summary", "--theirs");
      expect(bodies(li)).toEqual({ 2: "小陈的方案 2", 3: "小王的方案 2", ...ours(4) });
      expect(numbers(li)).toEqual({ ...own(4), w: 3, c: 2 });
    },
  );

  test.each([
    ["撤掉以后没动过", false],
    ["撤掉以后又改了别的页", true],
  ])("收了又撤掉，再整份退到收完时的那一份：我的批注跟到方案 3（%s）", async (_, since) => {
    const { li, parcel } = both();
    li.takes(parcel, "summary", "--theirs");
    const after = newest(li);
    await li.undoes();
    if (since) li.does("variant", "add", "sales");
    expect(numbers(li)).toEqual({ mv: 2, w: WAITS });
    await backTo(li, after);
    expect(bodies(li)).toEqual({ 2: "小王的方案 2", 3: "小李的方案 2" });
    expect(numbers(li)).toEqual({ mv: 3, w: 2 });
    await li.undoes();
    expect(numbers(li)).toEqual({ mv: 2, w: WAITS });
  });

  test("我写在小王那个方案上的一串：撤掉再重做、退回去再收，都回到他的方案上", async () => {
    const { li, parcel } = both();
    li.takes(parcel, "summary", "--theirs");
    adds(li, "summary", { ...mineAt(2), id: "on-his" });
    await li.undoes();
    await asks(li, "/api/redo");
    expect(numbers(li)).toEqual({ mv: 3, w: 2, "on-his": 2 });
    await backTo(li, beforeTake(li));
    expect(numbers(li)).toEqual({ mv: 2, w: WAITS, "on-his": WAITS });
    li.takes(parcel, "summary", "--theirs");
    expect(bodies(li)).toEqual({ 2: "小王的方案 2", 3: "小李的方案 2" });
    expect(numbers(li)).toEqual({ mv: 3, w: 2, "on-his": 2 });
  });

  test("只退那一页：我后来的那一个留在方案 3，批注也在；再收小王的，两串各跟各的", async () => {
    const { li, parcel } = both();
    li.takes(parcel, "summary", "--theirs");
    li.writes("pages/summary~3.forge", "小李又改的方案");
    await backTo(li, beforeTake(li), { page: "summary" });
    expect(bodies(li)).toEqual({ 2: "小李的方案 2", 3: "小李又改的方案" });
    expect(numbers(li)).toEqual({ mv: 3, w: WAITS });
    li.takes(parcel, "summary", "--theirs");
    expect(bodies(li)).toEqual({ 2: "小王的方案 2", 3: "小李的方案 2", 4: "小李又改的方案" });
    expect(numbers(li)).toEqual({ mv: 4, w: 2 });
  });

  test.each([
    ["先收小王，再收小陈", ["wang", "chen"], { 2: "小陈的方案 2", 3: "小王的方案 2" }],
    ["先收小陈，再收小王", ["chen", "wang"], { 2: "小王的方案 2", 3: "小陈的方案 2" }],
  ] as const)(
    "两位同事的都收了，小王改了他的方案 2 又发回：换掉的是他自己那一个，小陈的和我的都在（%s）",
    async (_, order, had) => {
      const { li, wang, parcels } = three();
      for (const who of order) li.takes(parcels[who], "summary", "--theirs");
      expect(bodies(li)).toEqual({ ...had, 4: "小李的方案 2" });
      const before = [li.sources(), li.json(COMMENTS)],
        sat = numbers(li);
      wang.writes(ASIDE, "小王又改的方案 2");
      const out = li.takes(wang.back(li), "summary", "--theirs");
      expect(out.split("\n").filter(line => line.includes("改成了"))).toEqual(
        had[2] === "小陈的方案 2" ? ["summary 里小陈加的方案 2 改成了方案 3"] : [],
      );
      const landed = { 2: "小王又改的方案 2", 3: "小陈的方案 2", 4: "小李的方案 2" };
      expect(bodies(li)).toEqual(landed);
      expect(numbers(li)).toEqual({ mv: 4, w: 2, c: 3 });
      await li.undoes();
      expect([li.sources(), li.json(COMMENTS)]).toEqual(before);
      expect(numbers(li)).toEqual(sat);
      await asks(li, "/api/redo");
      expect(bodies(li)).toEqual(landed);
      expect(numbers(li)).toEqual({ mv: 4, w: 2, c: 3 });
    },
  );

  test("收了又撤掉，再整份退到收完时的那一份，小王改过再发回：他的只有一个，是新的那个", async () => {
    const { li, wang, parcel } = both();
    li.takes(parcel, "summary", "--theirs");
    const after = newest(li);
    await li.undoes();
    await backTo(li, after);
    wang.writes(ASIDE, "小王又改的方案 2");
    li.takes(wang.back(li), "summary", "--theirs");
    expect(bodies(li)).toEqual({ 2: "小王又改的方案 2", 3: "小李的方案 2" });
    expect(numbers(li)).toEqual({ mv: 3, w: 2 });
  });

  test("收小陈的时候，小王的和我的都让开：说清楚各是谁的", () => {
    const { li, parcels } = three();
    li.takes(parcels.wang, "summary", "--theirs");
    expect(li.takes(parcels.chen, "summary", "--theirs").split("\n")).toEqual([
      "收了 summary（第 2 页）",
      "summary 里小王加的方案 2 改成了方案 3",
      "summary 里你加的方案 3 改成了方案 4",
    ]);
  });

  test("小陈拿到的那一份里有我的方案 2，收小王以后它成了 3：小陈改过再发回，换掉的是我那一个，小王的还在", () => {
    const { li, wang } = team();
    varied(li, wang);
    adds(li, "summary", mineAt(2));
    adds(wang, "summary", his("w", "小王"));
    li.does("pack", "--by", "小李");
    const up = tempDir("forge-talk-"),
      chen = new Desk(join(up, TITLE), "小陈");
    expect(run(up, ["new", chen.dir, "--from", join(li.dir, PARCEL)]).code).toBe(0);
    li.takes(wang.back(li), "summary", "--theirs");
    expect(numbers(li)).toEqual({ mv: 3, w: 2 });
    chen.writes(ASIDE, "小陈改过的小李的方案");
    adds(chen, "summary", his("c", "小陈"));
    const parcel = chen.back(li);
    li.does("take", parcel);
    expect(numbers(li)).toEqual({ mv: 3, w: 2, c: 3 });
    li.takes(parcel, "summary", "--theirs");
    expect(bodies(li)).toEqual({ 2: "小陈改过的小李的方案", 3: "小王的方案 2" });
    expect(numbers(li)).toEqual({ mv: 2, w: 3, c: 2 });
  });

  test("我收了小王再打包给小陈，自己又整份退了回去：小陈改的、说的还是我那一个方案，收下来不会变成两个", async () => {
    const { li, parcel } = both();
    li.takes(parcel, "summary", "--theirs");
    li.does("pack", "--by", "小李");
    const up = tempDir("forge-talk-"),
      chen = new Desk(join(up, TITLE), "小陈");
    expect(run(up, ["new", chen.dir, "--from", join(li.dir, PARCEL)]).code).toBe(0);
    await backTo(li, beforeTake(li));
    chen.writes("pages/summary~3.forge", "小陈改过的小李的方案");
    adds(chen, "summary", { ...his("c", "小陈"), variant: 3 });
    const second = chen.back(li);
    li.does("take", second);
    expect(bodies(li)).toEqual({ 2: "小李的方案 2" });
    expect(numbers(li)).toEqual({ mv: 2, w: WAITS, c: 2 });
    li.takes(second, "summary", "--theirs");
    expect(bodies(li)).toEqual({ 2: "小王的方案 2", 3: "小陈改过的小李的方案" });
    expect(numbers(li)).toEqual({ mv: 3, w: 2, c: 3 });
  });

  test("王总的网页是我的还叫方案 2 的时候导出的，收了小王以后才发回：他说的还是我那一个，再收一次不多", () => {
    const { li, parcel } = both();
    li.does("build", "--review", "--by", "小李");
    const mark = builtConfig(li.text(`${TITLE}-写批注.html`)).review as Block,
      sent = `${TITLE}-王总的批注.deck`;
    li.takes(parcel, "summary", "--theirs");
    const { title, skeleton, base, by: baseBy } = mark,
      header = { v: 1, kind: "comments", ts: at(30), by: "王总", title, skeleton, base, baseBy };
    put(
      li.dir,
      sent,
      JSON.stringify({
        header: { ...header, after: [] },
        tree: {},
        comments: onPages({ summary: [his("r", "王总")] }),
      }),
    );
    expect(first(li, sent)).toBe("收到王总的 1 条批注，在第 2 页");
    expect(numbers(li)).toEqual({ mv: 3, w: 2, r: 3 });
    expect(first(li, sent)).toBe("王总发回的文件里没有新的批注");
    expect(numbers(li)).toEqual({ mv: 3, w: 2, r: 3 });
  });

  test("两位同事的都收了，小王又发回一条说他自己方案的：落在他那个方案现在的编号上，再收一次不多", async () => {
    const { li, wang, parcels } = three();
    li.takes(parcels.wang, "summary", "--theirs");
    li.takes(parcels.chen, "summary", "--theirs");
    adds(wang, "summary", { ...his("w2", "小王"), msgs: [said("小王", 9, "我这个方案换张图")] });
    const second = wang.back(li);
    expect(first(li, second)).toMatch(with2("带来 1 条批注，在第 2 页"));
    expect(numbers(li)).toEqual({ mv: 4, w: 3, c: 2, w2: 3 });
    expect(first(li, second)).toMatch(bare);
    expect(numbers(li)).toEqual({ mv: 4, w: 3, c: 2, w2: 3 });
    await backTo(li, beforeTake(li));
    expect(numbers(li)).toEqual({ mv: 2, w: WAITS, c: WAITS, w2: WAITS });
    li.takes(second, "summary", "--theirs");
    expect(bodies(li)).toEqual({ 2: "小王的方案 2", 3: "小李的方案 2" });
    expect(numbers(li)).toEqual({ mv: 3, w: 2, c: WAITS, w2: 2 });
  });

  const NOWHERE = "一个不在稿子里的方案，",
    at2 = (id: string): Block => ({ kind: "el", quote: "", at: { e: id, text: "原来的字" } });
  const forAi = (desk: Desk, ...ids: string[]) =>
    writes(desk, state => {
      for (const one of state.pages.summary.marks) if (ids.includes(one.id)) one.to = "ai";
    });
  const placeIn = (desk: Desk, id: string) =>
    /位置：(.*)/.exec(
      desk
        .text(REVIEW)
        .split("\n")
        .find(line => line.startsWith(`- 编号 ${id}｜`)) ?? "",
    )?.[1];

  test("他说的那个方案还没收、或者又走了：review.md 里不写方案几，也不说位置找不到；方案来了才写", async () => {
    const { li, wang, chen } = team();
    varied(li, wang, chen);
    adds(wang, "summary", his("w", "小王"), {
      ...his("part", "小王"),
      ...at2("only-his"),
      msgs: [said("小王", 3, "这一块去掉")],
    });
    adds(chen, "summary", his("c", "小陈"));
    const one = wang.back(li),
      two = chen.back(li);
    li.does("take", one);
    forAi(li, "w", "part");
    li.does("take", two);
    const away = [`${NOWHERE}整页`, `${NOWHERE}块 only-his「原来的字」`],
      places = () => ["w", "part"].map(id => placeIn(li, id));
    expect(places()).toEqual(away);
    li.takes(one, "summary", "--theirs");
    expect(places().map(place => place?.split("，")[0])).toEqual(["方案 2", "方案 2"]);
    li.takes(two, "summary", "--theirs");
    expect(placeIn(li, "w")).toBe("方案 3，整页");
    await li.undoes();
    expect(placeIn(li, "w")).toBe("方案 2，整页");
    await backTo(li, beforeTake(li));
    expect(places()).toEqual(away);
  });

  test.each([
    ["还没收就交给 AI", false],
    ["收下以后交给 AI，没人接就撤掉了", true],
  ])(
    "AI 接到的那一句说的方案不在稿子里：不指给它别的方案（%s）",
    async (_, taken) => {
      const { li, parcel } = both();
      li.does("take", parcel);
      if (taken) li.takes(parcel, "summary", "--theirs");
      forAi(li, "w");
      await served(li.dir, async ask => {
        const { msgs } = marksOf(li, "summary").find(({ id }) => id === "w")!;
        expect((await ask("POST", "/api/ask", { id: "w", msgs })).status).toBe(200);
        if (taken) expect((await ask("POST", "/api/undo")).status).toBe(200);
        const told = await toldAi(li);
        expect(told).toContain("在哪：第 2 页 summary 的一个方案（这个方案现在不在稿子里），整页");
        expect(told).not.toMatch(/在哪：.*summary(~\d)?\.forge/);
      });
    },
    60_000,
  );

  test("AI 接到的那一句说的是那个方案里的一块：别的方案里有同一块，也不当成是那一块", async () => {
    const { li, wang } = team();
    varied(li, wang);
    adds(wang, "summary", { ...his("w", "小王"), ...at2("title") });
    li.does("take", wang.back(li));
    forAi(li, "w");
    await served(li.dir, async ask => {
      const { msgs } = marksOf(li, "summary")[0]!;
      expect((await ask("POST", "/api/ask", { id: "w", msgs })).status).toBe(200);
      const told = await toldAi(li);
      expect(told).toContain("块 title（现在的稿子里找不到这一块了）");
      expect(told).toContain("这一块的原文：原来的字");
      expect(told).not.toContain("这一块的原文：小李的方案 2");
    });
  }, 60_000);

  const commentsIn = (desk: Desk, parcel: string): Block =>
    unchecked(readFileSync(join(desk.dir, parcel))).manifest.comments as Block;

  test("还在等方案的批注跟着打包出去：不写在等谁，也不写方案几；小王拿回去再发回，我这里不多一串", () => {
    const { li, wang, parcel } = both();
    li.does("take", parcel);
    li.does("pack", "--by", "小李");
    const marks: Block[] = commentsIn(li, PARCEL).pages.summary.marks,
      sent = marks.find(({ id }) => id === "w")!;
    expect(["waits" in sent, "variant" in sent]).toEqual([false, false]);
    expect(marks.find(({ id }) => id === "mv")!.variant).toBe(2);
    const again = wang.back(li);
    expect(first(li, again)).toMatch(bare);
    expect(numbers(li)).toEqual({ mv: 2, w: WAITS });
    li.takes(again, "summary", "--theirs");
    expect(numbers(li)).toEqual({ mv: 3, w: 2 });
  });

  test("发来的文件里自己写着在等哪个方案：不认，当成说这一页的", () => {
    const { li, wang } = team();
    varied(li);
    const forged = { ...thread("w", said("小王", 2, "看这里")), waits: "2" },
      whole = { ...thread("all", said("小王", 3, "整份看过")), kind: "deck", waits: "2" };
    writes(wang, state => {
      state.pages.summary = { marks: [forged] };
      state.all.push(whole);
    });
    const forge = (parcel: string) => {
        const file = join(li.dir, parcel);
        writeFileSync(
          file,
          altered(readFileSync(file), manifest => {
            manifest.comments = onPages({ summary: [forged] }, [whole]);
          }),
        );
        return file;
      },
      parcel = wang.back(li);
    forge(parcel);
    li.does("take", parcel);
    expect(threads(li)).toEqual({ "/all": ["整份看过"], "summary/w": ["看这里"] });
    expect(li.text(COMMENTS)).not.toContain("waits");
    li.does("pack", "--by", "小李");
    const up = tempDir("forge-talk-"),
      dir = join(up, TITLE);
    expect(run(up, ["new", dir, "--from", forge(PARCEL)])).toMatchObject({ code: 0, err: "" });
    expect(readFileSync(join(dir, COMMENTS), "utf8")).not.toContain("waits");
  });

  test("他新加的一页自带两个方案：收下来，写在哪个方案上的就在哪个方案上", async () => {
    const { li, wang } = team();
    wang.adds(APPENDIX, "附录");
    wang.does("variant", "add", "appendix");
    adds(
      wang,
      "appendix",
      { ...thread("a1", said("小王", 2, "第一个")), variant: 1 },
      { ...thread("a2", said("小王", 3, "第二个")), variant: 2 },
    );
    const parcel = wang.back(li),
      seats = () => marksOf(li, "appendix").map(({ id, variant, waits }) => [id, variant, waits]);
    li.takes(parcel, "appendix");
    const landed = [
      ["a1", 1, undefined],
      ["a2", 2, undefined],
    ];
    expect(seats()).toEqual(landed);
    await backTo(li, beforeTake(li));
    li.takes(parcel, "appendix");
    expect(seats()).toEqual(landed);
  });

  const packed = (from: Desk): Desk => {
    from.does("pack", "--by", from.name);
    return from;
  };
  const opens = (from: Desk, name: string): Desk => {
    const desk = new Desk(join(tempDir("forge-talk-"), TITLE), name),
      done = run(join(desk.dir, ".."), ["new", desk.dir, "--from", join(from.dir, PARCEL)]);
    expect([done.code, done.err]).toEqual([0, ""]);
    return desk;
  };
  const opened = (from: Desk, name: string) => opens(packed(from), name);
  const says = (desk: Desk, id: string, n: number, minute = 2) =>
    adds(desk, "summary", {
      ...thread(id, said(desk.name, minute, `${desk.name}说${id}`)),
      variant: n,
    });
  const relay = (mine = false) => {
    const { li, wang } = team(),
      chen = opened(wang, "小陈");
    if (mine) {
      varied(li);
      adds(li, "summary", mineAt(2));
    }
    varied(wang);
    says(wang, "w", 2);
    const first = wang.back(li);
    li.takes(first, "summary", "--theirs");
    says(li, "onwang", 2);
    varied(chen);
    says(chen, "c", 2);
    wang.takes(chen.back(wang), "summary", "--theirs");
    expect(bodies(wang)).toEqual({ 2: "小陈的方案 2", 3: "小王的方案 2" });
    expect(numbers(wang)).toEqual({ w: 3, c: 2 });
    return { li, wang, chen, first, second: wang.back(li) };
  };

  test("小王两次发回之间收了小陈的方案，他自己的从 2 变成 3：我这里说他那个方案的两串都跟到 3，小陈的在 2", () => {
    const { li, second } = relay();
    li.takes(second, "summary", "--theirs");
    expect(bodies(li)).toEqual({ 2: "小陈的方案 2", 3: "小王的方案 2" });
    expect(numbers(li)).toEqual({ w: 3, onwang: 3, c: 2 });
  });

  test("小王中间收过小陈的，我收下以后撤销、重做、整份退回再收：每一串都在它说的那个方案上", async () => {
    const { li, second } = relay();
    const before = [li.sources(), li.json(COMMENTS)];
    li.takes(second, "summary", "--theirs");
    const after = [bodies(li), numbers(li)];
    expect(after[1]).toEqual({ w: 3, onwang: 3, c: 2 });
    await li.undoes();
    expect(li.sources()).toEqual(before[0]!);
    expect(numbers(li)).toEqual({ w: 2, onwang: 2, c: WAITS });
    await asks(li, "/api/redo");
    expect([bodies(li), numbers(li)]).toEqual(after);
    await backTo(li, li.history().at(-1)!.take.kept);
    expect(bodies(li)).toEqual({ 2: "小王的方案 2" });
    expect(numbers(li)).toEqual({ w: 2, onwang: 2, c: WAITS });
    li.takes(second, "summary", "--theirs");
    expect([bodies(li), numbers(li)]).toEqual(after);
  });

  test("小王中间收过小陈的，我自己也有一个方案挡着：我的让开，说一声，三个人的方案都在，批注各跟各的", () => {
    const { li, second } = relay(true);
    expect(bodies(li)).toEqual({ 2: "小王的方案 2", 3: "小李的方案 2" });
    expect(li.takes(second, "summary", "--theirs").split("\n")).toContain(
      "summary 里你加的方案 3 改成了方案 4",
    );
    expect(bodies(li)).toEqual({ 2: "小陈的方案 2", 3: "小王的方案 2", 4: "小李的方案 2" });
    expect(numbers(li)).toEqual({ mv: 4, w: 3, onwang: 3, c: 2 });
  });

  test("小王收过小陈的以后又发回两次：换掉的是他上次带来的那几个，我写在小陈方案上的一直跟着小陈的", () => {
    const { li, wang, chen, second } = relay(true);
    li.takes(second, "summary", "--theirs");
    says(li, "onchen", 2, 5);
    wang.writes("pages/summary~3.forge", "小王又改的方案");
    says(wang, "w2", 3, 6);
    li.takes(wang.back(li), "summary", "--theirs");
    const all = { mv: 4, w: 3, onwang: 3, w2: 3, c: 2, onchen: 2 };
    expect(bodies(li)).toEqual({ 2: "小陈的方案 2", 3: "小王又改的方案", 4: "小李的方案 2" });
    expect(numbers(li)).toEqual(all);
    chen.writes(ASIDE, "小陈又改的方案");
    chen.does("variant", "add", "summary");
    chen.writes("pages/summary~3.forge", "小陈的另一个");
    says(chen, "c3", 3, 7);
    wang.takes(chen.back(wang), "summary", "--theirs");
    expect(bodies(wang)).toEqual({ 2: "小陈又改的方案", 3: "小陈的另一个", 4: "小王又改的方案" });
    li.takes(wang.back(li), "summary", "--theirs");
    expect(bodies(li)).toEqual({ ...bodies(wang), 5: "小李的方案 2" });
    expect(numbers(li)).toEqual({ mv: 5, w: 4, onwang: 4, w2: 4, c: 2, onchen: 2, c3: 3 });
  });

  test("小王带来过小陈的方案，后来自己撤掉了再发回：小陈的跟着走，说它的批注等着，说小王方案的回到 2", async () => {
    const { li, wang, second } = relay(true);
    li.takes(second, "summary", "--theirs");
    says(li, "onchen", 2, 5);
    await wang.undoes();
    wang.writes(ASIDE, "小王又改的方案");
    li.takes(wang.back(li), "summary", "--theirs");
    expect(bodies(li)).toEqual({ 2: "小王又改的方案", 4: "小李的方案 2" });
    expect(numbers(li)).toEqual({ mv: 4, w: 2, onwang: 2, c: WAITS, onchen: WAITS });
  });

  test("小陈的批注经小王带来：我还没收小陈那个方案，它就等着；小王的新批注落在他那个方案现在的编号上", () => {
    const { li, wang, chen, second } = relay();
    says(wang, "w2", 3, 6);
    says(chen, "c2", 2, 7);
    wang.does("take", chen.back(wang));
    expect(numbers(wang)).toEqual({ w: 3, w2: 3, c: 2, c2: 2 });
    li.does("take", second);
    expect(numbers(li)).toEqual({ w: 2, onwang: 2, c: WAITS });
    const third = wang.back(li);
    li.does("take", third);
    expect(numbers(li)).toEqual({ w: 2, onwang: 2, c: WAITS, w2: 2, c2: WAITS });
    li.takes(third, "summary", "--theirs");
    expect(numbers(li)).toEqual({ w: 3, onwang: 3, c: 2, w2: 3, c2: 2 });
  });

  test("小王第二次发来的是整份稿子，不是改动：一样各跟各的", () => {
    const { li, wang } = relay(true);
    wang.does("pack", "--by", "小王");
    li.takes(join(wang.dir, PARCEL), "summary", "--theirs");
    expect(bodies(li)).toEqual({ 2: "小陈的方案 2", 3: "小王的方案 2", 4: "小李的方案 2" });
    expect(numbers(li)).toEqual({ mv: 4, w: 3, onwang: 3, c: 2 });
  });

  test("小王在换过编号的方案上写了一句、又删掉那个方案再发回：那一句不会落到他另一个方案上", () => {
    const { li, wang } = team(),
      chen = opened(wang, "小陈");
    varied(wang);
    wang.does("variant", "add", "summary");
    wang.writes("pages/summary~3.forge", "小王的方案 3");
    li.takes(wang.back(li), "summary", "--theirs");
    varied(chen);
    wang.takes(chen.back(wang), "summary", "--theirs");
    expect(bodies(wang)).toEqual({ 2: "小陈的方案 2", 3: "小王的方案 2", 4: "小王的方案 3" });
    says(wang, "deleted", 3);
    says(wang, "stays", 4);
    wang.does("variant", "delete", "summary", "3");
    li.takes(wang.back(li), "summary", "--theirs");
    expect(bodies(li)).toEqual({ 2: "小陈的方案 2", 4: "小王的方案 3" });
    expect(numbers(li)).toEqual({ stays: 4, deleted: WAITS });
    expect(placeIn(li, "deleted") ?? "").not.toContain("方案 4");
  });

  test.each([
    ["小陈的", 2, "小陈的方案 2"],
    ["他自己的、换过编号的", 3, "小王的方案 2"],
  ])(
    "小王写了一句、又删掉那个方案再发回（%s）：我还留着那个方案，那一句就在它上面；收了他的删除，它等着；他撤掉删除再发回，又在它上面",
    async (_, n, body) => {
      const { li, wang, second } = relay(true);
      li.takes(second, "summary", "--theirs");
      says(wang, "deleted", n, 6);
      wang.does("variant", "delete", "summary", String(n));
      const parcel = wang.back(li);
      expect(first(li, parcel)).toMatch(with2("带来 1 条批注，在第 2 页"));
      expect(bodies(li)[numbers(li).deleted!]).toBe(body);
      const before = bodies(li);
      li.takes(parcel, "summary", "--theirs");
      expect(Object.values(bodies(li))).not.toContain(body);
      expect(numbers(li)).toMatchObject({ mv: 4, deleted: WAITS });
      await wang.undoes();
      li.takes(wang.back(li), "summary", "--theirs");
      expect(bodies(li)).toEqual(before);
      expect(bodies(li)[numbers(li).deleted!]).toBe(body);
    },
  );

  test("小王自己没有方案，写在小陈方案上、删掉再发回：没有哪个编号变过，我这里那一句还在小陈的方案上", () => {
    const { li, wang } = team(),
      chen = opened(wang, "小陈");
    varied(chen);
    wang.takes(chen.back(wang), "summary", "--theirs");
    li.takes(wang.back(li), "summary", "--theirs");
    says(wang, "deleted", 2);
    wang.does("variant", "delete", "summary", "2");
    li.does("take", wang.back(li));
    expect(bodies(li)).toEqual({ 2: "小陈的方案 2" });
    expect(numbers(li)).toEqual({ deleted: 2 });
  });

  test.each([
    ["只看了一眼、没收", false],
    ["收下又撤掉了", true],
  ])(
    "小陈的批注比他的方案先到我这里（小王%s就发回）：它先等着，小王收了那个方案再发回，它就在那个方案上",
    async (_, undone) => {
      const { li, wang } = team(),
        chen = opened(wang, "小陈");
      varied(wang, chen);
      says(wang, "w", 2);
      says(chen, "c", 2);
      const his = chen.back(wang);
      if (undone) {
        wang.takes(his, "summary", "--theirs");
        await wang.undoes();
      } else wang.does("take", his);
      const one = wang.back(li);
      expect(JSON.stringify(manifestIn(li, one))).not.toContain(`小陈/`);
      expect(manifestIn(li, one)).not.toHaveProperty("origins");
      expect(manifestIn(li, one).header.v).toBe(1);
      li.takes(one, "summary");
      expect(numbers(li)).toEqual({ w: 2, c: WAITS });
      says(chen, "c2", 2, 7);
      wang.takes(undone ? chen.back(wang) : his, "summary", "--theirs");
      expect(numbers(wang)).toMatchObject({ w: 3, c: 2 });
      const two = wang.back(li);
      li.does("take", two);
      expect(numbers(li)).toMatchObject({ w: 2, c: WAITS });
      li.takes(two, "summary", "--theirs");
      expect(bodies(li)).toEqual({ 2: "小陈的方案 2", 3: "小王的方案 2" });
      expect(numbers(li)).toMatchObject({ w: 3, c: 2 });
      await li.undoes();
      expect(numbers(li)).toMatchObject({ w: 2, c: WAITS });
      await asks(li, "/api/redo");
      expect(numbers(li)).toMatchObject({ w: 3, c: 2 });
    },
  );

  test("小王写在删掉的方案上的一句，跟着整份稿子到小赵手里：说的是一个不在稿子里的方案，小赵新加的方案不顶它", () => {
    const { wang } = relay();
    says(wang, "deleted", 3, 6);
    wang.does("variant", "delete", "summary", "3");
    const zhao = opened(wang, "小赵");
    expect(numbers(zhao)).toMatchObject({ c: 2, w: WAITS, deleted: WAITS });
    zhao.does("variant", "add", "summary");
    expect(numbers(zhao)).toMatchObject({ c: 2, w: WAITS, deleted: WAITS });
  });

  test("小王收过小陈的以后，手动删掉自己那个方案的文件、再加一个方案：新加的不顶原来那个的编号，说原来那个的两串在我这里等着", () => {
    const { li, wang, second } = relay();
    li.takes(second, "summary", "--theirs");
    rmSync(join(wang.dir, "pages/summary~3.forge"));
    wang.does("variant", "add", "summary");
    expect(Object.keys(bodies(wang))).toEqual(["2", "4"]);
    wang.writes("pages/summary~4.forge", "小王新加的");
    li.takes(wang.back(li), "summary", "--theirs");
    expect(bodies(li)).toEqual({ 2: "小陈的方案 2", 4: "小王新加的" });
    expect(numbers(li)).toEqual({ w: WAITS, onwang: WAITS, c: 2 });
  });

  test("小王把那一页的文件名只改了大小写：照样打包、发回，我收下以后每一串都在它说的那个方案上", () => {
    const { li, wang, second } = relay(true);
    li.takes(second, "summary", "--theirs");
    for (const [from, to] of [
      ["02-summary.forge", "02-Summary.forge"],
      ["summary~2.forge", "Summary~2.forge"],
      ["summary~3.forge", "Summary~3.forge"],
    ]) {
      const [was, now] = [from!, to!].map(name => join(wang.dir, "pages", name)) as [
        string,
        string,
      ];
      renameSync(was, `${now}.x`);
      renameSync(`${now}.x`, now);
    }
    wang.writes("pages/Summary~3.forge", "小王又改的方案");
    says(wang, "w2", 3, 6);
    wang.does("pack", "--by", "小王");
    li.takes(wang.back(li), "Summary", "--theirs");
    expect(numbers(li)).toEqual({ mv: 4, w: 3, onwang: 3, w2: 3, c: 2 });
    expect(bodies(li)).toEqual({ 2: "小陈的方案 2", 3: "小王又改的方案", 4: "小李的方案 2" });
    expect(opens(wang, "小赵").pages()).toContain("Summary~3.forge");
  });

  test("我收了第二次发回，才收到第一次的那个文件：他的方案还认得，下一次发回我的批注不丢", () => {
    const { li, wang } = team();
    says(wang, "page", 1);
    const late = wang.back(li);
    varied(wang);
    li.takes(wang.back(li), "summary", "--theirs");
    says(li, "onwang", 2);
    li.does("take", late);
    wang.writes(ASIDE, "小王又改的方案");
    li.takes(wang.back(li), "summary", "--theirs");
    expect(bodies(li)).toEqual({ 2: "小王又改的方案" });
    expect(numbers(li)).toMatchObject({ onwang: 2 });
  });

  test("小陈接着小王给他的那一份改，直接发给我：换掉的是小王那一个，我自己的方案还在", () => {
    const { li, wang } = team();
    varied(li, wang);
    adds(li, "summary", mineAt(2));
    const chen = opened(wang, "小陈");
    li.does("take", join(wang.dir, PARCEL));
    chen.writes(ASIDE, "小陈改过的小王的方案");
    says(chen, "c", 2);
    li.takes(chen.back(li), "summary", "--theirs");
    expect(bodies(li)).toEqual({ 2: "小陈改过的小王的方案", 3: "小李的方案 2" });
    expect(numbers(li)).toEqual({ mv: 3, c: 2 });
  });

  test("小王和小陈都从我这一份开始，里面有我的方案 2：小王收小陈改过的，换掉的是同一个，不多出来", () => {
    const { li } = team();
    varied(li);
    adds(li, "summary", mineAt(2));
    const [wang, chen] = [opened(li, "小王"), opens(li, "小陈")];
    chen.writes(ASIDE, "小陈改过的小李的方案");
    wang.takes(chen.back(wang), "summary");
    expect(bodies(wang)).toEqual({ 2: "小陈改过的小李的方案" });
    expect(numbers(wang)).toEqual({ mv: 2 });
    li.takes(wang.back(li), "summary");
    expect(bodies(li)).toEqual({ 2: "小陈改过的小李的方案" });
    expect(numbers(li)).toEqual({ mv: 2 });
  });

  const manifestIn = (desk: Desk, parcel: string): Block =>
    unchecked(readFileSync(join(desk.dir, parcel))).manifest;

  test("编号没变过的文件和以前一样；接着我的稿子改、编号又变过的，写成新一版格式，旧程序不会读错", () => {
    const { li, wang, first, second } = relay();
    expect(manifestIn(li, first)).not.toHaveProperty("origins");
    expect(manifestIn(li, first).header.v).toBe(1);
    expect(manifestIn(li, second).header.v).toBe(2);
    expect(JSON.stringify(manifestIn(li, second).origins)).not.toContain("小陈");
    wang.does("pack", "--by", "小王");
    expect(manifestIn(wang, PARCEL).header.v).toBe(2);
    li.takes(second, "summary", "--theirs");
    li.does("pack", "--by", "小李");
    expect(manifestIn(li, PARCEL)).not.toHaveProperty("origins");
    expect(manifestIn(li, PARCEL).header.v).toBe(1);
    const next = opened(li, "小赵");
    expect(numbers(next)).toEqual({ w: 3, onwang: 3, c: 2 });
  });

  const asBefore = (from: Desk, to: Desk, parcel: string): void => {
    const file = join(to.dir, parcel),
      had = unchecked(readFileSync(file)).id,
      old = altered(readFileSync(file), manifest => {
        delete manifest.origins;
        manifest.header.v = 1;
      }),
      { id, manifest } = unchecked(old),
      git = (...args: string[]) => expect(spawn(["git", ...args], from.dir).code).toBe(0);
    if (id === had) return;
    writeFileSync(file, old);
    git("update-ref", GIVEN + id, GIVEN + had);
    git("update-ref", "-d", GIVEN + had);
    const kept = spawn(["git", "show", `${GIVEN}${id}:parcel.json`], from.dir).out;
    relist(
      from.dir,
      GIVEN + id,
      JSON.stringify({ ...JSON.parse(kept), ...manifest, origins: undefined }),
    );
    put(from.dir, "review/from.json", from.text("review/from.json").replace(had, id));
  };

  test("0.27.0 发回的文件没写出处，里面是小陈的方案；升级以后再发回，我写在它上面的批注还在它上面", () => {
    const { li, wang } = team(),
      chen = opened(wang, "小陈");
    varied(chen);
    wang.takes(chen.back(wang), "summary");
    const old = wang.back(li);
    asBefore(wang, li, old);
    expect(manifestIn(li, old)).not.toHaveProperty("origins");
    li.takes(old, "summary");
    says(li, "onchen", 2);
    wang.does("variant", "add", "summary");
    wang.writes("pages/summary~3.forge", "小王的方案 3");
    li.takes(wang.back(li), "summary", "--theirs");
    expect(bodies(li)).toEqual({ 2: "小陈的方案 2", 3: "小王的方案 3" });
    expect(numbers(li)).toEqual({ onchen: 2 });
  });

  test("0.27.0 发回的文件里，小王说的方案 2 已经删了；他下一次发回的方案 2 是小陈的：那一句不会落到小陈的方案上", () => {
    const { li, wang, chen } = team();
    varied(wang, chen);
    says(wang, "early", 2);
    wang.does("variant", "delete", "summary", "2");
    const one = wang.back(li);
    asBefore(wang, li, one);
    li.does("take", one);
    expect(numbers(li)).toEqual({ early: WAITS });
    wang.takes(chen.back(wang), "summary", "--theirs");
    const two = wang.back(li);
    asBefore(wang, li, two);
    li.takes(two, "summary", "--theirs");
    expect(bodies(li)).toEqual({ 2: "小陈的方案 2" });
    expect(numbers(li)).toEqual({ early: WAITS });
  });

  test("我给小王的稿子里有小陈的方案，小陈又直接发给我新的：小王发回旧的那个，两个都留着，小陈再发回也只换他自己那个", async () => {
    const { li, chen } = team();
    varied(chen);
    li.takes(chen.back(li), "summary");
    const wang = opened(li, "小王");
    wang.does("variant", "delete", "summary", "2");
    li.takes(wang.back(li), "summary");
    expect(bodies(li)).toEqual({});
    chen.writes(ASIDE, "小陈又改的方案");
    li.takes(chen.back(li), "summary", "--theirs");
    says(li, "onchen", 2);
    await wang.undoes();
    wang.writes(ASIDE, "小王改过的小陈的方案");
    li.takes(wang.back(li), "summary", "--theirs");
    expect(bodies(li)).toEqual({ 2: "小王改过的小陈的方案", 3: "小陈又改的方案" });
    expect(numbers(li)).toEqual({ onchen: 3 });
    chen.writes(ASIDE, "小陈第三次改的方案");
    li.takes(chen.back(li), "summary", "--theirs");
    expect(bodies(li)).toEqual({ 2: "小陈第三次改的方案", 3: "小王改过的小陈的方案" });
    expect(numbers(li)).toEqual({ onchen: 2 });
  });

  const claims = (desk: Desk, parcel: string, origins: unknown): string => {
    const file = `说谎-${parcel}`;
    writeFileSync(
      join(desk.dir, file),
      altered(readFileSync(join(desk.dir, parcel)), manifest => {
        (manifest as Block).origins = origins;
      }),
    );
    return file;
  };
  const seated = (...seats: [unknown, unknown][]) => seats.map(([n, of]) => ({ n, of })),
    SOMEBODY = "a".repeat(40);

  test.each<[string, unknown]>([
    ["不是列表", { summary: 2 }],
    ["没写页名", [{ at: seated([2, "2"]) }]],
    ["没写编号", [{ page: "summary" }]],
    ["编号是字", [{ page: "summary", at: seated(["2", "2"]) }]],
    ["出处是数", [{ page: "summary", at: seated([2, 2]) }]],
    ["出处是空的", [{ page: "summary", at: seated([2, ""]) }]],
    ["出处里有控制字符", [{ page: "summary", at: seated([2, "3\u0007"]) }]],
    ["出处里有看不见的字符", [{ page: "summary", at: seated([2, `${SOMEBODY}\u200b`]) }]],
    ["出处很长", [{ page: "summary", at: seated([2, "9".repeat(5000)]) }]],
    ["说的是文件里没有的页", [{ page: "nowhere", at: seated([1, "2"]) }]],
    ["页名是个内置的名字", [{ page: "__proto__", at: seated([1, "2"]) }]],
    ["说的是文件里没有的方案", [{ page: "summary", at: seated([7, "2"]) }]],
    ["编号不是整数", [{ page: "summary", at: seated([2.5, "2"]) }]],
    ["一页说了两遍", [1, 2].map(n => ({ page: "summary", at: seated([n, "3"]) }))],
    ["一个编号说了两遍", [{ page: "summary", at: seated([2, "2"], [2, "3"]) }]],
    ["两个编号说是同一个方案", [{ page: "summary", at: seated([1, "1"], [2, "1"]) }]],
    ["长得没边", [{ page: "summary", at: seated(...Array(30_000).fill([2, "2"])) }]],
  ])("文件里写的方案出处不对（%s）：不收、不打开，什么都没写", (_, origins) => {
    const { li, second } = relay(),
      sentence = "这个文件坏了或没下完，让对方再发一次";
    li.refused(claims(li, second, origins), ["summary", "--theirs"], sentence);
    li.does("pack", "--by", "小李");
    const dir = join(tempDir("forge-talk-"), TITLE),
      done = run(li.dir, ["new", dir, "--from", claims(li, PARCEL, origins)]);
    expect([done.code, done.out, done.err]).toEqual([1, "", `${sentence}\n`]);
    expect(existsSync(dir)).toBe(false);
  });

  test("页里用着的是方案 2、只写了一个别的编号：没改过那一页的文件里也查得出来", () => {
    const { li } = team();
    varied(li);
    li.does("variant", "use", "summary", "2");
    const wang = opened(li, "小王");
    wang.writes(COVER, "封面改了");
    const parcel = wang.back(li),
      claim = (n: number) => claims(li, parcel, [{ page: "summary", at: seated([n, SOMEBODY]) }]);
    li.refused(claim(3), [], "这个文件坏了或没下完，让对方再发一次");
    li.does("take", claim(2));
  });

  test.each<[string, unknown]>([
    ["是数", 2],
    ["是空的", ""],
    ["有控制字符", "3\u0007"],
    ["有看不见的字符", `${SOMEBODY}\u200b`],
    ["很长", "9".repeat(5000)],
    ["写成我这里记的名字", `${SOMEBODY} 小陈/2`],
    ["说的是文件里就有的方案", "1"],
  ])("文件里一条批注在等的方案写得不对（%s）：当成说这一页的，稿子里不留下它", (_, waits) => {
    const { li, second } = relay(true),
      file = `说谎-${second}`,
      { variant: _n, ...odd } = { ...thread("odd", said("小王", 9, "看这里")), variant: 1, waits };
    writeFileSync(
      join(li.dir, file),
      altered(readFileSync(join(li.dir, second)), manifest => {
        (manifest as Block).comments.pages.summary.marks.push(odd);
      }),
    );
    li.takes(file, "summary", "--theirs");
    expect(bodies(li)).toEqual({ 2: "小陈的方案 2", 3: "小王的方案 2", 4: "小李的方案 2" });
    const marks = marksOf(li, "summary");
    expect(marks.find(({ id }) => id === "odd")).toMatchObject({ msgs: [{ text: "看这里" }] });
    expect(marks.filter(one => "waits" in one)).toEqual([]);
    expect(numbers(li)).toMatchObject({ mv: 4, w: 3, onwang: 3, c: 2, odd: undefined });
  });

  test("文件里的批注谎说在等我的、小陈的方案：只有那几条批注的位置听它的，三个人的方案和别的批注都不动", () => {
    const { li, wang, parcels } = three();
    li.takes(parcels.wang, "summary", "--theirs");
    li.takes(parcels.chen, "summary", "--theirs");
    const had = bodies(li),
      sat = numbers(li),
      parcel = wang.back(li),
      file = `说谎-${parcel}`,
      { origins } = manifestIn(li, parcels.chen);
    expect(origins).toBeUndefined();
    writeFileSync(
      join(li.dir, file),
      altered(readFileSync(join(li.dir, parcel)), manifest => {
        (manifest as Block).comments.pages.summary.marks.push(
          ...["2", "77", SOMEBODY].map((waits, k) => ({
            ...thread(`lie${k}`, said("小王", 9 + k, "看这里")),
            waits,
          })),
        );
      }),
    );
    li.does("take", file);
    expect(bodies(li)).toEqual(had);
    expect(numbers(li)).toEqual({
      ...sat,
      lie0: undefined!,
      lie1: undefined!,
      lie2: WAITS,
    });
  });

  test.each<[string, unknown]>([
    ["说他的方案 2 是方案 3、4", seated([2, "4"])],
    ["说他的方案 2 是别人的", seated([1, SOMEBODY], [2, "b".repeat(40)])],
    ["把两个对调", seated([1, "2"], [2, "1"])],
  ])("文件里写的方案出处是编的（%s）：小陈的、我的都还在，说它们的批注也在", (_, seats) => {
    const { li, wang, parcels } = three();
    li.takes(parcels.wang, "summary", "--theirs");
    li.takes(parcels.chen, "summary", "--theirs");
    wang.writes(ASIDE, "小王又改的方案 2");
    const lie = claims(li, wang.back(li), [{ page: "summary", at: seats }]);
    li.takes(lie, "summary", "--theirs");
    expect(Object.values(bodies(li)).sort()).toEqual([
      "小李的方案 2",
      "小王又改的方案 2",
      "小陈的方案 2",
    ]);
    const now = numbers(li),
      sits = bodies(li);
    expect([sits[now.mv!], sits[now.c!]]).toEqual(["小李的方案 2", "小陈的方案 2"]);
  });
});

describe("收了一页，退回去，再收", () => {
  const added = () => {
    const { li, wang } = talking();
    wang.writes(SALES, "小王的");
    wang.adds(APPENDIX, "附录");
    adds(
      wang,
      "appendix",
      thread("m9", said("小王", 6, "这页要不要")),
      thread("m10", said("小王", 7, "标题再短点")),
    );
    return { li, parcel: wang.back(li) };
  };

  test("整份退回到收之前再收：那一页上的两串各只有一次，历史里三条都在", async () => {
    const { li, parcel } = added();
    li.takes(parcel, "appendix");
    await asks(li, "/api/archive/restore", { id: beforeTake(li), by: "小李" });
    expect(li.pages()).not.toContain("06-appendix.forge");
    expect(li.takes(parcel, "appendix")).toBe("收了 appendix（第 6 页）");
    expect(threads(li)).toMatchObject({
      "appendix/m9": ["这页要不要"],
      "appendix/m10": ["标题再短点"],
    });
    expect(Object.keys(threads(li))).toHaveLength(5);
    expect(li.history().map(({ op }) => op)).toEqual(["take", "restore", "take"]);
  });

  test("撤掉、改了别处、再收，那一页换了名字：上面的批注，他写的和我写的，都跟到新名字下面", async () => {
    const { li, parcel } = added();
    li.takes(parcel, "appendix");
    adds(li, "appendix", thread("mine", said("小李", 8, "我来改")));
    await li.undoes();
    li.takes(parcel, "sales");
    expect(li.takes(parcel, "appendix")).toBe("收了 appendix（第 6 页，在这里叫 appendix-2）");
    expect(marksOf(li, "appendix-2").map(({ id }) => id)).toEqual(["m9", "m10", "mine"]);
    expect(marksOf(li, "appendix")).toEqual([]);
  });
});

describe("两次发回之间，两边都动过的那一串", () => {
  test("他写的一串，我答了他也答了：三句按时间排，都只有一次", () => {
    const { li, wang } = talking();
    adds(wang, "next", thread("m9", said("小王", 5, "这里加一页？")));
    li.does("take", wang.back(li));
    replies(li, "next", "m9", said("小李", 7, "加"));
    replies(wang, "next", "m9", said("小王", 6, "我先画一版"));
    const second = wang.back(li);
    expect(first(li, second)).toMatch(with2("带来 1 条批注，在第 5 页"));
    expect(threads(li)["next/m9"]).toEqual(["这里加一页？", "我先画一版", "加"]);
    expect(first(li, second)).toMatch(bare);
  });

  test("我解决了，他第二次发回时补了一句：重新打开，前面的话都在", () => {
    const { li, wang } = talking();
    adds(wang, "next", thread("m9", said("小王", 5, "这里加一页？")));
    li.does("take", wang.back(li));
    writes(li, state => void (state.pages.next.marks[0].resolved = true));
    replies(wang, "next", "m9", said("小王", 6, "还是要加"));
    li.does("take", wang.back(li));
    expect(marksOf(li, "next")).toEqual([
      {
        ...thread("m9", said("小王", 5, "这里加一页？"), said("小王", 6, "还是要加")),
        resolved: false,
      },
    ]);
  });

  test("我答过的一串，他那边删掉了：我这里两句都还在", () => {
    const { li, wang } = talking();
    adds(wang, "next", thread("m9", said("小王", 5, "这里加一页？")));
    li.does("take", wang.back(li));
    replies(li, "next", "m9", said("小李", 7, "加"));
    removes(wang, "next", "m9");
    wang.writes(SUMMARY, "小王的");
    expect(first(li, wang.back(li))).toMatch(bare);
    expect(threads(li)["next/m9"]).toEqual(["这里加一页？", "加"]);
  });
});

describe("收进来的批注不会自己交给 AI", () => {
  const waits = (dir: string, by = "Codex") =>
    Bun.spawn([process.execPath, CLI, "wait", "--by", by, dir], { cwd: dir, stdout: "pipe" });
  const review = async (ask: Ask) => (await ask("GET", "/api/review")).body;
  const hands = async (ask: Ask, id: string, msgs: Block[]) =>
    expect((await ask("POST", "/api/ask", { id, msgs })).status).toBe(200);

  test("有 AI 在等的时候收：新来的、他回了话的，AI 一条都没接到；我再交一次它才接到", async () => {
    const { li, wang } = talking();
    writes(li, state => {
      for (const one of state.pages.summary.marks) one.to = "ai";
    });
    replies(wang, "summary", "m2", said("小王", 5, "对的，顺手把第 3 页删了"));
    adds(wang, "next", { ...thread("m9", said("小王", 6, "把这一页删了")), to: "ai" });
    const parcel = wang.back(li);
    await served(li.dir, async ask => {
      const { msgs } = marksOf(li, "summary")[1]!;
      await hands(ask, "m2", msgs);
      expect(first(li, parcel)).toMatch(with2("带来 2 条批注，在第 2、5 页"));
      const waiting = waits(li.dir);
      try {
        await until("AI 在等", async () => (await review(ask)).ai.waiting.length > 0);
        await Bun.sleep(1500);
        expect([waiting.exitCode, (await review(ask)).ai.asks.map((a: Block) => a.state)]).toEqual([
          null,
          ["waiting"],
        ]);
        expect(marksOf(li, "summary").map(({ id, to }) => [id, to])).toEqual([
          ["m1", "ai"],
          ["m2", "people"],
        ]);
        expect(marksOf(li, "next").map(({ id, to }) => [id, to])).toEqual([["m9", "people"]]);
        const { state, rev } = await review(ask);
        state.pages.next.marks[0].to = "ai";
        await ask("PUT", "/api/review", { state, md: "", rev });
        await hands(ask, "m9", state.pages.next.marks[0].msgs);
        await waiting.exited;
        expect(await new Response(waiting.stdout).text()).toContain("把这一页删了");
      } finally {
        waiting.kill();
      }
    });
  }, 60_000);

  test("AI 正在改的那一串，他的回话这时候进来：AI 照常改完回话，这一串在留言里", async () => {
    const { li, wang } = handedOut();
    const msgs = [{ by: "", ts: "2026-12-28T07:00:00.000Z", text: "标题改短" }];
    let parcel = "";
    await served(li.dir, async ask => {
      const { state, reply } = await answered(li, ask, () => {
        li.does("pack", "--by", "小李");
        const up = tempDir("forge-talk-"),
          opened = new Desk(join(up, TITLE), wang.name);
        expect(run(up, ["new", opened.dir, "--from", join(li.dir, PARCEL)]).code).toBe(0);
        replies(opened, "summary", "m1", said("小王", 9, "我觉得长一点好"));
        parcel = opened.back(li);
        expect(first(li, parcel)).toMatch(with2("带来 1 条批注，在第 2 页"));
      });
      expect([state, reply]).toEqual(["done", "改短了"]);
      const now = await review(ask);
      expect(now.state.pages.summary.marks).toEqual([
        {
          id: "m1",
          kind: "page",
          lang: "zh",
          quote: "",
          msgs: [...msgs, said("小王", 9, "我觉得长一点好")],
          resolved: false,
          to: "people",
        },
      ]);
      expect(now.replies.m1.map(({ text }: Block) => text)).toEqual(["改短了"]);
      expect(now.ai.asks).toHaveLength(1);
    });
  }, 60_000);

  test("review.md 跟着重写：还等着 AI 的在，进来的和他回了话的都不在", () => {
    const { li, wang } = talking();
    writes(li, state => {
      for (const one of state.pages.summary.marks) one.to = "ai";
      state.pages.summary.marks[0].kind = "el";
      state.pages.summary.marks[0].at = { e: "没有这一块", tag: "div", text: "旧标题" };
    });
    replies(wang, "summary", "m2", said("小王", 5, "对的"));
    adds(wang, "next", thread("m9", said("小王", 6, "把这一页删了")));
    li.does("take", wang.back(li));
    const md = li.text(REVIEW);
    expect(md).toStartWith("# 批注：云杉咖啡 2027 年开店计划\n\n## 第 2 页 summary\n\n- 编号 m1｜");
    expect(md).toContain("块 没有这一块「旧标题」（现在的稿子里找不到这个位置了）");
    expect(md).toContain("：标题短一点\n");
    for (const gone of ["数对吗", "对的", "把这一页删了"]) expect(md).not.toContain(gone);
  });
});

describe("没收成的时候", () => {
  const both = () => {
    const talk = talking(),
      { li, wang } = talk;
    li.writes(SALES, "我的");
    wang.writes(SALES, "小王的");
    replies(wang, "summary", "m2", said("小王", 5, "对的"));
    return { ...talk, parcel: wang.back(li) };
  };

  test("头一次收就写了要哪一页、被拦下：批注也不留下，再收一次才进来，不重复", () => {
    const { li, parcel } = both();
    li.refused(parcel, ["sales"], "第 4 页两边都改了，没收。用小王的加 --theirs，留我的加 --mine");
    expect(refs(li.dir, RECEIVED)).toEqual([]);
    expect(first(li, parcel)).toMatch(with2("带来 1 条批注，在第 2 页"));
    expect(threads(li)["summary/m2"]).toEqual(["数对吗", "对的"]);
    li.refused(parcel, ["sales"], "第 4 页两边都改了，没收。用小王的加 --theirs，留我的加 --mine");
  });

  test("稿子里原来没有批注：被拦下以后连 review 文件夹都没多出来", () => {
    const { li, wang } = team();
    wang.writes(COVER, "小王的");
    put(wang.dir, "assets/new.svg", pic("new"));
    picture(wang.dir, COVER, "assets/new.svg");
    adds(wang, "next", thread("m9", said("小王", 6, "这里加一页？")));
    const parcel = wang.back(li);
    const before = li.kept(),
      away = join(li.dir, "assets/new.svg");
    symlinkSync("/没有这个地方/x.svg", away);
    const done = li.take(parcel, "cover");
    rmSync(away);
    expect([done.code, done.out]).toEqual([1, ""]);
    expect(done.err).toContain("assets/new.svg 收不进来");
    expect([li.kept(), existsSync(join(li.dir, "review"))]).toEqual([before, false]);
  });

  test("头一次收就写了要哪一页、收成了：批注进来，说一声", () => {
    const { li, parcel } = both();
    expect(li.takes(parcel, "sales", "--mine")).toBe(
      "留了我的 sales（第 4 页）\n带来 1 条批注，在第 2 页",
    );
    expect(threads(li)["summary/m2"]).toEqual(["数对吗", "对的"]);
    expect(li.takes(parcel, "all")).toBe("小王改的和加的页里，没有能直接收的");
  });

  test("收到一半停下：前面的收了，批注也在，说一声", () => {
    const { li, wang } = talking();
    for (const page of [COVER, STORES]) wang.writes(page, "小王的");
    put(wang.dir, "assets/new.svg", pic("new"));
    picture(wang.dir, STORES, "assets/new.svg");
    replies(wang, "summary", "m2", said("小王", 5, "对的"));
    const parcel = wang.back(li);
    symlinkSync("/没有这个地方/x.svg", join(li.dir, "assets/new.svg"));
    const done = li.take(parcel, "all");
    expect([done.code, done.out]).toEqual([1, "收了 cover（第 1 页）\n带来 1 条批注，在第 2 页\n"]);
    expect(threads(li)["summary/m2"]).toEqual(["数对吗", "对的"]);
  });

  test("没收成的那一小会儿里我也写了一条批注：我写的留着，收到的那一份和它的批注也留着", async () => {
    const { li, wang } = team();
    wang.writes(COVER, "小王的");
    put(wang.dir, "assets/new.svg", pic("new"));
    picture(wang.dir, COVER, "assets/new.svg");
    adds(wang, "next", thread("m9", said("小王", 6, "这里加一页？")));
    const parcel = wang.back(li);
    symlinkSync("/没有这个地方/x.svg", join(li.dir, "assets/new.svg"));
    const child = Bun.spawn([process.execPath, CLI, "take", parcel, "cover", "--by", "小李"], {
      cwd: li.dir,
      stdout: "pipe",
      stderr: "pipe",
    });
    await until("批注先进来了", async () => existsSync(join(li.dir, COMMENTS)));
    adds(li, "next", thread("m10", said("小李", 7, "我刚写的")));
    expect(await child.exited).toBe(1);
    expect(Object.keys(threads(li))).toEqual(["next/m9", "next/m10"]);
    expect(refs(li.dir, RECEIVED)).toHaveLength(1);
    expect(first(li, parcel)).toMatch(bare);
  });

  test("我的批注文件写坏了，或者是指到外面的链接：带着批注的不收，什么都不写；不带批注的照样收", () => {
    const { li, wang } = team();
    wang.writes(SUMMARY, "小王的");
    const plain = wang.back(li);
    adds(wang, "next", thread("m9", said("小王", 6, "这里加一页？")));
    const parcel = wang.back(li);
    put(li.dir, COMMENTS, "{");
    const refused = (sentence: string) => {
      const before = li.kept(),
        done = li.take(parcel);
      expect([done.code, done.out]).toEqual([1, ""]);
      expect(done.err).toContain(sentence);
      expect(li.kept()).toEqual(before);
    };
    refused("review/comments.json 写坏了，不是合法的 JSON");
    expect(first(li, plain)).toMatch(bare);

    const linked = team().li,
      away = tempDir("forge-talk-");
    mkdirSync(join(linked.dir, "review"));
    symlinkSync(join(away, "c.json"), join(linked.dir, COMMENTS));
    writeFileSync(join(linked.dir, parcel), readFileSync(join(li.dir, parcel)));
    const done = linked.take(parcel);
    expect([done.code, done.err]).toEqual([
      1,
      "没写：review/comments.json 是个链接，或者在链接里，指到稿子目录外面。把链接换成真的文件或文件夹，再试一次\n",
    ]);
    expect([existsSync(join(away, "c.json")), refs(linked.dir, RECEIVED)]).toEqual([false, []]);
  });

  test("我的批注还是旧格式：不动它，说先在网页上打开一次", () => {
    const { li, wang } = team();
    adds(wang, "next", thread("m9", said("小王", 6, "这里加一页？")));
    const parcel = wang.back(li);
    put(
      li.dir,
      COMMENTS,
      JSON.stringify({ pages: { summary: { status: "revise", note: "太满" } } }),
    );
    for (const what of [[], ["all"]])
      li.refused(
        parcel,
        what,
        "这份稿子的批注还是旧格式，小王带来的批注加不进去。先在网页上打开这份稿子，批注会换成新格式，再收一次",
      );
  });

  test("收他加的那一页时批注文件写坏了：页也不收，改好再收，页和批注一起来", () => {
    const { li, wang } = team();
    wang.adds(APPENDIX, "附录");
    adds(wang, "appendix", thread("m9", said("小王", 6, "这页要不要")));
    const parcel = wang.back(li);
    li.does("take", parcel);
    put(li.dir, COMMENTS, "{");
    const before = li.sources(),
      done = li.take(parcel, "appendix");
    expect([done.code, done.out]).toEqual([1, ""]);
    expect(done.err).toContain("review/comments.json 写坏了");
    expect([li.sources(), li.history(), li.text(COMMENTS)]).toEqual([before, [], "{"]);
    put(li.dir, COMMENTS, "{}");
    expect(li.takes(parcel, "appendix")).toBe("收了 appendix（第 6 页），带着 1 条批注");
  });
});
