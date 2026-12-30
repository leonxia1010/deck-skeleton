import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Manifest, readParcel } from "../../src/forge/parcel.ts";
import { builtConfig, cleanUp, spawn, tempDir, until } from "../harness.ts";
import { COVER, Desk, NEXT, RECEIVED, SALES, served, STORES, SUMMARY, team } from "./desks.ts";
import { bulky, cramped, deck, deckIn, GIVEN, put, refs, run, TITLE } from "./parcels.ts";
import { type Block, DECK, idsOf, named, ownRepo, rewrite } from "./service.ts";

afterAll(cleanUp);

const FILE = `${TITLE}-写批注.html`,
  SENT = `${TITLE}-王总的批注.deck`,
  COMMENTS = "review/comments.json",
  NOT_MINE = "这些批注不是写在这份稿子导出的网页上的，没收。在当初导出那个网页的那份稿子里收",
  NOTHING_NEW = "王总发回的文件里没有新的批注";

const at = (minute: number) => new Date(Date.UTC(2026, 11, 29, 2, minute)).toISOString();
const said = (minute: number, text: string, by = "王总") => ({ by, ts: at(minute), text });
const thread = (id: string, minute: number, text: string, more: Block = {}): Block => ({
  id,
  kind: "page",
  lang: "zh",
  quote: "",
  msgs: [said(minute, text)],
  to: "people",
  ...more,
});
const stateOf = (pages: Record<string, Block[]>, all: Block[] = []): Block => ({
  v: 2,
  deck: "",
  pages: Object.fromEntries(Object.entries(pages).map(([page, marks]) => [page, { marks }])),
  all,
  choices: {},
});

type Mark = { base: string; by: string; ts: string; title: string; skeleton: string };
const pageOf = (dir: string, file = FILE) => readFileSync(join(dir, file), "utf8");
const markIn = (html: string) => builtConfig(html).review as Mark;
const slides = (html: string) =>
  html.slice(html.indexOf('<div id="stage">'), html.indexOf('<div id="ov">'));

const mine = (prepare?: (dir: string) => void) => new Desk(deck(prepare), "小李");
function exported(li: Desk, ...args: string[]): Mark {
  li.does("build", "--review", "--by", "小李", ...args);
  return markIn(pageOf(li.dir));
}
function sent(li: Desk, mark: Mark, comments: Block, more: Partial<Manifest["header"]> = {}) {
  const manifest = {
    header: {
      v: 1,
      kind: "comments",
      ts: at(30),
      by: "王总",
      title: mark.title,
      skeleton: mark.skeleton,
      base: mark.base,
      baseBy: mark.by,
      after: [],
      ...more,
    },
    tree: {},
    comments,
  };
  writeFileSync(join(li.dir, SENT), JSON.stringify(manifest));
  return SENT;
}
const marksOf = (li: Desk): Record<string, string[]> => {
  const { all, pages } = li.json(COMMENTS);
  return Object.fromEntries(
    [["", all], ...Object.entries(pages as Block).map(([name, page]) => [name, page.marks])].map(
      ([name, marks]) => [
        name,
        marks.map((one: Block) => one.msgs.map((m: Block) => m.text)).flat(),
      ],
    ),
  );
};
const everyThread = (li: Desk): Block[] => {
  const { all, pages } = li.json(COMMENTS);
  return [...all, ...Object.values(pages as Block).flatMap(page => page.marks)];
};

const LEAKS = {
  页: "只给内部看的一页",
  页名: "margin-talk",
  隐藏的页: "藏起来的一页",
  隐藏的页名: "put-aside",
  节名: "内部讨论这一节",
  块: "内部才看的一块",
  组里的块: "组里内部才看的字",
  母版上的块: "母版上内部才看的字",
  版式上的块: "版式上内部才看的字",
  没用上的版式: "没有一页在用的版式",
  没用上的版式里的字: "没用上的版式里的字",
  页外的块: "放在页外的一块",
  讲稿: "内部才念的一句",
  页外图: "parked-picture",
  别的版本的名字: "董事会过目版",
  别的版本: "boardroom",
  另一个方案: "没在用的另一个方案",
  批注: "这份批注不能出去",
  写批注的人: "老赵本人",
  AI回的话: "AI 回过的一句",
  改动历史: "改过这一处的钱工",
  给它稿子的人: "发来稿子的孙工",
  存批注的旧编号: "mk-secret",
} as const;
const JUST_NOTES = ["讲稿"] as const;

