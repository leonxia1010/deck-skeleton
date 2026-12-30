import { afterAll, describe, expect, test } from "bun:test";
import {
  copyFileSync,
  existsSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { type Manifest, readParcel, writeParcel } from "../../src/forge/parcel.ts";
import { cleanUp, type Done, spawn, tempDir } from "../harness.ts";
import {
  type Ask,
  answered,
  copied,
  COVER,
  Desk,
  handedOut,
  LOGO,
  NEXT,
  pic,
  RECEIVED,
  SALES,
  served,
  STORES,
  SUMMARY,
  team,
  twin,
} from "./desks.ts";
import {
  altered,
  CLI,
  damage,
  deckIn,
  type Env,
  PARCEL,
  picture,
  put,
  refs,
  relist,
  run,
} from "./parcels.ts";
import { type Block, named, rewrite } from "./service.ts";

afterAll(cleanUp);

const LINE = "refs/deck-archive/main";
const WHEN = "\\d\\d-\\d\\d \\d\\d:\\d\\d";

describe("同一份拷贝发回不止一次", () => {
  test("第二次发回：他又改的列出来，上次收过、没再动的不再问；旧的那一份不再列", () => {
    const { li, wang } = team();
    wang.writes(SUMMARY, "小王第一版");
    wang.writes(SALES, "小王改的销售额");
    const first = wang.back(li);
    expect(li.takes(first, "summary")).toBe("收了 summary（第 2 页）");
    expect(li.takes(first, "sales", "--mine")).toBe("留了我的 sales（第 4 页）");
    expect(li.list(first)).toEqual(["summary ✓ 第 2 页，收了", "sales ✓ 第 4 页，没收"]);
    li.writes(NEXT, "我改的下一步");
    wang.writes(SUMMARY, "小王第二版");
    const second = wang.back(li);
    expect(li.list(second)).toEqual(["summary 第 2 页，小王改了", "sales ✓ 第 4 页，没收"]);
    expect(li.takes(second, "summary")).toBe("收了 summary（第 2 页）");
    expect([li.title(SUMMARY), li.title(NEXT)]).toEqual(["小王第二版", "我改的下一步"]);

    const older = new RegExp(`^小王后来又发过一份（${WHEN}），这一份里有的那一份都有$`, "m");
    expect(li.does("take", first).out).toMatch(older);
    expect(li.list(first)).toEqual([]);
    const before = li.kept(),
      late = li.take(first, "sales", "--theirs");
    expect([late.code, late.err]).toEqual([1, expect.stringMatching(older)]);
    expect(li.kept()).toEqual(before);
  });

  test("先收了新的，再拿旧的来：说一句他后来又发过，不列", () => {
    const { li, wang } = team();
    wang.writes(SUMMARY, "小王第一版");
    const first = wang.back(li);
    wang.writes(SUMMARY, "小王第二版");
    const second = wang.back(li);
    li.takes(second, "summary");
    expect(li.does("take", first).out).toStartWith("小王后来又发过一份（");
    expect(li.title(SUMMARY)).toBe("小王第二版");
    expect(li.list(second)).toEqual(["summary ✓ 第 2 页，收了"]);
  });

  test("收过以后我又改了，他也又改了：两边都改了", () => {
    const { li, wang } = team();
    wang.writes(SUMMARY, "小王第一版");
    li.takes(wang.back(li), "summary");
    li.writes(SUMMARY, "我接着改的");
    wang.writes(SUMMARY, "小王第二版");
    expect(li.list(wang.back(li))).toEqual(["summary 第 2 页，两边都改了"]);
  });
});

describe("几位同事", () => {
  test("两位同事改了不同的页：各收各的，互不影响", () => {
    const { li, wang, chen } = team();
    wang.writes(SUMMARY, "小王的");
    chen.writes(SALES, "小陈的");
    const [his, hers] = [wang.back(li), chen.back(li)];
    li.takes(his, "all");
    expect(li.list(hers)).toEqual(["sales 第 4 页，小陈改了"]);
    li.takes(hers, "all");
    expect([li.title(SUMMARY), li.title(SALES)]).toEqual(["小王的", "小陈的"]);
    expect(li.list(his)).toEqual(["summary ✓ 第 2 页，收了"]);
  });

  test("一份拷贝发过以后被复制成两份：谁也不盖谁，都改了的那一页要选", () => {
    const { li, wang } = team();
    wang.writes(SUMMARY, "分开以前");
    li.takes(wang.back(li), "summary");
    const other = new Desk(copied(wang.dir), "小王的另一台");
    wang.writes(SUMMARY, "这一台改的");
    other.writes(SUMMARY, "另一台改的");
    const [one, two] = [wang.back(li), other.back(li)];
    li.takes(one, "summary");
    expect(li.list(two)).toEqual(["summary 第 2 页，两边都改了"]);
    expect(li.list(one)).toEqual(["summary ✓ 第 2 页，收了"]);
  });

  test("一位同事的文件里写着自己接在另一位的后面：两份都列，各收各的", async () => {
    const { li, wang, chen } = team();
    chen.writes(SUMMARY, "小陈的");
    wang.writes(STORES, "小王的");
    const [hers, his] = [chen.back(li), wang.back(li)],
      { manifest, bytes } = readParcel(readFileSync(join(li.dir, his)));
    manifest.header.after = [readParcel(readFileSync(join(li.dir, hers))).id];
    writeFileSync(join(li.dir, his), writeParcel(manifest, bytes));
    expect(li.list(hers)).toEqual(["summary 第 2 页，小陈改了"]);
    expect(li.list(his)).toEqual(["stores 第 3 页，小王改了"]);
    const waits = li.does("take").out;
    expect(waits).toContain("summary     第 2 页，小陈改了");
    expect(waits).toContain("stores      第 3 页，小王改了");
    await served(li.dir, async ask => {
      const file = new Uint8Array(readFileSync(join(li.dir, hers))),
        { body } = await ask("POST", "/api/receive", file);
      expect([body.newer, body.rows.length]).toEqual([null, 1]);
    });
    expect(li.takes(hers, "summary")).toBe("收了 summary（第 2 页）");
    expect(li.takes(his, "stores")).toBe("收了 stores（第 3 页）");
    expect([li.title(SUMMARY), li.title(STORES)]).toEqual(["小陈的", "小王的"]);
  });

  test("写着自己接在另一位后面的文件，借不到那一位定过的事：同一页还是两边都改了", () => {
    const { li, wang, chen } = team();
    chen.writes(SUMMARY, "小陈的");
    wang.writes(SUMMARY, "小王的");
    const [hers, his] = [chen.back(li), wang.back(li)],
      { manifest, bytes } = readParcel(readFileSync(join(li.dir, his)));
    manifest.header.after = [readParcel(readFileSync(join(li.dir, hers))).id];
    writeFileSync(join(li.dir, his), writeParcel(manifest, bytes));
    expect(li.takes(hers, "summary")).toBe("收了 summary（第 2 页）");
    expect(li.list(his)).toEqual(["summary 第 2 页，两边都改了"]);
    li.take(his, "all");
    expect(li.title(SUMMARY)).toBe("小陈的");
    expect(li.history().map(({ take }) => take?.from)).toEqual([
      readParcel(readFileSync(join(li.dir, hers))).id,
    ]);
  });

  test("同一份拷贝，第二次发回换了个名字：两份都列", () => {
    const { li, wang } = team();
    wang.writes(SUMMARY, "小王的");
    const first = wang.back(li),
      renamed = new Desk(wang.dir, "王五");
    renamed.writes(STORES, "王五的");
    const second = renamed.back(li);
    expect(li.list(second)).toEqual(["summary 第 2 页，王五改了", "stores 第 3 页，王五改了"]);
    expect(li.list(first)).toEqual(["summary 第 2 页，小王改了"]);
    li.takes(second, "all");
    expect(li.list(first)).toEqual([]);
    expect(li.does("take").out).toBe("没有等着收的\n");
  });
});

describe("加的页", () => {
  test("两边各加了一页，名字一样：他的换个名字进来，我的不动；撤掉再收还是那个名字", async () => {
    const { li, wang } = team();
    wang.adds("pages/06-appendix.forge", "小王的附录");
    li.adds("pages/06-appendix.forge", "我的附录");
    const parcel = wang.back(li),
      mine = li.sources();
    expect(li.list(parcel)).toEqual(["appendix 小王加的「小王的附录」"]);
    expect(li.takes(parcel, "appendix")).toBe("收了 appendix（第 6 页，在这里叫 appendix-2）");
    const landed = li.sources();
    expect(li.pages().slice(5)).toEqual(["06-appendix-2.forge", "07-appendix.forge"]);
    expect(li.title("pages/07-appendix.forge")).toBe("我的附录");
    expect(await li.labels()).toEqual(["小王加的「小王的附录」"]);
    await li.undoes();
    expect(li.sources()).toEqual(mine);
    expect(li.list(parcel)).toEqual(["appendix 小王加的「小王的附录」"]);
    li.takes(parcel, "appendix");
    expect(li.sources()).toEqual(landed);

    wang.writes("pages/06-appendix.forge", "小王又改的附录");
    const second = wang.back(li);
    expect(li.list(second)).toEqual(["appendix 第 6 页，小王改了"]);
    li.takes(second, "appendix");
    expect(li.pages().slice(5)).toEqual(["06-appendix-2.forge", "07-appendix.forge"]);
    expect(li.title("pages/06-appendix-2.forge")).toBe("小王又改的附录");
    expect(li.title("pages/07-appendix.forge")).toBe("我的附录");
  });

  test("他加的页换名字时让开底稿里的页名，我把那一页删了也让开：不会和那一页混成一页", () => {
    const { li, wang } = handedOut(dir => new Desk(dir, "小李").adds("pages/06-foo-2.forge", "二"));
    li.drops("pages/06-foo-2.forge");
    li.adds("pages/06-foo.forge", "我的 foo");
    wang.adds("pages/07-foo.forge", "小王的 foo");
    const parcel = wang.back(li);
    expect(li.takes(parcel, "foo")).toBe("收了 foo（第 6 页，在这里叫 foo-3）");
    expect(li.list(parcel)).toEqual(["foo ✓ 第 6 页，收了"]);
  });

  test("没收他加的页，我正好有一页同名的：他又改了还是他加的页，我的那一页不动", () => {
    const { li, wang } = team();
    wang.adds("pages/06-appendix.forge", "小王的附录");
    const first = wang.back(li);
    expect(li.takes(first, "appendix", "--mine")).toBe("没收 appendix");
    expect(li.list(first)).toEqual(["appendix ✓ 小王加的「小王的附录」，没收"]);
    expect(li.history()[0]!.file).toBe("deck.forge");
    li.adds("pages/06-appendix.forge", "我的附录");
    wang.writes("pages/06-appendix.forge", "小王又改的附录");
    const second = wang.back(li);
    expect(li.list(second)).toEqual(["appendix 小王加的「小王的附录」"]);
    li.takes(second, "appendix");
    expect(li.title("pages/07-appendix.forge")).toBe("我的附录");
    expect(li.title("pages/06-appendix-2.forge")).toBe("小王又改的附录");
  });

  test("落在他那边前一页的后面；开了新的一节，节名跟着来", () => {
    const { li, wang } = team();
    wang.adds("pages/02-z-between.forge", "插在中间");
    wang.adds("pages/06-appendix.forge", "附录", { section: "附录" });
    const parcel = wang.back(li);
    li.writes(NEXT, "我改的");
    li.takes(parcel, "all");
    expect(li.pages().map(name => name.replace(/^\d+-/, ""))).toEqual([
      "cover.forge",
      "summary.forge",
      "z-between.forge",
      "stores.forge",
      "sales.forge",
      "next.forge",
      "appendix.forge",
    ]);
    expect(li.json("pages/07-appendix.forge").section).toBe("附录");
    expect(li.history().map(c => c.take.placed)).toEqual([
      { after: "summary", theirs: null, mine: null },
      { after: "next", theirs: "附录", mine: "附录" },
    ]);
  });
});

describe("收过的页后来不在稿子里了", () => {
  const GONE = "appendix ✓ 你删掉的「附录」，收了",
    THERE = "appendix ✓ 第 6 页，收了";
  const added = () => {
    const { li, wang } = team();
    li.does("build");
    wang.adds("pages/06-appendix.forge", "附录");
    return { li, wang, parcel: wang.back(li) };
  };
  const deletes = (li: Desk, ask: Ask, page: string) =>
    ask("GET", `/api/page?file=${encodeURIComponent(page)}`).then(({ body }) =>
      ask("POST", "/api/edit", {
        op: "page-del",
        file: page,
        rev: body.rev,
        pages: li.pages().map(name => `pages/${name}`),
      }),
    );

  test("在外面删了文件的：写明那一页就再收一次，两次都在历史里；全收不带它，也不算没定", async () => {
    const { li, parcel } = added();
    li.takes(parcel, "appendix");
    li.drops("pages/06-appendix.forge");
    expect(li.list(parcel)).toEqual([GONE]);
    expect(li.does("take", parcel).out).toEndWith("都定了\n");
    expect(li.does("take").out).toBe("没有等着收的\n");
    expect(li.takes(parcel, "all")).toBe("小王改的和加的页里，没有能直接收的");
    expect(li.pages()).toHaveLength(5);

    expect(li.takes(parcel, "appendix")).toBe("收了 appendix（第 6 页）");
    expect([li.title("pages/06-appendix.forge"), li.list(parcel)]).toEqual(["附录", [THERE]]);
    expect(await li.labels()).toEqual(["小王加的「附录」", "小王加的「附录」"]);
    li.refused(
      parcel,
      ["appendix"],
      "appendix 已经定过了（收了）。要改主意，先在「改动历史」里撤掉那一条",
    );
    await li.undoes();
    expect([li.pages().length, li.list(parcel)]).toEqual([5, [GONE]]);
  });

  test("在网页上删掉的：也能写明再收；先撤删除也行", async () => {
    const { li, parcel } = added();
    li.takes(parcel, "appendix");
    await served(li.dir, async ask => {
      expect((await deletes(li, ask, "pages/06-appendix.forge")).status).toBe(200);
    });
    const deleted = twin(li);
    expect(li.list(parcel)).toEqual([GONE]);
    expect(li.takes(parcel, "appendix")).toBe("收了 appendix（第 6 页）");
    expect([li.title("pages/06-appendix.forge"), li.list(parcel)]).toEqual(["附录", [THERE]]);
    await deleted.undoes();
    expect([deleted.pages().length, deleted.list(parcel)]).toEqual([6, [THERE]]);
  });

  test("他改的一页我收了又删了：写明再收，用原来的名字回来；写 --mine 说清楚已经不在了", async () => {
    const { li, wang } = team();
    wang.writes(SUMMARY, "小王的概要");
    const parcel = wang.back(li);
    li.takes(parcel, "summary");
    li.drops(SUMMARY);
    li.refused(
      parcel,
      ["summary", "--mine"],
      "summary 收过，后来从稿子里删掉了，现在就不在稿子里。要再收，去掉 --mine",
    );
    expect(li.takes(parcel, "summary")).toStartWith("收了 summary（第 ");
    expect(li.list(parcel)).toEqual([expect.stringMatching(/^summary ✓ 第 \d 页，收了$/)]);
    expect(li.pages()).toHaveLength(5);
  });

  test("带着程序的一页：再收也要写明信得过", () => {
    const { li, wang } = team();
    put(wang.dir, "assets/web/x.js", "1;");
    wang.adds("pages/06-appendix.forge", "附录", { web: { js: "assets/web/x.js" } });
    const parcel = wang.back(li);
    li.takes(parcel, "appendix", "--with-scripts");
    li.drops("pages/06-appendix.forge");
    const asks =
      "这一页带着一段程序（assets/web/x.js），收进来会在你的电脑上跑。信得过再加 --with-scripts";
    li.refused(parcel, ["appendix"], asks);
    expect(li.takes(parcel, "appendix", "--with-scripts")).toBe("收了 appendix（第 6 页）");
  });

  test("他加的一个样式我收了又从 deck.forge 里删了：写明就再收一次", () => {
    const { li, wang } = team();
    wang.deck(raw => void (raw.styles.强调 = "26pt, bold, #accent2"));
    const parcel = wang.back(li);
    li.takes(parcel, "样式/强调");
    li.deck(raw => void delete raw.styles.强调);
    expect(li.list(parcel)).toEqual(["样式/强调 ✓ 收了"]);
    expect(li.takes(parcel, "样式/强调")).toBe("收了 样式/强调");
    expect(li.json("deck.forge").styles.强调).toBe("26pt, bold, #accent2");
  });

  test("从别的稿子拿的一页删了以后：写明就再拿一次", () => {
    const { li } = team(),
      other = new Desk(deckIn(tempDir("forge-take-")), "小赵");
    other.writes(SUMMARY, "别处的概要");
    other.does("pack", "--by", "小赵");
    copyFileSync(join(other.dir, PARCEL), join(li.dir, "别的.deck"));
    li.takes("别的.deck", "summary");
    const [page] = li.pages().filter(name => name.endsWith("summary-2.forge"));
    li.drops(`pages/${page}`);
    li.takes("别的.deck", "summary");
    expect(li.pages().filter(name => /summary-\d/.test(name))).toHaveLength(1);
  });
});

describe("删掉的页", () => {
  test("他删了一页：收了就删掉，后面的页往前排；我改过的那一页要选", async () => {
    const { li, wang } = team();
    wang.drops(SUMMARY, SALES);
    li.writes(SALES, "我改的销售额");
    const parcel = wang.back(li),
      mine = li.sources();
    expect(li.list(parcel)).toEqual([
      "summary 第 2 页，小王删了",
      "sales 第 4 页，小王删了，你改了",
    ]);
    expect(li.takes(parcel, "all")).toBe(
      `小王改的和加的页里，没有能直接收的\n还有 2 样没定：summary、sales。看清单：take ${parcel}`,
    );
    expect(li.takes(parcel, "summary")).toBe("收了 summary（删掉了第 2 页）");
    expect(li.pages()).toEqual([
      "01-cover.forge",
      "02-stores.forge",
      "03-sales.forge",
      "04-next.forge",
    ]);
    expect(li.takes(parcel, "sales", "--mine")).toBe("留了我的 sales（第 3 页）");
    expect(li.list(parcel)).toEqual(["summary ✓ 第 2 页，收了", "sales ✓ 第 3 页，没收"]);
    expect(await li.labels()).toEqual(["小王删的第 2 页", "第 3 页留了我的"]);
    await li.undoes();
    await li.undoes();
    expect(li.sources()).toEqual(mine);
  });

  test("删的是一节开头那一页：节从下一页开始", () => {
    const { li, wang } = handedOut(dir => {
      rewrite(dir, SUMMARY, raw => void (raw.section = "现状"));
    });
    wang.drops(SUMMARY);
    li.takes(wang.back(li), "summary");
    expect(li.json("pages/02-stores.forge").section).toBe("现状");
  });

  test("我删了、他改了：选他的就用原来的名字回来，选我的就不回来", () => {
    const { li, wang } = team();
    const title = li.json(SALES).zh.title;
    wang.writes(SALES, "小王改的销售额");
    li.drops(SALES);
    li.does("fmt");
    const parcel = wang.back(li);
    expect(li.list(parcel)).toEqual([`sales 你删掉的「${title}」，小王改了`]);
    const away = twin(li);
    expect(away.takes(parcel, "sales", "--mine")).toBe("没收 sales");
    expect(away.pages()).toHaveLength(4);
    expect(li.takes(parcel, "sales", "--theirs")).toBe("收了 sales（第 4 页）");
    expect(li.title(SALES)).toBe("小王改的销售额");
    expect(li.pages()).toHaveLength(5);
  });

  test("只剩这一页了，他删的不收", () => {
    const { li, wang } = handedOut(dir => {
      for (const page of [SUMMARY, STORES, SALES, NEXT]) rmSync(join(dir, page));
    });
    wang.adds("pages/02-other.forge", "别的一页");
    wang.drops(COVER);
    li.refused(wang.back(li), ["cover"], "至少要留一页，最后一页不能删");
    expect(refs(li.dir, RECEIVED)).toEqual([]);
  });
});

describe("方案", () => {
  const VARIANT = "pages/summary~2.forge";
  test("两边都加了方案 2：他的是 2，我的排到 3；第二次发回换掉他的，我的不动", async () => {
    const { li, wang } = team();
    for (const [desk, words] of [
      [li, "我的方案 2"],
      [wang, "小王的方案 2"],
    ] as const) {
      desk.does("variant", "add", "summary");
      desk.writes(VARIANT, words);
    }
    const mine = li.sources(),
      first = wang.back(li);
    expect(li.list(first)).toEqual(["summary 第 2 页，两边都改了，没在用的方案"]);
    expect(li.takes(first, "summary", "--theirs").split("\n")).toEqual([
      "收了 summary（第 2 页）",
      "summary 里你加的方案 2 改成了方案 3",
    ]);
    expect([li.title(VARIANT), li.title("pages/summary~3.forge")]).toEqual([
      "小王的方案 2",
      "我的方案 2",
    ]);
    const landed = li.sources();
    await li.undoes();
    expect(li.sources()).toEqual(mine);
    li.takes(first, "summary", "--theirs");
    expect(li.sources()).toEqual(landed);

    wang.writes(VARIANT, "小王又改的方案 2");
    wang.does("variant", "use", "summary", "2");
    const second = wang.back(li);
    expect(li.list(second)).toEqual(["summary 第 2 页，小王改了"]);
    li.takes(second, "summary");
    expect([li.title(SUMMARY), li.title("pages/summary~3.forge")]).toEqual([
      "小王又改的方案 2",
      "我的方案 2",
    ]);
    expect(li.json("pages/summary~.json")).toEqual({ use: 2 });
    li.does("build");
  });
});

describe("页里用的文件", () => {
  test("他换的图我别的地方也在用：他的存成 -2，我的不动；第二次发回就地换", async () => {
    const { li, wang } = team();
    picture(wang.dir, SUMMARY, LOGO);
    put(wang.dir, LOGO, pic("wang-1"));
    const mine = li.sources(),
      logo = li.text(LOGO),
      first = wang.back(li);
    li.takes(first, "summary");
    expect([li.text(LOGO), li.text("assets/logo-2.svg")]).toEqual([logo, pic("wang-1")]);
    expect(named(li.json(SUMMARY).zh.blocks, "photo").image).toBe("assets/logo-2.svg");
    put(wang.dir, LOGO, pic("wang-2"));
    const second = wang.back(li);
    li.takes(second, "summary");
    expect([li.text(LOGO), li.text("assets/logo-2.svg")]).toEqual([logo, pic("wang-2")]);
    expect(readdirSync(join(li.dir, "assets")).sort()).toEqual(["logo-2.svg", "logo.svg"]);
    await li.undoes();
    expect(li.text("assets/logo-2.svg")).toBe(pic("wang-1"));
    await li.undoes();
    expect(li.sources()).toEqual(mine);
  });

  test("他放了一张没用上的图，又换了一张没用上的：我全收了，新的没有来，换了的还是我原来的", () => {
    const OLD = "assets/旧图.svg",
      NEW = "assets/新图.svg",
      { li, wang } = handedOut(dir => put(dir, OLD, pic("mine")));
    put(wang.dir, OLD, pic("his"));
    put(wang.dir, NEW, pic("his-new"));
    wang.writes(SUMMARY, "小王的三件事");
    const parcel = wang.back(li),
      inside = readParcel(readFileSync(join(li.dir, parcel)));
    expect([...inside.bytes.values()].map(body => Buffer.from(body).toString())).toEqual([
      wang.text(SUMMARY),
    ]);
    li.takes(parcel, "all");
    expect([li.title(SUMMARY), li.text(OLD), existsSync(join(li.dir, NEW))]).toEqual([
      "小王的三件事",
      pic("mine"),
      false,
    ]);
    picture(wang.dir, SUMMARY, NEW);
    li.takes(wang.back(li), "all");
    expect([li.text(OLD), li.text(NEW)]).toEqual([pic("mine"), pic("his-new")]);
  });

  test("只差大小写的两张图：我的不被盖掉", async () => {
    const { li, wang } = team();
    put(wang.dir, "assets/Photo.svg", pic("his"));
    picture(wang.dir, SUMMARY, "assets/Photo.svg");
    put(li.dir, "assets/photo.svg", pic("mine"));
    picture(li.dir, SALES, "assets/photo.svg");
    const mine = li.sources();
    li.takes(wang.back(li), "summary");
    expect([li.text("assets/photo.svg"), li.text("assets/Photo-2.svg")]).toEqual([
      pic("mine"),
      pic("his"),
    ]);
    expect(named(li.json(SUMMARY).zh.blocks, "photo").image).toBe("assets/Photo-2.svg");
    await li.undoes();
    expect(li.sources()).toEqual(mine);
  });

  test("网页块连同它引的图一起换个地方", () => {
    const html = (n: number) => `<!doctype html><img src="dot.svg"><p>${n}</p>`,
      { li, wang } = handedOut(dir => {
        put(dir, "assets/web/box.html", html(1));
        put(dir, "assets/web/dot.svg", pic("dot"));
        for (const page of [SUMMARY, SALES])
          rewrite(
            dir,
            page,
            raw =>
              void raw.zh.blocks.push({
                id: "box",
                html: "assets/web/box.html",
                bbox: [0, 0, 90, 90],
              }),
          );
      });
    put(wang.dir, "assets/web/box.html", html(2));
    li.takes(wang.back(li), "summary");
    expect(li.text("assets/web/box.html")).toBe(html(1));
    expect(li.text("assets/box-2/web/box.html")).toBe(html(2));
    expect(li.text("assets/box-2/web/dot.svg")).toBe(pic("dot"));
    expect(named(li.json(SUMMARY).zh.blocks, "box").html).toBe("assets/box-2/web/box.html");
    expect(named(li.json(SALES).zh.blocks, "box").html).toBe("assets/web/box.html");
    li.does("build");
  });

  test("带着一段新程序的页：不写明就不收，全收也留下它", () => {
    const { li, wang } = team();
    put(wang.dir, "assets/web/x.js", "root.dataset.x = 1;\n");
    rewrite(wang.dir, SUMMARY, raw => void (raw.web = { js: "assets/web/x.js" }));
    wang.writes(SALES, "小王改的销售额");
    const parcel = wang.back(li);
    li.list(parcel);
    li.refused(
      parcel,
      ["summary"],
      "这一页带着一段程序（assets/web/x.js），收进来会在你的电脑上跑。信得过再加 --with-scripts",
    );
    expect(li.takes(parcel, "all").split("\n")).toEqual([
      "收了 sales（第 4 页）",
      `还有 1 样没定：summary。看清单：take ${parcel}`,
    ]);
    expect(existsSync(join(li.dir, "assets/web/x.js"))).toBe(false);
    li.takes(parcel, "summary", "--with-scripts");
    expect(li.text("assets/web/x.js")).toBe("root.dataset.x = 1;\n");
    wang.writes(SUMMARY, "程序没变，只改了字");
    li.takes(wang.back(li), "all");
    expect(li.title(SUMMARY)).toBe("程序没变，只改了字");
  });
});

describe("不收的时候什么都不写", () => {
  test("两边都改了没选、已经定过、没有这一样：退出码 1，一个文件、一份存档都没动", () => {
    const { li, wang } = team();
    wang.writes(SUMMARY, "小王的");
    wang.writes(SALES, "小王的销售额");
    li.writes(SALES, "我的销售额");
    const parcel = wang.back(li);
    li.list(parcel);
    const choose = "第 4 页两边都改了，没收。用小王的加 --theirs，留我的加 --mine";
    li.refused(parcel, ["sales"], choose);
    li.refused(parcel, ["summary", "sales"], choose);
    li.refused(
      parcel,
      ["summary", "stores"],
      "小王发回的里没有 stores 这一样要收的。能写的有：summary、sales",
    );
    li.takes(parcel, "summary");
    for (const side of [[], ["--theirs"], ["--mine"]])
      li.refused(
        parcel,
        ["summary", ...side],
        "summary 已经定过了（收了）。要改主意，先在「改动历史」里撤掉那一条",
      );
  });

  const odd = (from: string, to: string, change: (manifest: Manifest) => void, all = false) => {
    const { manifest, bytes } = readParcel(readFileSync(from));
    change(manifest);
    writeFileSync(to, writeParcel(manifest, all ? new Map() : bytes));
  };
  test("收不进来的文件：新骨架做的、接着别的稿子改的、坏的", () => {
    const { li, wang } = team();
    wang.writes(SUMMARY, "小王的");
    const parcel = join(li.dir, wang.back(li)),
      came = join(li.dir, "来的.deck"),
      other = "0".repeat(40);
    for (const [change, sentence] of [
      [
        (m: Manifest) => void Object.assign(m.header, { base: other, baseBy: "小张" }),
        "这份改动是接着小张打包的那一份改的，这份稿子没见过那一份，对不上。让小张把他那份打包发给你，先收那一份，再收这一份",
      ],
      [
        (m: Manifest) => void Object.assign(m.header, { base: other, baseBy: "" }),
        "这份改动是接着另一份稿子改的，对不上。让对方用「打包给同事」发整份",
      ],
    ] as const) {
      odd(parcel, came, change);
      li.refused("来的.deck", [], sentence);
      li.refused("来的.deck", ["summary"], sentence);
    }
    writeFileSync(came, "不是一个包");
    li.refused("来的.deck", [], "这个文件坏了或没下完，让对方再发一次");
    rmSync(came);
    li.refused("来的.deck", [], "找不到要收的文件：来的.deck");
    expect(refs(li.dir, RECEIVED)).toEqual([]);
  });

  test("里面两页的名字只差大小写、一模一样，或者有一页没有名字：不收，不留下，之后照样能看等着收的", () => {
    const { li, wang } = team();
    wang.writes(SUMMARY, "小王的");
    const file = join(li.dir, wang.back(li)),
      odd = (...names: string[]) => {
        writeFileSync(
          join(li.dir, "怪.deck"),
          altered(readFileSync(file), ({ tree }) => {
            for (const name of names) tree[`pages/${name}.forge`] = tree[NEXT]!;
          }),
        );
        return "怪.deck";
      };
    const alike = (one: string, other: string) =>
      `这个文件里${one}和${other}的名字只差大小写，没打开。让对方改掉一个名字，再打包一次`;
    li.refused(odd("06-Next"), [], alike("第 5 页 next ", "第 6 页 Next "));
    li.refused(odd("06-Next"), ["Next"], alike("第 5 页 next ", "第 6 页 Next "));
    li.refused(odd("06-extra", "07-EXTRA"), [], alike("第 6 页 extra ", "第 7 页 EXTRA "));
    li.refused(
      odd("06-dup", "07-dup"),
      ["dup"],
      "这个文件里第 6 页和第 7 页都叫 dup，没打开。让对方改掉一个名字，再打包一次",
    );
    li.refused(odd("06-"), [], "这个文件里第 6 页没有名字，没打开。让对方写上名字，再打包一次");
    expect(li.does("take").out).toBe("没有等着收的\n");
  });

  test("用新骨架打的包：先升级，不留下", () => {
    const { li, wang } = team();
    wang.writes(SUMMARY, "小王的");
    const parcel = join(li.dir, wang.back(li));
    odd(parcel, join(li.dir, "来的.deck"), m => void (m.header.skeleton = "v9.9.0"));
    put(li.dir, "skeleton/VERSION", "v0.25.0\n");
    li.refused(
      "来的.deck",
      [],
      "这个文件是用骨架 v9.9.0 做的，这份稿子是 v0.25.0，会读错。先把骨架升级，再收一次",
    );
  });

  test("稿子的仓库是 SHA-256 的：看和收都是同一句话，什么都不写", () => {
    const { li, wang } = team();
    wang.writes(SUMMARY, "小王的");
    const parcel = wang.back(li);
    rmSync(join(li.dir, ".git"), { recursive: true });
    expect(spawn(["git", "init", "-q", "--object-format=sha256"], li.dir).code).toBe(0);
    const sentence =
      "这份稿子的 git 仓库是 SHA-256 格式的，收不了稿：两份稿子要靠编号认出同一份内容，只认 SHA-1 格式。把稿子文件夹里的 .git 挪到别处再收，会新建一个 SHA-1 的仓库；以前的存档留在挪走的 .git 里，这份稿子里不再有";
    li.refused(parcel, [], sentence);
    li.refused(parcel, ["summary"], sentence);
    const before = li.kept(),
      waiting = run(li.dir, ["take"]);
    expect([waiting.code, waiting.err]).toEqual([1, `${sentence}\n`]);
    expect(li.kept()).toEqual(before);
  });

  test("要落地的地方是个指到外面的链接：说清是哪个、怎么办；整份退回也说清", async () => {
    const outside = tempDir("forge-out-");
    const { li, wang } = team();
    put(wang.dir, "assets/new.svg", pic("new"));
    picture(wang.dir, SUMMARY, "assets/new.svg");
    put(wang.dir, "assets/pics/a.svg", pic("a"));
    picture(wang.dir, SALES, "assets/pics/a.svg");
    const parcel = wang.back(li);
    symlinkSync(join(outside, "没有.svg"), join(li.dir, "assets/new.svg"));
    symlinkSync(outside, join(li.dir, "assets/pics"));
    li.list(parcel);
    const links = (dir: string) => spawn(["ls", "-la", join(dir, "assets")], dir).out;
    const looks = links(li.dir),
      snapshots = refs(li.dir, "refs/deck-archive/");
    for (const [page, sentence] of [
      [
        "summary",
        "assets/new.svg 收不进来，它是个链接，指到稿子目录外面。把链接换成真的文件，或者删掉它，再收一次",
      ],
      [
        "sales",
        "assets/pics/a.svg 收不进来，那里有个链接指到稿子目录外面。把链接换成真的文件夹，再收一次",
      ],
    ] as const) {
      const done = li.take(parcel, page);
      expect([done.code, done.err]).toEqual([1, `${sentence}\n`]);
    }
    expect([links(li.dir), refs(li.dir, "refs/deck-archive/"), li.history()]).toEqual([
      looks,
      snapshots,
      [],
    ]);
    expect(readdirSync(outside)).toEqual([]);

    for (const link of ["assets/new.svg", "assets/pics"]) rmSync(join(li.dir, link));
    li.takes(parcel, "all");
    li.does("build");
    const full = spawn(["git", "rev-parse", LINE], li.dir).out.trim();
    li.writes(NEXT, "后来改的");
    li.does("build");
    rmSync(join(li.dir, "assets/new.svg"));
    for (const target of ["没有.svg", "有.svg"]) {
      writeFileSync(join(outside, "有.svg"), pic("外面的"));
      rmSync(join(li.dir, "assets/new.svg"), { force: true });
      symlinkSync(join(outside, target), join(li.dir, "assets/new.svg"));
      const { status, body } = await served(li.dir, ask =>
        ask("POST", "/api/archive/restore", { id: full }),
      );
      expect([status, body.error]).toEqual([
        409,
        "assets/new.svg 退不回去，它是个链接，指到稿子目录外面。把链接换成真的文件，或者删掉它，再退一次",
      ]);
      expect(readFileSync(join(outside, "有.svg"), "utf8")).toBe(pic("外面的"));
      expect(li.title(NEXT)).toBe("后来改的");
    }
  }, 30_000);
});

describe("收几页，撤几页", () => {
  test("一次收几页，第三页收不进来：前两页在，后面的没动，说清停在哪儿", () => {
    const { li, wang } = team();
    for (const page of [COVER, SUMMARY, STORES, SALES]) wang.writes(page, "小王改的");
    put(wang.dir, "assets/new.svg", pic("new"));
    picture(wang.dir, STORES, "assets/new.svg");
    const parcel = wang.back(li);
    symlinkSync("/没有这个地方/x.svg", join(li.dir, "assets/new.svg"));
    const done = li.take(parcel, "all");
    expect([done.code, done.out, done.err]).toEqual([
      1,
      "收了 cover（第 1 页）\n收了 summary（第 2 页）\n",
      "收了 2 页。第 3 页收不了：assets/new.svg 收不进来，它是个链接，指到稿子目录外面。把链接换成真的文件，或者删掉它，再收一次。后面 1 页没动\n",
    ]);
    expect(li.history().map(c => c.take.item)).toEqual(["page/cover", "page/summary"]);
    expect(li.list(parcel).slice(0, 2)).toEqual([
      "stores 第 3 页，小王改了",
      "sales 第 4 页，小王改了",
    ]);
  });

  test("撤最近一条逐字节回到收之前；不挨着的页哪条先撤都行", async () => {
    const { li, wang } = team();
    wang.writes(SUMMARY, "小王的概要");
    wang.writes(SALES, "小王的销售额");
    wang.adds("pages/06-appendix.forge", "附录");
    const parcel = wang.back(li),
      start = li.sources();
    li.takes(parcel, "summary", "sales", "appendix");
    const [summary, sales, appendix] = li.history().map(c => c.id) as [string, string, string],
      all = li.sources();
    await li.undoes(summary);
    expect(li.list(parcel)[0]).toBe("summary 第 2 页，小王改了");
    await li.undoes(appendix);
    await li.undoes(sales);
    expect(li.sources()).toEqual(start);
    li.takes(parcel, "summary", "sales", "appendix");
    expect(li.sources()).toEqual(all);
  });

  test("退回到收之前留的那一份：这一样又列出来", async () => {
    const { li, wang } = team();
    wang.writes(SUMMARY, "小王的");
    const parcel = wang.back(li);
    li.writes(NEXT, "我改的");
    li.takes(parcel, "summary");
    const line = spawn(["git", "log", "--format=%H %s", LINE], li.dir).out.trim().split("\n"),
      [before] = line.find(said => said.endsWith("before-take"))!.split(" ");
    expect(line[0]).toEndWith("after-take");
    const { status } = await served(li.dir, ask =>
      ask("POST", "/api/archive/restore", { id: before }),
    );
    expect(status).toBe(200);
    expect(li.list(parcel)).toEqual(["summary 第 2 页，小王改了"]);
    li.takes(parcel, "summary");
    expect([li.title(SUMMARY), li.title(NEXT)]).toEqual(["小王的", "我改的"]);
  });

  test("收到的那一份拿掉、git 清理过以后，照样撤得掉、重做得了", async () => {
    const { li, wang } = team();
    put(wang.dir, "assets/new.svg", pic("new"));
    picture(wang.dir, SUMMARY, "assets/new.svg");
    wang.drops(SALES);
    const parcel = wang.back(li),
      start = li.sources();
    li.takes(parcel, "summary", "sales");
    const all = li.sources(),
      [ref] = refs(li.dir, RECEIVED);
    expect(spawn(["git", "update-ref", "-d", ref!], li.dir).code).toBe(0);
    expect(spawn(["git", "reflog", "expire", "--expire=now", "--all"], li.dir).code).toBe(0);
    expect(spawn(["git", "gc", "-q", "--prune=now"], li.dir).code).toBe(0);
    await li.undoes();
    await li.undoes();
    expect(li.sources()).toEqual(start);
    await served(li.dir, async ask => {
      for (const _ of [1, 2]) expect((await ask("POST", "/api/redo")).status).toBe(200);
    });
    expect(li.sources()).toEqual(all);
  });

  test("不写文件名：列出还有没定的那几份；都定了就没有", () => {
    const { li, wang, chen } = team();
    expect(li.does("take").out).toBe("没有等着收的\n");
    wang.writes(SUMMARY, "小王的");
    chen.writes(SALES, "小陈的");
    const [his, hers] = [wang.back(li), chen.back(li)];
    li.list(his);
    li.list(hers);
    const waiting = () =>
      li
        .does("take")
        .out.split("\n")
        .filter(line => /发回的/.test(line))
        .map(line => line.replace(new RegExp(WHEN), "时间"));
    expect(waiting()).toEqual(["小陈发回的，时间", "小王发回的，时间"]);
    li.takes(hers, "sales");
    expect(waiting()).toEqual(["小王发回的，时间"]);
    renameSync(join(li.dir, his), join(li.dir, "挪走.deck"));
    li.takes("挪走.deck", "summary");
    expect(li.does("take").out).toBe("没有等着收的\n");
  });

  test("留着的几份里有读不出来的：别的照样列，读不出来的说一句、说怎么拿掉", () => {
    const { li, wang, chen } = team();
    wang.writes(SUMMARY, "小王的");
    chen.writes(SALES, "小陈的");
    const parcel = wang.back(li);
    li.list(parcel);
    const [his] = refs(li.dir, RECEIVED);
    li.list(chen.back(li));
    const GONE = "这份稿子的 git 里少了东西，这一份存档用不了",
      DROP = "读不出来的，在网页的「改动历史」里点 × 拿掉";
    const broken = (object: string, garbage: string | null) => {
      const { dir } = twin(li);
      damage(dir, object, garbage);
      const done = run(dir, ["take"]);
      expect([done.code, done.err]).toEqual([0, ""]);
      return done.out.replaceAll(new RegExp(WHEN, "g"), "时间").trimEnd().split("\n");
    };
    const rest = ["小陈发回的，时间", "  sales       第 4 页，小陈改了"];
    expect(broken(`${his}:deck/${SUMMARY}`, null)).toEqual([
      ...rest,
      "小王发回的，时间",
      `  ${GONE}`,
      DROP,
    ]);
    expect(broken(`${his}:deck/${SUMMARY}`, "坏了")).toEqual([
      ...rest,
      "小王发回的，时间",
      `  ${GONE}`,
      DROP,
    ]);
    expect(broken(`${his}:deck`, null)).toEqual([...rest, "收到的一份", `  ${GONE}`, DROP]);
    expect(broken(`${his}:parcel.json`, "坏了")).toEqual([
      ...rest,
      "收到的一份",
      `  ${GONE}`,
      DROP,
    ]);
    expect(broken(his!, null)).toEqual([...rest, "收到的一份", `  ${GONE}`, DROP]);
    const whole = JSON.parse(
        spawn(["git", "cat-file", "blob", `${his}:parcel.json`], li.dir).out,
      ) as Manifest,
      { after: _, ...short } = whole.header;
    for (const listing of [
      "{oops",
      "null",
      "[]",
      JSON.stringify({ tree: {} }),
      JSON.stringify({ ...whole, header: null }),
      JSON.stringify({ ...whole, header: short }),
      JSON.stringify({ ...whole, tree: { "deck.forge": 3 } }),
    ]) {
      const copy = twin(li);
      relist(copy.dir, his!, listing);
      const done = run(copy.dir, ["take"]);
      expect(
        [done.code, done.err, done.out.replaceAll(new RegExp(WHEN, "g"), "时间").trimEnd()],
        listing.slice(0, 40),
      ).toEqual([0, "", [...rest, "收到的一份", `  ${GONE}`, DROP].join("\n")]);
      copy.refused(parcel, [], GONE);
    }
  }, 180_000);

  test("AI 改一页的时候收了几页：不算 AI 改的，撤销 AI 也不动它们", async () => {
    const { li, wang } = team();
    wang.does("variant", "add", "sales");
    wang.does("variant", "use", "sales", "2");
    wang.writes(SALES, "小王的方案 2");
    put(wang.dir, "assets/new.svg", pic("new"));
    picture(wang.dir, STORES, "assets/new.svg");
    wang.adds("pages/06-appendix.forge", "附录");
    wang.drops(NEXT);
    const parcel = wang.back(li),
      title = li.title(SUMMARY);
    await served(li.dir, async ask => {
      const { id, did, left } = await answered(li, ask, () => {
        li.takes(parcel, "stores", "sales", "next", "appendix");
        li.writes(SUMMARY, "AI 改的标题");
      });
      expect([did.map((one: Block) => [one.what, one.page]), left]).toEqual([
        [["改字", "summary"]],
        [],
      ]);
      const all = li.sources();
      expect((await ask("POST", "/api/undo", { ask: id })).status).toBe(200);
      expect(li.title(SUMMARY)).toBe(title);
      expect({ ...li.sources(), [SUMMARY]: "" }).toEqual({ ...all, [SUMMARY]: "" });
    });
  }, 60_000);

  test("写错了：用法和一句说明，退出码 2", () => {
    const { li, wang } = team();
    wang.writes(SUMMARY, "小王的");
    const parcel = wang.back(li);
    for (const args of [
      [parcel, "summary", "--theirs", "--mine"],
      [parcel, "--mine"],
      [parcel, "all", "--mine"],
      [parcel, "all", "summary"],
      ["稿子.pptx"],
    ]) {
      const before = li.kept(),
        done = run(li.dir, ["take", ...args]);
      expect([args, done.code, done.out]).toEqual([args, 2, ""]);
      expect(done.err).toStartWith("用法：");
      expect(li.kept()).toEqual(before);
    }
  });
});

describe("收、撤、退回，先后怎么排，清单说的都和稿子一样", () => {
  const AT = "（\\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d）",
    HIS = "小王的封面",
    OPEN = "cover 第 1 页，小王改了",
    TAKEN = "cover ✓ 第 1 页，收了";

  function deciding(li: Desk, ask: Ask, given: string) {
    let parcel = given;
    const ok = async (path: string, body?: unknown): Promise<Block> => {
        const reply = await ask(body === undefined ? "GET" : "POST", path, body);
        expect([reply.status, reply.body.error], path).toEqual([200, undefined]);
        return reply.body;
      },
      received = () => ok("/api/receive", readFileSync(join(li.dir, parcel)));
    const takes = async (items: string[], side = "theirs") => {
        const { id } = await received();
        await ok("/api/take", { id, items: items.map(item => ({ item })), side });
      },
      snapshots = async (): Promise<string[]> =>
        (await ok("/api/archives")).timeline.map((one: Block) => one.id).reverse();
    return {
      takes,
      mine: (...items: string[]) => takes(items, "mine"),
      goesOn: (next: string) => void (parcel = next),
      restores: async (nth: number, page?: string) =>
        void (await ok("/api/archive/restore", { id: (await snapshots()).at(nth)!, page })),
      undoes: (nth: number) => ok("/api/undo", { id: li.history().at(nth)!.id }),
      redoes: () => ok("/api/redo", {}),
      cannotUndo: async (nth: number, why: string) => {
        const before = li.kept(),
          { status, body } = await ask("POST", "/api/undo", { id: li.history().at(nth)!.id });
        expect([status, body.error]).toEqual([409, expect.stringMatching(new RegExp(`^${why}$`))]);
        expect(li.kept()).toEqual(before);
      },
      takesBack: async (item: string) => {
        const { id } = await received(),
          found = await ok(`/api/received/decision?id=${id}&item=${encodeURIComponent(item)}`);
        await ok("/api/undo", { id: found.id });
      },
      row: () => li.list(parcel)[0],
    };
  }
  const passed = (label: string) =>
    `这一条不算数了，后来退回存档的时候已经退掉了。现在算数的是后面那一条：${label}${AT}，要改主意就撤那一条`;

  type Look = (li: Desk) => unknown;
  const pages: Look = li => li.pages().map(name => name.slice(3, -".forge".length)),
    colour: Look = li => li.json("deck.forge").theme.colors.accent1,
    cover: Look = li => li.title(COVER);
  test.each([
    ["改的一页", "page/cover", "theirs", cover, OPEN, TAKEN, "小王的第 1 页"],
    ["留我的", "page/cover", "mine", cover, OPEN, "cover ✓ 第 1 页，没收", "第 1 页留了我的"],
    [
      "加的一页",
      "page/appendix",
      "theirs",
      pages,
      "appendix 小王加的「附录」",
      "appendix ✓ 第 6 页，收了",
      "小王加的「附录」",
    ],
    [
      "删的一页",
      "page/next",
      "theirs",
      pages,
      "next 第 5 页，小王删了",
      "next ✓ 第 5 页，收了",
      "小王删的第 5 页",
    ],
    ["主题", "theme", "theirs", colour, "主题 小王改了", "主题 ✓ 收了", "小王的主题"],
  ] as [string, string, string, Look, string, string, string][])(
    "%s：定了，整份退回，再定一次。前一条撤不了，说现在算数的是哪一条；清单上的撤掉照样能撤",
    async (_, item, side, look, open, settled, label) => {
      const { li, wang } = team();
      li.does("build");
      if (item === "page/cover") wang.writes(COVER, HIS);
      if (item === "page/appendix") wang.adds("pages/06-appendix.forge", "附录");
      if (item === "page/next") wang.drops(NEXT);
      if (item === "theme") wang.deck(raw => void (raw.theme.colors.accent1 = "#112233"));
      const parcel = wang.back(li),
        mine = look(li);
      await served(li.dir, async ask => {
        const { takes, restores, cannotUndo, takesBack, row } = deciding(li, ask, parcel);
        await takes([item], side);
        const his = look(li);
        expect(row()).toBe(settled);
        li.writes(SALES, "我后来改的");
        await restores(0);
        expect([look(li), row()]).toEqual([mine, open]);
        await takes([item], side);
        await cannotUndo(0, passed(label));
        expect([look(li), row()]).toEqual([his, settled]);
        await takesBack(item);
        expect([look(li), row()]).toEqual([mine, open]);
        await takes([item], side);
        expect([look(li), row()]).toEqual([his, settled]);
      });
    },
    60_000,
  );

  test("一次收了几样，其中一页单独退回：那一页的一条撤不了，别的照样能撤；没有再收过的，说去撤那次退回", async () => {
    const { li, wang } = team();
    li.does("build");
    const mine = li.title(COVER);
    wang.writes(COVER, HIS);
    wang.writes(SUMMARY, "小王的概要");
    const parcel = wang.back(li);
    await served(li.dir, async ask => {
      const { takes, restores, undoes, cannotUndo, row } = deciding(li, ask, parcel);
      await takes(["page/cover", "page/summary"]);
      await restores(0, "cover");
      expect(li.list(parcel)).toEqual([OPEN, "summary ✓ 第 2 页，收了"]);
      await cannotUndo(
        0,
        "这一条不算数了，稿子现在的样子是后来退回存档定的。要改主意，就撤掉那次退回",
      );
      await undoes(1);
      expect(li.list(parcel)).toEqual([OPEN, "summary 第 2 页，小王改了"]);
      expect(li.title(COVER)).toBe(mine);
      await undoes(1);
      expect([li.title(COVER), li.list(parcel)[1]]).toEqual([HIS, TAKEN]);
      await undoes(0);
      expect([li.title(COVER), row()]).toEqual([mine, OPEN]);
    });
  }, 60_000);

  test("退回以后又留了我的：那次退回先不能撤，撤掉留我的再撤", async () => {
    const { li, wang } = team();
    li.does("build");
    wang.writes(COVER, HIS);
    const parcel = wang.back(li);
    await served(li.dir, async ask => {
      const { takes, mine, restores, undoes, cannotUndo, takesBack, row } = deciding(
        li,
        ask,
        parcel,
      );
      await takes(["page/cover"]);
      await restores(0);
      await mine("page/cover");
      await cannotUndo(1, `退回以后又定过：第 1 页留了我的${AT}。先撤掉那一条，再撤这次退回`);
      await takesBack("page/cover");
      await undoes(1);
      expect([li.title(COVER), row()]).toEqual([HIS, TAKEN]);
    });
  }, 60_000);

  test("他发来第二份，两份里的同一页都收了：先收的那一条先不能撤", async () => {
    const { li, wang } = team();
    li.does("build");
    const mine = li.title(COVER);
    wang.writes(COVER, HIS);
    const first = wang.back(li);
    rewrite(wang.dir, COVER, raw => void (raw.zh.blocks[1].tbox = "小王加的第二行"));
    const second = wang.back(li);
    await served(li.dir, async ask => {
      const { takes, goesOn, undoes, cannotUndo, takesBack, row } = deciding(li, ask, first);
      await takes(["page/cover"]);
      goesOn(second);
      await takes(["page/cover"]);
      await cannotUndo(0, `后面又收过：小王的第 1 页${AT}。先撤掉那一条，再撤这一条`);
      expect(row()).toBe(TAKEN);
      await takesBack("page/cover");
      expect([li.title(COVER), row()]).toEqual([HIS, OPEN]);
      await undoes(0);
      expect([li.title(COVER), row()]).toEqual([mine, OPEN]);
    });
  }, 60_000);

  test.each([
    ["收了、整份退回、撤掉退回", "restores"],
    ["收了、撤掉、重做", "undoes"],
  ] as const)(
    "%s以后，再退到页是我的那一刻：又列出来",
    async (_, how) => {
      const { li, wang } = team();
      li.does("build");
      const mine = li.title(COVER);
      wang.writes(COVER, HIS);
      const parcel = wang.back(li);
      await served(li.dir, async ask => {
        const { takes, restores, undoes, redoes, row } = deciding(li, ask, parcel);
        await takes(["page/cover"]);
        if (how === "restores") {
          await restores(0);
          await undoes(1);
        } else {
          await undoes(0);
          await redoes();
        }
        expect([li.title(COVER), row()]).toEqual([HIS, TAKEN]);
        await restores(2);
        expect([li.title(COVER), row()]).toEqual([mine, OPEN]);
      });
    },
    60_000,
  );
});

describe("清单和提示", () => {
  test("两边都改了的那一句提示写的是对方的名字", () => {
    const { li, wang } = team();
    wang.writes(SUMMARY, "小王的");
    wang.writes(SALES, "小王的销售额");
    li.writes(SALES, "我的销售额");
    const parcel = wang.back(li),
      said = li.does("take", parcel).out.split("\n");
    expect(said.filter(line => line && !line.startsWith("  ")).slice(1)).toEqual([
      `收哪几样：take ${parcel} summary --by 名字`,
      `小王改的和加的页全收：take ${parcel} all --by 名字`,
      "两边都改了的，写明用谁的：--theirs 用小王的，--mine 留我的",
    ]);
  });

  test("举例的那一行先写照着写就能收的：对方删掉的页、带着新程序的页排在后面，只剩它们时才写；全收以后说还剩哪几样", async () => {
    const { li, wang } = team();
    wang.drops(SUMMARY);
    put(wang.dir, "assets/web/x.js", "root.dataset.x = 1;\n");
    rewrite(wang.dir, STORES, raw => void (raw.web = { js: "assets/web/x.js" }));
    wang.writes(SALES, "小王的销售额");
    wang.writes(NEXT, "小王的下一步");
    li.writes(NEXT, "我的下一步");
    wang.deck(raw => void (raw.theme.colors.accent1 = "#1F4E79"));
    const parcel = wang.back(li),
      hint = () =>
        li
          .does("take", parcel)
          .out.split("\n")
          .find(line => line.startsWith("收哪几样"));
    expect(hint()).toBe(`收哪几样：take ${parcel} sales 主题 --by 名字`);
    expect(li.takes(parcel, "sales", "主题").split("\n")).toEqual([
      "收了 sales（第 4 页）",
      "收了 主题",
    ]);
    await li.undoes();
    await li.undoes();
    expect(li.takes(parcel, "all").split("\n")).toEqual([
      "收了 sales（第 4 页）",
      `还有 4 样没定：stores、next、summary、主题。看清单：take ${parcel}`,
    ]);
    li.takes(parcel, "主题");
    expect(hint()).toBe(`收哪几样：take ${parcel} stores summary --by 名字`);
    li.takes(parcel, "next", "--mine");
    expect(li.takes(parcel, "all")).toBe(
      `小王改的和加的页里，没有能直接收的\n还有 2 样没定：stores、summary。看清单：take ${parcel}`,
    );
    li.takes(parcel, "summary");
    li.takes(parcel, "stores", "--with-scripts");
    expect(li.takes(parcel, "all")).toBe("小王改的和加的页里，没有能直接收的");
  });

  test("对方的页标题里有换行和终端控制符：清单里不多出一行，控制符不原样打出来", async () => {
    const { li, wang } = team();
    wang.adds("pages/06-appendix.forge", "附录」\n  sales  第 4 页，\u001b[31m小王改了");
    const parcel = wang.back(li),
      shown = "小王加的「附录」\\x0a  sales  第 4 页，\\x1b[31m小王改了」";
    expect(li.does("take", parcel).out).not.toContain("\u001b");
    expect(li.list(parcel)).toEqual([`appendix ${shown.replace(/\s+/g, " ")}`]);
    expect(li.takes(parcel, "appendix")).toBe("收了 appendix（第 6 页）");
    expect(await li.labels()).toEqual([shown]);
  });

  test("对方起的名字里有改变文字方向的字符和终端控制符：哪一句里都写成编码", () => {
    const RAW = /[\p{Cc}\p{Bidi_Control}]/u,
      { li, wang } = team();
    wang.adds("pages/06-plan.forge", "\u202e附录\u001b[2J");
    const file = join(li.dir, wang.back(li)),
      odd = (change: (raw: Block) => void, page = "pages/06-plan.forge") => {
        const raw = wang.json(page);
        change(raw);
        writeFileSync(
          join(li.dir, "怪.deck"),
          altered(readFileSync(file), (_, add) => add(page, JSON.stringify(raw))),
        );
      },
      said = (...what: string[]) => {
        const { out, err } = li.take("怪.deck", ...what),
          all = `${out}${err}`.trimEnd();
        expect(all.split("\n").filter(line => RAW.test(line))).toEqual([]);
        return all;
      };
    odd(raw => void (raw.web = { js: "assets/web/photo\u202egnp.js" }));
    expect(said()).toContain("  plan        小王加的「\\u202e附录\\x1b[2J」");
    expect(said("plan")).toBe(
      "这一页带着一段程序（assets/web/photo\\u202egnp.js），收进来会在你的电脑上跑。信得过再加 --with-scripts",
    );
    odd(raw => void (raw.layout = "封\u202e底\u001b[2J"));
    expect(said("plan")).toContain("封\\u202e底\\x1b[2J");
    odd(raw => void (raw.width = "960\u202e\u001b[2J"), "deck.forge");
    expect(said("plan")).toContain("960\\u202e\\x1b[2J");
  });

  test("看着像选项的页名、带空格的页名：照清单上写的字打，打的是那一页，不替人点头", () => {
    const { li, wang } = team(),
      ODD = ["--with-scripts", "--theirs", "--mine", "--after", "--by", "-h", "all"];
    wang.adds("pages/06-prices.forge", "报价");
    const UNSEEN = ["\u200b--with-scripts", " --theirs", "\u2010-mine", "a\u200bll"];
    for (const [k, name] of [...ODD, "prices --with-scripts", "~x", "a;b", ...UNSEEN].entries())
      wang.adds(`pages/${String(k + 7).padStart(2, "0")}-${name}.forge`, `附录${k}`);
    put(wang.dir, "assets/web/new.js", "root.dataset.x = 1;\n");
    wang.adds("pages/99-plan.forge", "计划", { web: { js: "assets/web/new.js" } });
    const parcel = wang.back(li),
      out = li.does("take", parcel).out.split("\n"),
      words = out
        .filter(line => line.startsWith("  "))
        .map(line => line.slice(0, line.indexOf("小王加的「")).trim()),
      typed = (...what: string[]) =>
        spawn(
          [
            "/bin/sh",
            "-c",
            `"$0" "$1" take ${parcel} ${what.join(" ")} --by 小李`,
            process.execPath,
            CLI,
          ],
          li.dir,
        );
    expect(words).toEqual([
      "prices",
      ...ODD.map(name => `页/${name}`),
      "'prices --with-scripts'",
      "'~x'",
      "'a;b'",
      ...UNSEEN.map(name => `'页/${name}'`),
      "plan",
    ]);
    expect(out).toContain(
      `收哪几样：take ${parcel} prices 页/--with-scripts 页/--theirs --by 名字`,
    );
    const before = li.kept();
    expect(typed(...words)).toEqual({
      code: 1,
      out: "",
      err: "这一页带着一段程序（assets/web/new.js），收进来会在你的电脑上跑。信得过再加 --with-scripts\n",
    });
    expect(li.kept()).toEqual(before);
    expect(typed("prices", "--with-scripts")).toMatchObject({
      code: 0,
      out: "收了 prices（第 6 页）\n",
    });
    expect(typed(...UNSEEN.map(name => `'页/${name}'`))).toMatchObject({
      code: 0,
      out: UNSEEN.map((name, k) => `收了 ${name}（第 ${k + 7} 页）\n`).join(""),
    });
    expect(typed("'\u200b--with-scripts'").err).toContain("页/--theirs、页/--mine、");
    expect(typed("页/--with-scripts", "--with-scripts")).toMatchObject({
      code: 0,
      out: "收了 --with-scripts（第 7 页）\n",
    });
    expect(typed("页/--with-scripts").err).toBe(
      "页/--with-scripts 已经定过了（收了）。要改主意，先在「改动历史」里撤掉那一条\n",
    );
    expect(typed("没有的").err).toContain("页/--theirs、页/--mine、");
    expect(typed("all").out).toContain(`还有 1 样没定：plan。看清单：take ${parcel}`);
    expect(existsSync(join(li.dir, "assets/web/new.js"))).toBe(false);
  }, 60_000);

  test("改动历史写坏了：看和收都停下，收到的那一份不留下", () => {
    const { li, wang } = team();
    wang.writes(SUMMARY, "小王的");
    const parcel = wang.back(li);
    put(li.dir, "review/changes.json", "{");
    const before = li.kept();
    for (const what of [[], ["summary"]]) {
      const done = li.take(parcel, ...what);
      expect([done.code, done.out], what.join(" ")).toEqual([1, ""]);
      expect(done.err, what.join(" ")).toContain("review/changes.json");
      expect(li.kept(), what.join(" ")).toEqual(before);
    }
    expect(refs(li.dir, RECEIVED)).toEqual([]);
  });
});

describe("留存档的时候，别的程序也在留", () => {
  const TAKEN = ["收了 summary（第 2 页）", "收了 sales（第 4 页）"],
    CAME = "带来 1 条批注，在第 2 页",
    UNKEPT = "收下的都在稿子里，只是收完的样子没留成一份存档";

  function overtaking(): string {
    const bin = tempDir("forge-take-git-");
    writeFileSync(
      join(bin, "git"),
      [
        "#!/bin/sh",
        'case " $* " in',
        `  *" update-ref ${LINE} "*)`,
        '    n=$(($(cat "$TRIES" 2>/dev/null || echo 0) + 1))',
        '    echo "$n" > "$TRIES"',
        '    if [ "$n" -ge "$FROM" ] && [ "$n" -le "$TO" ]; then',
        `      tip=$("$REAL_GIT" -C "$DECK" rev-parse ${LINE})`,
        '      other=$("$REAL_GIT" -C "$DECK" -c user.name=a -c user.email=a@b commit-tree "$tip^{tree}" -p "$tip" -m page-save)',
        `      "$REAL_GIT" -C "$DECK" update-ref ${LINE} "$other"`,
        "    fi",
        "    ;;",
        "esac",
        'exec "$REAL_GIT" "$@"',
        "",
      ].join("\n"),
      { mode: 0o755 },
    );
    return bin;
  }

  function overtaken(from: number, to: number) {
    const { li, wang } = team(),
      ts = "2026-12-28T07:00:00.000Z",
      marks = [
        {
          id: "m1",
          kind: "page",
          lang: "zh",
          quote: "",
          to: "people",
          msgs: [{ by: "小王", ts, text: "看看" }],
        },
      ];
    li.does("build");
    li.writes(NEXT, "我改的下一步");
    wang.writes(SUMMARY, "小王的概要");
    wang.writes(SALES, "小王的销售额");
    put(
      wang.dir,
      "review/comments.json",
      JSON.stringify({ v: 2, deck: "", all: [], choices: {}, pages: { summary: { marks } } }),
    );
    const parcel = wang.back(li),
      before = li.kept(),
      done = run(li.dir, ["take", parcel, "summary", "sales", "--by", "小李"], {
        PATH: `${overtaking()}:${process.env.PATH}`,
        REAL_GIT: Bun.which("git")!,
        TRIES: join(tempDir("forge-take-"), "tries"),
        DECK: li.dir,
        FROM: String(from),
        TO: String(to),
      }),
      line = spawn(["git", "log", "--format=%s", LINE], li.dir).out.trim().split("\n");
    return { li, parcel, before, done, line };
  }

  test.each([
    ["收之前那一份", 1, ["after-take", "before-take", "page-save", "build"]],
    ["收之后那一份", 2, ["after-take", "page-save", "before-take", "build"]],
  ])("%s被别的程序抢先了一步：接在它后面再留，页照收", (_, nth, line) => {
    const { li, done, ...got } = overtaken(nth, nth);
    expect(done).toEqual({ code: 0, err: "", out: [...TAKEN, CAME, ""].join("\n") });
    expect(got.line).toEqual(line);
    expect([li.title(SUMMARY), li.title(SALES)]).toEqual(["小王的概要", "小王的销售额"]);
  });

  test("收完那一份怎么也留不上：收了就说收了，页、批注和收到的那一份都在，多说一句没留成", () => {
    const { li, parcel, done } = overtaken(2, 1000);
    expect(done).toEqual({ code: 0, err: "", out: [...TAKEN, CAME, UNKEPT, ""].join("\n") });
    expect([li.title(SUMMARY), li.title(SALES)]).toEqual(["小王的概要", "小王的销售额"]);
    expect(Object.keys(li.json("review/comments.json").pages)).toEqual(["summary"]);
    expect(refs(li.dir, RECEIVED)).toHaveLength(1);
    expect(li.list(parcel)).toEqual(["summary ✓ 第 2 页，收了", "sales ✓ 第 4 页，收了"]);
  });

  test("收之前那一份怎么也留不上：一页都不收，说清怎么办，不说 git 的原话", () => {
    const { li, before, done } = overtaken(1, 1000);
    expect(done).toEqual({
      code: 1,
      out: "",
      err: "第 2 页收不了：这会儿往稿子的 git 里留不了存档，再试一次。后面 1 页没动\n",
    });
    expect(li.kept().files).toEqual(before.files);
    expect(refs(li.dir, RECEIVED)).toEqual([]);
  });
});

describe("命令开始看稿子以后我又改了", () => {
  const MINE = "我刚改的销售额",
    HIS = "小王的销售额",
    STALE = "第 4 页刚又改过，没收。看一眼现在的，再收一次",
    MOVED = "稿子在这期间改过了，没收。再跑一次，就从现在的样子收";

  function counting(): string {
    const bin = tempDir("forge-take-git-");
    writeFileSync(
      join(bin, "git"),
      [
        "#!/bin/sh",
        'case " $* " in',
        '  *" ls-files "*" -o "*)',
        '    n=$(($(cat "$LOOKS" 2>/dev/null || echo 0) + 1))',
        '    echo "$n" > "$LOOKS"',
        '    if [ "$n" = "$EDIT_AT" ]; then cp "$EDIT_FROM" "$EDIT_TO"; fi',
        "    ;;",
        "esac",
        'exec "$REAL_GIT" "$@"',
        "",
      ].join("\n"),
      { mode: 0o755 },
    );
    return bin;
  }

  async function ran(dir: string, args: string[], env: Env): Promise<Done> {
    const child = Bun.spawn([process.execPath, CLI, ...args], {
      cwd: dir,
      env: { ...process.env, ...env },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [out, err, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    return { code, out, err };
  }

  async function editedAtEveryLook(
    li: Desk,
    parcel: string,
    what: string[],
    file = SALES,
    edits: (desk: Desk) => void = desk => desk.writes(SALES, MINE),
  ) {
    const bin = counting(),
      git = Bun.which("git")!,
      mine = join(tempDir("forge-take-"), "mine.forge"),
      draft = twin(li);
    edits(draft);
    copyFileSync(join(draft.dir, file), mine);
    const go = async (at: number) => {
      const desk = twin(li),
        looks = join(tempDir("forge-take-"), "looks"),
        before = desk.kept();
      const done = await ran(desk.dir, ["take", parcel, ...what, "--theirs", "--by", "小李"], {
        PATH: `${bin}:${process.env.PATH}`,
        REAL_GIT: git,
        LOOKS: looks,
        EDIT_AT: String(at),
        EDIT_FROM: mine,
        EDIT_TO: join(desk.dir, file),
      });
      return { at, done, desk, before, looks: Number(readFileSync(looks, "utf8")) };
    };
    const clean = await go(0);
    expect([clean.done.code, clean.done.err]).toEqual([0, ""]);
    return Promise.all(Array.from({ length: clean.looks - 1 }, (_, k) => go(k + 2)));
  }

  test("只收一页：改在哪一刻，我的改动都不会被换掉；没赶上的不收，什么都不写", async () => {
    const { li, wang } = team();
    wang.writes(SALES, HIS);
    const parcel = wang.back(li);
    li.list(parcel);
    const said = new Set<string>();
    for (const { at, done, desk, before } of await editedAtEveryLook(li, parcel, ["sales"])) {
      const when = `命令第 ${at} 次看稿子之前改的`;
      expect(desk.title(SALES), when).toBe(MINE);
      if (done.code === 0) {
        expect(done.out, when).toBe("收了 sales（第 4 页）\n");
        continue;
      }
      expect([done.code, done.out], when).toEqual([1, ""]);
      said.add(done.err.trimEnd());
      const after = desk.kept();
      expect({ ...after.files, [SALES]: "" }, when).toEqual({ ...before.files, [SALES]: "" });
      expect(after.refs, when).toBe(before.refs);
    }
    expect([...said].sort()).toEqual([MOVED, STALE].sort());
  }, 120_000);

  test("一次收两页，收到一半改了后面那一页：前一页收了，这一页不收，我的改动还在", async () => {
    const { li, wang } = team();
    wang.writes(SUMMARY, "小王的摘要");
    wang.writes(SALES, HIS);
    const parcel = wang.back(li),
      title = li.title(SUMMARY);
    li.list(parcel);
    const said = new Set<string>();
    for (const { at, done, desk } of await editedAtEveryLook(li, parcel, ["summary", "sales"])) {
      const when = `命令第 ${at} 次看稿子之前改的`,
        took = desk.history().map(c => c.take.item);
      expect(desk.title(SALES), when).toBe(MINE);
      if (done.code === 0) {
        expect(took, when).toEqual(["page/summary", "page/sales"]);
        continue;
      }
      said.add(done.err.trimEnd());
      expect([done.code, took], when).toEqual([1, took.length ? ["page/summary"] : []]);
      expect(desk.title(SUMMARY), when).toBe(took.length ? "小王的摘要" : title);
    }
    expect([...said].sort()).toEqual(
      [
        STALE,
        `第 2 页收不了：${MOVED}。后面 1 页没动`,
        `收了 1 页。${STALE}`,
        `收了 1 页。第 4 页收不了：${MOVED}`,
      ].sort(),
    );
  }, 120_000);

  const changed = (item: string) => `${item}刚又改过，没收。看一眼现在的，再收一次`,
    stopped = (item: string) => `${item}收不了：${MOVED}`,
    took = (desk: Desk) => desk.history().map(c => c.take.item);

  test("只收主题：改在哪一刻，我改的颜色都还在；没赶上的不收，什么都不写", async () => {
    const { li, wang } = team();
    wang.deck(raw => void (raw.theme.colors.accent1 = "#112233"));
    const parcel = wang.back(li),
      said = new Set<string>();
    li.list(parcel);
    for (const { at, done, desk, before } of await editedAtEveryLook(
      li,
      parcel,
      ["主题"],
      "deck.forge",
      draft => draft.deck(raw => void (raw.theme.colors.accent2 = "#445566")),
    )) {
      const when = `命令第 ${at} 次看稿子之前改的`;
      expect(desk.json("deck.forge").theme.colors.accent2, when).toBe("#445566");
      if (done.code === 0) continue;
      said.add(done.err.trimEnd());
      const after = desk.kept();
      expect([took(desk), after.refs], when).toEqual([[], before.refs]);
      expect({ ...after.files, "deck.forge": "" }, when).toEqual({
        ...before.files,
        "deck.forge": "",
      });
    }
    expect([...said].sort()).toEqual([MOVED, changed("主题")].sort());
  }, 120_000);

  test("他加的一页，再加分节：自己加的页不算我改了；收到一半我改了节，页在，分节不收，我的节还在", async () => {
    const { li, wang } = handedOut(dir => {
      rewrite(dir, SUMMARY, raw => void (raw.section = "现状"));
    });
    wang.adds("pages/06-x.forge", "小王加的");
    rewrite(wang.dir, SUMMARY, raw => void (raw.section = "近况"));
    const parcel = wang.back(li),
      said = new Set<string>();
    expect(li.list(parcel)).toEqual(["x 小王加的「小王加的」", "分节 小王改了"]);
    for (const { at, done, desk } of await editedAtEveryLook(
      li,
      parcel,
      ["x", "分节"],
      SALES,
      draft => rewrite(draft.dir, SALES, raw => void (raw.section = "我的节")),
    )) {
      const when = `命令第 ${at} 次看稿子之前改的`,
        items = took(desk);
      expect(desk.json(SALES).section, when).toBe("我的节");
      if (done.code === 0) {
        expect(items, when).toEqual(["page/x", "order"]);
        continue;
      }
      said.add(done.err.trimEnd());
      expect([done.code, items], when).toEqual([1, items.length ? ["page/x"] : []]);
      expect(desk.json(SUMMARY).section, when).toBe("现状");
    }
    expect([...said].sort()).toEqual(
      [
        changed("分节"),
        `${stopped("「小王加的」")}。后面 1 项没动`,
        `收了 1 项。${changed("分节")}`,
        `收了 1 项。${stopped("分节")}`,
      ].sort(),
    );
  }, 120_000);
});

describe("起 git 的次数", () => {
  test("收同事改过的一页：起 git 不超过 90 次（v0.27.2 是一百多次）", () => {
    const { li, wang } = team(),
      bin = tempDir("forge-take-git-"),
      count = join(bin, "count");
    writeFileSync(join(bin, "git"), '#!/bin/sh\necho . >> "$COUNT"\nexec "$REAL_GIT" "$@"\n', {
      mode: 0o755,
    });
    wang.writes(SUMMARY, "小王的概要");
    const done = run(li.dir, ["take", wang.back(li), "summary", "--theirs", "--by", "小李"], {
      PATH: `${bin}:${process.env.PATH}`,
      REAL_GIT: Bun.which("git")!,
      COUNT: count,
    });
    expect({ code: done.code, err: done.err }).toEqual({ code: 0, err: "" });
    expect(li.title(SUMMARY)).toBe("小王的概要");
    expect(readFileSync(count, "utf8").length / 2).toBeLessThanOrEqual(90);
  });
});
