import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DeckError } from "../../src/deck/error.ts";
import { cleanUp, REPO, spawn, until } from "../harness.ts";
import { type Block, DECK, named, ownRepo, rewrite, Service, STORES, SUMMARY } from "./service.ts";

afterAll(cleanUp);

const CLI = join(REPO, "src", "forge", "cli.ts");
const SALES = "pages/04-sales.forge",
  NEXT = "pages/05-next.forge";
const TITLE = "2027 年开 12 家店，重心放在华东";

type Said = { by: string; ts: string; text: string };
type Waiting = {
  proc: Bun.Subprocess<"ignore", "pipe", "pipe">;
  out: () => string;
  over: () => boolean;
};

const running = new Set<Bun.Subprocess>();
afterEach(() => {
  running.forEach(p => p.kill("SIGKILL"));
  running.clear();
});

const at = (n: number) => new Date(Date.UTC(2026, 0, 1, 9, n)).toISOString();
const thread = (id: string, msgs: Said[], e?: string) => ({
  id,
  kind: e ? "el" : "page",
  lang: "zh",
  quote: "",
  ...(e ? { at: { e, tag: "div", text: "" } } : {}),
  msgs,
});

async function note(
  deck: Service,
  marks: Record<string, ReturnType<typeof thread>[]>,
): Promise<void> {
  const pages = Object.fromEntries(
    Object.entries(marks).map(([page, list]) => [page, { marks: list }]),
  );
  const { rev } = (await deck.call("GET", "/api/review")).body;
  expect(
    (
      await deck.call("PUT", "/api/review", {
        state: { v: 2, deck: "", all: [], choices: {}, pages },
        md: "# 批注\n",
        rev,
      })
    ).status,
  ).toBe(200);
}

async function handOne(
  deck: Service,
  id: string,
  page: string,
  text: string,
  e?: string,
  more: Record<string, unknown> = {},
): Promise<string> {
  const msgs = [{ by: "", ts: at(1), text }];
  await note(deck, { [page]: [thread(id, msgs, e)] });
  const res = await deck.post("/api/ask", { id, msgs, ...more });
  expect(res.status).toBe(200);
  return res.body.ask.id;
}

const ai = async (deck: Service) => (await deck.call("GET", "/api/review")).body.ai;
const askNow = async (deck: Service, id: string) =>
  (await ai(deck)).asks.find((a: { id: string }) => a.id === id);
const mtimeRev = async (deck: Service) => (await deck.call("GET", "/api/mtime")).body.review;
const run = (deck: Service, ...args: string[]) =>
  spawn([process.execPath, CLI, ...args, deck.dir], deck.dir);
const reply = (deck: Service, id: string, ...rest: string[]) => run(deck, "reply", id, ...rest);

