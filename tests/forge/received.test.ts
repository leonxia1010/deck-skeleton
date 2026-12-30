import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { strFromU8, strToU8, zipSync } from "fflate";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";
import { hold } from "../../src/forge/held.ts";
import { blobId, type Manifest, readParcel, writeParcel } from "../../src/forge/parcel.ts";
import { ForgeService } from "../../src/forge/serve.ts";
import { cleanUp, spawn, tempDir, until } from "../harness.ts";
import {
  altered,
  deckIn,
  files,
  GIVEN,
  picture,
  put,
  refs,
  relist,
  repoint,
  run,
  sources,
  TITLE,
  unchecked,
} from "./parcels.ts";
import { type Block, named, rewrite } from "./service.ts";

const COVER = "pages/01-cover.forge",
  SUMMARY = "pages/02-summary.forge",
  STORES = "pages/03-stores.forge",
  SALES = "pages/04-sales.forge",
  NEXT = "pages/05-next.forge",
  APPENDIX = "pages/06-appendix.forge",
  LOGO = "assets/logo.svg",
  BOX = "assets/web/box.html",
  JS = "assets/web/x.js";
const RECEIVED = "refs/deck-received/",
  LINE = "refs/deck-archive/main",
  NOWHERE = "0".repeat(40),
  GONE = "收到的这一份已经不在这份稿子里了。把文件再收一次",
  SAME = "这一样现在两边一样，没有要收的。重新看一眼现在的",
  SANDBOX = "sandbox allow-scripts allow-popups";
const pic = (id: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1" id="${id}"/>`;

type Reply = { status: number; body: Block; csp: string | null };
type From = { ip?: string; lan?: boolean; headers?: Record<string, string> };
type Asked = { item: string; seen?: string | null };

const open = new Set<Person>();
afterAll(() => {
  open.forEach(person => person.closes());
  cleanUp();
});

class Person {
  private server: Bun.Server<undefined> | null = null;
  private ip = "127.0.0.1";
  private lan = false;

  constructor(
    readonly dir: string,
    readonly name: string,
  ) {}

  async serves(): Promise<this> {
    const service = new ForgeService(this.dir);
    await service.start();
    this.server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: req => service.handle(req, this.ip, this.lan),
    });
    open.add(this);
    return this;
  }
  closes(): void {
    void this.server?.stop(true);
    this.server = null;
    open.delete(this);
  }

  get url(): string {
    return `http://127.0.0.1:${this.server!.port}`;
  }
  async asks(
    method: string,
    path: string,
    body?: unknown,
    { ip = "127.0.0.1", lan = false, headers = {} }: From = {},
  ): Promise<Reply> {
    this.ip = ip;
    this.lan = lan;
    try {
      const res = await fetch(this.url + path, {
          method,
          headers,
          ...(body === undefined
            ? {}
            : { body: body instanceof Uint8Array ? new Uint8Array(body) : JSON.stringify(body) }),
        }),
        text = await res.text(),
        isJson = res.headers.get("content-type") === "application/json";
      return {
        status: res.status,
        body: isJson ? JSON.parse(text) : { text },
        csp: res.headers.get("content-security-policy"),
      };
    } finally {
      this.ip = "127.0.0.1";
      this.lan = false;
    }
  }
  async gets(path: string): Promise<Block> {
    return this.ok("GET", path);
  }
  async ok(method: string, path: string, body?: unknown): Promise<Block> {
    const reply = await this.asks(method, path, body);
    expect(
      { status: reply.status, error: reply.status === 200 ? "" : reply.body.error },
      `${method} ${path}`,
    ).toEqual({ status: 200, error: "" });
    return reply.body;
  }

  text = (file: string) => readFileSync(join(this.dir, file), "utf8");
  json = (file: string): Block => JSON.parse(this.text(file));
  title = (page: string): string => named(this.json(page).zh.blocks, "title").tbox;
  sources = () => sources(this.dir);
  pages = (): Record<string, Block> =>
    Object.fromEntries(
      readdirSync(join(this.dir, "pages"))
        .sort()
        .map(name => [`pages/${name}`, this.json(`pages/${name}`)]),
    );
  writes(page: string, words: string): void {
    rewrite(this.dir, page, raw => void (named(raw.zh.blocks, "title").tbox = words));
  }
  adds(page: string, title: string, more: Block = {}): void {
    const side = (words: string) => ({
      title: words,
      blocks: [{ id: "title", tbox: words, bbox: [56, 52, 800, 36], st: "@title" }],
    });
    put(
      this.dir,
      page,
      `${JSON.stringify({ ...more, zh: side(title), en: side("Extra") }, null, 2)}\n`,
    );
  }

  async exports(kind: "deck" | "changes", by = this.name): Promise<Block> {
    await this.ok("POST", "/api/export", { kind, by });
    return until(
      "打包完",
      async () => {
        const told = await this.gets("/api/export");
        return told.state !== "running" && told;
      },
      60,
    );
  }
  async sendsBack(): Promise<Uint8Array> {
    if (!this.server) {
      const done = run(this.dir, ["pack", "--back", "--by", this.name]);
      expect([done.code, done.err]).toEqual([0, ""]);
      return readFileSync(join(this.dir, `${TITLE}-${this.name}改的.deck`));
    }
    const told = await this.exports("changes");
    expect([told.state, told.error]).toEqual(["done", undefined]);
    return readFileSync(told.file);
  }

  receives = (file: Uint8Array): Promise<Block> => this.ok("POST", "/api/receive", file);
  looks = (id: string): Promise<Block> => this.gets(`/api/received?id=${id}`);
  async lists(id: string): Promise<string[]> {
    return (await this.looks(id)).rows.map(line);
  }
  async sees(id: string, ...items: string[]): Promise<Asked[]> {
    const { rows } = await this.looks(id);
    return items.map(item => {
      const { seen } = rows.find((row: Block) => row.item === item);
      return { item, seen };
    });
  }
  async takes(id: string, items: string[], more: Block = {}): Promise<Block> {
    return this.ok("POST", "/api/take", {
      id,
      items: await this.sees(id, ...items),
      by: this.name,
      ...more,
    });
  }
  async takesAll(id: string): Promise<Block> {
    const { rows } = await this.looks(id);
    return this.takes(
      id,
      rows
        .filter((row: Block) => row.state === "open" && row.how !== "dropped" && row.wont === null)
        .map((row: Block) => row.item),
    );
  }
  async kept(): Promise<Block> {
    await this.gets("/api/mtime");
    return {
      files: files(this.dir),
      refs: spawn(["git", "for-each-ref", "--format=%(refname) %(objectname)"], this.dir).out,
    };
  }
  async refuses(
    path: string,
    body: unknown,
    sentence: string | RegExp,
    status = 409,
    from: From = {},
  ): Promise<void> {
    const before = await this.kept(),
      reply = await this.asks("POST", path, body, from);
    expect({ status: reply.status, error: reply.body.error }).toEqual({
      status,
      error: typeof sentence === "string" ? sentence : expect.stringMatching(sentence),
    });
    expect(await this.kept(), `没做成 ${path}，文件、历史和存档都没动`).toEqual(before);
  }

  changes = async (): Promise<string[]> =>
    (await this.gets("/api/changes")).changes.map((c: Block) => `${c.by}：${c.what}　${c.label}`);
  undoes = (): Promise<Block> => this.ok("POST", "/api/undo");
}

