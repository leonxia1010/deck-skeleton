import { afterAll, describe, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sha1 } from "../../src/deck/serve.ts";
import { ForgeService } from "../../src/forge/serve.ts";
import { cleanUp, type Done, REPO, spawn, tempDir } from "../harness.ts";
import { type Block, named, rewrite } from "./service.ts";

afterAll(cleanUp);

const CLI = join(REPO, "src", "forge", "cli.ts"), TITLE = "开店计划";
const SUMMARY = "02-summary.forge", SALES = "04-sales.forge", NEXT = "05-next.forge", APPENDIX = "09-appendix.forge";
const WHEN = "\\d\\d-\\d\\d \\d\\d:\\d\\d", SIZE = "\\d+(\\.\\d+)? KB";

function says(step: string, done: Done, sentence: string, code = 0): void {
  expect({ code: done.code, said: done.code ? done.err : done.out }, step).toEqual({ code, said: expect.stringMatching(new RegExp(`^${sentence}$`, "m")) });
}

class Person {
  readonly dir: string;

  constructor(town: string, readonly name: string) {
    mkdirSync(join(town, name));
    this.dir = join(town, name, TITLE);
  }

  run(...args: string[]): Done {
    return spawn([process.execPath, CLI, ...args], this.dir);
  }

  startsDeck(): void {
    says(`${this.name}新建稿子`, spawn([process.execPath, CLI, "new", this.dir], REPO), `稿子建好了：${this.dir}`);
  }

  packs(): string {
    says(`${this.name}把稿子打包给同事`, this.run("pack", "--by", this.name), `打包好了：${TITLE}-给同事.deck，8 页，${SIZE}。里面有讲稿、对内的页和批注，只给自己人`);
    return join(this.dir, `${TITLE}-给同事.deck`);
  }

  opens(parcel: string, from: Person): void {
    const done = spawn([process.execPath, CLI, "new", this.dir, "--from", parcel], REPO);
    says(`${this.name}打开${from.name}打包的稿子`, done, `稿子打开了：${this.dir}，8 页，${from.name} ${WHEN} 打包的`);
  }

  writesTitle(page: string, words: string): void {
    rewrite(this.dir, join("pages", page), raw => void (named(raw.zh.blocks, "title").tbox = words));
    this.builds();
  }

  addsPage(page: string, title: string): void {
    const side = (words: string) => ({ title: words, blocks: [{ id: "title", tbox: words, bbox: [56, 52, 800, 36], st: "@title" }] });
    writeFileSync(join(this.dir, "pages", page), JSON.stringify({ zh: side(title), en: side("Appendix") }, null, 2) + "\n");
    this.builds();
  }

  builds(): string {
    const done = this.run("build");
    expect({ code: done.code, err: done.err }, `${this.name}改完重拼`).toEqual({ code: 0, err: "" });
    return readFileSync(join(this.dir, "index.html"), "utf8");
  }

  sendsBack(to: Person, what: string): string {
    const parcel = `${TITLE}-${this.name}改的.deck`;
    says(`${this.name}只发回改动`, this.run("pack", "--back", "--by", this.name), `打包好了：${parcel}，${SIZE}。${what}。发回给${to.name}`);
    copyFileSync(join(this.dir, parcel), join(to.dir, parcel));
    return parcel;
  }

  looksAt(parcel: string, from: Person): string[] {
    const done = this.run("take", parcel);
    says(`${this.name}先看${from.name}发回了什么`, done, `${from.name}发回的，${WHEN}`);
    return done.out.split("\n").filter(line => line.startsWith("  ")).map(line => line.trim().replace(/\s+/g, " "));
  }

  takes(parcel: string, ...what: string[]): Done {
    return this.run("take", parcel, ...what, "--by", this.name);
  }

  pages(): Record<string, Block> {
    return Object.fromEntries(readdirSync(join(this.dir, "pages")).sort().map(f => [f, JSON.parse(readFileSync(join(this.dir, "pages", f), "utf8"))]));
  }

  sources(): Record<string, string> {
    const inside = ["pages", "assets"].flatMap(d => readdirSync(join(this.dir, d), { recursive: true }).map(f => join(d, String(f))));
    return Object.fromEntries(["deck.forge", "deck.json", ...inside].filter(f => statSync(join(this.dir, f)).isFile()).sort().map(f => [f, sha1(readFileSync(join(this.dir, f)))]));
  }

  private async asks(method: string, path: string): Promise<Block> {
    const service = new ForgeService(this.dir);
    await service.start();
    const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: req => service.handle(req, "127.0.0.1") });
    try {
      const res = await fetch(`http://127.0.0.1:${server.port}${path}`, { method }), body = (await res.json()) as Block;
      expect({ status: res.status, error: body.error }, `${this.name}：${method} ${path}`).toEqual({ status: 200, error: undefined });
      return body;
    } finally {
      server.stop(true);
    }
  }

  async history(): Promise<string[]> {
    return (await this.asks("GET", "/api/changes")).changes.map((c: Block) => `${c.by}：${c.what}　${c.label}`);
  }

  async undoes(): Promise<void> {
    await this.asks("POST", "/api/undo");
  }
}

