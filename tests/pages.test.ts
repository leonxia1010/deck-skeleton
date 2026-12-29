import { describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { norm } from "../src/deck/text.ts";
import { builtConfig, EN, locate, newDeck, until, ZH, type Deck, type Server } from "./harness.ts";

const OLD_LINE = "不用图片或符号字符冒充项目符号";
const HIDDEN = "<!-- hidden -->";
const PAGE_FOR = /<!--\s*for:\s*([\w\- ]+?)\s*-->/;
const CARD_1 = "第一步 标了组的容器 这张卡片转成 PPT 后是一个组合，整体拖动不会散。";
const CARD_2 = "第二步 胶囊和里面的字 只含文字的色块会合成一个带字的形状，不用另外标。";
const CARD_3 =
  '第三步 这一页标题居中 这页的 section 上写了 data-title="center"，别的页跟整稿的默认走。';
const CARD_1_EN =
  "Step 1 A marked container This card exports as one group, so it moves as a whole.";
const OLD_MARKS = "这里有只给某类人的字，在页面上改会丢，写成意见给 AI";
const TIED = "另一种语言的那一块后来又改过，两种语言要一起撤，没撤。要退回去就到存档里找";
const TAKEN_TABLE = "现在有一页也叫 table，先改掉那一页的名字或删掉它";
const DEFAULT_VERSIONS = {
  internal: { name: { zh: "对内", en: "Internal" }, audience: "internal", notes: "internal" },
  external: { name: { zh: "对外", en: "External" }, audience: "external", notes: false },
  presenter: { name: { zh: "讲者", en: "Presenter" }, audience: "external", notes: "internal" },
};

type From = { copy: string } | { blank: true };
type Want = { name: string; hidden: boolean; for: string[] | null; from: From | null };
type Lists = { base?: string[]; was?: Want[] };

const files = (deck: Deck): string[] =>
  readdirSync(deck.path("pages"))
    .filter(f => f.endsWith(".html"))
    .sort();
const nameOf = (file: string) => file.replace(/^\d+[-_]/, "").slice(0, -".html".length);
const names = (deck: Deck) => files(deck).map(nameOf);
const byName = (deck: Deck) =>
  Object.fromEntries(files(deck).map(f => [nameOf(f), deck.read(`pages/${f}`)]));
const records = (deck: Deck): any[] =>
  deck.has("review/changes.json") ? deck.json("review/changes.json") : [];
const fresh = (name: string, from: From): Want => ({ name, hidden: false, for: null, from });

function want(deck: Deck): Want[] {
  return files(deck).map(f => {
    const head = deck.read(`pages/${f}`).split("<section")[0]!;
    const who = PAGE_FOR.exec(head);
    return {
      name: nameOf(f),
      hidden: head.includes(HIDDEN),
      for: who ? who[1]!.trim().split(/\s+/) : null,
      from: null,
    };
  });
}

function entry(list: Want[], name: string): Want {
  const found = list.find(w => w.name === name);
  if (!found) throw new Error(`清单里没有 ${name}`);
  return found;
}

function move<T>(list: T[], from: number, to: number): T[] {
  const [item] = list.splice(from, 1);
  list.splice(to, 0, item!);
  return list;
}

async function pageOps(s: Server, deck: Deck, list: Want[], lists: Lists = {}): Promise<any> {
  const r = await s.post("/api/save", {
    edits: [],
    pages: { base: lists.base ?? files(deck), was: lists.was ?? want(deck), want: list },
  });
  expect(r.status).toBe(200);
  return r.body;
}

async function saved(s: Server, deck: Deck, list: Want[], lists: Lists = {}): Promise<any> {
  const out = await pageOps(s, deck, list, lists);
  expect(out.pagesError).toBe("");
  return out;
}

async function refused(s: Server, deck: Deck, list: Want[], lists: Lists = {}): Promise<string> {
  const out = await pageOps(s, deck, list, lists);
  expect(out.pagesError).not.toBe("");
  expect(out.files).toBeNull();
  return out.pagesError;
}

async function undo(s: Server, id: string): Promise<any> {
  const r = await s.post("/api/undo", { id });
  expect(r.status).toBe(200);
  return r.body;
}

const lastOf = (deck: Deck, kind: string) =>
  records(deck).findLast(c => c.kind === kind)!.id as string;

function built(deck: Deck, version: string): string {
  const said = deck.runOk("build", "--version", version);
  const file = said.match(/^已拼好 (.+?)：/m)?.[1];
  if (!file) throw new Error(`拼装输出里没有文件名：\n${said}`);
  return deck.read(file);
}

const shownIn = (deck: Deck, version: string): string[] => builtConfig(built(deck, version)).pages;
const timeline = async (s: Server): Promise<any[]> => (await s.get("/api/archives")).body.timeline;
const keptAt = async (s: Server, kind: string): Promise<string> =>
  (await timeline(s)).find(a => a.kept_at === kind)!.id;
const newestPageSave = (s: Server) =>
  until("页面操作以后的存档", async () => {
    const [newest] = await timeline(s);
    return newest?.kept_at === "page-save" && newest;
  });
const deletedIn = async (s: Server, id: string): Promise<string[]> =>
  (await s.get(`/api/archive/pages?id=${id}`)).body.pages;

function bringBack(s: Server, id: string, page: string) {
  return s.post("/api/archive/restore", { id, page, deleted: true });
}

function locked(path: string, on: boolean) {
  const done = Bun.spawnSync(["chflags", on ? "uchg" : "nouchg", path]);
  if (done.exitCode !== 0) throw new Error(`chflags 失败：${done.stderr.toString()}`);
}

const plain = (html: string) => norm(html.replace(/<[^>]+>/g, ""));

describe("Numbers", () => {
  test("重排序号保留分隔符、补齐位数，没有序号的补上", async () => {
    await using deck = newDeck();
    ["04-chart.html", "05-group.html", "06-backup.html"].forEach(f => deck.remove(`pages/${f}`));
    deck.rename("pages/02-text.html", "pages/7_text.html");
    deck.rename("pages/03-table.html", "pages/table.html");
    const s = await deck.serve();
    await saved(s, deck, [...want(deck), fresh("page", { blank: true })]);
    expect(files(deck)).toEqual(["01-cover.html", "02_text.html", "03-table.html", "04-page.html"]);

    for (let k = 0; k < 96; k++)
      deck.write(`pages/50-p${String(k).padStart(2, "0")}.html`, deck.page("text"));
    const order = move(want(deck), 1, 0);
    expect(order).toHaveLength(100);
    await saved(s, deck, order);
    expect(files(deck)).toEqual(
      order.map(
        (w, k) => `${String(k + 1).padStart(3, "0")}${w.name === "text" ? "_" : "-"}${w.name}.html`,
      ),
    );
    expect(files(deck)[0]).toBe("001_text.html");
  });

  test("只改字的保存不动文件名", async () => {
    await using deck = newDeck();
    deck.rename("pages/03-table.html", "pages/08-table.html");
    const s = await deck.serve();
    const out = await saved(s, deck, want(deck));
    expect([out.files, out.pages, out.token]).toEqual([files(deck), {}, null]);
    expect(files(deck)).toContain("08-table.html");
  });
});

describe("Hide", () => {
  test("隐藏写在页头，每个版本少一页，撤销后回到原样", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const versions = ["internal", "external", "presenter"];
    const before = versions.map(v => shownIn(deck, v).length);
    const tableBefore = deck.page("table");
    const list = want(deck);
    entry(list, "table").hidden = true;
    await saved(s, deck, list);
    expect(deck.page("table").startsWith("<!-- hidden -->\n<section")).toBe(true);
    expect(versions.map(v => shownIn(deck, v).length)).toEqual(before.map(n => n - 1));
    expect(records(deck).at(-1).kind).toBe("hide");
    expect(files(deck)[2]).toBe("03-table.html");
    expect((await undo(s, lastOf(deck, "hide"))).reload).toBe(true);
    expect(deck.page("table")).toBe(tableBefore);
    expect(records(deck)).toEqual([]);
  });

  test("缺一种语言的隐藏页不能取消隐藏", async () => {
    await using deck = newDeck();
    const text = deck.read("pages/06-backup.html");
    deck.write(
      "pages/06-backup.html",
      text.slice(0, text.indexOf('<section class="slide" lang="en"')),
    );
    const s = await deck.serve();
    const list = want(deck);
    entry(list, "backup").hidden = false;
    expect(await refused(s, deck, list)).toBe(
      "这一页没有英文，取消隐藏以后整份稿子拼不出来，先让 AI 补上",
    );
  });

  test("两页同名时页面操作和改字都等改掉一个名字", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const at = await s.at("text", ZH, { text: OLD_LINE });
    deck.write("pages/07-text.html", deck.read("pages/06-backup.html"));
    const list = want(deck);
    list[0]!.hidden = true;
    const clash = "第 2 页和第 7 页都叫 text，先改掉一个名字";
    expect(await refused(s, deck, list)).toBe(clash);
    const out = await s.save([{ page: "text", lang: ZH, at, html: "改过的" }]);
    expect([out.saved, out.failed.map((f: any) => f.error)]).toEqual([[], [clash]]);
  });

  test("把某个版本能看的页全隐藏，不让存", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const list = want(deck).map(w => ({ ...w, hidden: true }));
    expect(await refused(s, deck, list)).toContain("一页都不剩");
  });

  test("整页标给谁看写在页头，撤销后去掉", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const chartBefore = deck.page("chart");
    const list = want(deck);
    entry(list, "chart").for = ["internal"];
    await saved(s, deck, list);
    expect(deck.page("chart").startsWith("<!-- for: internal -->\n<section")).toBe(true);
    expect(shownIn(deck, "external")).not.toContain("chart");
    expect(records(deck).at(-1).label).toBe("整页只给自己人");
    await undo(s, lastOf(deck, "page-for"));
    expect(deck.page("chart")).toBe(chartBefore);
  });
});