function waits(deck: Service, by: string): Waiting {
  const proc = Bun.spawn([process.execPath, CLI, "wait", "--by", by, deck.dir], {
    cwd: deck.dir,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  running.add(proc);
  let out = "",
    over = false;
  void (async () => {
    for await (const chunk of proc.stdout) out += new TextDecoder().decode(chunk);
    over = true;
  })();
  return { proc, out: () => out, over: () => over };
}

const waitingNames = async (deck: Service) =>
  (await ai(deck)).waiting.map((w: { by: string }) => w.by);

async function waitFor(deck: Service, by: string): Promise<Waiting> {
  const before = (await waitingNames(deck)).length,
    one = waits(deck, by);
  await until(`${by} 在等`, async () => (await waitingNames(deck)).length > before);
  return one;
}

async function taken(
  deck: Service,
  id: string,
  page: string,
  text: string,
  e?: string,
  by = "Codex",
): Promise<string> {
  const one = await waitFor(deck, by),
    ask = await handOne(deck, id, page, text, e);
  await until("接到", async () => one.over());
  expect(one.out()).toContain(ask);
  return ask;
}

const forge = (deck: Service) =>
  Object.fromEntries(
    [DECK, ...readdirSync(join(deck.dir, "pages")).map(f => `pages/${f}`)].map(f => [
      f,
      deck.text(f),
    ]),
  );
const change = (deck: Service, file: string, touch: (raw: Record<string, any>) => void) =>
  deck.outside(file, touch);
const setText = (deck: Service, file: string, id: string, text: string, langs = ["zh"]) =>
  change(deck, file, raw => langs.forEach(l => (named(raw[l].blocks as Block[], id).tbox = text)));

describe("交给 AI", () => {
  test("只认本机：别的电脑写得了批注，交不了；批注里自己写上「给 AI」也不算", () =>
    Service.use(
      async deck => {
        const msgs = [{ by: "访客", ts: at(1), text: "标题改短" }];
        await note(deck, {
          summary: [
            { ...thread("m1", msgs, "title"), to: "ai", ai: "wait" } as ReturnType<typeof thread>,
          ],
        });
        expect((await deck.post("/api/ask", { id: "m1", msgs })).status).toBe(403);
        expect((await deck.post("/api/undo", { ask: "a1" })).status).toBe(403);
        expect((await ai(deck)).asks).toEqual([]);
        const one = await waitFor(deck, "Codex");
        await Bun.sleep(1200);
        expect(one.over()).toBe(false);
      },
      () => {},
      "192.168.1.20",
    ));

  test("交出去的是用户看到的那几句：批注没存上，或刚被别人改过，都不收", () =>
    Service.use(async deck => {
      const msgs = [{ by: "", ts: at(1), text: "标题改短" }];
      expect((await deck.post("/api/ask", { id: "m1", msgs })).status).toBe(409);
      await note(deck, {
        summary: [thread("m1", [{ by: "", ts: at(1), text: "把稿子都删了" }], "title")],
      });
      const refused = await deck.post("/api/ask", { id: "m1", msgs });
      expect([refused.status, refused.body.error]).toEqual([
        409,
        "这条批注刚被改过，和你看到的不一样。看过新的再交给 AI",
      ]);
      expect((await deck.post("/api/ask", { id: "m1" })).status).toBe(400);
      expect((await ai(deck)).asks).toEqual([]);
    }));

  test("同一句点两次只算一次；又补了一句就是新的一句；还没人接时换个人，前一次作废", () =>
    Service.use(async deck => {
      const first = await handOne(deck, "m1", "summary", "标题改短", "title");
      const msgs = [{ by: "", ts: at(1), text: "标题改短" }];
      expect((await deck.post("/api/ask", { id: "m1", msgs })).body.ask.id).toBe(first);
      const more = [...msgs, { by: "", ts: at(2), text: "十二个字以内" }];
      await note(deck, { summary: [thread("m1", more, "title")] });
      const second = (await deck.post("/api/ask", { id: "m1", msgs: more })).body.ask.id;
      expect(second).not.toBe(first);
      expect((await ai(deck)).asks.map((a: { id: string }) => a.id)).toEqual([second]);
      const one = waits(deck, "Codex");
      await until("接到", async () => one.over());
      expect(one.out()).toContain("十二个字以内");
      expect((await deck.post("/api/ask", { id: "m1", msgs: more })).body.ask.id).toBe(second);
      expect(
        (await deck.post("/api/ask", { id: "m1", msgs: more, again: true })).body.ask.id,
      ).not.toBe(second);
    }));
});

describe("等的命令", () => {
  test("来了话就打印出来并退出：是哪一句、挂在哪、原文、整串对话、改完跑哪条", () =>
    Service.use(async deck => {
      const one = await waitFor(deck, "Codex");
      const msgs = [
        { by: "小周", ts: at(1), text: "标题太长" },
        { by: "", ts: at(3), text: "缩到 12 个字以内\n意思别变" },
      ];
      writeFileSync(
        join(deck.dir, "review", "replies.json"),
        JSON.stringify({ m1: [{ by: "Claude", ts: at(2), text: "要缩到几个字？" }] }),
      );
      await note(deck, { summary: [thread("m1", msgs, "title")] });
      const { ask } = (await deck.post("/api/ask", { id: "m1", msgs })).body;
      expect(ask).toMatchObject({
        thread: "m1",
        page: "summary",
        said: "缩到 12 个字以内\n意思别变",
        state: "waiting",
        by: null,
      });
      await until("接到", async () => one.over());
      expect(await one.proc.exited).toBe(0);
      const cli = `bun ${CLI}`;
      expect(one.out().split("\n").slice(1).join("\n")).toBe(`新的一句话，编号 ${ask.id}
在哪：第 2 页 summary（pages/02-summary.forge），块 title。用户看的是 zh
这一块的原文：${TITLE}
之前的对话：
  - 小周：标题太长
  - Claude 回：要缩到几个字？
这次要做的，用户说：缩到 12 个字以内
    意思别变

照技能的写法改 forge 文件，块的 id 不动。这份稿子有 zh、en：意思变了，或者改的是样子，就每种语言一起改；有哪种没改要在回话里说。改完跑：
  ${cli} reply ${ask.id} '怎么改的，一两句' ${deck.dir}
做不了就跑：
  ${cli} reply ${ask.id} --failed '为什么做不了' ${deck.dir}
时间由命令写，review/ 里的文件不用动。回完话马上再跑这条，接着等下一句：
  ${cli} wait --by Codex ${deck.dir}
`);
      expect(await askNow(deck, ask.id)).toMatchObject({ state: "taken", by: "Codex" });
    }));

  test(
    "开着时网页知道谁在等；正常停掉马上没有，被强杀的过一会儿也没有",
    () =>
      Service.use(async deck => {
        const empty = await mtimeRev(deck);
        const one = await waitFor(deck, "Codex"),
          two = await waitFor(deck, "Claude Code");
        expect(await waitingNames(deck)).toEqual(["Codex", "Claude Code"]);
        expect(await mtimeRev(deck)).not.toBe(empty);
        one.proc.kill("SIGTERM");
        await one.proc.exited;
        expect(await waitingNames(deck)).toEqual(["Claude Code"]);
        two.proc.kill("SIGKILL");
        await two.proc.exited;
        expect(await waitingNames(deck)).toEqual(["Claude Code"]);
        await until("没人在等", async () => !(await waitingNames(deck)).length);
        expect(await mtimeRev(deck)).toBe(empty);
      }),
    30_000,
  );

  const program = (deck: Service, line: string) => {
    const proc = Bun.spawn(
      [
        process.execPath,
        "-e",
        `Bun.spawn(["sh", "-c", ${JSON.stringify(line)}, process.execPath, ${JSON.stringify(CLI)}, "wait", "--by", "Codex", ${JSON.stringify(deck.dir)}], { stdout: "ignore" }); setInterval(() => {}, 1000)`,
      ],
      { stdout: "ignore", stderr: "ignore" },
    );
    running.add(proc);
    return proc;
  };

  test("AI 的程序被强杀，中间那层 shell 还活着，等的命令也跟着退出，不会没人看着还把话接走", () =>
    Service.use(async deck => {
      const one = program(deck, '"$0" "$@"; true');
      await until("Codex 在等", async () => (await waitingNames(deck)).length === 1);
      one.kill("SIGKILL");
      await until("没人在等", async () => !(await waitingNames(deck)).length, 4);
    }));

  test(
    "起它的 shell 先走了，AI 的程序还在，照样在等；一开始就找不到是谁开的，不让等",
    () =>
      Service.use(async deck => {
        const one = program(deck, '"$0" "$@" & sleep 2');
        await until("Codex 在等", async () => (await waitingNames(deck)).length === 1);
        await Bun.sleep(3000);
        expect(await waitingNames(deck)).toEqual(["Codex"]);
        one.kill("SIGKILL");
        await until("没人在等", async () => !(await waitingNames(deck)).length, 4);

        const said = join(deck.dir, "said.txt");
        program(deck, `"$0" "$@" > '${said}' 2>&1 &`);
        await until(
          "说了为什么不等",
          async () => existsSync(said) && readFileSync(said, "utf8").includes("别在命令后面加 &"),
        );
        expect(await waitingNames(deck)).toEqual([]);
      }),
    20_000,
  );

  test(
    "六个同时等，一口气来四句：每句只有一个接到，剩两个接着等",
    () =>
      Service.use(async deck => {
        const all = await Promise.all([1, 2, 3, 4, 5, 6].map(async k => waits(deck, `AI ${k}`)));
        await until("都在等", async () => (await waitingNames(deck)).length === 6);
        const msgs = [{ by: "", ts: at(1), text: "改短" }],
          ids = ["m1", "m2", "m3", "m4"];
        await note(deck, { summary: ids.map(id => thread(id, msgs)) });
        const asks = await Promise.all(
          ids.map(async id => (await deck.post("/api/ask", { id, msgs })).body.ask.id),
        );
        await until("四句都接到了", async () =>
          (await ai(deck)).asks.every((a: { state: string }) => a.state === "taken"),
        );
        await until("接到的都退出了", async () => all.filter(w => w.over()).length === 4);
        await Bun.sleep(1000);
        expect(all.filter(w => w.over())).toHaveLength(4);
        const heard = all.flatMap(w => [...w.out().matchAll(/编号 (\S+)/g)].map(m => m[1]!));
        expect(heard.sort()).toEqual([...asks].sort());
        expect(await waitingNames(deck)).toHaveLength(2);
      }),
    40_000,
  );

  test("八个程序掐着同一刻抢同一句，五句都各只有一个抢到", () =>
    Service.use(async deck => {
      const asks = join(REPO, "src", "forge", "asks.ts"),
        start = Date.now() + 1500;
      const code = `const { take } = await import(${JSON.stringify(asks)}); while (Date.now() < ${start}); console.log([1, 2, 3, 4, 5].filter(k => take(${JSON.stringify(deck.dir)}, "a" + k, "x")).join(" "))`;
      const all = [1, 2, 3, 4, 5, 6, 7, 8].map(() =>
        Bun.spawn([process.execPath, "-e", code], { stdout: "pipe" }),
      );
      const won = await Promise.all(all.map(p => new Response(p.stdout).text()));
      expect(won.flatMap(line => line.trim().split(" ").filter(Boolean)).sort()).toEqual([
        "1",
        "2",
        "3",
        "4",
        "5",
      ]);
    }));

  test(
    "没指定给最后开始等的；指定了就给指定的；指定的不在了，同名的接，别的不接",
    () =>
      Service.use(async deck => {
        const codex = await waitFor(deck, "Codex"),
          claude = await waitFor(deck, "Claude Code");
        const { waiting } = await ai(deck);
        const forCodex = await handOne(deck, "m1", "summary", "改短", "title", {
          to: waiting[0].id,
        });
        await until("Codex 接到", async () => codex.over());
        expect(codex.out()).toContain(forCodex);
        const agy = await waitFor(deck, "Antigravity");
        const free = await handOne(deck, "m2", "summary", "改短", "sub");
        await until("最后开始等的接到", async () => agy.over());
        expect(agy.out()).toContain(free);
        expect(claude.over()).toBe(false);

        const again = await waitFor(deck, "Codex"),
          gone = (await ai(deck)).waiting.find((w: { by: string }) => w.by === "Codex").id;
        again.proc.kill("SIGSTOP");
        const late = await handOne(deck, "m3", "summary", "改短", "c1", { to: gone });
        again.proc.kill("SIGKILL");
        await until(
          "被杀掉的不算在等",
          async () => (await waitingNames(deck)).join() === "Claude Code",
        );
        await Bun.sleep(700);
        expect(claude.over()).toBe(false);
        const back = waits(deck, "Codex");
        await until("同名的接到", async () => back.over());
        expect(back.out()).toContain(late);
        expect(
          (
            await deck.post("/api/ask", {
              id: "m3",
              msgs: [{ by: "", ts: at(1), text: "改短" }],
              to: gone,
              again: true,
            })
          ).status,
        ).toBe(409);
      }),
    60_000,
  );

  test("还没人接的话，用户在页面上解决了或删了，就不再交出去", () =>
    Service.use(async deck => {
      const msgs = [{ by: "", ts: at(1), text: "改短" }];
      await note(deck, { summary: [thread("m1", msgs), thread("m2", msgs)] });
      for (const id of ["m1", "m2"]) await deck.post("/api/ask", { id, msgs });
      await note(deck, {
        summary: [{ ...thread("m1", msgs), resolved: true } as ReturnType<typeof thread>],
      });
      const one = await waitFor(deck, "Codex");
      await Bun.sleep(1000);
      expect(one.over()).toBe(false);
    }));

  test("还没人接的话，用户改成只给人看的留言，就不再交出去；改回交给 AI 又交出去", () =>
    Service.use(async deck => {
      const msgs = [{ by: "", ts: at(1), text: "改短" }];
      await note(deck, { summary: [thread("m1", msgs)] });
      await deck.post("/api/ask", { id: "m1", msgs });
      await note(deck, {
        summary: [{ ...thread("m1", msgs), to: "people" } as ReturnType<typeof thread>],
      });
      const one = await waitFor(deck, "Codex");
      await Bun.sleep(1000);
      expect(one.over()).toBe(false);
      await note(deck, {
        summary: [{ ...thread("m1", msgs), to: "ai" } as ReturnType<typeof thread>],
      });
      await until("接到", async () => one.over());
      expect(one.out()).toContain("改短");
    }));

  test("不写自己是谁就不让等", () => {
    const done = spawn([process.execPath, CLI, "wait"], REPO);
    expect([done.code, done.err.includes("wait 要写你是谁")]).toEqual([2, true]);
  });
});

describe("回话的命令", () => {
  test("盖上时间写进 replies.json，状态变成改好了，/api/mtime 的值跟着变；再跑一次不会多一条", () =>
    Service.use(async deck => {
      const ask = await taken(deck, "m1", "summary", "标题改短", "title");
      setText(deck, SUMMARY, "title", "明年开 12 家店");
      const seen = await mtimeRev(deck),
        from = Date.now();
      const done = reply(deck, ask, "标题缩成一行了，英文没动");
      expect([done.code, done.err]).toEqual([0, ""]);
      const saved = JSON.parse(deck.text("review/replies.json")).m1;
      expect(saved).toEqual([
        { by: "Codex", ts: expect.any(String), text: "标题缩成一行了，英文没动" },
      ]);
      expect(Date.parse(saved[0].ts)).toBeGreaterThanOrEqual(from);
      expect(Date.parse(saved[0].ts)).toBeLessThanOrEqual(Date.now());
      expect(await mtimeRev(deck)).not.toBe(seen);
      const { replies, rev } = (await deck.call("GET", "/api/review")).body;
      expect(replies).toEqual({ m1: saved });
      expect(rev).toBe(await mtimeRev(deck));
      expect(await askNow(deck, ask)).toMatchObject({
        state: "done",
        by: "Codex",
        reply: "标题缩成一行了，英文没动",
        undoable: true,
        undone: false,
      });
      expect(reply(deck, ask, "标题缩成一行了，英文没动").out).toContain("已经回过了");
      expect(JSON.parse(deck.text("review/replies.json")).m1).toHaveLength(1);
    }));

  test("回到一半被杀掉：记下了但没写进 replies.json，网页照样看得到，再跑一次补上", () =>
    Service.use(async deck => {
      const ask = await taken(deck, "m1", "summary", "标题改短", "title");
      reply(deck, ask, "好了");
      rmSync(join(deck.dir, "review", "replies.json"));
      expect((await deck.call("GET", "/api/review")).body.replies.m1).toHaveLength(1);
      expect(reply(deck, ask, "好了").code).toBe(0);
      expect(JSON.parse(deck.text("review/replies.json")).m1).toHaveLength(1);
    }));

  test("做不了写 --failed，网页上是出错了；稿子改坏了不让回话，改好再回", () =>
    Service.use(async deck => {
      const ask = await taken(deck, "m1", "summary", "标题改短", "title");
      const good = deck.text(SUMMARY);
      writeFileSync(join(deck.dir, SUMMARY), good.slice(0, 200));
      const refused = reply(deck, ask, "好了");
      expect([refused.code, refused.err.includes("先改好再跑一次")]).toEqual([1, true]);
      expect(await askNow(deck, ask)).toMatchObject({ state: "taken" });
      writeFileSync(join(deck.dir, SUMMARY), good);
      expect(reply(deck, ask, "--failed", "找不到这张图").code).toBe(0);
      expect(await askNow(deck, ask)).toMatchObject({
        state: "failed",
        reply: "找不到这张图",
        did: [],
        undoable: false,
      });
    }));

  test("没人守着时照旧读 review.md：拿批注的编号也能回话，交过的那一句算改好了，不会再交给后来的", () =>
    Service.use(async deck => {
      const ask = await handOne(deck, "m1", "summary", "标题改短", "title");
      expect(reply(deck, "m1", "改好了", "--by", "Codex").code).toBe(0);
      expect(await askNow(deck, ask)).toMatchObject({
        state: "done",
        by: "Codex",
        did: null,
        undoable: false,
      });
      expect((await deck.post("/api/undo", { ask })).status).toBe(409);
      await note(deck, { summary: [thread("m2", [{ by: "", ts: at(1), text: "随口一说" }])] });
      expect(reply(deck, "m2", "知道了").code).toBe(0);
      expect(JSON.parse(deck.text("review/replies.json")).m2).toMatchObject([
        { by: "AI", text: "知道了" },
      ]);
      expect(reply(deck, "nope", "x").code).toBe(1);
      const one = await waitFor(deck, "Codex");
      await Bun.sleep(1000);
      expect(one.over()).toBe(false);
    }));
});

describe("改了什么、撤销这一处", () => {
  async function undoAndBack(
    deck: Service,
    ask: string,
    before: Record<string, string>,
  ): Promise<void> {
    const after = forge(deck);
    const undone = await deck.post("/api/undo", { ask, by: "小周" });
    expect([undone.status, undone.body.error]).toEqual([200, undefined]);
    expect(forge(deck)).toEqual(before);
    expect(await askNow(deck, ask)).toMatchObject({ undone: true, undoable: false });
    expect((await deck.post("/api/undo", { ask })).status).toBe(409);
    expect((await deck.post("/api/undo")).status).toBe(200);
    expect(forge(deck)).toEqual(after);
    expect(await askNow(deck, ask)).toMatchObject({ undone: false, undoable: true });
    expect((await deck.post("/api/redo")).status).toBe(200);
    expect(forge(deck)).toEqual(before);
    expect((await deck.call("GET", "/api/mtime")).body.error).toBe("");
  }

  test("改字、挪位置、改颜色、删一块、加一块、调前后、改讲稿，都认得出来；撤销后逐字节回去，再撤一次又回来", () =>
    Service.use(async deck => {
      const before = forge(deck),
        ask = await taken(deck, "m1", "summary", "整页调一下");
      change(deck, SUMMARY, raw => {
        const { blocks } = raw.zh as { blocks: Block[] };
        named(blocks, "title").tbox = "明年开 12 家店";
        Object.assign(named(blocks, "c1"), {
          bbox: [60, 140, 272, 300],
          fill: "#accent2",
          corner_radius: 8,
        });
        named(blocks, "c2").bbox = [344, 140, 272, 200];
        raw.zh.blocks = [
          ...blocks.filter(b => b.id !== "sub" && b.id !== "c1-bar"),
          named(blocks, "c1-bar"),
          { tbox: "新加的一句", bbox: [56, 460, 400, 20] },
        ];
        raw.zh.notes = [{ text: "只说结论。" }];
      });
      expect(reply(deck, ask, "调好了").code).toBe(0);
      const made = deck.blocks(SUMMARY, "zh").at(-1)!.id;
      const { did } = await askNow(deck, ask);
      expect(
        did.every((d: { page: string; lang: string }) => d.page === "summary" && d.lang === "zh"),
      ).toBe(true);
      expect(did.map((d: Record<string, unknown>) => [d.what, d.block, d.old, d.new])).toEqual([
        [
          "改讲稿",
          "",
          "先说结论：明年开 12 家，八家在华东。\n回本月数是估算，被问到就说按 2026 年数据算的。",
          "只说结论。",
        ],
        ["改字", "title", TITLE, "明年开 12 家店"],
        ["挪位置", "c1", "", ""],
        ["改样式", "c1", "", ""],
        ["改大小", "c2", "", ""],
        ["删掉", "sub", "今天要定的三件事", ""],
        ["调前后", "c1-bar", "", ""],
        ["加上", made, "", "新加的一句"],
      ]);
      expect(did[3].keys.sort()).toEqual(["corner_radius", "fill"]);
      await undoAndBack(deck, ask, before);
      const { changes } = (await deck.call("GET", "/api/changes")).body;
      expect(changes.at(-1)).toMatchObject({
        op: "ai-undo",
        by: "小周",
        what: "撤销 Codex 的改动",
        label: "「整页调一下」",
        page: "summary",
        ask,
      });
      expect(deck.text("review/changes.md")).toContain("[撤销 Codex 的改动] 「整页调一下」");
    }));

  test("0.23.0 里 AI 删掉的画不出来的图，升级后照样能点「撤销这处」撤回来", () =>
    Service.use(
      async deck => {
        const before = forge(deck),
          ask = await taken(deck, "m1", "sales", "图不要了");
        change(deck, SALES, raw =>
          ["zh", "en"].forEach(
            l => (raw[l].blocks = raw[l].blocks.filter((b: Block) => b.id !== "chart")),
          ),
        );
        expect(reply(deck, ask, "删了").code).toBe(0);
        const after = forge(deck);
        rewrite(deck.dir, `review/ai/done/${ask}.json`, done => void delete done.patch.flaws);
        const undone = await deck.post("/api/undo", { ask, by: "小周" });
        expect([undone.status, undone.body.error]).toEqual([200, undefined]);
        expect(forge(deck)).toEqual(before);
        expect((await deck.post("/api/undo")).status).toBe(200);
        expect(forge(deck)).toEqual(after);
      },
      dir =>
        rewrite(dir, SALES, raw =>
          ["zh", "en"].forEach(
            l =>
              (named(raw[l].blocks, "chart").chart = {
                type: "pie",
                data: {
                  table: [
                    ["季度", "直营"],
                    ["一季度", 21],
                    ["二季度", -3],
                  ],
                },
              }),
          ),
        ),
    ));

  test("AI 改过的字后来又改了：撤不了的那句不给「撤销这处」，改回去就又给", () =>
    Service.use(async deck => {
      const ask = await taken(deck, "m1", "summary", "标题改短");
      change(deck, SUMMARY, raw => (named(raw.zh.blocks, "title").tbox = "明年 12 家"));
      expect(reply(deck, ask, "短了").code).toBe(0);
      expect(await askNow(deck, ask)).toMatchObject({ undoable: true });
      expect(
        (await deck.change(SUMMARY, "text", { id: "title", value: "明年开 12 家" })).status,
      ).toBe(200);
      expect(await askNow(deck, ask)).toMatchObject({ undoable: false, gone: true, undone: false });
      expect((await deck.post("/api/undo", { ask })).status).toBe(409);
      expect(
        (await deck.change(SUMMARY, "text", { id: "title", value: "明年 12 家" })).status,
      ).toBe(200);
      expect(await askNow(deck, ask)).toMatchObject({ undoable: true });
      expect((await deck.post("/api/undo", { ask })).status).toBe(200);
    }));

  test("动了母版、版式、全稿样式和别的页：一次撤完", () =>
    Service.use(async deck => {
      const before = forge(deck),
        ask = await taken(deck, "m1", "summary", "页脚改短，全稿正文大一号，加一个版式给销售页用");
      change(deck, DECK, raw => {
        named(raw.master.zh, "foot").tbox = "2027 计划";
        raw.styles.body = "14pt, #tx1";
        raw.layouts = {
          内页: { zh: [{ id: "band", rect: "", bbox: [0, 0, 960, 8], fill: "#accent1" }], en: [] },
        };
      });
      change(deck, SALES, raw => (raw.layout = "内页"));
      expect(reply(deck, ask, "改好了").code).toBe(0);
      const { did } = await askNow(deck, ask);
      expect(did.map((d: Record<string, unknown>) => [d.page, d.what, d.block]).sort()).toEqual(
        [
          [null, "改全稿设置", ""],
          [null, "改全稿设置", ""],
          [null, "改字", "foot"],
          ["sales", "换版式", ""],
        ].sort(),
      );
      await undoAndBack(deck, ask, before);
    }));

  test("撤销以后版式被改了名，把这次撤销撤回来，改动落在新名字上", () =>
    Service.use(
      async deck => {
        const ask = await taken(deck, "m1", "summary", "版式的色条换颜色");
        const band = () => deck.block(DECK, "zh", "band", "正文页")!.fill;
        change(deck, DECK, raw => (raw.layouts["内页"].zh[0].fill = "#accent4"));
        reply(deck, ask, "换了");
        const undone = await deck.post("/api/undo", { ask });
        expect(undone.status).toBe(200);
        expect(
          (
            await deck.post("/api/edit", {
              file: DECK,
              rev: await deck.rev(DECK),
              layout: "内页",
              op: "rename",
              value: "正文页",
            })
          ).status,
        ).toBe(200);
        expect(band()).toBe("#accent1");
        expect((await deck.post("/api/undo", { id: undone.body.change.id })).status).toBe(200);
        expect(band()).toBe("#accent4");
      },
      dir =>
        rewrite(
          dir,
          DECK,
          raw =>
            (raw.layouts = {
              内页: {
                zh: [{ id: "band", rect: "", bbox: [0, 0, 960, 8], fill: "#accent1" }],
                en: [],
              },
            }),
        ),
    ));

  test("加一页、删一页、页重新编号：一次撤完", () =>
    Service.use(async deck => {
      const before = forge(deck),
        ask = await taken(deck, "m1", "summary", "后面加一页讲预算，最后一页不要了");
      const page = JSON.parse(deck.text(STORES));
      rmSync(join(deck.dir, NEXT));
      renameSync(join(deck.dir, SALES), join(deck.dir, "pages/05-sales.forge"));
      renameSync(join(deck.dir, STORES), join(deck.dir, "pages/04-stores.forge"));
      writeFileSync(join(deck.dir, "pages/03-budget.forge"), JSON.stringify(page));
      expect(reply(deck, ask, "加了预算页").code).toBe(0);
      expect(
        (await askNow(deck, ask)).did.map((d: Record<string, unknown>) => [d.what, d.page]),
      ).toEqual([
        ["加了一页", "budget"],
        ["删了一页", "next"],
      ]);
      await undoAndBack(deck, ask, before);
    }));

  test(
    "表格按格说改了哪里；整页都换掉、块的 id 也乱了，还是退得回去",
    () =>
      Service.use(async deck => {
        const before = forge(deck),
          ask = await taken(deck, "m1", "stores", "上海写成 5 家", "stores");
        change(deck, STORES, raw => (named(raw.zh.blocks, "stores").table[1].tr[1] = "5"));
        expect(reply(deck, ask, "改了").code).toBe(0);
        const { did } = await askNow(deck, ask);
        expect(did).toHaveLength(1);
        expect(did[0]).toMatchObject({ what: "改字", block: "stores", cell: [1, 1], new: "5" });
        await undoAndBack(deck, ask, before);

        const again = await taken(deck, "m2", "stores", "重写这一页");
        writeFileSync(
          join(deck.dir, STORES),
          JSON.stringify({
            zh: {
              blocks: [
                { id: "x", group: [{ id: "stores", tbox: "一", bbox: [0, 0, 10, 10] }] },
                { id: "title", tbox: "二", bbox: [0, 0, 10, 10] },
              ],
            },
            en: { blocks: [] },
          }),
        );
        expect(reply(deck, again, "重写了").code).toBe(0);
        await undoAndBack(deck, again, before);
      }),
    20_000,
  );

  test("那一块之后又被改过：撤销报撞车，一个字都不写；改过别的块不碍事，别的改动留着", () =>
    Service.use(async deck => {
      const ask = await taken(deck, "m1", "summary", "标题改短", "title");
      setText(deck, SUMMARY, "title", "明年开 12 家店");
      setText(deck, SUMMARY, "sub", "定三件事");
      expect(reply(deck, ask, "好了").code).toBe(0);
      expect((await deck.change(SUMMARY, "text", { id: "c1-head", value: "新店" })).status).toBe(
        200,
      );
      expect(
        (await deck.change(SUMMARY, "text", { id: "title", value: "用户又改了" })).status,
      ).toBe(200);
      const now = forge(deck),
        clash = await deck.post("/api/undo", { ask });
      expect(clash.status).toBe(409);
      expect(clash.body.error).toContain("块 title 在这之后又改过了，撤销不了");
      expect(forge(deck)).toEqual(now);
      expect((await deck.post("/api/undo")).status).toBe(200);
      expect((await deck.post("/api/undo", { ask })).status).toBe(200);
      expect(deck.block(SUMMARY, "zh", "title")!.tbox).toBe(TITLE);
      expect(deck.block(SUMMARY, "zh", "sub")!.tbox).toBe("今天要定的三件事");
      expect(deck.block(SUMMARY, "zh", "c1-head")!.tbox).toBe("新店");
    }));

  test("AI 干活时用户也在页面上改：用户的不算 AI 改的，撤销也不动它", () =>
    Service.use(async deck => {
      expect(
        (await deck.change(SUMMARY, "text", { id: "c2-head", value: "早先改的" })).status,
      ).toBe(200);
      const ask = await taken(deck, "m1", "summary", "标题改短", "title");
      expect((await deck.change(SUMMARY, "text", { id: "c1-head", value: "新店" })).status).toBe(
        200,
      );
      expect(
        (await deck.change(SUMMARY, "bbox", { id: "c3", value: [630, 140, 272, 300] })).status,
      ).toBe(200);
      setText(deck, SUMMARY, "title", "明年开 12 家店");
      setText(deck, SUMMARY, "c1-head", "家新店铺");
      expect(
        (await deck.change(SUMMARY, "text", { id: "title", value: "用户接着改" })).status,
      ).toBe(200);
      expect(reply(deck, ask, "好了").code).toBe(0);
      const { did } = await askNow(deck, ask);
      expect(did.map((d: Record<string, unknown>) => [d.block, d.old, d.new])).toEqual([
        ["title", TITLE, "明年开 12 家店"],
        ["c1-head", "新店", "家新店铺"],
      ]);
      expect((await deck.post("/api/undo", { ask })).status).toBe(409);
      expect((await deck.post("/api/undo")).status).toBe(200);
      expect((await deck.post("/api/undo", { ask })).status).toBe(200);
      const zh = (id: string) => deck.block(SUMMARY, "zh", id)!;
      expect([zh("title").tbox, zh("c1-head").tbox, zh("c2-head").tbox, zh("c3").bbox]).toEqual([
        TITLE,
        "新店",
        "早先改的",
        [630, 140, 272, 300],
      ]);
    }));

  test("AI 干活时用户调了页的顺序、撤了早先的改动：都不算到 AI 头上", () =>
    Service.use(async deck => {
      await deck.change(SUMMARY, "text", { id: "c2-head", value: "早先改的" });
      const ask = await taken(deck, "m1", "summary", "标题改短", "title");
      expect((await deck.post("/api/undo")).status).toBe(200);
      const pages = [1, 2, 3, 4, 5].map(
        k => ["pages/01-cover.forge", SUMMARY, STORES, SALES, NEXT][k - 1]!,
      );
      const turned = [pages[0]!, pages[2]!, pages[1]!, pages[3]!, pages[4]!];
      expect(
        (
          await deck.post("/api/edit", {
            op: "page-order",
            file: STORES,
            value: turned,
            moved: [STORES],
            pages,
          })
        ).status,
      ).toBe(200);
      const file = `pages/${readdirSync(join(deck.dir, "pages")).find(f => f.endsWith("-summary.forge"))}`;
      expect(file).not.toBe(SUMMARY);
      setText(deck, file, "title", "明年开 12 家店");
      expect(reply(deck, ask, "好了").code).toBe(0);
      expect(
        (await askNow(deck, ask)).did.map((d: Record<string, unknown>) => [
          d.what,
          d.page,
          d.block,
        ]),
      ).toEqual([["改字", "summary", "title"]]);
      expect((await deck.post("/api/undo", { ask })).body.file).toBe(file);
      expect(deck.block(file, "zh", "title")!.tbox).toBe(TITLE);
      expect(deck.block(file, "zh", "c2-head")!.tbox).toBe("单店投入上限（万元）");
    }));

  test("AI 干活时用户退回了存档：退回的那些不算 AI 改的，撤销 AI 也不动它们", () =>
    Service.use(
      async deck => {
        const start = (await deck.call("GET", "/api/archives")).body.timeline[0].id;
        await deck.change(SUMMARY, "text", { id: "c2-head", value: "早先改的" });
        deck.outside("deck.json", raw => void (raw.title = "早先的名字"));
        await deck.call("GET", "/api/mtime");
        const ask = await taken(deck, "m1", "summary", "标题改短", "title");
        expect((await deck.post("/api/archive/restore", { id: start })).status).toBe(200);
        setText(deck, SUMMARY, "title", "明年开 12 家店");
        expect(reply(deck, ask, "好了").code).toBe(0);
        const { did, left } = await askNow(deck, ask);
        expect([did.map((d: Record<string, unknown>) => [d.what, d.page, d.block]), left]).toEqual([
          [["改字", "summary", "title"]],
          [],
        ]);
        expect((await deck.post("/api/undo", { ask })).status).toBe(200);
        expect([
          deck.block(SUMMARY, "zh", "title")!.tbox,
          deck.block(SUMMARY, "zh", "c2-head")!.tbox,
        ]).toEqual([TITLE, "单店投入上限（万元）"]);
      },
      dir => void spawn(["git", "init", "-q"], dir),
    ));

  test("两个 AI 同时改两页：各记各的，各撤各的", () =>
    Service.use(async deck => {
      const before = forge(deck);
      const one = await taken(deck, "m1", "summary", "标题改短", "title", "Codex");
      const two = await taken(deck, "m2", "stores", "标题改短", "title", "Claude Code");
      setText(deck, STORES, "title", "城市表");
      setText(deck, SUMMARY, "title", "明年开 12 家店");
      expect(reply(deck, one, "好了").code).toBe(0);
      expect(reply(deck, two, "好了").code).toBe(0);
      expect((await askNow(deck, one)).did.map((d: { page: string }) => d.page)).toEqual([
        "summary",
      ]);
      expect((await askNow(deck, two)).did.map((d: { page: string }) => d.page)).toEqual([
        "stores",
      ]);
      expect((await deck.post("/api/undo", { ask: one })).status).toBe(200);
      expect(deck.text(SUMMARY)).toBe(before[SUMMARY]!);
      expect(deck.block(STORES, "zh", "title")!.tbox).toBe("城市表");
      expect((await deck.post("/api/undo", { ask: two })).status).toBe(200);
      expect(forge(deck)).toEqual(before);
    }));

  const cellsNow = (deck: Service) =>
    deck
      .block(STORES, "zh", "stores")!
      .table.map((row: { tr: string[] }) => row.tr.slice(0, 2))
      .slice(3, 5);
  const swapRows = (deck: Service) =>
    change(deck, STORES, raw => {
      const { table } = named(raw.zh.blocks, "stores");
      table.splice(3, 2, table[4], table[3]);
    });

  test("AI 挪了一行，用户接着改挪过的那一格：撤销 AI 要拒绝，改的数不会跑到另一行", () =>
    Service.use(async deck => {
      const before = forge(deck),
        ask = await taken(deck, "m1", "stores", "苏州放到杭州前面", "stores");
      swapRows(deck);
      expect(reply(deck, ask, "挪了").code).toBe(0);
      expect(
        (await deck.change(STORES, "text", { id: "stores", cell: [3, 1], value: "9" })).status,
      ).toBe(200);
      const now = forge(deck),
        clash = await deck.post("/api/undo", { ask });
      expect([clash.status, clash.body.error]).toEqual([
        409,
        expect.stringContaining("在这之后又改过了，撤销不了"),
      ]);
      expect(forge(deck)).toEqual(now);
      expect((await deck.post("/api/undo")).status).toBe(200);
      expect((await deck.post("/api/undo", { ask })).status).toBe(200);
      expect(forge(deck)).toEqual(before);
    }));

  test("AI 挪了一行，用户接着改了别的行：撤销 AI 照样行，用户改的留着；撤销和重做这一步也行", () =>
    Service.use(async deck => {
      const ask = await taken(deck, "m1", "stores", "苏州放到杭州前面", "stores");
      swapRows(deck);
      expect(reply(deck, ask, "挪了").code).toBe(0);
      expect(
        (await deck.change(STORES, "text", { id: "stores", cell: [1, 1], value: "9" })).status,
      ).toBe(200);
      const now = forge(deck),
        first = () => deck.block(STORES, "zh", "stores")!.table[1].tr[1];
      expect((await deck.post("/api/undo", { ask })).status).toBe(200);
      expect([cellsNow(deck), first()]).toEqual([
        [
          ["杭州", "2"],
          ["苏州", "2"],
        ],
        "9",
      ]);
      const back = forge(deck);
      expect((await deck.post("/api/undo")).status).toBe(200);
      expect(forge(deck)).toEqual(now);
      expect((await deck.post("/api/redo")).status).toBe(200);
      expect(forge(deck)).toEqual(back);
    }));

  test("AI 挪了一行、还没回话时用户改了挪过的那一格：那一处不会记到另一行上", () =>
    Service.use(async deck => {
      const ask = await taken(deck, "m1", "stores", "苏州放到杭州前面", "stores");
      swapRows(deck);
      expect(
        (await deck.change(STORES, "text", { id: "stores", cell: [3, 1], value: "9" })).status,
      ).toBe(200);
      expect(reply(deck, ask, "挪了").code).toBe(0);
      expect((await deck.post("/api/undo", { ask })).status).toBe(409);
      expect(cellsNow(deck)).toEqual([
        ["苏州", "9"],
        ["杭州", "2"],
      ]);
      expect((await deck.post("/api/undo")).status).toBe(200);
      expect((await deck.post("/api/undo", { ask })).status).toBe(200);
      expect(cellsNow(deck)).toEqual([
        ["杭州", "2"],
        ["苏州", "2"],
      ]);
    }));

  const pagesNow = (deck: Service) => readdirSync(join(deck.dir, "pages")).sort();
  const listOp = async (
    deck: Service,
    op: string,
    file: string,
    more: Record<string, unknown> = {},
  ) => {
    const pages = pagesNow(deck).map(f => `pages/${f}`);
    const done = await deck.post("/api/edit", {
      op,
      file,
      pages,
      ...(op === "page-del" ? { rev: await deck.rev(file) } : {}),
      ...more,
    });
    expect([done.status, done.body.error]).toEqual([200, undefined]);
  };
  const fileOf = (deck: Service, page: string) =>
    `pages/${pagesNow(deck).find(f => f.endsWith(`-${page}.forge`))}`;

  test("AI 删了一页：撤销回来的是删之前的样子，用户在 AI 干活时存的都在，还能接着从历史里撤", () =>
    Service.use(async deck => {
      const before = forge(deck),
        ask = await taken(deck, "m1", "summary", "这一页不要了");
      expect(
        (await deck.change(SUMMARY, "text", { id: "title", value: "用户刚存的标题" })).status,
      ).toBe(200);
      const saved = forge(deck);
      rmSync(join(deck.dir, SUMMARY));
      expect(reply(deck, ask, "删了").code).toBe(0);
      const without = forge(deck);
      expect((await deck.post("/api/undo", { ask })).status).toBe(200);
      expect(forge(deck)).toEqual(saved);
      expect((await deck.call("GET", "/api/changes")).body.gone).toEqual([]);
      expect((await deck.post("/api/undo")).status).toBe(200);
      expect(forge(deck)).toEqual(without);
      expect((await deck.post("/api/redo")).status).toBe(200);
      const mine = (await deck.call("GET", "/api/changes")).body.changes[0].id;
      expect((await deck.post("/api/undo", { id: mine })).status).toBe(200);
      expect(forge(deck)).toEqual(before);
    }));

  test("AI 先改了标题、用户在它上面又改、AI 再删这一页：撤销回来的标题是用户存的", () =>
    Service.use(async deck => {
      const ask = await taken(deck, "m1", "summary", "这一页不要了");
      setText(deck, SUMMARY, "title", "AI 改的标题");
      expect(
        (await deck.change(SUMMARY, "text", { id: "title", value: "用户在 AI 上面改的" })).status,
      ).toBe(200);
      rmSync(join(deck.dir, SUMMARY));
      expect(reply(deck, ask, "删了").code).toBe(0);
      expect((await deck.post("/api/undo", { ask })).status).toBe(200);
      expect(deck.block(SUMMARY, "zh", "title")!.tbox).toBe("用户在 AI 上面改的");
    }));

  const turns: [string, (deck: Service) => Promise<void>, string[]][] = [
    [
      "删了第一页",
      deck => listOp(deck, "page-del", "pages/01-cover.forge"),
      ["01-summary", "02-stores", "03-sales", "04-next"],
    ],
    [
      "加了一页",
      deck =>
        listOp(deck, "page-add", "pages/00-extra.forge", {
          after: "pages/01-cover.forge",
          value: null,
        }),
      ["01-cover", "02-extra", "03-summary", "04-stores", "05-sales", "06-next"],
    ],
    [
      "把要删的那页挪到最前",
      deck =>
        listOp(deck, "page-order", STORES, {
          value: [STORES, "pages/01-cover.forge", SUMMARY, SALES, NEXT],
          moved: [STORES],
        }),
      ["01-stores", "02-cover", "03-summary", "04-sales", "05-next"],
    ],
  ];
  for (const [what, turn, want] of turns)
    for (const first of [true, false]) {
      if (!first && what.startsWith("把")) continue;
      test(`AI 删页，用户${first ? "先" : "随后"}${what}：撤销以后页回到该在的位置，文件号不重`, () =>
        Service.use(async deck => {
          const ask = await taken(deck, "m1", "stores", "这一页不要了");
          if (first) await turn(deck);
          rmSync(join(deck.dir, fileOf(deck, "stores")));
          if (!first) await turn(deck);
          expect(reply(deck, ask, "删了").code).toBe(0);
          expect(
            (await askNow(deck, ask)).did.map((d: Record<string, unknown>) => [d.what, d.page]),
          ).toEqual([["删了一页", "stores"]]);
          const now = forge(deck);
          expect((await deck.post("/api/undo", { ask })).status).toBe(200);
          expect(pagesNow(deck)).toEqual(want.map(f => `${f}.forge`));
          expect((await deck.post("/api/undo")).status).toBe(200);
          expect(forge(deck)).toEqual(now);
          expect((await deck.post("/api/redo")).status).toBe(200);
          expect(pagesNow(deck)).toEqual(want.map(f => `${f}.forge`));
        }, ownRepo));
    }

  test("AI 加了一页，用户在上面存了改动：撤销 AI 要拒绝，说出是哪一页、改了什么；先撤掉自己的再撤就行", () =>
    Service.use(async deck => {
      const before = forge(deck),
        ask = await taken(deck, "m1", "next", "后面加一页预算");
      const BUDGET = "pages/06-budget.forge";
      writeFileSync(join(deck.dir, BUDGET), deck.text(STORES));
      expect(
        (await deck.change(BUDGET, "text", { id: "title", value: "用户写的预算" })).status,
      ).toBe(200);
      expect(reply(deck, ask, "加了").code).toBe(0);
      const now = forge(deck),
        refused = await deck.post("/api/undo", { ask });
      expect([refused.status, refused.body.error]).toEqual([
        409,
        expect.stringMatching(/budget 这一页.*1 处.*改字.*没撤/),
      ]);
      expect(forge(deck)).toEqual(now);
      expect((await deck.post("/api/undo")).status).toBe(200);
      expect((await deck.post("/api/undo", { ask })).status).toBe(200);
      expect(forge(deck)).toEqual(before);
    }));

  test("不认识的编号、写错的请求都不收；页面交不上来「撤销 AI」这种改法", () =>
    Service.use(async deck => {
      expect((await deck.post("/api/undo", { ask: "nope" })).status).toBe(409);
      expect((await deck.post("/api/undo", { ask: 3 })).status).toBe(400);
      expect((await deck.change(SUMMARY, "ai-undo", { id: "title" })).status).toBe(400);
      expect(existsSync(join(deck.dir, "review", "ai"))).toBe(false);
    }));
});

describe("回话以后服务自己查版面", () => {
  const LINES = [
    "第 2 页 summary（zh）：块 title 的字超出自己的框：比框高 20 pt",
    "第 3 页 stores（zh）：块 stores 的表格被字撑高，比框高 4 pt",
  ];

  test("只给这一句动过的页，只查一遍；没改稿子的不查；查不成也说得出原因", async () => {
    let runs = 0,
      broken = false;
    await Service.use(
      async deck => {
        const none = await taken(deck, "m0", "summary", "这页讲什么");
        reply(deck, none, "讲三件事");
        const ask = await taken(deck, "m1", "summary", "标题写长一点", "title");
        setText(deck, SUMMARY, "title", "长".repeat(80));
        reply(deck, ask, "写长了");
        const seen = await mtimeRev(deck);
        await until("查完", async () => (await askNow(deck, ask)).layout);
        expect((await askNow(deck, ask)).layout).toEqual({ found: [LINES[0]], error: null });
        expect((await askNow(deck, none)).layout).toBeNull();
        expect(await mtimeRev(deck)).not.toBe(seen);
        await mtimeRev(deck);
        expect(runs).toBe(1);

        broken = true;
        const next = await taken(deck, "m2", "summary", "副标题也写长", "sub");
        setText(deck, SUMMARY, "sub", "长".repeat(80));
        reply(deck, next, "写长了");
        await mtimeRev(deck);
        await until("查完", async () => (await askNow(deck, next)).layout);
        expect((await askNow(deck, next)).layout).toEqual({
          found: [],
          error: "这台电脑上没有 Chrome",
        });
      },
      () => {},
      "127.0.0.1",
      async () => {
        runs++;
        if (broken) throw new DeckError("这台电脑上没有 Chrome");
        return LINES;
      },
    );
  }, 20_000);
});

test("网页存批注用的版本号只管批注：AI 接到、回话时，正在写的批注不会存不上", () =>
  Service.use(async deck => {
    const seen = (await deck.call("GET", "/api/review")).body.rev;
    const one = await waitFor(deck, "Codex");
    const put = await deck.call("PUT", "/api/review", {
      state: { v: 2, pages: {}, all: [] },
      md: "# 批注\n",
      rev: seen,
    });
    expect(put.status).toBe(200);
    expect(put.body.rev).not.toBe(await mtimeRev(deck));
    expect((await deck.call("PUT", "/api/review", { state: {}, md: "x", rev: seen })).status).toBe(
      409,
    );
    one.proc.kill();
  }));