const MESH = '<html><iframe src="mesh/0.html"></iframe>';
function meshed(many: number): Record<string, string> {
  const every = Array.from({ length: many }, (_, k) => `<iframe src="${k}.html"></iframe>`).join(
    "",
  );
  return Object.fromEntries(
    Array.from({ length: many }, (_, k) => [`assets/web/mesh/${k}.html`, `<html>${every}`]),
  );
}

function repacked(
  file: Uint8Array,
  more: Record<string, string>,
  change: (raw: Block) => void,
): Uint8Array {
  const { manifest, bytes } = readParcel(file),
    all = new Map(bytes),
    tree = { ...manifest.tree },
    raw = JSON.parse(strFromU8(all.get(tree[SUMMARY]!)!));
  change(raw);
  all.delete(tree[SUMMARY]!);
  for (const [path, text] of Object.entries({ ...more, [SUMMARY]: JSON.stringify(raw) })) {
    const body = strToU8(text);
    tree[path] = blobId(body);
    all.set(tree[path], body);
  }
  return writeParcel({ ...manifest, tree }, all);
}

const line = ({ item, label, state }: Block) =>
  `${item.replace(/^page\//, "")} ${state === "settled" ? "✓ " : ""}${label}`;
const page = (name: string) => `page/${name}`;

const copied = (from: string): string => {
  const up = tempDir("forge-received-");
  expect(spawn(["cp", "-Rp", from, up], up).code).toBe(0);
  return join(up, basename(from));
};
function opens(parcel: string, prepare: (dir: string) => void = () => {}): string {
  const up = tempDir("forge-received-"),
    dir = join(up, TITLE),
    done = run(up, ["new", dir, "--from", parcel]);
  expect({ code: done.code, err: done.err }).toEqual({ code: 0, err: "" });
  prepare(dir);
  return dir;
}
function handedOut(prepare?: (dir: string) => void): { li: string; copy: string } {
  const li = deckIn(tempDir("forge-received-"), prepare),
    done = run(li, ["pack", "--by", "小李"]);
  expect({ code: done.code, err: done.err }).toEqual({ code: 0, err: "" });
  return { li, copy: opens(join(li, `${TITLE}-给同事.deck`)) };
}
let plain: { li: string; copy: string };
beforeAll(() => {
  plain = handedOut();
});
type Team = { li: Person; wang: Person; chen: Person };
async function team(from = plain): Promise<Team> {
  return {
    li: await new Person(copied(from.li), "小李").serves(),
    wang: new Person(copied(from.copy), "小王"),
    chen: new Person(copied(from.copy), "小陈"),
  };
}

describe("几个人各改一份拷贝，在网页上收成一份", () => {
  test("两份拷贝各改不同的页，收稿后两边的改动都在", async () => {
    const li = await new Person(deckIn(tempDir("forge-received-")), "小李").serves(),
      given = await li.exports("deck");
    expect([given.state, given.name]).toEqual(["done", `${TITLE}-给同事.deck`]);
    const wang = await new Person(opens(given.file), "小王").serves(),
      chen = await new Person(opens(given.file), "小陈").serves();
    wang.writes(SUMMARY, "小王改的三件事");
    chen.writes(SALES, "小陈改的销售额");
    li.writes(NEXT, "小李自己改的下一步");
    const before = li.pages();

    const his = await li.receives(await wang.sendsBack()),
      hers = await li.receives(await chen.sendsBack());
    expect([his.by, his.rows.map(line)]).toEqual(["小王", ["summary 第 2 页，小王改了"]]);
    expect(li.pages(), "只是看，稿子不动").toEqual(before);
    await li.takes(his.id, [page("summary")]);
    expect(await li.lists(hers.id)).toEqual(["sales 第 4 页，小陈改了"]);
    await li.takesAll(hers.id);

    expect(li.pages(), "两边的改动都在，别的页没动").toEqual({
      ...before,
      [SUMMARY]: wang.pages()[SUMMARY]!,
      [SALES]: chen.pages()[SALES]!,
    });
    const { text } = await li.gets("/");
    for (const words of ["小王改的三件事", "小陈改的销售额", "小李自己改的下一步"])
      expect(text).toContain(words);
  }, 60_000);

  test("两份拷贝改了同一页，收稿时停下让人选，选哪边就是哪边", async () => {
    const { li, wang } = await team();
    wang.writes(SUMMARY, "小王改的三件事");
    wang.writes(SALES, "小王改的销售额");
    li.writes(SALES, "小李改的销售额");
    li.writes(NEXT, "小李自己改的下一步");
    const his = wang.pages(),
      start = li.pages(),
      { id, rows } = await li.receives(await wang.sendsBack());

    expect(rows.map(line)).toEqual(["summary 第 2 页，小王改了", "sales 第 4 页，两边都改了"]);
    for (const items of [[page("sales")], [page("summary"), page("sales")]])
      await li.refuses(
        "/api/take",
        { id, items: await li.sees(id, ...items), by: "小李" },
        "第 4 页两边都改了，没收。写明用谁的再收",
      );
    expect(await li.changes()).toEqual([]);

    await li.takesAll(id);
    expect(li.pages(), "全收只收小王一个人改的页，两边都改了的不动").toEqual({
      ...start,
      [SUMMARY]: his[SUMMARY]!,
    });
    const mine = li.sources();

    await li.takes(id, [page("sales")], { side: "theirs" });
    expect(li.pages(), "第 4 页是小王的，别的页没动").toEqual({
      ...start,
      [SUMMARY]: his[SUMMARY]!,
      [SALES]: his[SALES]!,
    });
    await li.undoes();
    expect(li.sources(), "撤掉以后回到小李的").toEqual(mine);

    await li.takes(id, [page("sales")], { side: "mine" });
    expect(li.sources(), "留了小李的").toEqual(mine);
    expect(await li.changes()).toEqual([
      "小李：收稿　小王的第 2 页",
      "小李：收稿　第 4 页留了我的",
    ]);
  }, 60_000);

  test("收进来的每一页都记进改动历史，从最近一条撤起，每撤一条都和收它之前逐字节一样", async () => {
    const { li, wang } = await team();
    wang.writes(SUMMARY, "小王改的三件事");
    wang.writes(NEXT, "小王改的下一步");
    wang.adds(APPENDIX, "附录");
    const { id, rows } = await li.receives(await wang.sendsBack());
    expect(rows.map(line)).toEqual([
      "summary 第 2 页，小王改了",
      "next 第 5 页，小王改了",
      "appendix 小王加的「附录」",
    ]);

    const takesOne = async (name: string) => {
      const before = li.sources(),
        took = await li.takes(id, [page(name)]);
      expect([took.reload, took.stopped, took.changes.length]).toEqual([true, null, 1]);
      return before;
    };
    const beforeSummary = await takesOne("summary");
    li.writes(SALES, "小李收完第 2 页自己改的销售额");
    const edited = { page: li.pages()[SALES]!, source: li.sources()[SALES]! },
      beforeNext = await takesOne("next"),
      beforeAppendix = await takesOne("appendix");
    expect(li.pages(), "小王改的和加的都进来了，小李改的还在").toEqual({
      ...wang.pages(),
      [SALES]: edited.page,
    });
    expect(await li.changes()).toEqual([
      "小李：收稿　小王的第 2 页",
      "小李：收稿　小王的第 5 页",
      "小李：收稿　小王加的「附录」",
    ]);

    await li.undoes();
    expect(li.sources(), "撤掉附录").toEqual(beforeAppendix);
    await li.undoes();
    expect(li.sources(), "撤掉第 5 页").toEqual(beforeNext);
    await li.undoes();
    expect(li.sources(), "撤掉第 2 页，收它之后小李改的第 4 页还在").toEqual({
      ...beforeSummary,
      [SALES]: edited.source,
    });
    expect(await li.changes()).toEqual([]);
  }, 60_000);
});