describe("Delete", () => {
  test("删掉的页从记录里退回到原来的邻居后面，调过顺序也一样", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const table = deck.bytes("pages/03-table.html");
    await saved(
      s,
      deck,
      want(deck).filter(w => w.name !== "table"),
    );
    expect(names(deck)).toEqual(["cover", "text", "chart", "group", "backup"]);
    expect(files(deck)[2]).toBe("03-chart.html");
    await saved(s, deck, move(want(deck), 1, 0));
    expect(names(deck)).toEqual(["text", "cover", "chart", "group", "backup"]);
    await undo(s, lastOf(deck, "delete"));
    expect(names(deck)).toEqual(["text", "table", "cover", "chart", "group", "backup"]);
    expect(deck.bytes("pages/02-table.html")).toEqual(table);
  });

  test("最后一页不能删", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    expect(await refused(s, deck, [])).toContain("至少要留一页");
  });

  test("留不了存档时不删页", async () => {
    await using deck = newDeck();
    deck.remove(".git");
    expect(Bun.spawnSync(["git", "init", "-q"], { cwd: deck.tmp }).exitCode).toBe(0);
    const s = await deck.serve();
    const list = want(deck).filter(w => w.name !== "table");
    expect(await refused(s, deck, list)).toBe(
      "这份稿子留不了存档，删了就找不回来。先用隐藏；要能删，在稿子目录里跑一次 git init",
    );
    expect(names(deck)).toContain("table");
  });

  test("删掉的页从存档里逐字节退回原位", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    deck.swap("table", "<td>", "<td>手改了没拼 ");
    const table = deck.bytes("pages/03-table.html");
    await saved(
      s,
      deck,
      want(deck).filter(w => w.name !== "table"),
    );
    expect(names(deck)).not.toContain("table");
    const kept = await keptAt(s, "before-page-ops");
    const newest = await newestPageSave(s);
    expect([newest.pages, newest.reordered]).toEqual([["table"], false]);
    const back = await bringBack(s, kept, "table");
    expect([back.status, back.body.changed]).toEqual([200, ["pages/03-table.html"]]);
    expect(deck.bytes("pages/03-table.html")).toEqual(table);
    expect(names(deck)).toEqual(["cover", "text", "table", "chart", "group", "backup"]);
    expect(await deletedIn(s, kept)).toEqual([]);
    const again = await bringBack(s, kept, "table");
    expect([again.status, again.body.error]).toEqual([409, TAKEN_TABLE]);
  });

  test("删掉的页名字又被占了，照样列出来能退回", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    await saved(
      s,
      deck,
      want(deck).filter(w => w.name !== "table"),
    );
    const kept = await keptAt(s, "before-page-ops");
    expect(await deletedIn(s, kept)).toEqual(["table"]);
    await saved(s, deck, [...want(deck), fresh("page", { blank: true })]);
    deck.rename("pages/06-page.html", "pages/06-table.html");
    expect(await deletedIn(s, kept)).toEqual(["table"]);
    const back = await bringBack(s, kept, "table");
    expect([back.status, back.body.error]).toEqual([409, TAKEN_TABLE]);
    deck.remove("review/changes.json");
    expect(await deletedIn(s, kept)).toEqual([]);
  });
});