function handsOut(...names: string[]): [giver: Person, ...colleagues: Person[]] {
  const town = tempDir("forge-handoff-"), giver = new Person(town, "小李"), colleagues = names.map(name => new Person(town, name));
  giver.startsDeck();
  const parcel = giver.packs();
  for (const colleague of colleagues) colleague.opens(parcel, giver);
  return [giver, ...colleagues];
}

describe("几个人各改一份拷贝，再收成一份", () => {
  test("两份拷贝各改不同的页，收稿后两边的改动都在", () => {
    const [li, wang, chen] = handsOut("小王", "小陈") as [Person, Person, Person];
    wang.writesTitle(SUMMARY, "小王改的三件事");
    chen.writesTitle(SALES, "小陈改的销售额");
    li.writesTitle(NEXT, "小李自己改的下一步");
    const before = li.pages();

    const his = wang.sendsBack(li, "改了 summary"), hers = chen.sendsBack(li, "改了 sales");
    expect(li.looksAt(his, wang)).toEqual(["summary 第 2 页，小王改了"]);
    expect(li.pages(), "只是看，稿子不动").toEqual(before);
    says("小李收小王的第 2 页", li.takes(his, "summary"), "收了 summary（第 2 页）");
    expect(li.looksAt(hers, chen)).toEqual(["sales 第 4 页，小陈改了"]);
    expect(li.takes(hers, "all").code, "小李把小陈改的全收下").toBe(0);

    expect(li.pages(), "两边的改动都在，别的页没动").toEqual({ ...before, [SUMMARY]: wang.pages()[SUMMARY]!, [SALES]: chen.pages()[SALES]! });
    const shown = li.builds();
    for (const words of ["小王改的三件事", "小陈改的销售额", "小李自己改的下一步"]) expect(shown).toContain(words);
  });

  test("两份拷贝改了同一页，收稿时停下让人选，选哪边就是哪边", async () => {
    const [li, wang] = handsOut("小王") as [Person, Person];
    wang.writesTitle(SALES, "小王改的销售额");
    li.writesTitle(SALES, "小李改的销售额");
    const parcel = wang.sendsBack(li, "改了 sales"), mine = li.sources();

    expect(li.looksAt(parcel, wang)).toEqual(["sales 第 4 页，两边都改了"]);
    says("没说用谁的，停下", li.takes(parcel, "sales"), "第 4 页两边都改了，没收。用小王的加 --theirs，留我的加 --mine", 1);
    expect(li.sources(), "停下的时候一个文件都没动").toEqual(mine);
    li.takes(parcel, "all");
    expect(li.sources(), "全收也不动两边都改了的页").toEqual(mine);
    expect(await li.history()).toEqual([]);

    says("用小王的", li.takes(parcel, "sales", "--theirs"), "收了 sales（第 4 页）");
    expect(li.pages()[SALES]).toEqual(wang.pages()[SALES]!);
    await li.undoes();
    expect(li.sources(), "撤掉以后回到小李的").toEqual(mine);

    expect(li.takes(parcel, "sales", "--mine").code, "留我的").toBe(0);
    expect(li.sources(), "留了小李的").toEqual(mine);
    expect(await li.history()).toEqual(["小李：收稿　第 4 页留了我的"]);
  });

  test("收进来的每一页都记进改动历史，从最近一条撤起，每撤一条都和收它之前逐字节一样", async () => {
    const [li, wang] = handsOut("小王") as [Person, Person];
    wang.writesTitle(SUMMARY, "小王改的三件事");
    wang.writesTitle(NEXT, "小王改的下一步");
    wang.addsPage(APPENDIX, "附录");
    const parcel = wang.sendsBack(li, "改了 summary、next，加了 appendix");
    expect(li.looksAt(parcel, wang)).toEqual(["summary 第 2 页，小王改了", "next 第 5 页，小王改了", "appendix 小王加的「附录」"]);

    const before = ["summary", "next", "appendix"].map(page => {
      const sources = li.sources();
      expect(li.takes(parcel, page).code, `小李收 ${page}`).toBe(0);
      return sources;
    });
    expect(li.pages(), "小王改的和加的都进来了").toEqual(wang.pages());
    expect(await li.history()).toEqual(["小李：收稿　小王的第 2 页", "小李：收稿　小王的第 5 页", "小李：收稿　小王加的「附录」"]);

    for (const sources of before.reverse()) {
      await li.undoes();
      expect(li.sources()).toEqual(sources);
    }
    expect(await li.history()).toEqual([]);
  });
});