function secretive(dir: string): void {
  const both = (raw: Block, block: Block) => {
    for (const lang of ["zh", "en"]) raw[lang].blocks.push(structuredClone(block));
  };
  const box = (id: string, tbox: string, more: Block = {}) => ({
    id,
    tbox,
    bbox: [60, 400, 200, 30],
    ...more,
  });
  const only = { for: ["internal"] };
  rewrite(dir, SUMMARY, raw => {
    both(raw, box("ours", LEAKS.块, only));
    both(raw, box("away", LEAKS.页外的块, { bbox: [1000, 10, 200, 40] }));
    both(raw, {
      id: "pair",
      bbox: [60, 440, 300, 40],
      group: [box("in-1", "组里大家都看的字"), box("in-2", LEAKS.组里的块, only)],
    });
    both(raw, {
      id: "jump",
      tbox: { runs: [{ text: "跳过去", href: `#${LEAKS.页名}` }] },
      bbox: [400, 400, 100, 30],
    });
    raw.zh.notes.push({ text: LEAKS.讲稿, ...only });
    raw.layout = "带角标";
  });
  rewrite(dir, STORES, raw => {
    raw.zh.blocks.push({
      id: "away-pic",
      image: `assets/${LEAKS.页外图}.svg`,
      bbox: [1100, 0, 100, 100],
    });
  });
  put(
    dir,
    `assets/${LEAKS.页外图}.svg`,
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1" id="${LEAKS.页外图}"/>`,
  );
  const side = (words: string) => ({
    title: words,
    blocks: [{ id: "title", tbox: words, bbox: [56, 52, 800, 36] }],
  });
  const page = (file: string, more: Block, words: string) =>
    put(dir, file, `${JSON.stringify({ ...more, zh: side(words), en: side(words) }, null, 2)}\n`);
  page(`pages/06-${LEAKS.页名}.forge`, { ...only, section: LEAKS.节名 }, LEAKS.页);
  page(`pages/07-${LEAKS.隐藏的页名}.forge`, { hidden: true }, LEAKS.隐藏的页);
  page("pages/stores~2.forge", {}, LEAKS.另一个方案);
  rewrite(dir, DECK, raw => {
    for (const lang of ["zh", "en"])
      raw.master[lang].push(box("m-ours", LEAKS.母版上的块, { ...only, bbox: [60, 10, 200, 20] }));
    const layer = (...blocks: Block[]) => ({ zh: blocks, en: structuredClone(blocks) });
    raw.layouts = {
      带角标: layer(
        box("l-all", "角标", { bbox: [300, 10, 60, 20] }),
        box("l-ours", LEAKS.版式上的块, { ...only, bbox: [400, 10, 200, 20] }),
      ),
      [LEAKS.没用上的版式]: layer(box("l-idle", LEAKS.没用上的版式里的字)),
    };
  });
  rewrite(dir, "deck.json", raw => {
    raw.versions = {
      external: { name: "客户看的", audience: "external", notes: false },
      internal: { name: "自己人看的", audience: "internal", notes: "internal" },
      [LEAKS.别的版本]: { name: LEAKS.别的版本的名字, audience: LEAKS.别的版本, notes: false },
    };
  });
  put(
    dir,
    COMMENTS,
    JSON.stringify(
      stateOf({
        summary: [
          thread(LEAKS.存批注的旧编号, 1, LEAKS.批注, {
            msgs: [said(1, LEAKS.批注, LEAKS.写批注的人)],
          }),
        ],
      }),
    ),
  );
  put(
    dir,
    "review/replies.json",
    JSON.stringify({ [LEAKS.存批注的旧编号]: [{ by: "AI", ts: at(2), text: LEAKS.AI回的话 }] }),
  );
  put(
    dir,
    "review/changes.json",
    JSON.stringify({
      v: 2,
      applied: [
        {
          id: "c1",
          ts: at(3),
          by: LEAKS.改动历史,
          file: SUMMARY,
          op: "text",
          what: "改字",
          patch: { touches: [], cuts: [] },
        },
      ],
      undone: [],
    }),
  );
  put(
    dir,
    "review/from.json",
    JSON.stringify({
      v: 1,
      base: "a".repeat(40),
      by: LEAKS.给它稿子的人,
      ts: at(0),
      title: TITLE,
      tree: {},
      comments: null,
      sent: [],
    }),
  );
}
const packedIn = (html: string) =>
  [...html.matchAll(/;base64,([A-Za-z0-9+/=]+)/g)].map(([, body]) =>
    Buffer.from(body!, "base64").toString("utf8"),
  );