describe("Order", () => {
  test("挪一页只改文件名，存档也说是调了顺序", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const contents = byName(deck);
    deck.runOk("build");
    await saved(s, deck, move(want(deck), 1, 3));
    expect(files(deck)).toEqual([
      "01-cover.html",
      "02-table.html",
      "03-chart.html",
      "04-text.html",
      "05-group.html",
      "06-backup.html",
    ]);
    expect(byName(deck)).toEqual(contents);
    const newest = await newestPageSave(s);
    expect([newest.pages, newest.other, newest.reordered]).toEqual([[], [], true]);
    expect(records(deck).at(-1).label).toBe("调了顺序：挪了 text");
  });

  test("同一页拖两次算一条记录，撤销后顺序回去", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const order = names(deck);
    await saved(s, deck, move(want(deck), 1, 2));
    await saved(s, deck, move(want(deck), 2, 3));
    expect(records(deck).map(c => c.kind)).toEqual(["reorder"]);
    await undo(s, lastOf(deck, "reorder"));
    expect(names(deck)).toEqual(order);
  });

  test("几页一起挪到最前面，彼此的顺序不变", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const list = want(deck);
    const moved = [list[1]!, list[3]!, list[4]!];
    await saved(s, deck, [...moved, ...list.filter(w => !moved.includes(w))]);
    expect(names(deck)).toEqual(["text", "chart", "group", "cover", "table", "backup"]);
  });

  test("载入以后页变了，保存不收并说清变了什么", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const base = files(deck);
    deck.write("pages/09-extra.html", deck.page("text"));
    const list = move(want(deck).slice(0, 6), 1, 0);
    expect(await refused(s, deck, list, { base })).toBe(
      "稿子的页在这期间变了（多了 extra），页面操作没存。新页上的字先复制出来或写成意见，再重新载入",
    );
  });

  test("载入以后在别处隐藏或标过的页，不会被写回去", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const was = want(deck);
    const before = deck.sources();
    for (const [name, line] of [
      ["table", "<!-- hidden -->\n"],
      ["chart", "<!-- for: internal -->\n"],
    ] as const) {
      deck.write(deck.pageFile(name), line + deck.page(name));
    }
    const changed = deck.sources();
    const message = await refused(
      s,
      deck,
      move(
        was.map(w => ({ ...w })),
        1,
        0,
      ),
      { was },
    );
    expect(message).toContain("table 隐藏了");
    expect(message).toContain("chart 改了给谁看");
    expect(deck.sources()).toEqual(changed);
    expect(changed).not.toEqual(before);
  });

  test("改文件名时出错，所有文件都退回原样", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const before = deck.sources();
    const list = move(want(deck), 2, 0);
    const text = deck.path("pages/02-text.html");
    locked(text, true);
    try {
      expect(await refused(s, deck, list)).toContain("「改文件名的数字」这一步没做成");
    } finally {
      locked(text, false);
    }
    expect(deck.sources()).toEqual(before);
    expect(records(deck)).toEqual([]);
  });
});