describe("收一个文件", () => {
  test("回答里是谁发的、什么时候、哪几样没定；同一个文件再收还是那一份", async () => {
    const { li, wang } = await team();
    wang.writes(SUMMARY, "小王的");
    const file = await wang.sendsBack(),
      before = li.sources(),
      first = await li.receives(file),
      { header } = readParcel(file).manifest;
    expect(first).toMatchObject({
      id: readParcel(file).id,
      by: "小王",
      ts: header.ts,
      whole: false,
      newer: null,
      fresh: true,
    });
    expect(first.rows).toHaveLength(1);
    expect(refs(li.dir, RECEIVED)).toEqual([RECEIVED + first.id]);
    expect(await li.receives(file)).toEqual({ ...first, fresh: false });
    const { fresh: _, comments, ...standing } = first;
    expect(comments).toEqual({ added: 0, pages: [], dropped: 0 });
    expect(await li.looks(first.id)).toEqual(standing);
    expect(refs(li.dir, RECEIVED)).toHaveLength(1);
    expect(li.sources()).toEqual(before);
  });

  test("他后来又发过一份：旧的那一份指着新的，没有要定的", async () => {
    const { li, wang } = await team();
    wang.writes(SUMMARY, "第一版");
    const old = await wang.sendsBack();
    wang.writes(SUMMARY, "第二版");
    const { id } = await li.receives(await wang.sendsBack()),
      older = await li.receives(old);
    expect([older.newer, older.rows]).toEqual([id, []]);
    await li.refuses(
      "/api/take",
      { id: older.id, items: [{ item: page("summary") }], by: "小李" },
      /^小王后来又发过一份（\d\d-\d\d \d\d:\d\d），这一份里有的那一份都有$/,
    );
  });

  test("收不进来的文件：说清为什么，什么都不留下", async () => {
    const { li, wang } = await team();
    wang.writes(SUMMARY, "小王的");
    const file = await wang.sendsBack(),
      { manifest, bytes } = readParcel(file);
    const odd = (header: Partial<Manifest["header"]>) =>
      writeParcel({ ...manifest, header: { ...manifest.header, ...header } }, bytes);
    const torn = "这个文件坏了或没下完，让对方再发一次";
    put(li.dir, "skeleton/VERSION", "v0.25.0\n");
    for (const [body, sentence] of [
      [Buffer.from("不是一个包"), torn],
      [new Uint8Array(), torn],
      [file.slice(0, file.length - 40), torn],
      [
        odd({ base: NOWHERE, baseBy: "小张" }),
        "这份改动是接着小张打包的那一份改的，这份稿子没见过那一份，对不上。让小张把他那份打包发给你，先收那一份，再收这一份",
      ],
      [
        odd({ skeleton: "v9.9.0" }),
        "这个文件是用骨架 v9.9.0 做的，这份稿子是 v0.25.0，会读错。先把骨架升级，再收一次",
      ],
    ] as const)
      await li.refuses("/api/receive", body, sentence);
    await li.refuses(
      "/api/receive",
      altered(file, ({ tree }) => void (tree["pages/06-Next.forge"] = tree[NEXT]!)),
      "这个文件里第 5 页 next 和第 6 页 Next 的名字只差大小写，没打开。让对方改掉一个名字，再打包一次",
    );
    await li.refuses(
      "/api/receive",
      altered(file, (_, add) => add("assets/.gitignore", "*\n")),
      "这个文件里有不该有的东西（assets/.gitignore），没打开。让对方用「打包给同事」重新打一份",
    );
    put(li.dir, "review/changes.json", "{");
    await li.refuses("/api/receive", file, /review\/changes\.json/);
    expect(refs(li.dir, RECEIVED)).toEqual([]);
  });

  test.each<[string, Record<string, string>]>([
    ["一个 srcset 里几千个逗号", { [BOX]: `<html><img srcset="${",".repeat(3500)}">` }],
    ["网址里一长串问号", { [BOX]: `<html><img src="${"?".repeat(120_000)}\nx">` }],
    [
      "一层套一层，每层把下一层引两次",
      Object.fromEntries(
        Array.from({ length: 31 }, (_, k) => {
          const frame = `<iframe src="${k ? "" : "deep/"}${k + 1}.html"></iframe>`;
          return [
            k ? `assets/web/deep/${k}.html` : BOX,
            `<html>${k}${k < 30 ? frame + frame : ""}`,
          ];
        }),
      ),
    ],
    ["四百个网页你引我、我引你", { [BOX]: MESH, ...meshed(400) }],
  ])(
    "网页块里%s：照样收，几秒内答；改动历史和稿子也照样答",
    async (_, web) => {
      const { li, wang } = await team();
      wang.writes(SUMMARY, "小王的");
      const file = await wang.sendsBack(),
        stuffed = repacked(file, web, raw => {
          raw.zh.blocks.push({ id: "box", html: BOX, bbox: [0, 0, 9, 9] });
        });
      const began = performance.now(),
        { id, rows } = await li.receives(stuffed);
      expect(rows.map((row: Block) => row.item)).toEqual([page("summary")]);
      expect((await li.gets("/api/archives")).received.map((one: Block) => one.id)).toEqual([id]);
      expect((await li.asks("GET", "/api/edit")).status).toBe(200);
      expect(performance.now() - began).toBeLessThan(4000);
    },
    120_000,
  );

  test("十个网页块各引着同一片你引我、我引你的网页：不收，说为什么，什么都不留", async () => {
    const { li, wang } = await team();
    wang.writes(SUMMARY, "小王的");
    const doors = Array.from({ length: 10 }, (_, k) => `assets/web/door${k}.html`),
      stuffed = repacked(
        await wang.sendsBack(),
        { ...Object.fromEntries(doors.map(door => [door, MESH])), ...meshed(400) },
        raw => {
          for (const [k, html] of doors.entries())
            raw.zh.blocks.push({ id: `box${k}`, html, bbox: [0, 0, 9, 9] });
        },
      );
    await li.refuses(
      "/api/receive",
      stuffed,
      "这个文件里的网页引文件引得太多，没打开。所有网页加起来最多引 100 万处。让对方删掉用不着的网页，再打包一次",
    );
    expect(refs(li.dir, RECEIVED)).toEqual([]);
  }, 120_000);

  test("他只改了套在最里面的那个网页：引着它的那一页算改了", async () => {
    const inner = "assets/web/deep/2.html",
      { li, wang } = await team(
        handedOut(dir => {
          put(dir, BOX, '<html><iframe src="deep/1.html"></iframe><iframe src="deep/1.html">');
          put(dir, "assets/web/deep/1.html", '<html><iframe src="2.html"></iframe>');
          put(dir, inner, "<html>原来的");
          rewrite(dir, NEXT, raw => {
            raw.zh.blocks.push({ id: "box", html: BOX, bbox: [0, 0, 9, 9] });
          });
        }),
      );
    put(wang.dir, inner, "<html>小王改的");
    const { rows } = await li.receives(await wang.sendsBack());
    expect(rows.map((row: Block) => row.item)).toEqual([page("next")]);
  });

  test("几 KB 的文件，列的东西摊开有 1 GB 多：不收，说为什么，磁盘上什么都不留", async () => {
    const { li, wang } = await team(
      handedOut(dir => put(dir, "assets/big.bin", new Uint8Array(3_000_000))),
    );
    wang.writes(SUMMARY, "小王的");
    const file = await wang.sendsBack(),
      { manifest, bytes } = readParcel(file),
      tree = { ...manifest.tree };
    for (let k = 0; k < 400; k++) tree[`assets/c${k}.bin`] = tree["assets/big.bin"]!;
    const small = zipSync({
      "parcel.json": strToU8(JSON.stringify({ ...manifest, tree })),
      ...Object.fromEntries([...bytes].map(([id, body]) => [`files/${id}`, body])),
    });
    expect(small.length).toBeLessThan(10_000);
    await li.refuses(
      "/api/receive",
      small,
      "这个文件里的东西太多，没打开。最多 20000 个文件，拆开最多 1 GB。让对方删掉 assets/ 里用不着的，再打包一次",
    );
    expect(refs(li.dir, RECEIVED)).toEqual([]);
  });

  test("稿子放在另一个 git 仓库里面：收不了，说怎么办", async () => {
    const outer = tempDir("forge-received-");
    expect(spawn(["git", "init", "-q"], outer).code).toBe(0);
    const li = await new Person(deckIn(outer), "小李").serves(),
      { wang } = await team();
    wang.writes(SUMMARY, "小王的");
    const file = await wang.sendsBack(),
      before = files(outer),
      { status, body } = await li.asks("POST", "/api/receive", file);
    expect([status, body.error]).toEqual([
      409,
      "稿子文件夹放在另一个 git 仓库里面，收不了稿。把稿子文件夹挪到那个仓库外面再收",
    ]);
    expect(files(outer)).toEqual(before);
    expect(refs(outer, "refs/")).toEqual([]);
  });
});