const readable = (html: string) =>
  [html, ...packedIn(html)]
    .join("\n")
    .replace(/\\u([0-9a-f]{4})/gi, (_, code) => String.fromCharCode(parseInt(code, 16)))
    .toLowerCase();
const leaked = (html: string, but: readonly string[] = []) =>
  Object.entries(LEAKS)
    .filter(([what, words]) => {
      const spelled = [words, encodeURIComponent(words)];
      return !but.includes(what) && spelled.some(one => readable(html).includes(one.toLowerCase()));
    })
    .map(([what]) => what);

describe("导出能写批注的网页", () => {
  test("这一版看不到的，整个文件里一个字都没有：页、块、讲稿、页外的东西、别的版本的名字、批注和人名", () => {
    const li = mine(secretive),
      mark = exported(li),
      html = pageOf(li.dir),
      { review: _, ...config } = builtConfig(html);
    expect(html).toContain("组里大家都看的字");
    expect(leaked(html)).toEqual([]);
    expect(slides(html)).not.toMatch(/data-(?:page-)?for=|data-off=|data-hidden|href="#/);
    expect(config).toEqual({
      id: mark.base,
      size: [1920, 1080],
      langs: ["zh", "en"],
      titles: { zh: "云杉咖啡 2027 年开店计划", en: "Spruce Coffee 2027 Store Plan" },
      pages: ["cover", "summary", "stores", "sales", "next"],
      compare: null,
      old: [],
      anchor: "data-id",
    });
  });

  test("在改的那个网页里，只给内部看的都在；批注、AI 的回话、人名、改动历史和没在用的方案不在", () => {
    const li = mine(secretive);
    li.does("build");
    const has = leaked(pageOf(li.dir, "index.html"));
    expect(Object.keys(LEAKS).filter(what => !has.includes(what))).toEqual([
      "另一个方案",
      "批注",
      "写批注的人",
      "AI回的话",
      "改动历史",
      "给它稿子的人",
      "存批注的旧编号",
    ]);
  });

  test("带上讲稿、换一个版本：只多出那一版自己能看的；对内的版本，讲稿和只给自己人的内容两样都提醒", () => {
    const li = mine(secretive);
    const said = li.does("build", "--review", "--with-notes").out;
    expect(said).toContain(
      `注意，${TITLE}-with-notes-写批注.html 里带着讲稿，对方按 N 就能看到。不想让对方看讲稿，就用不带讲稿的`,
    );
    expect(said).not.toContain("只给自己人");
    const withNotes = pageOf(li.dir, `${TITLE}-with-notes-写批注.html`);
    expect(leaked(withNotes)).toEqual([]);
    expect(withNotes).toContain("先说结论：明年开 12 家");
    li.does("build", "--review", "--version", LEAKS.别的版本);
    const other = pageOf(li.dir, `${TITLE}-${LEAKS.别的版本}-写批注.html`);
    expect(leaked(other)).toEqual([]);
    expect(other).not.toContain("客户看的");
    expect(said).not.toContain("不要发给客户");
    expect(li.does("build", "--review", "--version", "internal").out).toMatch(
      /-internal-写批注\.html 里带着讲稿，对方按 N 就能看到。不想让对方看讲稿，就用不带讲稿的。这一份带着只给自己人看的看的内容[^。\n]*，不要发给客户/,
    );
    const ours = pageOf(li.dir, `${TITLE}-internal-写批注.html`);
    expect(ours).toContain(LEAKS.讲稿);
    expect(leaked(ours).sort()).toEqual(
      ["页", "页名", "节名", "块", "组里的块", "母版上的块", "版式上的块", ...JUST_NOTES].sort(),
    );
  });

  test("页面和发出去的那一版逐字一样，多的只有写批注的程序和一个标记", () => {
    const li = mine();
    const mark = exported(li);
    li.does("build", "--final");
    const final = pageOf(li.dir, `${TITLE}.html`),
      review = pageOf(li.dir);
    expect(slides(review)).toBe(slides(final));
    expect(final).not.toContain("deck-review:");
    expect(mark).toEqual({
      base: expect.stringMatching(/^[0-9a-f]{40}$/),
      by: "小李",
      ts: expect.stringMatching(/^\d{4}-\d\d-\d\dT.*Z$/),
      title: "云杉咖啡 2027 年开店计划",
      skeleton: "dev",
      file: TITLE,
    } as unknown as Mark);
  });

  test("命令说清导出了什么、接下来怎么办；留的底里是现在的稿子", () => {
    const li = mine(),
      { out } = li.does("build", "--review", "--by", "小李"),
      { base } = markIn(pageOf(li.dir));
    expect(out).toContain(`已拼好 ${FILE}：5 页 × 2 种语言`);
    expect(out).toContain("版本：对外，不带讲稿");
    expect(out.trimEnd().split("\n").at(-1)).toBe(
      `把 ${FILE} 发给对方，用浏览器打开就能写批注。发回来的文件用 take 收`,
    );
    expect(refs(li.dir)).toEqual([GIVEN + base]);
    const kept = spawn(["git", "ls-tree", "-r", "--name-only", `${GIVEN}${base}:deck`], li.dir);
    expect(kept.out.split("\n")).toContain("deck.forge");
    li.does("build", "--review");
    expect(refs(li.dir)).toHaveLength(2);
  });

  test("块没有 id 的稿子：先补上，网页里的编号和稿子里的一样", () => {
    const li = mine(dir =>
      rewrite(dir, SUMMARY, raw => void raw.zh.blocks.forEach((b: Block) => delete b.id)),
    );
    exported(li);
    const html = pageOf(li.dir),
      ids = idsOf(li.json(SUMMARY).zh.blocks);
    expect(ids.every(id => /^b[a-z0-9]{6,}$/.test(id) && html.includes(`data-id="${id}"`))).toBe(
      true,
    );
  });

  test("从网页导出：同一个文件", () => {
    const li = mine();
    return served(li.dir, async ask => {
      const order = { kind: "review", version: "external", lang: "zh", withNotes: false };
      const started = await ask("POST", "/api/export", { ...order, by: "小李" });
      expect([started.status, started.body.error]).toEqual([200, undefined]);
      const made = await until(
        "导出完",
        async () => {
          const { body } = await ask("GET", "/api/export");
          return body.state !== "running" && body;
        },
        60,
      );
      expect(made).toMatchObject({ state: "done", kind: "review", name: FILE, ours: null });
      const html = pageOf(li.dir),
        { base, by } = markIn(html);
      expect([by, refs(li.dir)]).toEqual(["小李", [GIVEN + base]]);
      const before = li.kept();
      for (const [more, error] of [
        [{ by: 3 }, "请求里的内容不对：by 要写成文字：导出的人叫什么"],
        [{ at: "f".repeat(40) }, "请求里的内容不对：导出的是现在的样子，不写 at"],
      ] as const)
        expect(await ask("POST", "/api/export", { ...order, ...more })).toEqual({
          status: 400,
          body: { error },
        });
      expect(li.kept()).toEqual(before);
    });
  });
});

describe("导不出来的时候，什么都没写", () => {
  const holds = (dir: string) => ({
    ...new Desk(dir, "").kept(),
    git: existsSync(join(dir, ".git")),
    names: readdirSync(dir).sort(),
  });
  const noIds = (dir: string) =>
    rewrite(dir, NEXT, raw => void raw.zh.blocks.forEach((b: Block) => delete b.id));
  function refuses(dir: string, args: string[], sentence: string, code = 1): void {
    const before = holds(dir),
      done = run(dir, ["build", "--review", ...args]);
    expect([done.code, done.err.trimEnd().split("\n").at(-1)]).toEqual([code, sentence]);
    expect(holds(dir)).toEqual(before);
  }

  test("没有这个版本；这一版里一页都没有", () => {
    const dir = deck(noIds);
    refuses(
      dir,
      ["--version", "nobody"],
      "这份稿子没有叫 nobody 的版本。有的是：internal、external",
    );
    const hidden = deck(at => {
      noIds(at);
      for (const file of [COVER, SUMMARY, STORES, SALES, NEXT])
        rewrite(at, file, raw => void (raw.for = ["internal"]));
    });
    refuses(hidden, [], "这一版里一页都没有：所有页面都隐藏了，或标成了只给别的版本看");
  });

  test("拼出来的网页里还留着版本标记", () => {
    const dir = deck(at => {
      noIds(at);
      rewrite(at, SUMMARY, raw => void (raw.zh.blocks[0].tbox = "这里写着 data-for=internal"));
    });
    refuses(dir, [], "这一版拼出来的网页里还留着版本标记（data-for）或页面外面的东西，没出文件");
  });

  test("稿子文件夹在另一个 git 仓库里面，或者仓库是 SHA-256 的", () => {
    const up = tempDir("forge-review-");
    ownRepo(up);
    const dir = deckIn(up, noIds);
    refuses(
      dir,
      [],
      "稿子文件夹放在另一个 git 仓库里面，导不出能写批注的网页。把稿子文件夹挪到那个仓库外面再导出",
    );
    expect(refs(up, "refs/")).toEqual([]);
    const other = deck(at => {
      noIds(at);
      spawn(["git", "init", "-q", "--object-format=sha256"], at);
    });
    refuses(
      other,
      [],
      "这份稿子的 git 仓库是 SHA-256 格式的，导不出能写批注的网页：两份稿子要靠编号认出同一份内容，只认 SHA-1 格式。把稿子文件夹里的 .git 挪到别处再导出，会新建一个 SHA-1 的仓库；以前的存档留在挪走的 .git 里，这份稿子里不再有",
    );
  });

  test("要写的地方是个文件夹；写到一半写不下去", () => {
    const dir = deck(at => {
      noIds(at);
      put(at, `${FILE}/里面.txt`, "占着");
    });
    refuses(dir, [], `写不了 ${join(dir, FILE)}：这是一个文件夹。把它改名或挪走，再试一次`);
    const full = deck(bulky),
      done = cramped(full, ["build", "--review"], 40);
    expect([done.code, done.err]).toEqual([
      1,
      expect.stringContaining(`写不了 ${join(full, FILE)}：`),
    ]);
    expect([refs(full), readdirSync(full).filter(name => /\.(html|tmp)$/.test(name))]).toEqual([
      [],
      [],
    ]);
  });

  test("和别的写法放在一起说不通的：说用法", () => {
    const dir = deck(noIds);
    for (const [args, why] of [
      [["--at", "上周"], "--review 导出的是现在的样子，不和 --at 一起写"],
      [["--by"], "Option '--by <value>' argument missing"],
    ] as const)
      refuses(dir, [...args], why, 2);
    const before = holds(dir),
      alone = run(dir, ["build", "--by", "小李"]);
    expect([alone.code, alone.err.trimEnd().split("\n").at(-1)]).toEqual([
      2,
      "--by 和 --review 一起写",
    ]);
    expect(holds(dir)).toEqual(before);
  });
});

describe("把写好的批注收进来", () => {
  const five = stateOf(
    {
      summary: [
        thread("m1", 1, "标题短一点", {
          kind: "el",
          at: { e: "title", tag: "div", text: "2027 年开 12 家店，重心放在华东" },
          quote: "2027 年开 12 家店，重心放在华东",
        }),
        thread("m2", 2, "数对吗"),
      ],
      next: [thread("m3", 3, "加一行联系人"), thread("m4", 4, "日期错了")],
    },
    [thread("m5", 5, "整体很好", { kind: "deck" })],
  );
  const FIVE = "收到王总的 5 条批注，在第 2、5 页";

  test("命令和网页说同一句话，都记成留言；再收一次一条不多", async () => {
    const li = mine(),
      mark = exported(li),
      file = sent(li, mark, five);
    expect(li.does("take", file).out).toBe(`${FIVE}\n`);
    expect(marksOf(li)).toEqual({
      "": ["整体很好"],
      summary: ["标题短一点", "数对吗"],
      next: ["加一行联系人", "日期错了"],
    });
    expect(everyThread(li).every(one => one.to === "people" && !one.resolved)).toBe(true);
    const after = li.kept();
    expect(li.does("take", file).out).toBe(`${NOTHING_NEW}\n`);
    expect(li.kept()).toEqual(after);

    const other = mine(),
      again = sent(other, exported(other), five);
    await served(other.dir, async ask => {
      const send = () => ask("POST", "/api/receive", readFileSync(join(other.dir, again)));
      const first = await send();
      expect(first.status).toBe(200);
      expect(first.body).toMatchObject({
        told: [FIVE],
        by: "王总",
        rows: [],
        fresh: true,
        comments: { added: 5, pages: ["next", "summary"], dropped: 0 },
      });
      const kept = other.kept();
      expect((await send()).body).toMatchObject({ told: [NOTHING_NEW], fresh: false });
      expect(other.kept()).toEqual(kept);
      expect((await ask("GET", "/api/archives")).body.received).toEqual([]);
    });
    expect(marksOf(other)).toEqual(marksOf(li));
    expect(other.does("take").out).toBe("没有等着收的\n");
  });

  test("导出以后那一页挪了位置、改了字、块换了地方：批注还在它的页和它的块上", () => {
    const li = mine(),
      mark = exported(li);
    spawn(["mv", SUMMARY, "pages/09-summary.forge"], li.dir);
    rewrite(li.dir, "pages/09-summary.forge", raw => {
      const title = named(raw.zh.blocks, "title");
      Object.assign(title, { tbox: "改过的标题", bbox: [100, 300, 600, 40] });
      raw.zh.blocks.reverse();
    });
    expect(li.does("take", sent(li, mark, five)).out).toBe("收到王总的 5 条批注，在第 4、5 页\n");
    expect(li.json(COMMENTS).pages.summary.marks[0].at.e).toBe("title");
    expect(li.text("review/review.md")).not.toContain("找不到这个位置");
  });

  test("那一页删掉了：批注在删掉的页下面，不丢", () => {
    const li = mine(),
      mark = exported(li);
    li.drops(SUMMARY);
    expect(li.does("take", sent(li, mark, five)).out).toBe(
      "收到王总的 5 条批注，在第 4 页和删掉的页\n",
    );
    expect(marksOf(li).summary).toEqual(["标题短一点", "数对吗"]);
  });

  test("他又写了两条再发：只多那两条；我删掉的一串不回来", () => {
    const li = mine(),
      mark = exported(li);
    li.does("take", sent(li, mark, five));
    rewrite(li.dir, COMMENTS, raw => void raw.pages.summary.marks.shift());
    const more = structuredClone(five);
    more.pages.next.marks[0].msgs.push(said(8, "电话也写上"));
    more.pages.cover = { marks: [thread("m6", 9, "封面的图太暗")] };
    expect(li.does("take", sent(li, mark, more, { ts: at(40) })).out).toBe(
      "收到王总的 2 条批注，在第 1、5 页\n",
    );
    expect(marksOf(li)).toEqual({
      "": ["整体很好"],
      summary: ["数对吗"],
      next: ["加一行联系人", "电话也写上", "日期错了"],
      cover: ["封面的图太暗"],
    });
  });

  test("两个人看同一个网页，编号碰巧一样：两边的都在；先收过的那个人再发，我删掉的不回来，他又补了一句的才回来", () => {
    const li = mine(),
      mark = exported(li),
      zhao = (minute: number, text: string) => ({
        ...thread("m2", minute, text),
        msgs: [said(minute, text, "赵总")],
      }),
      from = (comments: Block, more: Block) => li.does("take", sent(li, mark, comments, more)).out,
      his = stateOf({ summary: [zhao(6, "这一页太满")] });
    expect(from(five, {})).toBe(`${FIVE}\n`);
    expect(from(five, {})).toBe(`${NOTHING_NEW}\n`);
    expect(from(his, { by: "赵总", ts: at(31) })).toBe("收到赵总的 1 条批注，在第 2 页\n");
    expect(marksOf(li).summary).toEqual(["标题短一点", "数对吗", "这一页太满"]);
    expect(new Set(everyThread(li).map(one => one.id)).size).toBe(6);

    rewrite(li.dir, COMMENTS, raw => void raw.pages.summary.marks.splice(1, 2));
    expect(from(five, {})).toBe(`${NOTHING_NEW}\n`);
    expect(from(five, { ts: at(40) })).toBe(`${NOTHING_NEW}\n`);
    expect(from(his, { by: "赵总", ts: at(41) })).toBe("赵总发回的文件里没有新的批注\n");
    expect(marksOf(li).summary).toEqual(["标题短一点"]);

    his.pages.summary.marks[0].msgs.push(said(9, "删掉一半", "赵总"));
    expect(from(his, { by: "赵总", ts: at(42) })).toBe("收到赵总的 1 条批注，在第 2 页\n");
    expect(marksOf(li).summary).toEqual(["标题短一点", "这一页太满", "删掉一半"]);
  });

  test("写在别的稿子的网页上的：不收，什么都没写；没有仓库的稿子里也不建", async () => {
    const li = mine(),
      other = mine(),
      file = sent(li, exported(other), five);
    li.refused(file, [], NOT_MINE);
    expect(existsSync(join(li.dir, ".git"))).toBe(false);
    exported(li);
    li.refused(file, [], NOT_MINE);
    await served(li.dir, async ask => {
      const before = li.kept();
      expect(await ask("POST", "/api/receive", readFileSync(join(li.dir, file)))).toEqual({
        status: 409,
        body: { error: NOT_MINE },
      });
      expect(li.kept()).toEqual(before);
    });
  });

  test("写了要收哪几页：这个文件里没有页，什么都没写", () => {
    const li = mine(),
      file = sent(li, exported(li), five);
    li.refused(
      file,
      ["summary"],
      `这个文件里只有批注，没有页可收。去掉后面写的那几样，再收一次：take ${file}`,
    );
  });

  test("新骨架上写的：先升级，什么都没写", () => {
    const li = mine(dir => put(dir, "skeleton/VERSION", "v0.25.0\n")),
      mark = exported(li);
    li.refused(
      sent(li, mark, five, { skeleton: "v9.9.0" }),
      [],
      "这个文件是用骨架 v9.9.0 做的，这份稿子是 v0.25.0，会读错。先把骨架升级，再收一次",
    );
  });

  test("手写的文件，写着这份稿子给过的编号：网页上没有的页不收，说出几串；名字和字里的控制符不原样留下", () => {
    const li = mine(secretive),
      { base, ...rest } = exported(li);
    rmSync(join(li.dir, "review"), { recursive: true });
    const ESC = "\u001b[31m",
      long = "长".repeat(200);
    const state = stateOf({
      "summary": [
        thread("ok", 1, `红字${ESC}\u0007`, { msgs: [said(1, `红字${ESC}`, `${ESC}${long}`)] }),
        thread("坏 编号", 2, "编号不对"),
        { id: "torn", kind: "el" },
      ],
      [LEAKS.页名]: [thread("a", 3, "不该知道有这一页")],
      [`没有的${ESC}页`]: [thread("b", 4, "没有这一页")],
      "../../deck": [thread("c", 5, "想写到外面")],
      "constructor": [thread("d", 6, "碰巧是个内置的名字")],
    });
    state.choices = { summary: "old" };
    const { out } = li.does("take", sent(li, { base, ...rest }, state, { by: `王${ESC}总` }));
    expect(out).toBe(
      [
        "收到王\\x1b[31m总的 1 条批注，在第 2 页",
        "有 4 串批注写在那个网页上没有的页，没收进来",
        "有 2 串批注写坏了，没收进来",
        "",
      ].join("\n"),
    );
    const kept = li.text(COMMENTS);
    expect(Object.keys(li.json(COMMENTS).pages)).toEqual(["summary"]);
    expect(li.json(COMMENTS).choices).toEqual({});
    expect(kept).not.toMatch(/\\u001b|\\u0007/);
    const [{ msgs }] = li.json(COMMENTS).pages.summary.marks;
    expect(msgs).toEqual([
      { by: `\\x1b[31m${"长".repeat(75)}…`, ts: at(1), text: "红字\\x1b[31m" },
    ]);
    expect(existsSync(join(li.dir, "..", "deck.forge"))).toBe(false);
  });

  test("手写的批注文件说自己接着同事发回的那一份：那一份还在等着收", () => {
    const { li, wang } = team();
    wang.writes(SUMMARY, "小王的");
    li.does("take", wang.back(li));
    const waits = li.does("take").out,
      [ref] = refs(li.dir, RECEIVED);
    expect(waits).toContain("summary");
    li.does("take", sent(li, exported(li), five, { after: [ref!.slice(RECEIVED.length)] }));
    expect(li.does("take").out).toBe(waits);
  });

  test("只有批注的那一份不会被当成一份改动：看不了、收不了页、不算没定的", async () => {
    const li = mine(),
      file = sent(li, exported(li), five);
    li.does("take", file);
    const [ref] = refs(li.dir, RECEIVED),
      id = ref!.slice(RECEIVED.length);
    expect(readParcel(readFileSync(join(li.dir, file))).id).toBe(id);
    await served(li.dir, async ask => {
      const before = li.kept();
      expect((await ask("GET", `/api/received?id=${id}`)).status).toBe(409);
      const took = await ask("POST", "/api/take", {
        id,
        items: [{ item: "page/summary" }],
        side: "theirs",
      });
      expect(took.status).toBe(409);
      expect(li.kept()).toEqual(before);
    });
  });
});

describe("批注加起来超过 32 MB", () => {
  const MOST = 2 ** 25,
    TOO_MANY = "这个文件带的批注太多，没打开。批注最多 32 MB，让对方删掉用不着的，再发一次";
  function fileOf(li: Desk, mark: Mark, bytes: number): string {
    const holding = (text: string) => sent(li, mark, stateOf({ summary: [thread("m1", 1, text)] }));
    const empty = statSync(join(li.dir, holding(""))).size;
    return holding("a".repeat(bytes - empty));
  }

  test("正好 32 MB 的批注文件读得进来；多一个字节，命令和网页都不收，什么都没写", async () => {
    const li = mine(),
      mark = exported(li),
      fits = readFileSync(join(li.dir, fileOf(li, mark, MOST)));
    expect(readParcel(fits).manifest.header.by).toBe("王总");
    const file = fileOf(li, mark, MOST + 1);
    li.refused(file, [], TOO_MANY);
    await served(li.dir, async ask => {
      const before = li.kept();
      expect(await ask("POST", "/api/receive", readFileSync(join(li.dir, file)))).toEqual({
        status: 409,
        body: { error: TOO_MANY },
      });
      expect(li.kept()).toEqual(before);
    });
  });
});