describe("NewPages", () => {
  test("复制的页放在原页后面，保存前在新页上改的字也落下，撤销后删掉", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const text = deck.page("text");
    const at = await s.at("text", ZH, { text: OLD_LINE });
    const list = want(deck);
    list.splice(2, 0, fresh("text-2", { copy: "text" }));
    const r = await s.post("/api/save", {
      by: "小王",
      edits: [{ page: "text-2", lang: ZH, at, html: "复制出来的页上改的" }],
      pages: { base: files(deck), was: want(deck), want: list },
    });
    expect(r.status).toBe(200);
    expect([r.body.pagesError, r.body.saved, r.body.failed, Object.keys(r.body.pages)]).toEqual([
      "",
      [0],
      [],
      ["text-2"],
    ]);
    expect(names(deck)).toEqual(["cover", "text", "text-2", "table", "chart", "group", "backup"]);
    expect(files(deck)[2]).toBe("03-text-2.html");
    expect(deck.page("text-2")).toContain("复制出来的页上改的");
    expect(deck.page("text")).toBe(text);
    expect(records(deck).map(c => c.kind)).toEqual(["copy"]);
    await undo(s, lastOf(deck, "copy"));
    expect(names(deck)).not.toContain("text-2");
    expect(files(deck)[2]).toBe("03-table.html");
  });

  test("空白页每种语言一个空的 section", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const list = want(deck);
    list.splice(1, 0, fresh("page", { blank: true }));
    await saved(s, deck, list);
    expect(deck.page("page")).toBe(
      '<section class="slide" lang="zh-Hans">\n</section>\n\n<section class="slide" lang="en">\n</section>\n',
    );
    expect(shownIn(deck, "external")).toContain("page");
  });

  test("用过的名字不能再用", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const withCopy = () => {
      const list = want(deck);
      list.splice(2, 0, fresh("text-2", { copy: "text" }));
      return list;
    };
    await saved(s, deck, withCopy());
    deck.runOk("build");
    await saved(
      s,
      deck,
      want(deck).filter(w => w.name !== "text-2"),
    );
    expect((await s.get("/api/pages")).body.taken).toContain("text-2");
    expect(await refused(s, deck, withCopy())).toBe("新页的名字 text-2 已经用过了，重新载入再做");
  });

  test("撤销以后某个版本一页不剩的，不让撤", async () => {
    await using deck = newDeck();
    files(deck)
      .filter(f => f !== "01-cover.html" && f !== "02-text.html")
      .forEach(f => deck.remove(`pages/${f}`));
    deck.write("pages/01-cover.html", HIDDEN + "\n" + deck.read("pages/01-cover.html"));
    const s = await deck.serve();
    const list = want(deck);
    list[0]!.hidden = false;
    list[1]!.for = ["internal"];
    await saved(s, deck, list);
    const r = await s.post("/api/undo", { id: lastOf(deck, "unhide") });
    expect(r.status).toBe(409);
    expect(r.body.error).toContain("「对外」「讲者」就一页都不剩了");
  });
});