describe("看他的一页、他的整份", () => {
  const drawn = (li: Person, id: string, name: string) =>
    li.asks("GET", `/api/received/page?id=${id}&item=${encodeURIComponent(page(name))}`);

  test("他的一页照收下以后的样子画：和真收了再看是同一页，页码也对；看的时候什么都不写", async () => {
    const { li, wang } = await team();
    wang.writes(NEXT, "小王的下一步");
    wang.adds("pages/02-z-between.forge", "插在中间");
    put(wang.dir, LOGO, pic("wang"));
    picture(wang.dir, SUMMARY, LOGO);
    rewrite(li.dir, "deck.forge", raw => void (raw.theme.colors.accent1 = "#123456"));
    const { id } = await li.receives(await wang.sendsBack());
    for (const [name, file] of [
      ["next", NEXT],
      ["z-between", "pages/03-z-between.forge"],
      ["summary", SUMMARY],
    ] as const) {
      const before = await li.kept(),
        { status, body, csp } = await drawn(li, id, name);
      expect([name, status, csp]).toEqual([name, 200, SANDBOX]);
      expect(await li.kept(), `看 ${name}，什么都没写`).toEqual(before);
      expect([body.secs.length, body.look, body.web]).toEqual([
        2,
        expect.stringContaining("#123456"),
        {},
      ]);
      await li.takes(id, [page(name)]);
      const after = await li.gets(`/api/page?file=${file}`);
      expect(body.secs, name).toEqual(after.secs);
      await li.undoes();
    }
  }, 60_000);

  test("网页块和样式是他的，记在自己的名下，不和我的同名文件混；程序不带来", async () => {
    const html = (who: string) => `<!doctype html><p>${who}的块</p>`,
      css = (who: string) => `.b { --who: ${who}; }`,
      dressed = (dir: string) => {
        put(dir, BOX, html("小李"));
        put(dir, "assets/web/x.css", css("li"));
        rewrite(dir, SUMMARY, raw => {
          raw.zh.blocks.push({ id: "box", html: BOX, bbox: [0, 0, 90, 90] });
          raw.web = { css: "assets/web/x.css" };
        });
      };
    const { li, wang } = await team(handedOut(dressed));
    put(wang.dir, BOX, html("小王"));
    put(wang.dir, "assets/web/x.css", css("wang"));
    put(wang.dir, JS, 'document.title = "小王的程序";\n');
    rewrite(wang.dir, SUMMARY, raw => void (raw.web.js = JS));
    const { id } = await li.receives(await wang.sendsBack()),
      { status, body } = await drawn(li, id, "summary");
    expect(status).toBe(200);
    const [zh] = body.secs as string[],
      marks = [...zh!.matchAll(/ data-(web|css|js)="([^"]*)"/g)].map(([, kind, at]) => [kind, at]);
    expect(marks.map(([kind]) => kind).sort()).toEqual(["css", "web"]);
    for (const [kind, at] of marks) {
      expect([BOX, "assets/web/x.css"]).not.toContain(at!);
      expect(body.web[at!]).toContain(kind === "web" ? "小王的块" : "--who: wang");
    }
    expect(Object.keys(body.web).sort()).toEqual(marks.map(([, at]) => at!).sort());
    expect(JSON.stringify(body)).not.toContain("小王的程序");
    expect((await li.gets("/")).text).toContain("小李的块");
  });

  test("没有画面可看的：他删的页、不是页的、没有这一样的、收不进来的，都说为什么，什么都不写", async () => {
    const { li, wang } = await team();
    rmSync(join(wang.dir, STORES));
    rewrite(wang.dir, "deck.forge", raw => {
      raw.theme.colors.accent1 = "#112233";
    });
    const elsewhere = deckIn(tempDir("forge-received-"), dir =>
      rewrite(dir, "deck.forge", raw => void Object.assign(raw, { width: 1280, height: 720 })),
    );
    rewrite(elsewhere, SUMMARY, raw => {
      named(raw.zh.blocks, "title").tbox = "别处的三件事";
    });
    expect(run(elsewhere, ["pack", "--by", "小赵"]).code).toBe(0);
    const { id } = await li.receives(await wang.sendsBack()),
      other = await li.receives(readFileSync(join(elsewhere, `${TITLE}-给同事.deck`))),
      before = await li.kept();
    for (const [from, item, sentence] of [
      [id, page("stores"), "小王删了这一页，没有可看的"],
      [id, "theme", "主题不是一页，没有可看的"],
      [id, page("sales"), SAME],
      [id, page("没有这一页"), SAME],
      [
        other.id,
        page("summary"),
        "收不了：那份稿子的页面是 1280×720，这一份是 960×540，大小不一样，拿不过来",
      ],
    ] as const) {
      const { status, body } = await li.asks(
        "GET",
        `/api/received/page?id=${from}&item=${encodeURIComponent(item)}`,
      );
      expect([item, status, body.error]).toEqual([item, 409, sentence]);
    }
    for (const path of ["page?item=page%2Fsales&", "view?", "?"].map(p =>
      `/api/received/${p}id=${NOWHERE}`.replace("/?", "?"),
    )) {
      const { status, body } = await li.asks("GET", path);
      expect([path, status, body.error ?? body.text]).toEqual([path, 409, GONE]);
    }
    expect(await li.kept()).toEqual(before);
  });

  test("他的整份稿子：是他那边的样子，带着不给权限的头；看的时候什么都不写", async () => {
    const { li, wang } = await team();
    wang.writes(SUMMARY, "小王的三件事");
    put(wang.dir, JS, 'document.title = "小王的程序";\n');
    rewrite(wang.dir, SALES, raw => void (raw.web = { js: JS }));
    li.writes(NEXT, "小李的下一步");
    const { id } = await li.receives(await wang.sendsBack()),
      before = await li.kept(),
      { status, body, csp } = await li.asks("GET", `/api/received/view?id=${id}`);
    expect([status, csp]).toEqual([200, SANDBOX]);
    expect(body.text).toContain("小王的三件事");
    expect(body.text).not.toContain("小李的下一步");
    expect(await li.kept()).toEqual(before);
  });

  test("他有一页放了六万个块：几秒内打得开", async () => {
    const { li, wang } = await team();
    wang.writes(SUMMARY, "小王的");
    const file = await wang.sendsBack(),
      crowded = repacked(file, {}, raw => {
        for (let k = 0; k < 60_000; k++)
          raw.zh.blocks.push({ id: `b${k}`, tbox: "字", bbox: [0, 0, 9, 9] });
      }),
      { id } = await li.receives(crowded),
      began = performance.now();
    expect((await li.asks("GET", `/api/received/view?id=${id}`)).status).toBe(200);
    expect(performance.now() - began).toBeLessThan(8000);
  }, 120_000);

  test("我这边用着 git 不收的网页块、字体和网页图标：看他的一页照样能看，不会说收不了", async () => {
    const { li, wang } = await team();
    put(li.dir, ".gitignore", ".DS_Store\nassets/web/mine.html\nassets/own.ttf\nassets/own.svg\n");
    put(li.dir, "assets/own.svg", pic("我的图标"));
    mkdirSync(join(li.dir, "assets"), { recursive: true });
    copyFileSync("/System/Library/Fonts/Supplemental/Arial.ttf", join(li.dir, "assets/own.ttf"));
    rewrite(li.dir, "deck.json", raw => {
      raw.fonts = [{ family: "Own", file: "assets/own.ttf" }];
      raw.favicon = "assets/own.svg";
    });
    put(li.dir, "assets/web/mine.html", "<!doctype html><p>我的块</p>");
    rewrite(li.dir, SALES, raw =>
      raw.zh.blocks.push({ id: "box", html: "assets/web/mine.html", bbox: [0, 0, 90, 90] }),
    );
    wang.writes(SUMMARY, "小王的三件事");
    const { id } = await li.receives(await wang.sendsBack()),
      { status, body } = await drawn(li, id, "summary");
    expect([status, body.error]).toEqual([200, undefined]);
    expect(body.secs[0]).toContain("小王的三件事");
    expect(body.fonts).toContain("font-family:'Own'");
    await li.takes(id, [page("summary")]);
    expect(li.title(SUMMARY)).toBe("小王的三件事");
  });

  test("他的稿子里写了一个文件，那边没有、我这边有：看的时候不把我的拿给它", async () => {
    const secret = pic("只有我这边有"),
      { li, wang } = await team();
    put(li.dir, ".gitignore", ".DS_Store\nassets/secret.svg\n");
    put(li.dir, "assets/secret.svg", secret);
    put(wang.dir, BOX, '<!doctype html><img src="../logo.svg">');
    picture(wang.dir, SUMMARY, LOGO);
    const { manifest, bytes } = readParcel(await wang.sendsBack());
    const blob = manifest.tree[SUMMARY]!,
      words = Buffer.from(bytes.get(blob)!).toString().replaceAll(LOGO, "assets/secret.svg"),
      hashed = new Bun.CryptoHasher("sha1")
        .update(`blob ${Buffer.byteLength(words)}\0`)
        .update(words)
        .digest("hex");
    const { id } = await li.receives(
      writeParcel(
        { ...manifest, tree: { ...manifest.tree, [SUMMARY]: hashed } },
        new Map([...bytes].filter(([key]) => key !== blob).concat([[hashed, Buffer.from(words)]])),
      ),
    );
    const mine = Buffer.from(secret).toString("base64");
    for (const path of [
      `/api/received/view?id=${id}`,
      `/api/received/page?id=${id}&item=page%2Fsummary`,
    ]) {
      const { status, body } = await li.asks("GET", path);
      expect([path, status]).toEqual([path, 200]);
      const all = JSON.stringify(body);
      expect(all.includes(mine) || all.includes("只有我这边有"), path).toBe(false);
    }
  });
});