describe("Marks", () => {
  test("一块标给客户再改回都给，文件回到原样", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const text = deck.page("text");
    const out = await s.save([
      {
        page: "text",
        lang: ZH,
        at: await s.at("text", ZH, { tag: "ul" }),
        for: ["external"],
        synced: [EN],
      },
    ]);
    expect(out.failed).toEqual([]);
    expect(deck.page("text")).toContain(
      '<ul style="position:absolute;left:0;top:240px;width:100%" data-for="external">',
    );
    expect(records(deck).at(-1).sync).toEqual([]);
    await s.save([
      { page: "text", lang: ZH, at: await s.at("text", ZH, { tag: "ul" }), for: null },
    ]);
    expect(deck.page("text")).toBe(text);
    expect(records(deck)).toEqual([]);
  });

  test("一处标记的两种语言要么一起撤，要么都不撤", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const text = deck.page("text");
    await s.save([
      {
        page: "text",
        lang: ZH,
        at: await s.at("text", ZH, { tag: "ul" }),
        for: ["internal"],
        synced: [EN],
        tie: "text|mark|8",
      },
      {
        page: "text",
        lang: EN,
        at: await s.at("text", EN, { tag: "ul" }),
        for: ["internal"],
        synced: [ZH],
        tie: "text|mark|8",
      },
    ]);
    const [zh, en] = records(deck);
    expect(zh.batch).toBeTruthy();
    expect([zh.batch, zh.sync, en.sync]).toEqual([en.batch, [], []]);
    deck.swap(
      "text",
      'top:290px;width:100%" data-for="internal"',
      'top:300px;width:100%" data-for="internal"',
    );
    const r = await s.post("/api/undo", { id: zh.id });
    expect([r.status, r.body.error]).toEqual([409, TIED]);
    expect(records(deck)).toHaveLength(2);
    deck.swap(
      "text",
      'top:300px;width:100%" data-for="internal"',
      'top:290px;width:100%" data-for="internal"',
    );
    await undo(s, en.id);
    expect([deck.page("text"), records(deck)]).toEqual([text, []]);
  });

  test("表格的一行能标", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    await s.save([
      {
        page: "table",
        lang: ZH,
        at: await s.at("table", ZH, { tag: "tr", nth: 2 }),
        for: ["internal"],
      },
    ]);
    expect(deck.page("table")).toContain('<tr data-for="internal"><td>一堆小方块拼的</td>');
    expect(built(deck, "external")).not.toContain("一堆小方块拼的");
  });

  test("给不同人的标记里外都不能套", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    await s.save([
      { page: "text", lang: ZH, at: await s.at("text", ZH, { tag: "ul" }), for: ["external"] },
    ]);
    let out = await s.save([
      { page: "text", lang: ZH, at: await s.at("text", ZH, { tag: "li" }), for: ["internal"] },
    ]);
    expect(out.failed[0].error).toContain("外面一层已经只给客户看");
    out = await s.save([
      {
        page: "text",
        lang: ZH,
        at: await s.at("text", ZH, { tag: "div", nth: 1 }),
        for: ["internal"],
      },
    ]);
    expect(out.failed).toEqual([]);
    deck.swap("text", ' data-for="internal"', "");
    out = await s.save([
      {
        page: "text",
        lang: ZH,
        at: await s.at("text", ZH, { tag: "div", nth: 0 }),
        for: ["internal"],
      },
    ]);
    expect(out.failed[0].error).toContain("里面已经有只给别的类人看的内容");
  });

  test("页里有一块要丢的人，整页不能只给他们", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    await s.save([
      { page: "text", lang: ZH, at: await s.at("text", ZH, { tag: "ul" }), for: ["external"] },
    ]);
    const before = deck.page("text");
    const list = want(deck);
    entry(list, "text").for = ["internal"];
    expect(await refused(s, deck, list)).toContain(
      "text 这一页里面已经有只给别的类人看的内容，整页不能再只给自己人",
    );
    entry(list, "text").for = ["external"];
    await saved(s, deck, list);
    expect(deck.page("text")).toBe("<!-- for: external -->\n" + before);
  });

  test("重打一段里面带标记的字，不写进去", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    deck.swap(
      "text",
      "像这样，第二行从这里开始。",
      '像这样<span data-for="external">（对外的说法）</span>，第二行从这里开始。',
    );
    const out = await s.save([
      {
        page: "text",
        lang: ZH,
        at: await s.at("text", ZH, { tag: "p", nth: 1 }),
        html: "重新打的一段",
      },
    ]);
    expect([out.failed[0].error, out.failed[0].current]).toEqual([OLD_MARKS, null]);
  });

  test("讲稿里有标过的段落，不写进去", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    deck.swap(
      "text",
      "<p>讲者备注写在这里",
      '<p data-for="external">给客户讲者的话</p>\n    <p>讲者备注写在这里',
    );
    const src = deck.page("text");
    const open = '<aside class="notes">';
    const inner = src.slice(src.indexOf(open) + open.length, src.indexOf("</aside>"));
    const out = await s.save([
      { page: "text", lang: ZH, notes: true, text: plain(inner), html: "<p>全选重打的讲稿</p>" },
    ]);
    expect([out.failed[0].error, deck.page("text")]).toEqual([OLD_MARKS, src]);
  });
});

describe("Split", () => {
  test("一块分成标给两类人的两份，批注留在原处，撤销后合回去", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const before = deck.page("group");
    const third = await s.at("group", ZH, { tag: "div", text: CARD_3 });
    deck.write(
      "review/comments.json",
      JSON.stringify({
        v: 2,
        pages: { group: { marks: [{ id: "m1", lang: ZH, kind: "el", at: third, quote: "" }] } },
      }),
    );
    const out = await s.save([
      {
        page: "group",
        lang: ZH,
        at: await s.at("group", ZH, { tag: "div", text: CARD_1 }),
        split: "internal",
        synced: [EN],
        tie: "group|split|9",
      },
      {
        page: "group",
        lang: EN,
        at: await s.at("group", EN, { tag: "div", text: CARD_1_EN }),
        split: "internal",
        synced: [ZH],
        tie: "group|split|9",
      },
    ]);
    expect(out.failed).toEqual([]);
    const text = deck.page("group");
    const count = (piece: string) => text.split(piece).length - 1;
    expect(
      count(
        'class="card" data-ppt="group" style="position:absolute;left:0;top:0;width:564px;height:360px" data-for="internal"',
      ),
    ).toBe(2);
    expect(count('data-for="external"')).toBe(2);
    const [mark] = deck.json("review/comments.json").pages.group.marks;
    const section = await s.section("group", ZH);
    expect(mark.at.e).toBe(locate(section, { tag: "div", text: CARD_3 }).at.e);
    expect(locate(section, { tag: "div", text: CARD_3 }).inner).toContain("第三步");
    expect(records(deck).map(c => c.sync)).toEqual([[], []]);
    await undo(s, records(deck)[0].id);
    expect([deck.page("group"), records(deck)]).toEqual([before, []]);
  });

  test("样子写在 id 上，或者不是正好两类人，不让分", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    deck.swap(
      "group",
      'class="card" data-ppt="group" style="position:absolute;left:0;top:0;',
      'id="first" class="card" data-ppt="group" style="position:absolute;left:0;top:0;',
    );
    deck.write("theme.css", deck.read("theme.css") + "\n#first{color:red}\n");
    let out = await s.save([
      {
        page: "group",
        lang: ZH,
        at: await s.at("group", ZH, { tag: "div", text: CARD_1 }),
        split: "internal",
      },
    ]);
    expect(out.failed[0].error).toBe(
      "这一块的样子写在 #first 上，分开会丢样子，写一条批注让 AI 分",
    );
    deck.setConfig({
      versions: {
        ...DEFAULT_VERSIONS,
        partner: { name: "合作方", audience: "partner", notes: false },
      },
    });
    out = await s.save([
      {
        page: "group",
        lang: ZH,
        at: await s.at("group", ZH, { tag: "div", text: CARD_2 }),
        split: "internal",
      },
    ]);
    expect(out.failed[0].error).toContain("正好两类人");
  });
});