describe("收下几样", () => {
  test("清单读过以后我又改了：没收，什么都不写；一次收两样，第二样过时了，第一样也不收；同一样写了两次，有一次过时也不收", async () => {
    const { li, wang } = await team();
    wang.writes(SUMMARY, "小王的三件事");
    wang.writes(SALES, "小王的销售额");
    const { id } = await li.receives(await wang.sendsBack()),
      items = await li.sees(id, page("summary"), page("sales")),
      stale = "第 4 页刚又改过，没收。看一眼现在的再点";
    li.writes(SALES, "我刚改的销售额");
    await li.refuses(
      "/api/take",
      { id, items: [items[1]], by: "小李" },
      "第 4 页两边都改了，没收。写明用谁的再收",
    );
    for (const side of ["theirs", "mine"]) {
      await li.refuses("/api/take", { id, items: [items[1]], side, by: "小李" }, stale);
      await li.refuses("/api/take", { id, items, side, by: "小李" }, stale);
    }
    const [now] = await li.sees(id, page("sales"));
    await li.refuses(
      "/api/take",
      { id, items: [items[1], now], side: "theirs", by: "小李" },
      stale,
    );
    expect([li.title(SALES), await li.changes()]).toEqual(["我刚改的销售额", []]);
    await li.takes(id, [page("summary"), page("sales")], { side: "theirs" });
    expect([li.title(SUMMARY), li.title(SALES)]).toEqual(["小王的三件事", "小王的销售额"]);
  }, 30_000);

  test("定过的、没有这一样的、没拿到的、带着程序没点头的：都不收，什么都不写", async () => {
    const { li, wang } = await team();
    wang.writes(SUMMARY, "小王的三件事");
    put(wang.dir, JS, "document.body.dataset.x = 1;\n");
    rewrite(wang.dir, SALES, raw => void (raw.web = { js: JS }));
    const { id } = await li.receives(await wang.sendsBack());
    await li.takes(id, [page("summary")]);
    const settled = await li.sees(id, page("summary")),
      asks = (items: Asked[], more: Block = {}) => ({ id, items, by: "小李", ...more });
    for (const side of [{}, { side: "theirs" }, { side: "mine" }])
      await li.refuses(
        "/api/take",
        asks(settled, side),
        "第 2 页已经定过了。要改主意，先撤掉那一条",
      );
    await li.refuses("/api/take", asks([{ item: page("stores") }]), SAME);
    await li.refuses("/api/take", { ...asks(settled), id: NOWHERE }, GONE);
    const scripts = "这一页带着一段程序（assets/web/x.js），收进来会在你的电脑上跑。信得过再点一次";
    await li.refuses("/api/take", asks(await li.sees(id, page("sales"))), scripts);
    await li.refuses(
      "/api/take",
      asks(await li.sees(id, page("sales")), { side: "theirs" }),
      scripts,
    );
    for (const body of [null, {}, { id }, asks([{ item: page("sales") }], { side: "他的" })])
      await li.refuses("/api/take", body, /^请求里的内容不对：/, 400);
    expect(existsSync(join(li.dir, JS))).toBe(false);
    await li.takes(id, [page("sales")], { scripts: true });
    expect(li.text(JS)).toBe("document.body.dataset.x = 1;\n");
  }, 30_000);

  test("收完就拼好、前后各留一份存档；撤掉那一条，这一样又没定了", async () => {
    const { li, wang } = await team();
    wang.writes(SUMMARY, "小王的三件事");
    li.writes(NEXT, "小李的下一步");
    const { id } = await li.receives(await wang.sendsBack()),
      took = await li.takes(id, [page("summary")]);
    expect(took.rows.map(line)).toEqual(["summary ✓ 第 2 页，收了"]);
    expect(li.text("index.html")).toContain("小王的三件事");
    const said = spawn(["git", "log", "--format=%s", LINE], li.dir).out.trim().split("\n");
    expect(said[0]).toBe("after-take");
    expect((await li.gets("/api/archives")).timeline.length).toBe(said.length);
    const undone = await li.undoes();
    expect(undone.reload).toBe(true);
    expect(await li.lists(id)).toEqual(["summary 第 2 页，小王改了"]);
    expect(li.text("index.html")).not.toContain("小王的三件事");
    await li.ok("POST", "/api/redo");
    expect(await li.lists(id)).toEqual(["summary ✓ 第 2 页，收了"]);
  });

  test("收到一半停下：说收了几样、停在哪一样、为什么、哪几样没动", async () => {
    const { li, wang } = await team();
    for (const file of [COVER, STORES, SALES]) wang.writes(file, "小王改的");
    put(wang.dir, "assets/new.svg", pic("new"));
    picture(wang.dir, STORES, "assets/new.svg");
    const { id } = await li.receives(await wang.sendsBack());
    symlinkSync("/没有这个地方/x.svg", join(li.dir, "assets/new.svg"));
    const took = await li.takes(id, ["cover", "stores", "sales"].map(page));
    expect([took.changes.map((c: Block) => c.take.item), took.stopped, took.reload]).toEqual([
      [page("cover")],
      {
        item: page("stores"),
        why: "assets/new.svg 收不进来，它是个链接，指到稿子目录外面。把链接换成真的文件，或者删掉它，再收一次",
        untouched: [page("sales")],
      },
      true,
    ]);
    expect([li.title(COVER), li.title(SALES) === "小王改的"]).toEqual(["小王改的", false]);
  });

  test("服务开着、收到一半我在外面改了那一页：改在哪一刻都不会被换掉", async () => {
    const { li, wang } = await team();
    wang.writes(SALES, "小王的销售额");
    const { id } = await li.receives(await wang.sendsBack());
    li.closes();
    const draft = new Person(copied(li.dir), "小李");
    draft.writes(SALES, "我刚改的销售额");
    const bin = tempDir("forge-received-git-"),
      counted = join(bin, "looks"),
      edit = join(bin, "edit"),
      git = Bun.which("git")!,
      was = process.env.PATH;
    writeFileSync(
      join(bin, "git"),
      `#!/bin/sh\ncase " $* " in *" ls-files "*" -o "*)\n  n=$(($(cat "${counted}" 2>/dev/null || echo 0) + 1)); echo "$n" > "${counted}"\n  if [ -f "${edit}.$n" ]; then . "${edit}.$n"; fi;;\nesac\nexec "${git}" "$@"\n`,
      { mode: 0o755 },
    );
    const said = new Set<string>();
    let looks = 2;
    process.env.PATH = `${bin}:${was}`;
    try {
      for (let at = 0; at <= looks; at++) {
        const desk = await new Person(copied(li.dir), "小李").serves(),
          items = await desk.sees(id, page("sales")),
          before = await desk.kept();
        for (const name of readdirSync(bin)) if (name !== "git") rmSync(join(bin, name));
        writeFileSync(
          `${edit}.${at}`,
          `cp "${join(draft.dir, SALES)}" "${join(desk.dir, SALES)}"\n`,
        );
        const { status, body } = await desk.asks("POST", "/api/take", {
          id,
          items,
          side: "theirs",
          by: "小李",
        });
        if (at === 0) {
          looks = Number(readFileSync(counted, "utf8"));
          expect([status, desk.title(SALES)]).toEqual([200, "小王的销售额"]);
        } else {
          expect(desk.title(SALES), `第 ${at} 次看稿子之前改的`).toBe("我刚改的销售额");
          if (status !== 200) {
            said.add(body.error);
            const after = await desk.kept();
            expect(after.files["review/changes.json"]).toBe(before.files["review/changes.json"]);
          }
        }
        desk.closes();
      }
    } finally {
      process.env.PATH = was;
    }
    expect([...said].sort()).toEqual(
      [
        "第 4 页刚又改过，没收。看一眼现在的再点",
        "稿子在这期间改过了，没收。再点一次，就从现在的样子收",
      ].sort(),
    );
  }, 120_000);
});