describe("ServedPages", () => {
  test("连着两次带页面操作的保存都落下，改动记录能一条条撤回", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    let r = await s.post("/api/save", {
      edits: [],
      pages: { base: files(deck), was: want(deck), want: move(want(deck), 1, 0) },
    });
    expect([r.status, r.body.pagesError]).toEqual([200, ""]);
    expect(r.body.files[0]).toBe("01-text.html");
    const list = want(deck);
    list.splice(1, 0, fresh("page", { blank: true }));
    r = await s.post("/api/save", {
      edits: [],
      pages: { base: r.body.files, was: want(deck), want: list },
    });
    expect([r.status, r.body.pagesError, r.body.files[1]]).toEqual([200, "", "02-page.html"]);
    expect(r.body.pages).toHaveProperty("page");
    const changes: any[] = (await s.get("/api/changes")).body.changes;
    expect(changes.map(c => c.kind)).toEqual(["reorder", "new"]);
    expect((await timeline(s)).some(a => a.kept_at === "before-page-ops")).toBe(true);
    for (const c of changes.reverse()) {
      const back = await s.post("/api/undo", { id: c.id });
      expect([back.status, back.body.reload]).toEqual([200, true]);
    }
    expect(files(deck).slice(0, 2)).toEqual(["01-cover.html", "02-text.html"]);
    expect((await s.get("/api/pages")).body.taken).toContain("text");
  });

  test("页面清单不收时，别的页上的字照常存", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const base = files(deck);
    const was = want(deck);
    deck.write("pages/09-extra.html", deck.read("pages/02-text.html"));
    const list = move(
      want(deck).filter(w => w.name !== "extra"),
      1,
      0,
    );
    const at = await s.at("text", ZH, { text: OLD_LINE });
    const r = await s.post("/api/save", {
      by: "小王",
      edits: [{ page: "text", lang: ZH, at, html: "别的页照常存" }],
      pages: { base, was, want: list },
    });
    expect(r.status).toBe(200);
    expect(r.body.pagesError).toContain("多了 extra");
    expect(r.body.saved).toEqual([0]);
    expect(r.body.files).toBeNull();
    expect(deck.page("text")).toContain("<li>别的页照常存</li>");
  });

  test("删掉的页列出来，能从存档里退回", async () => {
    await using deck = newDeck();
    const s = await deck.serve();
    const r = await s.post("/api/save", {
      edits: [],
      pages: {
        base: files(deck),
        was: want(deck),
        want: want(deck).filter(w => w.name !== "table"),
      },
    });
    expect(r.status).toBe(200);
    const held = await keptAt(s, "before-page-ops");
    expect(await deletedIn(s, held)).toContain("table");
    const back = await bringBack(s, held, "table");
    expect([back.status, back.body.changed]).toEqual([200, ["pages/03-table.html"]]);
    expect(files(deck)).toContain("03-table.html");
  });
});