describe("收到的几份", () => {
  test("改动历史旁边列出还有没定的几份；都定了就不列；拿掉一份，再收又回来", async () => {
    const { li, wang, chen } = await team();
    expect((await li.gets("/api/archives")).received).toEqual([]);
    wang.writes(SUMMARY, "小王的三件事");
    wang.writes(NEXT, "小王的下一步");
    chen.writes(SALES, "小陈的销售额");
    const his = await wang.sendsBack(),
      [one, two] = [await li.receives(his), await li.receives(await chen.sendsBack())];
    const listed = async () =>
      (await li.gets("/api/archives")).received.map((r: Block) => [r.by, r.open]);
    expect((await li.gets("/api/archives")).received[1]).toEqual({
      id: one.id,
      by: "小王",
      ts: one.ts,
      title: one.title,
      whole: false,
      open: 2,
    });
    expect(await listed()).toEqual([
      ["小陈", 1],
      ["小王", 2],
    ]);
    await li.takes(one.id, [page("summary")]);
    await li.takes(two.id, [page("sales")], { side: "mine" });
    expect(await listed()).toEqual([["小王", 1]]);

    const before = li.sources();
    expect(await li.ok("POST", "/api/received/drop", { id: one.id })).toEqual({});
    expect(await listed()).toEqual([]);
    expect(refs(li.dir, RECEIVED)).toEqual([RECEIVED + two.id]);
    expect(li.sources()).toEqual(before);
    expect((await li.asks("GET", `/api/received?id=${one.id}`)).body.error).toBe(GONE);
    expect(await li.ok("POST", "/api/received/drop", { id: one.id }), "再拿一次也不出错").toEqual(
      {},
    );
    expect((await li.receives(his)).rows.map(line)).toEqual([
      "summary ✓ 第 2 页，收了",
      "next 第 5 页，小王改了",
    ]);
    for (const body of [null, {}, { id: 3 }])
      await li.refuses("/api/received/drop", body, "请求里的内容不对：要写 id：哪一份", 400);
  }, 30_000);

  test("有一份读不出来：别的照样列，它单占一行说为什么，拿得掉", async () => {
    const { li, wang, chen } = await team();
    wang.writes(SUMMARY, "小王的三件事");
    chen.writes(SALES, "小陈的销售额");
    const [his, hers] = [await wang.sendsBack(), await chen.sendsBack()];
    const [one, two] = [await li.receives(his), await li.receives(hers)];
    const { timeline, received } = await li.gets("/api/archives"),
      LOST = "这份稿子的 git 里少了东西，这一份存档用不了";
    repoint(li.dir, RECEIVED + one.id, `deck/${SUMMARY}`, "f".repeat(40));
    const stuck = { id: one.id, by: "小王", ts: one.ts, title: one.title, whole: false, open: 0 };
    expect(await li.gets("/api/archives")).toEqual({
      unavailable: "",
      listed: expect.any(String),
      timeline,
      received: [received[0], { ...stuck, stuck: LOST }],
    });
    expect((await li.asks("GET", `/api/received?id=${one.id}`)).body.error).toBe(LOST);
    await li.refuses("/api/take", { id: one.id, items: [{ item: page("summary") }] }, LOST);
    expect((await li.receives(hers)).id).toBe(two.id);
    for (const listing of ["{oops", JSON.stringify({ tree: {} }), JSON.stringify({ header: {} })]) {
      relist(li.dir, RECEIVED + one.id, listing);
      expect((await li.gets("/api/archives")).received, listing).toEqual([
        received[0],
        { ...stuck, by: "", ts: "", title: "", stuck: LOST },
      ]);
      await li.refuses("/api/receive", his, LOST);
      expect((await li.receives(hers)).id).toBe(two.id);
    }
    await li.ok("POST", "/api/received/drop", { id: one.id });
    expect((await li.gets("/api/archives")).received).toEqual(received.slice(0, 1));
  }, 60_000);

  test("以前留下的一份里两页一个名字：收下一页以后剩下的列不出来，回答照样说收了什么", async () => {
    const { li, wang } = await team();
    wang.adds(APPENDIX, "附录");
    const parcel = unchecked(
        altered(await wang.sendsBack(), ({ tree }) => {
          tree["pages/06-dup.forge"] = tree["pages/07-dup.forge"] = tree[APPENDIX]!;
          delete tree[APPENDIX];
        }),
      ),
      { id } = hold(li.dir, "received", parcel);
    expect(await li.takes(id, [page("dup")])).toMatchObject({
      changes: [{ file: "pages/06-dup.forge" }],
      rows: [],
      told: ["剩下的几样列不出来：这一份现在读不出来，看不到改了什么"],
      stopped: null,
      reload: true,
    });
    expect((await li.gets("/api/archives")).received).toMatchObject([
      { id, by: "小王", open: 0, stuck: "这一份现在读不出来，看不到改了什么" },
    ]);
  });

  test("改动历史写坏了：存档照样列，收到的那几份先不列", async () => {
    const { li, wang } = await team();
    wang.writes(SUMMARY, "小王的三件事");
    await li.receives(await wang.sendsBack());
    const { timeline } = await li.gets("/api/archives");
    put(li.dir, "review/changes.json", "{");
    expect(await li.gets("/api/archives")).toMatchObject({ timeline, received: [] });
  });

  test("稿子的仓库是 SHA-256 的：存档照样列，没有收到的", async () => {
    const dir = deckIn(tempDir("forge-received-"));
    expect(spawn(["git", "init", "-q", "--object-format=sha256"], dir).code).toBe(0);
    const li = await new Person(dir, "小李").serves(),
      { timeline, received } = await li.gets("/api/archives");
    expect([timeline.length > 0, received]).toEqual([true, []]);
  });
});

describe("在网页上打包", () => {
  const NOT_COPY = "这份稿子不是别人打包过来的，没有「改动」可发。要发就发整份：pack";

  test("打包给同事：文件在稿子里，拼的时候的提醒一起回来", async () => {
    const { li } = await team();
    picture(li.dir, SUMMARY, "assets/没有.svg");
    const given = refs(li.dir, GIVEN).length,
      told = await li.exports("deck");
    expect(told).toMatchObject({
      state: "done",
      kind: "deck",
      name: `${TITLE}-给同事.deck`,
      file: join(li.dir, `${TITLE}-给同事.deck`),
      told: expect.stringMatching(
        /^打包好了：开店计划-给同事\.deck，5 页，\d+ KB。里面有讲稿、对内的页和批注，只给自己人$/,
      ),
    });
    expect(told.warnings).toEqual([expect.stringMatching(/^注意，画 zh 网页时：.*没有\.svg/)]);
    expect(readParcel(readFileSync(told.file)).manifest.header).toMatchObject({
      kind: "deck",
      by: "小李",
      base: null,
    });
    expect(refs(li.dir, GIVEN)).toHaveLength(given + 1);
  });

  test("发回改动：发之前说得出改了什么；没有要发的，不写文件", async () => {
    const wang = await new Person(copied(plain.copy), "小王").serves();
    expect((await wang.gets("/api/edit")).copy).toEqual({
      by: "小李",
      ts: wang.json("review/from.json").ts,
    });
    expect(await wang.gets("/api/export/changes")).toEqual({ told: "" });
    const before = await wang.kept();
    expect(await wang.exports("changes")).toMatchObject({
      state: "failed",
      kind: "changes",
      error: "和拿到的时候一样，没有要发回的",
    });
    expect(await wang.kept()).toEqual(before);
    wang.writes(SUMMARY, "小王的三件事");
    wang.adds(APPENDIX, "附录");
    expect(await wang.gets("/api/export/changes")).toEqual({ told: "改了第 2 页，加了 1 页" });
    const told = await wang.exports("changes");
    expect([told.state, told.name, told.warnings, told.told]).toEqual([
      "done",
      `${TITLE}-小王改的.deck`,
      [],
      expect.stringMatching(/。改了 summary，加了 appendix。发回给小李$/),
    ]);
  });

  test("发回改动：放了一张没用上的图，发之前和发完都说它没发", async () => {
    const wang = await new Person(copied(plain.copy), "小王").serves(),
      left = "assets/新图.svg 没有哪一页在用，不会发回去；要发就先把它用到页里";
    put(wang.dir, "assets/新图.svg", pic("new"));
    expect(await wang.gets("/api/export/changes")).toEqual({ told: "", left });
    wang.writes(SUMMARY, "小王的三件事");
    expect(await wang.gets("/api/export/changes")).toEqual({ told: "改了第 2 页", left });
    const { state, warnings, file } = await wang.exports("changes");
    expect([state, warnings]).toEqual(["done", [`注意，${left}`]]);
    expect(Object.keys(readParcel(readFileSync(file)).manifest.tree)).not.toContain(
      "assets/新图.svg",
    );
  });

  test("不是拷贝：没有改动可发；拷贝的来历写坏了，照样能改能看", async () => {
    const { li } = await team();
    expect((await li.gets("/api/edit")).copy).toBeNull();
    expect(await li.exports("changes")).toMatchObject({ state: "failed", error: NOT_COPY });
    const { status, body } = await li.asks("GET", "/api/export/changes");
    expect([status, body.error]).toEqual([409, NOT_COPY]);
    put(li.dir, "review/from.json", "{");
    expect((await li.gets("/api/edit")).copy).toBeNull();
    expect(await li.exports("deck")).toMatchObject({
      state: "failed",
      error: "review/from.json 写坏了，看不出这份稿子是从哪一份来的。删掉它，再用 pack 发整份",
    });
  });

  test("打包的时候来的改动排在后面：包里是改之前的，改动也在", async () => {
    const { li } = await team(),
      { revs } = await li.gets("/api/edit"),
      was = li.title(SUMMARY);
    const started = await li.ok("POST", "/api/export", { kind: "deck", by: "小李" });
    expect(started).toMatchObject({ state: "running", kind: "deck" });
    const again = await li.asks("POST", "/api/export", { kind: "changes", by: "小李" });
    expect([again.status, again.body.error]).toEqual([409, "正在导出整份稿子，好了再导出下一份"]);
    const edited = await li.ok("POST", "/api/edit", {
      file: SUMMARY,
      rev: revs[SUMMARY],
      lang: "zh",
      op: "text",
      id: "title",
      value: "打包时改的",
    });
    const told = await li.gets("/api/export");
    expect([edited.file, told.state], "改动存上的时候已经打包完了").toEqual([SUMMARY, "done"]);
    const { manifest, bytes } = readParcel(readFileSync(told.file));
    expect(Buffer.from(bytes.get(manifest.tree[SUMMARY]!)!).toString()).toContain(was);
    expect(li.title(SUMMARY)).toBe("打包时改的");
  });

  test("写错了要什么：400；存档不能打包", async () => {
    const { li } = await team();
    for (const [body, sentence] of [
      [{ kind: "deck", by: 3 }, /by 要写成文字/],
      [{ kind: "deck", by: "", at: "HEAD" }, /打包的是现在的样子/],
      [{ kind: "keynote" }, /kind 要是 pptx、pdf、web、review、deck、changes 之一/],
    ] as const)
      await li.refuses("/api/export", body, sentence, 400);
  });
});

describe("只有这台电脑上的审稿页能收、能看、能打包", () => {
  const OTHER_SITE = "别的网站不能改这份稿子，只有这个审稿页能改",
    FAR = "只能在开着这个服务的那台电脑上改。这里能看、能提意见",
    NAMED = "要用 127.0.0.1 或 localhost 打开才能改。这里能看、能提意见",
    ELSEWHERE =
      "用这个地址打不开这份稿子。在开着这个服务的那台电脑上用 127.0.0.1 或 localhost 打开；别的设备用 serve --lan 打印的那个地址打开",
    EXPORT = "只能在开着这个服务的那台电脑上、用 127.0.0.1 或 localhost 打开时导出";

  test("别的电脑、别的网站、「看」打开的那一份里的程序，都写不了；本机的审稿页可以", async () => {
    const { li, wang, chen } = await team();
    wang.writes(SUMMARY, "小王的三件事");
    chen.writes(SALES, "小陈的销售额");
    const { id } = await li.receives(await wang.sendsBack()),
      hers = await chen.sendsBack(),
      items = await li.sees(id, page("summary"));
    const writes: [string, unknown, string, string][] = [
      ["/api/receive", hers, FAR, NAMED],
      ["/api/take", { id, items, by: "小李" }, FAR, NAMED],
      ["/api/export", { kind: "deck", by: "小李" }, EXPORT, EXPORT],
      ["/api/export", { kind: "changes", by: "小李" }, EXPORT, EXPORT],
      ["/api/received/drop", { id }, FAR, NAMED],
    ];
    const own = new URL(li.url).host;
    for (const [path, body, far, named] of writes) {
      const from = (sentence: string, how: From) => li.refuses(path, body, sentence, 403, how);
      await from(far, { ip: "192.168.1.5" });
      await from(OTHER_SITE, { headers: { Origin: "https://evil.example" } });
      await from(OTHER_SITE, { headers: { Origin: "null", "Sec-Fetch-Site": "cross-site" } });
      await from(OTHER_SITE, { headers: { Origin: "null" } });
      await from(named, {
        lan: true,
        headers: { Host: "notes.local:8765", Origin: "http://notes.local:8765" },
      });
      for (const lan of [false, true])
        await from(ELSEWHERE, {
          lan,
          headers: { Host: "deck.example:8765", Origin: "http://deck.example:8765" },
        });
    }
    for (const [path, body] of writes) {
      const { status } = await li.asks("POST", path, body, {
        headers: { Origin: `http://${own}`, "Sec-Fetch-Site": "same-origin" },
      });
      expect([path, status]).toEqual([path, 200]);
      if (path === "/api/export")
        await until("打包完", async () => (await li.gets("/api/export")).state !== "running");
    }
    expect(li.title(SUMMARY)).toBe("小王的三件事");
  }, 60_000);

  test("别的电脑什么都看不到：收到的清单、那一页、那整份、哪几份没定、这份是谁给的；这台电脑上换个主机名来问，同事的稿子也看不到", async () => {
    const { li, wang } = await team();
    wang.writes(SUMMARY, "小王的三件事");
    const { id } = await li.receives(await wang.sendsBack());
    const theirs = [
        `/api/received?id=${id}`,
        `/api/received/page?id=${id}&item=page%2Fsummary`,
        `/api/received/view?id=${id}`,
        "/api/export/changes",
      ],
      hidden = async (paths: string[], from: From) => {
        for (const path of paths) {
          const { status, body } = await li.asks("GET", path, undefined, from);
          expect([path, status, JSON.stringify(body).includes("小王")]).toEqual([path, 403, false]);
        }
      };
    await hidden([...theirs, "/api/archives"], { ip: "192.168.1.5" });
    await hidden(theirs, { headers: { Host: "deck.example:8765" } });
    await hidden(theirs, { lan: true, headers: { Host: "notes.local:8765" } });
    const copy = await new Person(copied(wang.dir), "小王").serves(),
      { body } = await copy.asks("GET", "/api/edit", undefined, { ip: "192.168.1.5" });
    expect(body.copy).toBeNull();
  });
});
