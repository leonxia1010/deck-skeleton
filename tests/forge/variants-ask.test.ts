import { afterAll, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { cleanUp, REPO, spawn, tempDir } from "../harness.ts";
import { DECK, ownRepo, Service, STORES, SUMMARY } from "./service.ts";

afterAll(cleanUp);

const CLI = join(REPO, "src", "forge", "cli.ts"),
  ENV = { ...process.env, CHROME: join(REPO, "tests", "fake-browser.ts") };
const SECOND = "pages/stores~2.forge",
  FIRST = "pages/stores~1.forge",
  RECORD = "pages/stores~.json",
  IDEA = "pages/06-idea.forge",
  NEXT = "pages/05-next.forge";
const LONG = 60_000;

const forge = (deck: Service, ...args: string[]) => {
  const run = spawn([process.execPath, CLI, ...args], deck.dir, ENV);
  expect({ code: run.code, err: run.err }).toEqual({ code: 0, err: "" });
  return run.out;
};
const inside = (deck: Service) =>
  Object.fromEntries(
    readdirSync(join(deck.dir, "pages"))
      .sort()
      .map(f => [f, deck.text(`pages/${f}`)]),
  );
const write = (deck: Service, file: string, words: string, from = STORES) => {
  const raw = JSON.parse(deck.text(from));
  raw.zh.blocks[0].tbox = words;
  writeFileSync(join(deck.dir, file), JSON.stringify(raw, null, 2) + "\n");
};
const say = (deck: Service, file: string, words: string) => write(deck, file, words, file);
const remove = (deck: Service, ...files: string[]) =>
  files.forEach(file => rmSync(join(deck.dir, file)));
const titleOf = (deck: Service, file: string) => deck.blocks(file, "zh")[0]!.tbox;
const pagesIn = async (deck: Service) =>
  (await deck.call("GET", "/api/edit")).body.pages as string[];

async function ok(
  reply: Promise<{ status: number; body: Record<string, any> }>,
): Promise<Record<string, any>> {
  const { status, body } = await reply;
  expect({ status, error: body.error }).toEqual({ status: 200, error: undefined });
  return body;
}
const act = async (deck: Service, op: string, n?: number, page = "stores") =>
  ok(
    deck.post("/api/edit", {
      file: (await pagesIn(deck)).find(f => f.endsWith(`-${page}.forge`))!,
      op,
      ...(n === undefined ? {} : { n }),
    }),
  );
const listOp = async (deck: Service, body: Record<string, unknown>) =>
  ok(
    deck.post("/api/edit", {
      rev: await deck.rev((body.of ?? body.file) as string),
      pages: await pagesIn(deck),
      ...body,
    }),
  );
const undoAsk = (deck: Service, ask: string) => ok(deck.post("/api/undo", { ask }));
async function refused(deck: Service, ask: string): Promise<string> {
  const now = inside(deck),
    { status, body } = await deck.post("/api/undo", { ask });
  expect(status).toBe(409);
  expect(inside(deck)).toEqual(now);
  return body.error;
}

async function taken(deck: Service, page = "stores", by = "AI"): Promise<string> {
  const id = `m-${page}`,
    msgs = [{ by: "", ts: "2026-01-01T09:00:00.000Z", text: "改一下" }],
    { state, rev } = (await deck.call("GET", "/api/review")).body;
  const pages = {
    ...state?.pages,
    [page]: { marks: [{ id, kind: "page", lang: "zh", quote: "", msgs }] },
  };
  await ok(
    deck.call("PUT", "/api/review", {
      state: { v: 2, deck: "", all: [], choices: {}, pages },
      md: "# 批注\n",
      rev,
    }),
  );
  const { ask } = await ok(deck.post("/api/ask", { id, msgs }));
  const proc = Bun.spawn([process.execPath, CLI, "wait", "--by", by, deck.dir], {
    cwd: deck.dir,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
    env: ENV,
  });
  expect(await new Response(proc.stdout).text()).toContain(ask.id);
  expect(await proc.exited).toBe(0);
  return ask.id;
}
const reply = (deck: Service, ask: string) =>
  forge(deck, "reply", ask, "好了", deck.dir)
    .split("\n")
    .filter(line => line.startsWith("  - "))
    .map(line => line.slice(4));

async function thereAndBack(
  deck: Service,
  ask: string,
  before: Record<string, string>,
): Promise<void> {
  const after = inside(deck);
  await undoAsk(deck, ask);
  expect(inside(deck)).toEqual(before);
  await ok(deck.post("/api/undo"));
  expect(inside(deck)).toEqual(after);
  await ok(deck.post("/api/redo"));
  expect(inside(deck)).toEqual(before);
}
const two = async (deck: Service, use = 1) => {
  await act(deck, "variant-add");
  say(deck, SECOND, "第二版");
  if (use === 2) await act(deck, "variant-use", 2);
};

describe("撤销 AI 的一整次改动，方案回到交给它之前", () => {
  test(
    "AI 干活的时候用户给方案写了说明，AI 自己也用命令改了说明：撤销 AI 的改动以后，方案一个不少，文件都回到之前，用户写的那句还在；再撤销、重做也对；AI 改的那句留着，在改动历史里单独撤掉它就回到原来那句",
    () =>
      Service.use(async deck => {
        const listed = async () => (await deck.call("GET", "/api/changes")).body,
          said = async () =>
            Object.fromEntries(
              Object.entries(
                (await listed()).said.stores as Record<string, { note: string }>,
              ).flatMap(([n, { note }]) => (note ? [[n, note]] : [])),
            );
        await two(deck);
        await act(deck, "variant-add");
        forge(deck, "variant", "note", "stores", "3", "原来的说明", deck.dir);
        const before = inside(deck),
          ask = await taken(deck);
        say(deck, STORES, "AI 改的标题");
        forge(deck, "variant", "note", "stores", "3", "AI 写的说明", "--by", "AI", deck.dir);
        await ok(
          deck.post("/api/edit", {
            file: STORES,
            op: "variant-note",
            n: 2,
            note: "我写的说明",
            by: "小王",
          }),
        );
        reply(deck, ask);
        const written = { 2: "我写的说明", 3: "AI 写的说明" };
        expect(await said()).toEqual(written);
        const after = inside(deck);
        await undoAsk(deck, ask);
        expect(inside(deck)).toEqual(before);
        expect(await said()).toEqual(written);
        await ok(deck.post("/api/undo"));
        expect(inside(deck)).toEqual(after);
        await ok(deck.post("/api/redo"));
        expect(inside(deck)).toEqual(before);
        const { id } = ((await listed()).changes as { id: string; op: string; by: string }[]).find(
          c => c.op === "variant-note" && c.by === "AI",
        )!;
        await ok(deck.post("/api/undo", { id }));
        expect(inside(deck)).toEqual(before);
        expect(await said()).toEqual({ 2: "我写的说明", 3: "原来的说明" });
      }),
    LONG,
  );

  test(
    "AI 干活的时候用户挪了方案的顺序，AI 自己也用命令挪了一次：撤销 AI 的改动以后，方案一个不少，文件都回到之前，顺序留着；再撤销、重做也对",
    () =>
      Service.use(async deck => {
        const order = async () =>
          (await deck.call("GET", "/api/edit")).body.variants[STORES].all.map(
            (v: { n: number }) => v.n,
          );
        await two(deck);
        await act(deck, "variant-add");
        const before = inside(deck),
          ask = await taken(deck);
        say(deck, STORES, "AI 改的标题");
        forge(deck, "variant", "move", "stores", "3", "1", "--by", "AI", deck.dir);
        await ok(
          deck.post("/api/edit", { file: STORES, op: "variant-order", n: 1, to: 3, by: "小王" }),
        );
        reply(deck, ask);
        expect(await order()).toEqual([3, 2, 1]);
        const after = inside(deck);
        await undoAsk(deck, ask);
        expect([inside(deck), await order()]).toEqual([before, [3, 2, 1]]);
        await ok(deck.post("/api/undo"));
        expect(inside(deck)).toEqual(after);
        await ok(deck.post("/api/redo"));
        expect([inside(deck), await order()]).toEqual([before, [3, 2, 1]]);
      }),
    LONG,
  );

  test(
    "AI 删了有方案的页：回话说删了页和方案，撤销以后页、别的方案、正在用哪个都回来",
    () =>
      Service.use(async deck => {
        await two(deck, 2);
        const before = inside(deck),
          ask = await taken(deck);
        remove(deck, STORES, FIRST, RECORD);
        expect(reply(deck, ask)).toEqual(["stores 删了一页", "stores 删了方案 1"]);
        await thereAndBack(deck, ask, before);
      }),
    LONG,
  );

  test(
    "AI 只删了页面文件，方案的文件留着：撤销以后一样",
    () =>
      Service.use(async deck => {
        await two(deck, 2);
        const before = inside(deck),
          ask = await taken(deck);
        remove(deck, STORES);
        expect(reply(deck, ask)).toEqual(["stores 删了一页"]);
        await thereAndBack(deck, ask, before);
      }),
    LONG,
  );

  test(
    "AI 换了方案又只删页面文件，原来那个方案的文件留在盘上：撤销以后一样",
    () =>
      Service.use(async deck => {
        await two(deck);
        const before = inside(deck),
          ask = await taken(deck);
        forge(deck, "variant", "use", "stores", "2", "--by", "AI");
        remove(deck, STORES, RECORD);
        reply(deck, ask);
        await thereAndBack(deck, ask, before);
      }),
    LONG,
  );

  test(
    "AI 手工删了一个方案的文件，又改了页面：回话两样都说，撤销两样都回来",
    () =>
      Service.use(async deck => {
        await two(deck);
        const before = inside(deck),
          old = titleOf(deck, STORES),
          ask = await taken(deck);
        remove(deck, SECOND);
        say(deck, STORES, "合并后的");
        expect(reply(deck, ask)).toEqual([
          `stores zh 块 title 改字：「${old}」→「合并后的」`,
          "stores 删了方案 2",
        ]);
        await thereAndBack(deck, ask, before);
      }),
    LONG,
  );

  test(
    "AI 加了一页，还给它加了方案、换成用新方案：撤销以后页、方案、记录都没了",
    () =>
      Service.use(async deck => {
        const before = inside(deck),
          ask = await taken(deck);
        writeFileSync(join(deck.dir, IDEA), deck.text(SUMMARY));
        forge(deck, "variant", "add", "idea", "--by", "AI");
        forge(deck, "variant", "use", "idea", "2", "--by", "AI");
        say(deck, IDEA, "新页的第二版");
        expect(reply(deck, ask)).toEqual(["idea 加了一页", "idea 加了方案 1"]);
        await thereAndBack(deck, ask, before);
      }),
    LONG,
  );

  test(
    "AI 用命令加方案、改它、换成用它，没写 --by 也算这一次的：撤销以后只剩原来那一页",
    () =>
      Service.use(async deck => {
        const before = inside(deck),
          ask = await taken(deck);
        forge(deck, "variant", "add", "stores");
        say(deck, SECOND, "AI 的一版");
        forge(deck, "variant", "use", "stores", "2");
        say(deck, STORES, "AI 的一版，又改过");
        expect(reply(deck, ask)).toEqual(["stores 加了方案 2", "stores 换成用方案 2"]);
        await thereAndBack(deck, ask, before);
      }),
    LONG,
  );

  test(
    "AI 用命令换方案、删原来那个：撤销以后都回来",
    () =>
      Service.use(async deck => {
        await two(deck);
        const before = inside(deck),
          ask = await taken(deck);
        forge(deck, "variant", "use", "stores", "2", "--by", "AI");
        forge(deck, "variant", "delete", "stores", "1", "--by", "AI");
        expect(reply(deck, ask)).toEqual(["stores 换成用方案 2", "stores 删了方案 1"]);
        await thereAndBack(deck, ask, before);
      }),
    LONG,
  );

  test(
    "AI 只手改了记着用哪个的文件，没对调内容：撤销以后每个文件都和之前一样",
    () =>
      Service.use(async deck => {
        await two(deck);
        const before = inside(deck),
          ask = await taken(deck);
        writeFileSync(join(deck.dir, RECORD), '{"use":2}\n');
        expect(reply(deck, ask).join("\n")).not.toContain("一页");
        await undoAsk(deck, ask);
        expect(inside(deck)).toEqual(before);
      }),
    LONG,
  );

  test(
    "AI 把方案写坏了：说清那个文件撤销时退不回，别的照样撤",
    () =>
      Service.use(async deck => {
        await two(deck);
        const old = titleOf(deck, STORES),
          ask = await taken(deck);
        writeFileSync(join(deck.dir, SECOND), "{ 写坏了");
        say(deck, STORES, "改过");
        expect(reply(deck, ask)).toEqual([`stores zh 块 title 改字：「${old}」→「改过」`]);
        expect((await deck.call("GET", "/api/review")).body.ai.asks[0].left).toEqual([SECOND]);
        await undoAsk(deck, ask);
        expect([titleOf(deck, STORES), deck.text(SECOND)]).toEqual([old, "{ 写坏了"]);
      }),
    LONG,
  );

  const told = (deck: Service, ask: string, ...more: string[]) =>
    forge(deck, "reply", ask, "好了", ...more, deck.dir)
      .split("\n")
      .filter(line => line && !line.startsWith("接着等下一句"));
  const leftNow = async (deck: Service) =>
    (await deck.call("GET", "/api/review")).body.ai.asks[0].left;

  test(
    "AI 把方案写坏了：回话当场告诉它是哪个文件、撤销退不回、现在就改好；改好以后撤销，那个文件留着改好的样子",
    () =>
      Service.use(async deck => {
        await two(deck);
        const old = titleOf(deck, STORES),
          ask = await taken(deck);
        writeFileSync(join(deck.dir, SECOND), "{ 写坏了");
        say(deck, STORES, "改过");
        expect(told(deck, ask)).toEqual([
          "回好了，时间也写好了",
          "记下来了，这一句改了：",
          `  - stores zh 块 title 改字：「${old}」→「改过」`,
          `撤销这一句时退不回 ${SECOND}。用户要退回，就由你改回去`,
          `${SECOND} 现在读不出来：要写成合法的 JSON，最外层是 {…}。现在就改好，不用再回话。改好以后，撤销还是退不回它`,
        ]);
        write(deck, SECOND, "修好的第二版", STORES);
        expect(await leftNow(deck)).toEqual([SECOND]);
        await undoAsk(deck, ask);
        expect([titleOf(deck, STORES), titleOf(deck, SECOND)]).toEqual([old, "修好的第二版"]);
      }),
    LONG,
  );

  test(
    "AI 只改了 deck.json：回话说撤销退不回它，不说没有改稿子；deck.json 写坏了、做不了的时候也叫它改好",
    () =>
      Service.use(async deck => {
        const first = await taken(deck);
        deck.outside("deck.json", raw => (raw.title = "换过的稿子名"));
        const back = "撤销这一句时退不回 deck.json。用户要退回，就由你改回去";
        expect(told(deck, first)).toEqual(["回好了，时间也写好了", back]);
        const second = await taken(deck, "summary");
        writeFileSync(join(deck.dir, "deck.json"), "{ 写坏了");
        expect(told(deck, second, "--failed")).toEqual([
          "回好了，时间也写好了",
          back,
          "deck.json 现在读不出来：要写成合法的 JSON，最外层是 {…}。现在就改好，不用再回话。改好以后，撤销还是退不回它",
        ]);
      }),
    LONG,
  );

  test(
    "AI 把没有页的方案写坏了：那个文件只点一次名",
    () =>
      Service.use(async deck => {
        write(deck, "pages/idea~2.forge", "没有页的方案");
        const ask = await taken(deck);
        writeFileSync(join(deck.dir, "pages/idea~2.forge"), "{ 写坏了");
        expect(told(deck, ask)[1]).toBe(
          "撤销这一句时退不回 pages/idea~2.forge。用户要退回，就由你改回去",
        );
        expect(await leftNow(deck)).toEqual(["pages/idea~2.forge"]);
      }),
    LONG,
  );

  test(
    "什么都没改，或者改的都退得回：回话不提退不回",
    () =>
      Service.use(async deck => {
        expect(told(deck, await taken(deck))).toEqual([
          "回好了，时间也写好了",
          "记下来了：这一句没有改稿子",
        ]);
        const ask = await taken(deck, "summary");
        write(deck, SECOND, "第二版");
        expect(told(deck, ask)).toEqual([
          "回好了，时间也写好了",
          "记下来了，这一句改了：",
          "  - stores 加了方案 2",
        ]);
      }),
    LONG,
  );
});

describe("AI 改稿的时候把文件写坏了，这一句改了什么算不出来", () => {
  const cutOff = (deck: Service, file: string) =>
    writeFileSync(join(deck.dir, file), deck.text(file).trimEnd().slice(0, -1));
  const put = (file: string, text: string) => (deck: Service) =>
    writeFileSync(join(deck.dir, file), text);
  const answer = (deck: Service, ask: string, ...more: string[]) => {
    const { code, out, err } = spawn(
      [process.execPath, CLI, "reply", ask, "好了", ...more, deck.dir],
      deck.dir,
      ENV,
    );
    return {
      code,
      err: err.trim(),
      told: out.split("\n").filter(line => line && !line.startsWith("接着等下一句")),
    };
  };
  const card = async (deck: Service) => {
    const { state, did, left, undoable } = (await deck.call("GET", "/api/review")).body.ai.asks[0];
    return { state, did: did?.map((d: any) => `${d.page} ${d.what}`), left, undoable };
  };
  const USE = `${RECORD} 写坏了，要写成 {"use": 2}，2 是这一页现在用的是方案几`,
    LOST = "这一句改了什么没记下来：有文件读不出来。以后改好也补不上，网页上的「撤销这处」用不了",
    CHANGES = "review/changes.json";
  const unread = (file: string) =>
    `${file} 现在读不出来：要写成合法的 JSON，最外层是 {…}。现在就改好，不用再回话。改好以后，撤销还是退不回它`;
  const back = (...files: string[]) =>
    `撤销这一句时退不回 ${files.join("、")}。用户要退回，就由你改回去`;

  test.each([
    ["记着用哪个方案的文件只写了一半", RECORD, "{", USE],
    ["记着用哪个方案的文件里写的是 0", RECORD, '{"use":0}', USE],
    ["记着用哪个方案的文件里数字写成了字", RECORD, '{"use":"2"}', USE],
    ["改动记录只写了一半", CHANGES, "{", `${CHANGES} 写坏了`],
    ["改动记录里有一条写坏了", CHANGES, '{"applied":[1],"undone":[]}', `${CHANGES} 写坏了`],
  ])(
    "%s：不收回话，点名那个文件；改好再跑同一条，改了什么一处不少，撤销都退得回",
    (_, file, text, why) =>
      Service.use(async deck => {
        await two(deck);
        const before = inside(deck),
          held = existsSync(join(deck.dir, file)) ? deck.text(file) : null,
          old = titleOf(deck, SUMMARY),
          ask = await taken(deck);
        say(deck, SUMMARY, "AI 改的");
        put(file, text)(deck);
        const refusal = answer(deck, ask);
        expect([refusal.code, refusal.told]).toEqual([1, []]);
        expect(refusal.err).toStartWith(
          `还没回话：这一句改了什么现在算不出来，先改好再跑一次。${why}`,
        );
        if (held === null) remove(deck, file);
        else put(file, held)(deck);
        expect(answer(deck, ask)).toEqual({
          code: 0,
          err: "",
          told: [
            "回好了，时间也写好了",
            "记下来了，这一句改了：",
            `  - summary zh 块 title 改字：「${old}」→「AI 改的」`,
          ],
        });
        await undoAsk(deck, ask);
        expect(inside(deck)).toEqual(before);
      }),
    LONG,
  );

  test.each<[string, (deck: Service) => void, string[], string[]]>([
    [
      "页面文件和它的方案都写坏了",
      deck => [STORES, SECOND].forEach(file => cutOff(deck, file)),
      [STORES, SECOND],
      [unread(STORES), unread(SECOND)],
    ],
    ["deck.forge 写坏了", deck => cutOff(deck, DECK), [DECK], [unread(DECK)]],
    [
      "记着用哪个方案的文件写坏了",
      put(RECORD, '{"use":0}'),
      [RECORD],
      [`${USE}。现在就改好，不用再回话。改好以后，撤销还是退不回它`],
    ],
    [
      "改动记录写坏了",
      put(CHANGES, "{"),
      [],
      [`${CHANGES} 现在读不出来：要写成合法的 JSON，最外层是 {…}。现在就改好，不用再回话`],
    ],
  ])(
    "做不了，%s：照样收，说没记下来、哪些文件撤销退不回、哪个现在就改好；网页拿到的也是这些文件，改好以后还是",
    (_, hurt, broken, told) =>
      Service.use(async deck => {
        await two(deck);
        const before = inside(deck),
          whole = deck.text(DECK),
          changes = deck.text(CHANGES),
          ask = await taken(deck);
        say(deck, SUMMARY, "AI 改的");
        hurt(deck);
        const said = answer(deck, ask, "--failed"),
          left = [DECK, SUMMARY, STORES, SECOND, RECORD].filter(
            file => file === SUMMARY || broken.includes(file),
          );
        expect(said).toEqual({
          code: 0,
          err: "",
          told: ["回好了，时间也写好了", LOST, back(...left), ...told],
        });
        put(STORES, before["03-stores.forge"]!)(deck);
        put(SECOND, before["stores~2.forge"]!)(deck);
        put(DECK, whole)(deck);
        put(CHANGES, changes)(deck);
        rmSync(join(deck.dir, RECORD), { force: true });
        expect(await card(deck)).toEqual({
          state: "failed",
          did: undefined,
          left,
          undoable: false,
        });
        expect(await refused(deck, ask)).toContain("没有记下这一句改了什么，撤不了");
      }),
    LONG,
  );

  const asFolder = (file: string) => (deck: Service) => {
      rmSync(join(deck.dir, file), { force: true });
      mkdirSync(join(deck.dir, file));
    },
    NOT_FILE = "是目录，不是文件";
  test.each<[string, string, (deck: Service) => void, string]>([
    ["deck.forge 没了", DECK, deck => remove(deck, DECK), "不存在"],
    ["deck.forge 成了文件夹", DECK, asFolder(DECK), NOT_FILE],
    ["deck.forge 没有权限读", DECK, deck => chmodSync(join(deck.dir, DECK), 0), "没有权限读写"],
    ["一页成了文件夹", STORES, asFolder(STORES), NOT_FILE],
    ["一个方案成了文件夹", SECOND, asFolder(SECOND), NOT_FILE],
    ["改动记录成了文件夹", CHANGES, asFolder(CHANGES), NOT_FILE],
  ])(
    "做不了，%s：照样收，说清哪个文件怎么了；不写 --failed 还是不收；文件放回去以后网页上还写着这一句没做成",
    (_, file, hurt, why) =>
      Service.use(async deck => {
        await two(deck);
        const whole = deck.text(file),
          ask = await taken(deck),
          left = [DECK, SUMMARY, STORES, SECOND].filter(f => f === SUMMARY || f === file);
        say(deck, SUMMARY, "AI 改的");
        hurt(deck);
        expect(answer(deck, ask)).toMatchObject({ code: 1, told: [] });
        expect(answer(deck, ask, "--failed")).toEqual({
          code: 0,
          err: "",
          told: [
            "回好了，时间也写好了",
            LOST,
            back(...left),
            `${file} 现在读不出来：${why}。现在就改好，不用再回话${file === CHANGES ? "" : "。改好以后，撤销还是退不回它"}`,
          ],
        });
        rmSync(join(deck.dir, file), { recursive: true, force: true });
        put(file, whole)(deck);
        expect(await card(deck)).toEqual({
          state: "failed",
          did: undefined,
          left,
          undoable: false,
        });
      }),
    LONG,
  );

  test.each<[string, (path: string) => void, string]>([
    ["成了文件", path => writeFileSync(path, "x"), "是文件，不是目录"],
    ["没了", () => {}, "不存在"],
    ["成了断的链接", path => symlinkSync(`${path}-没有的`, path), "不存在"],
    [
      "没有权限读",
      path => {
        mkdirSync(path);
        chmodSync(path, 0);
      },
      "没有权限读写",
    ],
  ])(
    "做不了，pages 这个文件夹%s：照样收，说清它怎么了；不写 --failed 还是不收；放回去以后网页上还写着这一句没做成",
    (_, hurt, why) =>
      Service.use(async deck => {
        await two(deck);
        const ask = await taken(deck),
          pages = join(deck.dir, "pages"),
          away = join(tempDir("forge-away-"), "pages");
        say(deck, SUMMARY, "AI 改的");
        renameSync(pages, away);
        hurt(pages);
        expect(answer(deck, ask)).toMatchObject({ code: 1, told: [] });
        expect(answer(deck, ask, "--failed")).toEqual({
          code: 0,
          err: "",
          told: [
            "回好了，时间也写好了",
            LOST,
            back("pages"),
            `pages 现在读不出来：${why}。现在就改好，不用再回话。改好以后，撤销还是退不回它`,
          ],
        });
        if (existsSync(pages)) chmodSync(pages, 0o755);
        rmSync(pages, { recursive: true, force: true });
        renameSync(away, pages);
        expect(await card(deck)).toEqual({
          state: "failed",
          did: undefined,
          left: ["pages"],
          undoable: false,
        });
      }),
    LONG,
  );

  test.each<[string, (path: string) => void, string]>([
    ["成了文件", path => writeFileSync(path, "x"), "是文件，不是目录"],
    ["成了断的链接", path => symlinkSync(`${path}-没有的`, path), "不存在"],
  ])(
    "review 这个文件夹%s：没处记，不收，说清是 review 怎么了；放回去再跑同一条就记上了",
    (_, hurt, why) =>
      Service.use(async deck => {
        const ask = await taken(deck),
          review = join(deck.dir, "review"),
          away = join(tempDir("forge-away-"), "review");
        renameSync(review, away);
        hurt(review);
        for (const more of [[], ["--failed"]])
          expect(answer(deck, ask, ...more)).toEqual({
            code: 1,
            err: `还没回话：review 现在读不出来：${why}。交给 AI 的话和回话都记在这个文件夹里，先把它放回来再跑一次`,
            told: [],
          });
        rmSync(review);
        renameSync(away, review);
        expect(answer(deck, ask, "--failed")).toMatchObject({ code: 0, err: "" });
        expect((await card(deck)).state).toBe("failed");
      }),
    LONG,
  );

  test(
    "交给 AI 的时候改动记录就是坏的：改好也算不出来，照样收，说没记下来；网页上写着哪些文件退不回",
    () =>
      Service.use(async deck => {
        await two(deck);
        const changes = deck.text(CHANGES);
        put(CHANGES, "{")(deck);
        const ask = await taken(deck);
        say(deck, SUMMARY, "AI 改的");
        put(CHANGES, changes)(deck);
        expect(answer(deck, ask)).toEqual({
          code: 0,
          err: "",
          told: [
            "回好了，时间也写好了",
            `这一句改了什么没记下来：接这句话的时候 ${CHANGES} 就读不出来。以后改好也补不上，网页上的「撤销这处」用不了`,
            back(SUMMARY),
          ],
        });
        expect(await card(deck)).toEqual({
          state: "done",
          did: undefined,
          left: [SUMMARY],
          undoable: false,
        });
      }),
    LONG,
  );

  test(
    "改动记录坏着，AI 没动过稿子：说没有改稿子，也叫它把改动记录改好",
    () =>
      Service.use(async deck => {
        await two(deck);
        put(CHANGES, "{")(deck);
        expect(answer(deck, await taken(deck)).told).toEqual([
          "回好了，时间也写好了",
          "记下来了：这一句没有改稿子",
          `${CHANGES} 现在读不出来：要写成合法的 JSON，最外层是 {…}。现在就改好，不用再回话`,
        ]);
      }),
    LONG,
  );

  test.each<[string, string, unknown, string[]]>([
    ["做不了，页面里新加的块没写 id", STORES, { tbox: "新", bbox: [1, 1, 90, 20] }, ["--failed"]],
    ["做不了，页面里有一块写成了一串字", STORES, "新", ["--failed"]],
    ["没在用的方案里有一块写成了一串字", SECOND, "新", []],
    ["没在用的方案里有一块写成了 null", SECOND, null, []],
  ])(
    "%s：照样收，批注照样打得开，撤销退得回",
    (_, file, block, more) =>
      Service.use(async deck => {
        await two(deck);
        const before = inside(deck),
          ask = await taken(deck);
        say(deck, SUMMARY, "AI 改的");
        deck.outside(file, raw => raw.zh.blocks.push(block));
        const { code, err } = answer(deck, ask, ...more);
        expect([code, err]).toEqual([0, ""]);
        expect(await card(deck)).toMatchObject({ left: [], undoable: true });
        await undoAsk(deck, ask);
        expect(inside(deck)).toEqual(before);
      }),
    LONG,
  );

  test(
    "做不了，AI 干活时多出来一个读不了的页文件：照样收，记下撤销退不回它",
    () =>
      Service.use(async deck => {
        await two(deck);
        const ask = await taken(deck),
          added = "pages/06-new.forge",
          left = [SUMMARY, added];
        say(deck, SUMMARY, "AI 改的");
        mkdirSync(join(deck.dir, added));
        expect(answer(deck, ask, "--failed")).toEqual({
          code: 0,
          err: "",
          told: [
            "回好了，时间也写好了",
            LOST,
            back(...left),
            `${added} 现在读不出来：${NOT_FILE}。现在就改好，不用再回话。改好以后，撤销还是退不回它`,
          ],
        });
        rmSync(join(deck.dir, added), { recursive: true });
        expect(await card(deck)).toEqual({
          state: "failed",
          did: undefined,
          left,
          undoable: false,
        });
      }),
    LONG,
  );

  test.each([
    ["这一句", (ask: string) => `review/ai/asks/${ask}.json`],
    ["谁接的", (ask: string) => `review/ai/taken/${ask}.json`],
    ["回了什么", (ask: string) => `review/ai/done/${ask}.json`],
    ["网页上看到的回话", () => "review/replies.json"],
  ])(
    "记%s的文件其实是个文件夹：回话时说出是哪个路径",
    (_, at) =>
      Service.use(async deck => {
        const ask = await taken(deck),
          path = join(deck.dir, at(ask));
        rmSync(path, { force: true });
        mkdirSync(path, { recursive: true });
        const { code, err } = spawn([process.execPath, CLI, "reply", ask, "好了", deck.dir], "/", {
          ...ENV,
          TMPDIR: tempDir("forge-folder-temp-"),
        });
        expect([code, err.trim()]).toEqual([
          1,
          `${path} 是目录，不是文件，没做完。检查这个路径再跑一次`,
        ]);
      }),
    LONG,
  );

  test(
    "没有先用 wait 接就回话：说改了什么没记下来",
    () =>
      Service.use(async deck => {
        const msgs = [{ by: "", ts: "2026-01-01T09:00:00.000Z", text: "改一下" }],
          marks = [{ id: "m1", kind: "page", lang: "zh", quote: "", msgs }];
        await ok(
          deck.call("PUT", "/api/review", {
            state: { v: 2, deck: "", all: [], choices: {}, pages: { summary: { marks } } },
            md: "# 批注\n",
          }),
        );
        const { ask } = await ok(deck.post("/api/ask", { id: "m1", msgs }));
        say(deck, SUMMARY, "AI 改的");
        expect(answer(deck, ask.id).told).toEqual([
          "回好了，时间也写好了",
          "这一句不是用 wait 接的，改了什么没记下来，网页上的「撤销这处」用不了。用户要退回，就由你改回去",
        ]);
      }),
    LONG,
  );
});

describe("回话以后用户又动过方案", () => {
  const made = async (deck: Service) => {
    const ask = await taken(deck);
    forge(deck, "variant", "add", "stores", "--by", "AI");
    say(deck, SECOND, "AI 的一版");
    reply(deck, ask);
    return ask;
  };

  test(
    "用户改了原来那一页：撤销只去掉 AI 加的方案，用户改的留着",
    () =>
      Service.use(async deck => {
        const ask = await made(deck);
        await ok(deck.change(STORES, "text", { id: "title", value: "用户改的" }));
        await undoAsk(deck, ask);
        expect([titleOf(deck, STORES), existsSync(join(deck.dir, SECOND))]).toEqual([
          "用户改的",
          false,
        ]);
      }),
    LONG,
  );

  test(
    "用户改了 AI 加的方案，或者正在用它：不撤，说清为什么、先做什么",
    () =>
      Service.use(async deck => {
        const ask = await made(deck);
        await ok(deck.change(SECOND, "text", { id: "title", value: "用户接着改" }));
        expect(await refused(deck, ask)).toContain("stores 的方案 2 在这之后又改过了，撤销不了");
        await ok(deck.post("/api/undo"));
        await act(deck, "variant-use", 2);
        expect(await refused(deck, ask)).toContain("现在用的就是方案 2，撤销不了。先换成别的方案");
        await act(deck, "variant-use", 1);
        await undoAsk(deck, ask);
        expect(existsSync(join(deck.dir, SECOND))).toBe(false);
      }),
    LONG,
  );

  test(
    "AI 换了方案，用户又换回去：不撤，说清现在用的是哪个",
    () =>
      Service.use(async deck => {
        await two(deck);
        const ask = await taken(deck);
        forge(deck, "variant", "use", "stores", "2", "--by", "AI");
        reply(deck, ask);
        await act(deck, "variant-use", 1);
        expect(await refused(deck, ask)).toContain("现在用的是方案 1，撤销不了。先换回方案 2");
      }),
    LONG,
  );

  test(
    "AI 删了一个方案，用户随后给它用的版式改了名：撤销以后回来的方案用新名字",
    () =>
      Service.use(async deck => {
        deck.outside(DECK, raw => (raw.layouts = { 旧名: { zh: [], en: [] } }));
        await two(deck);
        deck.outside(SECOND, raw => (raw.layout = "旧名"));
        const ask = await taken(deck);
        remove(deck, SECOND);
        reply(deck, ask);
        await ok(deck.change(DECK, "rename", { layout: "旧名", value: "新名" }));
        await undoAsk(deck, ask);
        expect(JSON.parse(deck.text(SECOND)).layout).toBe("新名");
      }),
    LONG,
  );

  test(
    "AI 加的页上，用户加了方案：不撤，不把用户的方案落在盘上",
    () =>
      Service.use(async deck => {
        const before = inside(deck),
          ask = await taken(deck);
        writeFileSync(join(deck.dir, IDEA), deck.text(SUMMARY));
        reply(deck, ask);
        await act(deck, "variant-add", undefined, "idea");
        expect(await refused(deck, ask)).toMatch(/idea 这一页.*1 处.*加方案.*没撤/);
        await ok(deck.post("/api/undo"));
        await undoAsk(deck, ask);
        expect(inside(deck)).toEqual(before);
      }),
    LONG,
  );
});

const swapped = (deck: Service) => {
  for (const [from, to] of [
    ["02-summary", "tmp"],
    ["03-stores", "02-stores"],
    ["tmp", "03-summary"],
  ])
    renameSync(join(deck.dir, "pages", `${from}.forge`), join(deck.dir, "pages", `${to}.forge`));
};

describe("AI 干活时用户也在换方案、动页", () => {
  const copy = (deck: Service) =>
    listOp(deck, { op: "page-copy", file: "pages/next-2.forge", of: NEXT });
  const move = async (deck: Service) => {
    const [first, second, ...rest] = await pagesIn(deck);
    await listOp(deck, {
      op: "page-order",
      file: first,
      value: [second, first, ...rest],
      moved: [first],
    });
  };
  const use = (deck: Service) => act(deck, "variant-use", 2);

  for (const [what, steps] of [
    ["复制一页再换方案", [copy, use]],
    ["换方案再复制一页", [use, copy]],
    ["只换方案", [use]],
    ["挪一页再换方案", [move, use]],
  ] as const) {
    test(
      `用户${what}：回话不提页的顺序，撤销 AI 不动用户的页和方案`,
      () =>
        Service.use(async deck => {
          await two(deck);
          const old = titleOf(deck, SUMMARY),
            ask = await taken(deck, "summary");
          say(deck, SUMMARY, "AI 改的");
          for (const step of steps) await step(deck);
          const summary = (await pagesIn(deck)).find(f => f.endsWith("-summary.forge"))!,
            mine = inside(deck);
          expect(reply(deck, ask)).toEqual([`summary zh 块 title 改字：「${old}」→「AI 改的」`]);
          await undoAsk(deck, ask);
          expect(titleOf(deck, summary)).toBe(old);
          expect({ ...inside(deck), [summary.slice(6)]: "" }).toEqual({
            ...mine,
            [summary.slice(6)]: "",
          });
        }, ownRepo),
      LONG,
    );
  }

  for (const [what, step, left] of [
    [
      "把最后一页挪到最前面",
      async (deck: Service) => {
        const pages = await pagesIn(deck),
          last = pages.at(-1)!;
        await listOp(deck, {
          op: "page-order",
          file: last,
          value: [last, ...pages.slice(0, -1)],
          moved: [last],
        });
      },
      ["next", "cover", "summary", "stores", "sales"],
    ],
    ["复制最后一页", copy, ["cover", "summary", "stores", "sales", "next", "next-2"]],
  ] as const) {
    test(
      `AI 把两页对调，用户${what}：对调算 AI 的，撤销以后换回来，用户的不动`,
      () =>
        Service.use(async deck => {
          const ask = await taken(deck);
          swapped(deck);
          await step(deck);
          expect(reply(deck, ask)).toEqual(["deck.forge 调了页的顺序"]);
          await undoAsk(deck, ask);
          expect((await pagesIn(deck)).map(f => f.replace(/^pages\/\d+-|\.forge$/g, ""))).toEqual([
            ...left,
          ]);
        }, ownRepo),
      LONG,
    );
  }

  test(
    "AI 手写一个方案，再用命令换成用它：回话说加了、换了，撤销以后只剩原来那一页",
    () =>
      Service.use(async deck => {
        const before = inside(deck),
          ask = await taken(deck);
        write(deck, SECOND, "AI 版");
        forge(deck, "variant", "use", "stores", "2", "--by", "AI");
        expect(reply(deck, ask)).toEqual(["stores 加了方案 2", "stores 换成用方案 2"]);
        await thereAndBack(deck, ask, before);
      }),
    LONG,
  );

  test(
    "AI 改方案 2 的字，用户这时换成用它：只撤字，用的还是用户选的那个",
    () =>
      Service.use(async deck => {
        await two(deck);
        const ask = await taken(deck);
        say(deck, SECOND, "AI 改的第二版");
        await use(deck);
        expect(reply(deck, ask)).toEqual([
          "stores 的方案 2 zh 块 title 改字：「第二版」→「AI 改的第二版」",
        ]);
        await undoAsk(deck, ask);
        expect([titleOf(deck, STORES), JSON.parse(deck.text(RECORD))]).toEqual([
          "第二版",
          { use: 2 },
        ]);
      }),
    LONG,
  );

  test(
    "AI 先隐藏这一页再换方案：撤销以后每个方案都不隐藏",
    () =>
      Service.use(async deck => {
        await two(deck);
        const before = inside(deck),
          ask = await taken(deck);
        deck.outside(STORES, raw => (raw.hidden = true));
        forge(deck, "variant", "use", "stores", "2", "--by", "AI");
        expect(reply(deck, ask)).toEqual(["stores 改页面设置", "stores 换成用方案 2"]);
        await undoAsk(deck, ask);
        const parsed = (files: Record<string, string>) =>
          Object.fromEntries(Object.entries(files).map(([f, text]) => [f, JSON.parse(text)]));
        expect(parsed(inside(deck))).toEqual(parsed(before));
      }),
    LONG,
  );

  test(
    "两个 AI 各改一页，都加了方案：各记各的，各撤各的",
    () =>
      Service.use(async deck => {
        const before = inside(deck),
          one = await taken(deck, "stores", "Codex"),
          other = await taken(deck, "summary", "Claude");
        forge(deck, "variant", "add", "stores", "--by", "Codex");
        forge(deck, "variant", "add", "summary", "--by", "Claude");
        say(deck, SECOND, "Codex 的一版");
        expect(reply(deck, one)).toEqual(["stores 加了方案 2"]);
        expect(reply(deck, other)).toEqual(["summary 加了方案 2"]);
        await undoAsk(deck, one);
        expect(Object.keys(inside(deck)).filter(f => f.includes("~"))).toEqual(["summary~2.forge"]);
        await undoAsk(deck, other);
        expect(inside(deck)).toEqual(before);
      }),
    LONG,
  );

  for (const [what, step] of [
    [
      "把一节的头一页挪进别的节",
      async (deck: Service) => {
        const [cover, summary, stores, sales, next] = await pagesIn(deck);
        await listOp(deck, {
          op: "page-order",
          file: stores,
          value: [cover, summary, sales, next, stores],
          moved: [stores],
          under: next,
        });
      },
    ],
    ["删了一节的头一页", (deck: Service) => listOp(deck, { op: "page-del", file: STORES })],
  ] as const) {
    test(
      `用户${what}，节名换到下一页：回话不提，撤销 AI 不动节名`,
      () =>
        Service.use(async deck => {
          deck.outside(STORES, raw => (raw.section = "甲"));
          deck.outside(NEXT, raw => (raw.section = "乙"));
          const old = titleOf(deck, SUMMARY),
            ask = await taken(deck, "summary");
          await step(deck);
          const mine = inside(deck);
          expect(
            JSON.parse(mine[Object.keys(mine).find(f => f.endsWith("-sales.forge"))!]!).section,
          ).toBe("甲");
          say(deck, SUMMARY, "AI 改的");
          expect(reply(deck, ask)).toEqual([`summary zh 块 title 改字：「${old}」→「AI 改的」`]);
          await undoAsk(deck, ask);
          expect({ ...inside(deck), "02-summary.forge": "" }).toEqual({
            ...mine,
            "02-summary.forge": "",
          });
        }, ownRepo),
      LONG,
    );
  }
});

describe("AI 干活时用户从存档退回：用户的归用户，AI 做的归 AI，存档里带着的也归 AI", () => {
  const kept = async (deck: Service): Promise<string> => {
    await deck.post("/api/since", {});
    return (await deck.call("GET", "/api/archives")).body.timeline[0].id;
  };
  const back = (deck: Service, id: string, page?: string) =>
    ok(deck.post("/api/archive/restore", { id, ...(page ? { page } : {}) }));
  const salesIn = async (deck: Service) =>
    (await pagesIn(deck)).find(f => f.endsWith("-sales.forge"))!;
  const read = (deck: Service) =>
    Object.fromEntries(
      Object.entries(inside(deck)).map(([f, text]) => [
        f,
        text.startsWith("{ 写坏了") ? text : JSON.parse(text),
      ]),
    );

  async function onlySales(deck: Service, during: () => Promise<unknown>): Promise<void> {
    const ask = await taken(deck, "sales");
    await during();
    const mine = read(deck),
      file = await salesIn(deck),
      old = titleOf(deck, file);
    say(deck, file, "AI 改的");
    expect(reply(deck, ask)).toEqual([`sales zh 块 title 改字：「${old}」→「AI 改的」`]);
    expect((await deck.call("GET", "/api/review")).body.ai.asks[0].left).toEqual([]);
    await undoAsk(deck, ask);
    expect(read(deck)).toEqual(mine);
  }
  const usedSecond = async (deck: Service): Promise<string> => {
    await two(deck, 2);
    const then = await kept(deck);
    await act(deck, "variant-use", 1);
    await act(deck, "variant-del", 2);
    return then;
  };

  test(
    "退回一页，那时用的是另一个方案",
    () =>
      Service.use(async deck => {
        const then = await usedSecond(deck);
        await onlySales(deck, () => back(deck, then, "stores"));
      }, ownRepo),
    LONG,
  );

  test(
    "退回一页，用的方案没变，删掉的方案回来了",
    () =>
      Service.use(async deck => {
        await two(deck);
        const then = await kept(deck);
        await act(deck, "variant-del", 2);
        await onlySales(deck, () => back(deck, then, "stores"));
      }, ownRepo),
    LONG,
  );

  test(
    "AI 接着改退回来的方案：只算 AI 改的那一处，撤销以后方案还在，字是退回来的",
    () =>
      Service.use(async deck => {
        await two(deck);
        const then = await kept(deck);
        await act(deck, "variant-del", 2);
        const ask = await taken(deck);
        await back(deck, then, "stores");
        say(deck, SECOND, "AI 改的第二版");
        expect(reply(deck, ask)).toEqual([
          "stores 的方案 2 zh 块 title 改字：「第二版」→「AI 改的第二版」",
        ]);
        await undoAsk(deck, ask);
        expect(titleOf(deck, SECOND)).toBe("第二版");
      }, ownRepo),
    LONG,
  );

  async function listsAndTakesBack(
    deck: Service,
    ask: string,
    lines: string[],
    left: Record<string, unknown>,
  ): Promise<void> {
    expect(reply(deck, ask)).toEqual(lines);
    expect((await deck.call("GET", "/api/review")).body.ai.asks[0].left).toEqual([]);
    await undoAsk(deck, ask);
    expect(read(deck)).toEqual(left);
  }

  test(
    "AI 改了正在用的方案 2，用户退回到还没有方案的时候：方案 2 上的字算 AI 的，撤销以后字回到原来，退回的页不动",
    () =>
      Service.use(async deck => {
        const then = await kept(deck),
          first = JSON.parse(deck.text(STORES));
        await two(deck, 2);
        const second = JSON.parse(deck.text(STORES)),
          ask = await taken(deck);
        say(deck, STORES, "AI改的第二版");
        await back(deck, then, "stores");
        expect(titleOf(deck, SECOND)).toBe("AI改的第二版");
        await listsAndTakesBack(
          deck,
          ask,
          ["stores 的方案 2 zh 块 title 改字：「第二版」→「AI改的第二版」"],
          { ...read(deck), "03-stores.forge": first, "stores~2.forge": second },
        );
      }, ownRepo),
    LONG,
  );

  for (const [what, add] of [
    [
      "用命令",
      (deck: Service) => {
        forge(deck, "variant", "add", "stores", "--by", "AI");
        forge(deck, "variant", "use", "stores", "2", "--by", "AI");
      },
    ],
    [
      "手写文件",
      (deck: Service) => {
        writeFileSync(join(deck.dir, FIRST), deck.text(STORES));
        writeFileSync(join(deck.dir, RECORD), '{"use":2}\n');
      },
    ],
  ] as const) {
    test(
      `AI ${what}加了方案 2 还换成用它，用户退回这一页：留下的方案 2 算 AI 加的，撤销以后只剩退回的页`,
      () =>
        Service.use(async deck => {
          const then = await kept(deck),
            first = read(deck);
          say(deck, STORES, "后来改的");
          const ask = await taken(deck);
          add(deck);
          say(deck, STORES, "AI第二版");
          await back(deck, then, "stores");
          expect(titleOf(deck, SECOND)).toBe("AI第二版");
          await listsAndTakesBack(deck, ask, ["stores 加了方案 2"], first);
        }, ownRepo),
      LONG,
    );
  }

  test(
    "AI 删了方案 2，用户整份退回到还没有方案的时候：方案本来就要没，不算 AI 删的，撤销也不带它回来",
    () =>
      Service.use(async deck => {
        const then = await kept(deck),
          first = read(deck);
        await two(deck);
        say(deck, STORES, "后来改的");
        const ask = await taken(deck);
        remove(deck, SECOND);
        await back(deck, then);
        await listsAndTakesBack(deck, ask, [], first);
      }, ownRepo),
    LONG,
  );

  test(
    "AI 删了没在用的方案 1，用户退回到只有方案 1 的时候：不说有文件退不回",
    () =>
      Service.use(async deck => {
        const then = await kept(deck),
          first = read(deck);
        await two(deck, 2);
        const second = JSON.parse(deck.text(STORES)),
          ask = await taken(deck);
        remove(deck, FIRST);
        await back(deck, then, "stores");
        await listsAndTakesBack(deck, ask, [], { ...first, "stores~2.forge": second });
      }, ownRepo),
    LONG,
  );

  test(
    "AI 换成方案 2，用户退回到正用着方案 2 的时候：用哪个跟着退回走，不算 AI 换的，撤销也不换回去",
    () =>
      Service.use(async deck => {
        await two(deck, 2);
        const then = await kept(deck),
          first = read(deck);
        say(deck, STORES, "后来改的第二版");
        await act(deck, "variant-use", 1);
        const ask = await taken(deck);
        forge(deck, "variant", "use", "stores", "2", "--by", "AI");
        await back(deck, then, "stores");
        await listsAndTakesBack(deck, ask, [], first);
      }, ownRepo),
    LONG,
  );

  const lineOf = (deck: Service, id: string) => deck.block(STORES, "zh", id)!.tbox;
  const put = (deck: Service, id: string, words: string) =>
    deck.outside(
      STORES,
      raw => (raw.zh.blocks.find((b: { id: string }) => b.id === id).tbox = words),
    );

  test(
    "AI 碰巧写成和存档里一样的字，用户退回这一页：那些字算退回来的，撤销不动",
    () =>
      Service.use(async deck => {
        const then = await kept(deck),
          first = read(deck),
          title = lineOf(deck, "title");
        put(deck, "title", "后来改的标题");
        put(deck, "sub", "后来改的副标题");
        const ask = await taken(deck);
        put(deck, "title", title);
        await back(deck, then, "stores");
        await listsAndTakesBack(deck, ask, [], first);
      }, ownRepo),
    LONG,
  );

  for (const [what, page] of [
    ["退回这一页", "stores"],
    ["整份退回", undefined],
  ] as const) {
    test(
      `AI 改了标题，用户${what}，AI 又改标题：只算退回以后改的那一次，撤销以后是退回来的字`,
      () =>
        Service.use(async deck => {
          const then = await kept(deck),
            first = read(deck),
            title = lineOf(deck, "title");
          put(deck, "title", "后来改的标题");
          say(deck, SUMMARY, "后来改的");
          const summary = page ? { "02-summary.forge": JSON.parse(deck.text(SUMMARY)) } : {},
            ask = await taken(deck);
          put(deck, "title", "AI 第一次改的");
          await back(deck, then, page);
          put(deck, "title", "AI 第二次改的");
          await listsAndTakesBack(
            deck,
            ask,
            [`stores zh 块 title 改字：「${title}」→「AI 第二次改的」`],
            { ...first, ...summary },
          );
        }, ownRepo),
      LONG,
    );
  }

  test(
    "AI 把两页对调，用户把早先删掉的一页退回来：对调算 AI 的，撤销以后换回来，退回的页还在",
    () =>
      Service.use(async deck => {
        const then = await kept(deck),
          first = read(deck);
        await listOp(deck, { op: "page-del", file: NEXT });
        const ask = await taken(deck);
        swapped(deck);
        await back(deck, then, "next");
        await listsAndTakesBack(deck, ask, ["deck.forge 调了页的顺序"], first);
      }, ownRepo),
    LONG,
  );

  test(
    "AI 删了一页，用户把别的页调回早先的顺序，再退回那一页：都算用户的，撤销不动",
    () =>
      Service.use(async deck => {
        const then = await kept(deck),
          first = read(deck),
          swap = async () => {
            const [one, other, ...rest] = await pagesIn(deck);
            await listOp(deck, {
              op: "page-order",
              file: one,
              value: [other, one, ...rest],
              moved: [one],
            });
          };
        await swap();
        const ask = await taken(deck);
        remove(deck, STORES);
        await swap();
        await back(deck, then, "stores");
        await listsAndTakesBack(deck, ask, [], first);
      }, ownRepo),
    LONG,
  );

  test(
    "用户撤掉早先换的方案，紧接着退回这一页：两步都算用户的",
    () =>
      Service.use(async deck => {
        await two(deck);
        const then = await kept(deck);
        await act(deck, "variant-use", 2);
        await act(deck, "variant-use", 1);
        await onlySales(deck, async () => {
          await ok(deck.post("/api/undo"));
          await back(deck, then, "stores");
        });
      }, ownRepo),
    LONG,
  );

  test(
    "整份退回，两页换了方案，还多一页少一页",
    () =>
      Service.use(async deck => {
        await two(deck, 2);
        await act(deck, "variant-add", undefined, "summary");
        await act(deck, "variant-use", 2, "summary");
        const then = await kept(deck);
        await act(deck, "variant-use", 1);
        await act(deck, "variant-use", 1, "summary");
        await listOp(deck, { op: "page-copy", file: "pages/next-2.forge", of: NEXT });
        await listOp(deck, { op: "page-del", file: "pages/01-cover.forge" });
        await onlySales(deck, () => back(deck, then));
      }, ownRepo),
    LONG,
  );

  test(
    "整份退回以前 AI 换过方案：退回的还是全算用户的",
    () =>
      Service.use(async deck => {
        await two(deck, 2);
        await act(deck, "variant-add", undefined, "summary");
        await act(deck, "variant-use", 2, "summary");
        const then = await kept(deck);
        await act(deck, "variant-use", 1);
        await act(deck, "variant-use", 1, "summary");
        say(deck, SECOND, "后来改的");
        await onlySales(deck, async () => {
          forge(deck, "variant", "use", "stores", "2", "--by", "AI");
          await back(deck, then);
        });
      }, ownRepo),
    LONG,
  );

  test(
    "撤掉早先的退回",
    () =>
      Service.use(async deck => {
        const then = await usedSecond(deck);
        await back(deck, then, "stores");
        await onlySales(deck, () => ok(deck.post("/api/undo")));
      }, ownRepo),
    LONG,
  );

  test(
    "重做早先撤掉的退回",
    () =>
      Service.use(async deck => {
        const then = await usedSecond(deck);
        await back(deck, then, "stores");
        await ok(deck.post("/api/undo"));
        await onlySales(deck, () => ok(deck.post("/api/redo")));
      }, ownRepo),
    LONG,
  );

  test(
    "删掉的页连同它的方案退回来",
    () =>
      Service.use(async deck => {
        await two(deck, 2);
        const then = await kept(deck);
        await listOp(deck, { op: "page-del", file: STORES });
        await onlySales(deck, () => back(deck, then, "stores"));
      }, ownRepo),
    LONG,
  );

  test(
    "AI 把页写坏了，用户退回这一页",
    () =>
      Service.use(async deck => {
        const then = await kept(deck);
        say(deck, STORES, "后来改的");
        await onlySales(deck, async () => {
          writeFileSync(join(deck.dir, STORES), "{ 写坏了");
          await back(deck, then, "stores");
        });
      }, ownRepo),
    LONG,
  );

  test(
    "存档里有个写坏的方案，退回来也不说成 AI 留下的",
    () =>
      Service.use(async deck => {
        await two(deck);
        writeFileSync(join(deck.dir, SECOND), "{ 写坏了");
        const then = await kept(deck);
        remove(deck, SECOND);
        say(deck, STORES, "后来改的");
        await onlySales(deck, () => back(deck, then, "stores"));
      }, ownRepo),
    LONG,
  );

  test(
    "退回以后稿子的 git 没了：AI 照样回得了话",
    () =>
      Service.use(async deck => {
        await two(deck);
        const then = await kept(deck);
        say(deck, SECOND, "后来改的");
        const ask = await taken(deck);
        await back(deck, then, "stores");
        renameSync(join(deck.dir, ".git"), join(deck.dir, "git-away"));
        say(deck, STORES, "AI 改的");
        expect(reply(deck, ask)[0]).toContain("→「AI 改的」");
      }, ownRepo),
    LONG,
  );

  const COVER = "pages/01-cover.forge";
  const edits = (deck: Service, file: string, id: string, value: string) =>
    ok(deck.change(file, "text", { id, value }));
  const beforeBack = async (deck: Service): Promise<string> =>
    (await deck.call("GET", "/api/archives")).body.timeline.find(
      (k: { kept_at: string }) => k.kept_at === "before-restore",
    ).id;
  const master = (deck: Service) => JSON.parse(deck.text(DECK));

  for (const [what, work, lines] of [
    [
      "改了一页的标题",
      (deck: Service) => say(deck, STORES, "AI店"),
      ["stores zh 块 title 改字：「上半年先开 7 家，上海和深圳打头」→「AI店」"],
    ],
    [
      "加了一页",
      (deck: Service) => writeFileSync(join(deck.dir, IDEA), deck.text(SUMMARY)),
      ["idea 加了一页"],
    ],
    [
      "改了母版",
      (deck: Service) =>
        deck.outside(
          DECK,
          raw => (raw.master.zh.find((b: { id: string }) => b.id === "foot").tbox = "AI页脚"),
        ),
      ["deck.forge zh 块 foot 改字：「云杉咖啡 2027 年开店计划」→「AI页脚」"],
    ],
  ] as const) {
    test(
      `AI ${what}，用户改封面留了一份存档，又改封面，再整份退回那一份：AI 做的还在回话里，撤销只去掉它`,
      () =>
        Service.use(async deck => {
          const first = read(deck),
            deckThen = master(deck),
            ask = await taken(deck);
          work(deck);
          await edits(deck, COVER, "title", "用户第一次改的封面");
          const then = await kept(deck),
            cover = JSON.parse(deck.text(COVER));
          await edits(deck, COVER, "title", "用户第二次改的封面");
          await back(deck, then);
          await listsAndTakesBack(deck, ask, [...lines], { ...first, "01-cover.forge": cover });
          expect(master(deck)).toEqual(deckThen);
        }, ownRepo),
      LONG,
    );
  }

  test(
    "AI 改没在用的方案 2，用户改这一页留了一份存档，又改，再退回这一页：方案 2 的字还在回话里，撤销只去掉它",
    () =>
      Service.use(async deck => {
        await two(deck);
        const first = read(deck),
          ask = await taken(deck);
        say(deck, SECOND, "AI改的第二版");
        await edits(deck, STORES, "title", "用户第一次改的");
        const then = await kept(deck),
          page = JSON.parse(deck.text(STORES));
        await edits(deck, STORES, "title", "用户第二次改的");
        await back(deck, then, "stores");
        await listsAndTakesBack(
          deck,
          ask,
          ["stores 的方案 2 zh 块 title 改字：「第二版」→「AI改的第二版」"],
          { ...first, "03-stores.forge": page },
        );
      }, ownRepo),
    LONG,
  );

  for (const [what, page] of [
    ["退回这一页", "stores"],
    ["整份退回", undefined],
  ] as const) {
    test(
      `AI 改标题，用户改同一页的副标题留了一份存档，又改副标题，再${what}：标题算 AI 的，撤销以后副标题是退回来的`,
      () =>
        Service.use(async deck => {
          const first = read(deck),
            title = lineOf(deck, "title"),
            ask = await taken(deck);
          put(deck, "title", "AI店");
          await edits(deck, STORES, "sub", "用户第一次改的副标题");
          const then = await kept(deck);
          await edits(deck, STORES, "sub", "用户第二次改的副标题");
          await back(deck, then, page);
          expect([lineOf(deck, "title"), lineOf(deck, "sub")]).toEqual([
            "AI店",
            "用户第一次改的副标题",
          ]);
          const left = structuredClone(first["03-stores.forge"]);
          left.zh.blocks.find((b: { id: string }) => b.id === "sub").tbox = "用户第一次改的副标题";
          await listsAndTakesBack(deck, ask, [`stores zh 块 title 改字：「${title}」→「AI店」`], {
            ...first,
            "03-stores.forge": left,
          });
        }, ownRepo),
      LONG,
    );

    test(
      `存档里有 AI 改的标题，AI 后来又改了一次，用户${what}：标题算 AI 的，撤销以后回到交给它之前`,
      () =>
        Service.use(async deck => {
          const first = read(deck),
            title = lineOf(deck, "title"),
            ask = await taken(deck);
          put(deck, "title", "AI第一次改的");
          const then = await kept(deck);
          put(deck, "title", "AI第二次改的");
          await back(deck, then, page);
          await listsAndTakesBack(
            deck,
            ask,
            [`stores zh 块 title 改字：「${title}」→「AI第一次改的」`],
            first,
          );
        }, ownRepo),
      LONG,
    );

    test(
      `用户先留一份存档，AI 再改标题，用户${what}：AI 改的还在回话里，已经退掉了，撤销不了`,
      () =>
        Service.use(async deck => {
          const first = read(deck),
            title = lineOf(deck, "title"),
            ask = await taken(deck);
          await edits(deck, STORES, "sub", "用户改的副标题");
          const then = await kept(deck),
            page3 = JSON.parse(deck.text(STORES));
          put(deck, "title", "AI店");
          await back(deck, then, page);
          expect(read(deck)).toEqual({ ...first, "03-stores.forge": page3 });
          expect(reply(deck, ask)).toEqual([`stores zh 块 title 改字：「${title}」→「AI店」`]);
          expect(await refused(deck, ask)).toContain("在这之后又改过了，撤销不了");
        }, ownRepo),
      LONG,
    );
  }

  for (const [what, file] of [
    ["同一页", STORES],
    ["别的页", COVER],
  ] as const) {
    test(
      `AI 改了两页，用户整份退回更早的存档（那以后改过${what}），再退回「退回之前留的」：两页都算 AI 的，都撤得掉`,
      () =>
        Service.use(async deck => {
          const then = await kept(deck),
            sales = await salesIn(deck);
          deck.outside(
            file,
            raw =>
              (raw.zh.blocks.find((b: { id: string }) => b.id === "sub").tbox = "后来改的副标题"),
          );
          const first = read(deck),
            [title, other] = [titleOf(deck, STORES), titleOf(deck, sales)],
            ask = await taken(deck);
          say(deck, STORES, "AI店");
          say(deck, sales, "AI销");
          await back(deck, then);
          await back(deck, await beforeBack(deck));
          expect([titleOf(deck, STORES), titleOf(deck, sales)]).toEqual(["AI店", "AI销"]);
          await listsAndTakesBack(
            deck,
            ask,
            [
              `stores zh 块 title 改字：「${title}」→「AI店」`,
              `sales zh 块 title 改字：「${other}」→「AI销」`,
            ],
            first,
          );
        }, ownRepo),
      LONG,
    );
  }

  test(
    "AI 改正在用的方案 2，用户退回到还没有方案的时候，再退回「退回之前留的」：方案 2 的字算 AI 的，撤得掉",
    () =>
      Service.use(async deck => {
        const then = await kept(deck);
        await two(deck, 2);
        const first = read(deck),
          ask = await taken(deck);
        say(deck, STORES, "AI改的第二版");
        await back(deck, then, "stores");
        await back(deck, await beforeBack(deck), "stores");
        await listsAndTakesBack(
          deck,
          ask,
          ["stores 的方案 2 zh 块 title 改字：「第二版」→「AI改的第二版」"],
          first,
        );
      }, ownRepo),
    LONG,
  );

  test(
    "AI 加了一页，用户整份退回更早的存档，再退回「退回之前留的」：那一页算 AI 加的，撤销以后没了",
    () =>
      Service.use(async deck => {
        const then = await kept(deck),
          first = read(deck),
          ask = await taken(deck);
        writeFileSync(join(deck.dir, IDEA), deck.text(SUMMARY));
        await back(deck, then);
        await back(deck, await beforeBack(deck));
        await listsAndTakesBack(deck, ask, ["idea 加了一页"], first);
      }, ownRepo),
    LONG,
  );

  test(
    "存档里有 AI 改的标题，AI 后来改副标题，用户改标题再退回这一页：回话里标题原来的字是交给它之前的，不是用户改的",
    () =>
      Service.use(async deck => {
        const [title, sub] = [lineOf(deck, "title"), lineOf(deck, "sub")],
          ask = await taken(deck);
        put(deck, "title", "AI店");
        const then = await kept(deck);
        put(deck, "sub", "AI副标题");
        await edits(deck, STORES, "title", "用户改的标题");
        await back(deck, then, "stores");
        expect(reply(deck, ask)).toEqual([
          `stores zh 块 title 改字：「${title}」→「AI店」`,
          `stores zh 块 sub 改字：「${sub}」→「AI副标题」`,
        ]);
        expect(await refused(deck, ask)).toContain("在这之后又改过了，撤销不了");
      }, ownRepo),
    LONG,
  );

  test(
    "AI 改了标题，用户照这一页加方案、再复制一页：抄过去的 AI 的字也算 AI 的，撤销以后三处都回到原来的字，方案和页还在",
    () =>
      Service.use(async deck => {
        const first = read(deck),
          title = lineOf(deck, "title"),
          ask = await taken(deck);
        put(deck, "title", "AI店");
        await act(deck, "variant-add");
        await listOp(deck, { op: "page-copy", file: "pages/stores-2.forge", of: STORES });
        expect([
          titleOf(deck, SECOND),
          titleOf(deck, "pages/04-stores-2.forge"),
          titleOf(deck, "pages/stores-2~2.forge"),
        ]).toEqual(["AI店", "AI店", "AI店"]);
        const page = first["03-stores.forge"];
        await listsAndTakesBack(
          deck,
          ask,
          ["stores", "stores-2", "stores 的方案 2", "stores-2 的方案 2"].map(
            where => `${where} zh 块 title 改字：「${title}」→「AI店」`,
          ),
          {
            ...Object.fromEntries(
              Object.entries(first).map(([f, raw]) => [
                f.replace("04-", "05-").replace("05-next", "06-next"),
                raw,
              ]),
            ),
            "04-stores-2.forge": page,
            "stores~2.forge": page,
            "stores-2~2.forge": page,
          },
        );
      }, ownRepo),
    LONG,
  );

  test(
    "AI 改了标题，用户也改了标题再加方案：方案里的字是用户的，回话只说 AI 改的那一处",
    () =>
      Service.use(async deck => {
        const title = lineOf(deck, "title"),
          ask = await taken(deck);
        put(deck, "title", "AI店");
        await edits(deck, STORES, "title", "用户改的标题");
        await act(deck, "variant-add");
        expect(reply(deck, ask)).toEqual([`stores zh 块 title 改字：「${title}」→「AI店」`]);
      }, ownRepo),
    LONG,
  );

  test(
    "用户在 AI 改过的标题上改字，留了一份存档，撤掉，再退回那一份：退回来的字算用户的，AI 改的那一处还在回话里，撤销不了",
    () =>
      Service.use(async deck => {
        const title = lineOf(deck, "title"),
          ask = await taken(deck);
        put(deck, "title", "AI店");
        await edits(deck, STORES, "title", "用户改的标题");
        const then = await kept(deck);
        await ok(deck.post("/api/undo"));
        await back(deck, then, "stores");
        expect(lineOf(deck, "title")).toBe("用户改的标题");
        expect(reply(deck, ask)).toEqual([`stores zh 块 title 改字：「${title}」→「AI店」`]);
        expect(await refused(deck, ask)).toContain("在这之后又改过了，撤销不了");
      }, ownRepo),
    LONG,
  );

  test(
    "用户在 AI 改过的标题上改字，留了一份存档，又改封面再整份退回：回话里标题原来的字是交给 AI 之前的",
    () =>
      Service.use(async deck => {
        const title = lineOf(deck, "title"),
          ask = await taken(deck);
        put(deck, "title", "AI店");
        await edits(deck, STORES, "title", "用户改的标题");
        const then = await kept(deck);
        await edits(deck, COVER, "title", "用户改的封面");
        await back(deck, then);
        expect(reply(deck, ask)).toEqual([`stores zh 块 title 改字：「${title}」→「AI店」`]);
        expect(await refused(deck, ask)).toContain("在这之后又改过了，撤销不了");
      }, ownRepo),
    LONG,
  );

  test(
    "AI 删了一块、改了副标题，用户改标题和副标题，退回这一页，再退回改完时留的那一份：回话只说 AI 做的两处，不说用户改的标题",
    () =>
      Service.use(async deck => {
        const then = await kept(deck),
          [sub, source] = [lineOf(deck, "sub"), lineOf(deck, "source")],
          ask = await taken(deck);
        deck.outside(
          STORES,
          raw => (raw.zh.blocks = raw.zh.blocks.filter((b: { id: string }) => b.id !== "source")),
        );
        await edits(deck, STORES, "title", "用户改的标题");
        put(deck, "sub", "AI副标题");
        await edits(deck, STORES, "sub", "用户改的副标题");
        const copy = await kept(deck);
        await back(deck, then, "stores");
        await back(deck, copy, "stores");
        expect(reply(deck, ask)).toEqual([
          `stores zh 块 sub 改字：「${sub}」→「AI副标题」`,
          `stores zh 块 source 删掉：「${source}」→「」`,
        ]);
        expect(await refused(deck, ask)).toContain("在这之后又改过了，撤销不了");
      }, ownRepo),
    LONG,
  );

  for (const [what, page] of [
    ["退回这一页", "stores"],
    ["整份退回", undefined],
  ] as const) {
    test(
      `AI 改了标题、删了一块，用户${what}，AI 再把退回来的那一块挪到最前面：回话说调了前后，不说删了，撤销以后那一块回到原处`,
      () =>
        Service.use(async deck => {
          const first = read(deck),
            then = await kept(deck),
            ask = await taken(deck);
          put(deck, "title", "AI店");
          deck.outside(
            STORES,
            raw => (raw.zh.blocks = raw.zh.blocks.filter((b: { id: string }) => b.id !== "source")),
          );
          await back(deck, then, page);
          expect(read(deck)).toEqual(first);
          deck.outside(
            STORES,
            raw =>
              (raw.zh.blocks = raw.zh.blocks.toSorted(
                (a: { id: string }, b: { id: string }) =>
                  Number(b.id === "source") - Number(a.id === "source"),
              )),
          );
          await listsAndTakesBack(deck, ask, ["stores zh 块 source 调前后"], first);
        }, ownRepo),
      LONG,
    );

    test(
      `AI 删了一块，用户${what}，AI 再把后两块挪到最前面：回话只说调了前后，撤销以后每一块都回到原处`,
      () =>
        Service.use(async deck => {
          const first = read(deck),
            then = await kept(deck),
            ask = await taken(deck);
          deck.outside(
            STORES,
            raw => (raw.zh.blocks = raw.zh.blocks.filter((b: { id: string }) => b.id !== "source")),
          );
          await back(deck, then, page);
          deck.outside(
            STORES,
            raw => (raw.zh.blocks = [...raw.zh.blocks.slice(-2), ...raw.zh.blocks.slice(0, -2)]),
          );
          const lines = reply(deck, ask);
          expect(lines.filter(line => !line.endsWith(" 调前后"))).toEqual([]);
          expect(lines).not.toEqual([]);
          await undoAsk(deck, ask);
          expect(read(deck)).toEqual(first);
        }, ownRepo),
      LONG,
    );
  }

  test(
    "用户先改副标题，AI 盖掉，用户又改，整份退到这一页还在用方案 2 的时候，再整份退回改完时留的那一份：回话里 AI 盖掉的是用户头一次写的那句",
    () =>
      Service.use(async deck => {
        await act(deck, "variant-add");
        await act(deck, "variant-use", 2);
        const then = await kept(deck);
        await act(deck, "variant-use", 1);
        await act(deck, "variant-del", 2);
        const ask = await taken(deck);
        await edits(deck, STORES, "sub", "用户头一次写的");
        put(deck, "sub", "AI副标题");
        await edits(deck, STORES, "sub", "用户第二次写的");
        await edits(deck, COVER, "title", "用户改的封面");
        const copy = await kept(deck);
        await back(deck, then);
        await back(deck, copy);
        expect(reply(deck, ask)).toEqual([
          "stores zh 块 sub 改字：「用户头一次写的」→「AI副标题」",
        ]);
        expect(await refused(deck, ask)).toContain("在这之后又改过了，撤销不了");
      }, ownRepo),
    LONG,
  );

  test(
    "AI 改了版式里的字，用户复制这个版式：抄过去的 AI 的字也算 AI 的，撤销以后两处都回到原来的字，新版式还在",
    () =>
      Service.use(async deck => {
        const layer = (words: string, id: string) => ({
          zh: [{ id, tbox: words, bbox: [40, 40, 300, 40], st: "14pt, #tx1" }],
          en: [],
        });
        deck.outside("deck.forge", raw => (raw.layouts = { 旧版: layer("原来的字", "tip") }));
        const ask = await taken(deck);
        deck.outside("deck.forge", raw => (raw.layouts.旧版.zh[0].tbox = "AI 的字"));
        await ok(deck.change("deck.forge", "layout-copy", { layout: "旧版", value: "新版" }));
        const id = master(deck).layouts.新版.zh[0].id;
        expect(reply(deck, ask).toSorted()).toEqual(
          [
            `版式「新版」 zh 块 ${id} 改字：「原来的字」→「AI 的字」`,
            "版式「旧版」 zh 块 tip 改字：「原来的字」→「AI 的字」",
          ].toSorted(),
        );
        await ok(deck.post("/api/undo", { ask }));
        expect(master(deck).layouts).toEqual({
          旧版: layer("原来的字", "tip"),
          新版: layer("原来的字", id),
        });
      }, ownRepo),
    LONG,
  );

  const saved = async (deck: Service, words: string): Promise<string> => {
    await edits(deck, COVER, "title", words);
    return kept(deck);
  };
  const takenAgo = (deck: Service, ask: string, minutes: number) => {
    const path = join(deck.dir, "review", "ai", "taken", `${ask}.json`),
      take = JSON.parse(readFileSync(path, "utf8"));
    writeFileSync(
      path,
      JSON.stringify({
        ...take,
        ts: new Date(Date.parse(take.ts) - minutes * 60_000).toISOString(),
      }),
    );
  };
  const inAi = (deck: Service) =>
    readdirSync(join(deck.dir, "review", "ai"), { recursive: true })
      .map(String)
      .filter(f => f.endsWith(".json") && !f.startsWith("checked/"))
      .sort();

  for (const [ago, minutes] of [
    ["31 分钟", 31],
    ["3 小时", 180],
  ] as const) {
    for (const [what, start, work, page, lines] of [
      [
        "改了标题，用户整份退回",
        async () => {},
        (deck: Service) => say(deck, STORES, "AI店"),
        undefined,
        ["stores zh 块 title 改字：「上半年先开 7 家，上海和深圳打头」→「AI店」"],
      ],
      [
        "改了没在用的方案 2，用户退回这一页",
        two,
        (deck: Service) => say(deck, SECOND, "AI改的第二版"),
        "stores",
        ["stores 的方案 2 zh 块 title 改字：「第二版」→「AI改的第二版」"],
      ],
      [
        "加了一页，用户整份退回",
        async () => {},
        (deck: Service) => writeFileSync(join(deck.dir, IDEA), deck.text(SUMMARY)),
        undefined,
        ["idea 加了一页"],
      ],
    ] as const) {
      test(
        `交给 AI ${ago}以后，AI ${what}这期间留的存档：AI 做的还在回话里，撤销只去掉它，review/ai 里不剩这一次的东西`,
        () =>
          Service.use(async deck => {
            await start(deck);
            const first = read(deck),
              ask = await taken(deck);
            takenAgo(deck, ask, minutes);
            work(deck);
            const edited = page === undefined ? COVER : STORES;
            await edits(deck, edited, "title", "用户第一次改的");
            const then = await kept(deck),
              mine = JSON.parse(deck.text(edited));
            await edits(deck, edited, "title", "用户第二次改的");
            await back(deck, then, page);
            await listsAndTakesBack(deck, ask, [...lines], {
              ...first,
              [edited.slice("pages/".length)]: mine,
            });
            expect(inAi(deck)).toEqual(
              ["asks", "done", "taken"].map(folder => `${folder}/${ask}.json`),
            );
          }, ownRepo),
        LONG,
      );
    }

    test(
      `交给 AI ${ago}以后，AI 改了标题，用户整份退回更早的存档，再退回「退回之前留的」：标题算 AI 的，撤得掉，review/ai 里不剩这一次的东西`,
      () =>
        Service.use(async deck => {
          const then = await kept(deck),
            first = read(deck),
            title = titleOf(deck, STORES),
            ask = await taken(deck);
          takenAgo(deck, ask, minutes);
          say(deck, STORES, "AI店");
          await back(deck, then);
          await back(deck, await beforeBack(deck));
          expect(titleOf(deck, STORES)).toBe("AI店");
          await listsAndTakesBack(
            deck,
            ask,
            [`stores zh 块 title 改字：「${title}」→「AI店」`],
            first,
          );
          expect(inAi(deck)).toEqual(
            ["asks", "done", "taken"].map(folder => `${folder}/${ask}.json`),
          );
        }, ownRepo),
      LONG,
    );
  }

  test(
    "两个 AI 各干了 3 小时，头一个回完话，后一个才动手：后一个改的照样在它的回话里，撤销只去掉它",
    () =>
      Service.use(async deck => {
        const title = titleOf(deck, SUMMARY),
          ask = await taken(deck),
          other = await taken(deck, "summary", "另一个");
        for (const id of [ask, other]) takenAgo(deck, id, 180);
        say(deck, STORES, "AI店");
        await saved(deck, "用户第一次改的封面");
        reply(deck, ask);
        say(deck, SUMMARY, "另一个改的");
        const then = await saved(deck, "用户第二次改的封面"),
          mine = read(deck);
        await saved(deck, "用户第三次改的封面");
        await back(deck, then);
        expect(reply(deck, other)).toEqual([
          `summary zh 块 title 改字：「${title}」→「另一个改的」`,
        ]);
        await undoAsk(deck, other);
        say(deck, SUMMARY, "另一个改的");
        expect(read(deck)).toEqual(mine);
        expect(inAi(deck).filter(f => !/^(asks|done|taken)\//.test(f))).toEqual([]);
      }, ownRepo),
    LONG,
  );

  test(
    "用户在一次里改、撤销、重做、单独撤掉中间一条、调页的顺序，每一步都留存档，再一份一份退回去：AI 改的都还在回话里，撤得掉",
    () =>
      Service.use(async deck => {
        const title = titleOf(deck, STORES),
          steps: ((deck: Service) => Promise<unknown>)[] = [
            deck => edits(deck, COVER, "title", "头一句"),
            deck => edits(deck, COVER, "sub", "第二句"),
            deck => ok(deck.post("/api/undo")),
            deck => ok(deck.post("/api/redo")),
            async deck =>
              ok(
                deck.post("/api/undo", {
                  id: JSON.parse(deck.text("review/changes.json")).applied.at(-2).id,
                }),
              ),
            async deck => {
              const [cover, summary, ...rest] = await pagesIn(deck);
              await listOp(deck, {
                op: "page-order",
                file: cover,
                value: [summary, cover, ...rest],
                moved: [cover],
              });
            },
            async deck =>
              edits(
                deck,
                (await pagesIn(deck)).find(f => f.endsWith("-cover.forge"))!,
                "title",
                "最后一句",
              ),
          ];
        const first = read(deck),
          ask = await taken(deck),
          copies: [string, Record<string, unknown>][] = [];
        takenAgo(deck, ask, 180);
        put(deck, "title", "AI店");
        for (const step of steps) {
          await step(deck);
          const id = await kept(deck);
          copies.push([id, read(deck)]);
        }
        for (const [id, then] of copies.toReversed()) {
          if (id !== copies.at(-1)![0]) await back(deck, id);
          expect(read(deck)).toEqual(then);
        }
        const page = copies[0]![1];
        await listsAndTakesBack(deck, ask, [`stores zh 块 title 改字：「${title}」→「AI店」`], {
          ...page,
          "03-stores.forge": first["03-stores.forge"],
        });
      }, ownRepo),
    LONG,
  );

  test(
    "那一句的文件被人从 review/ai 里删了，再也回不了话：下一次存档时，给它记的也清掉",
    () =>
      Service.use(async deck => {
        const ask = await taken(deck);
        await saved(deck, "用户第一次改的封面");
        for (const folder of ["asks", "taken"])
          rmSync(join(deck.dir, "review", "ai", folder, `${ask}.json`));
        await saved(deck, "用户第二次改的封面");
        expect(inAi(deck)).toEqual([]);
      }, ownRepo),
    LONG,
  );

  test(
    "AI 一直没回话，用户存得越多，review/ai 只按存的次数长：后 15 次加的和前 15 次差不多",
    () =>
      Service.use(async deck => {
        await taken(deck);
        const bytes = () =>
            inAi(deck).reduce(
              (sum, f) => sum + readFileSync(join(deck.dir, "review", "ai", f)).length,
              0,
            ),
          sizes = [bytes()];
        for (const half of [0, 1]) {
          for (let k = 0; k < 15; k++) await saved(deck, `用户第 ${half} 轮第 ${k} 次改的封面`);
          sizes.push(bytes());
        }
        expect(sizes[2]! - sizes[1]!).toBeLessThan((sizes[1]! - sizes[0]!) * 1.5);
      }, ownRepo),
    LONG,
  );

  test(
    "记的那几笔没了（旧版服务留的存档就没有）：照样回得了话，退回来的算用户的",
    () =>
      Service.use(async deck => {
        const ask = await taken(deck);
        say(deck, STORES, "AI店");
        await saved(deck, "第一次");
        const then = await kept(deck);
        await saved(deck, "第二次");
        rmSync(join(deck.dir, "review", "ai", "kept"), { recursive: true });
        await back(deck, then);
        rmSync(join(deck.dir, "review", "ai", "kept"), { recursive: true, force: true });
        expect(reply(deck, ask)).toEqual([]);
      }, ownRepo),
    LONG,
  );

  const recordsIn = (deck: Service, ask: string) => join(deck.dir, "review", "ai", "kept", ask);
  for (const [what, fileOf, text] of [
    [
      "记那份存档的文件是没见过的写法",
      (_, then) => `${then}.json`,
      JSON.stringify({ ts: "2026-01-01T09:00:00.000Z", applied: [] }),
    ],
    ["记那份存档的文件写坏了", (_, then) => `${then}.json`, "{ 写坏了"],
    ["记最近一份存档的文件写坏了", () => "latest.json", "{ 写坏了"],
    [
      "记用户改动的文件都是没见过的写法",
      dir => readdirSync(join(dir, "changes")).map(f => `changes/${f}`),
      "{}",
    ],
  ] as [string, (dir: string, then: string) => string | string[], string][])
    for (const early of [true, false]) {
      test(
        `${what}，用户${early ? "这以后才" : "先"}退回到那份存档：和没记过一样，回话、撤销都不变`,
        async () => {
          const ends: unknown[] = [];
          for (const spoil of [
            (path: string) => rmSync(path),
            (path: string) => writeFileSync(path, text),
          ])
            await Service.use(async deck => {
              const ask = await taken(deck),
                damage = (then: string) =>
                  [fileOf(recordsIn(deck, ask), then)]
                    .flat()
                    .forEach(file => spoil(join(recordsIn(deck, ask), file)));
              say(deck, STORES, "AI店");
              await edits(deck, STORES, "sub", "用户头一次写的");
              const then = await kept(deck);
              await edits(deck, STORES, "sub", "用户第二次写的");
              if (early) damage(then);
              await back(deck, then, "stores");
              if (!early) damage(then);
              const lines = reply(deck, ask),
                { status, body } = await deck.post("/api/undo", { ask });
              ends.push({ lines, status, error: body.error, files: read(deck) });
            }, ownRepo);
          expect(ends[1]).toEqual(ends[0]);
        },
        LONG,
      );
    }

  type Noted = { dir: string; first: string; needed: string[] };
  for (const [what, lostIn] of [
    [
      "那份存档要用的一笔用户改动没了",
      ({ dir, needed }) => needed.map(file => join(dir, "changes", file)),
    ],
    ["更早一份存档的记录没了", ({ dir, first }) => [join(dir, `${first}.json`)]],
  ] as [string, (noted: Noted) => string[]][])
    for (const early of [true, false]) {
      test(
        `${what}，用户${early ? "这以后才" : "先"}退回到后一份存档：整份记录当没有，不拿剩下的几笔凑；记录都在时照常只列 AI 改的`,
        async () => {
          const said: string[][] = [];
          let title = "";
          for (const lost of [false, true])
            await Service.use(async deck => {
              title = titleOf(deck, STORES);
              const ask = await taken(deck),
                dir = recordsIn(deck, ask);
              say(deck, STORES, "AI店");
              await edits(deck, STORES, "sub", "用户头一次写的");
              const first = await kept(deck),
                needed = readdirSync(join(dir, "changes"));
              await edits(deck, STORES, "sub", "用户第二次写的");
              const second = await kept(deck);
              await edits(deck, STORES, "sub", "用户第三次写的");
              const lose = () =>
                (lost ? lostIn({ dir, first, needed }) : []).forEach(path => rmSync(path));
              if (early) lose();
              await back(deck, second, "stores");
              if (!early) lose();
              said.push(reply(deck, ask));
            }, ownRepo);
          expect(said).toEqual([[`stores zh 块 title 改字：「${title}」→「AI店」`], []]);
        },
        LONG,
      );
    }
});

describe("AI 干活时用户复制、粘贴：撤销以后和没有 AI、在同样两个时刻复制和粘贴同一块一样", () => {
  type Clip = { value: Record<string, any>; ids?: string[] };
  type Work = (deck: Service) => unknown;
  type Mine = (deck: Service, ai: (work: Work) => Promise<void>) => Promise<unknown>;
  const DECK_PART = { file: DECK, layout: "旧版" };
  const read = (deck: Service) =>
    Object.fromEntries(
      [
        "deck.forge",
        ...readdirSync(join(deck.dir, "pages"))
          .sort()
          .map(f => `pages/${f}`),
      ].map(f => [f, JSON.parse(deck.text(f))]),
    );
  const inOf = (list: any[], id: string): any =>
    list.flatMap(b => [b, ...(b.group ?? [])]).find(b => b.id === id) ?? null;
  const both = (read: (lang: string) => any) => ({ zh: read("zh"), en: read("en") });
  const copies = async (
    deck: Service,
    ids: string[],
    { typed = {}, from = { file: STORES } as { file: string; layout?: string; n?: number } } = {},
  ): Promise<Clip> => {
    await Bun.sleep(3);
    const at = Date.now(),
      was = ids.map(id => both(lang => inOf(deck.blocks(from.file, lang, from.layout), id))),
      shown = was.map(w =>
        both(lang => w[lang as "zh"] && { ...w[lang as "zh"], ...(lang === "zh" ? typed : {}) }),
      );
    await Bun.sleep(3);
    const blocks = both(lang => shown.map(b => b[lang as "zh"]));
    return {
      value: {
        blocks,
        frames: both(lang =>
          shown.map(
            b => b[lang as "zh"]?.bbox?.map((v: number, k: number) => (k < 2 ? v + 10 : v)) ?? null,
          ),
        ),
        of: ids.map((id, k) => ({ at, id, was: was[k], ...from })),
      },
    };
  };
  const pastes = (deck: Service, { value }: Clip, ids: string[], file = NEXT) =>
    ok(deck.change(file, "paste", { value, ids }));
  const retitle =
    (words: string): Work =>
    deck =>
      say(deck, STORES, words);
  const touches =
    (id: string, change: (block: Record<string, any>, lang: string) => void, file = STORES): Work =>
    deck =>
      deck.outside(file, raw =>
        ["zh", "en"].forEach(lang => {
          const block = inOf(raw[lang].blocks, id);
          if (block) change(block, lang);
        }),
      );
  const deckWith = (dir: string) => {
    ownRepo(dir);
    const path = join(dir, STORES),
      raw = JSON.parse(readFileSync(path, "utf8"));
    for (const lang of ["zh", "en"])
      raw[lang].blocks.push({
        id: "kit",
        group: [
          { id: "kit-a", tbox: "里面一", bbox: [700, 420, 100, 20], st: "@body" },
          { id: "kit-b", tbox: "里面二", bbox: [700, 450, 100, 20], st: "@body" },
        ],
      });
    writeFileSync(path, JSON.stringify(raw, null, 2) + "\n");
    const deck = JSON.parse(readFileSync(join(dir, DECK), "utf8"));
    deck.layouts = {
      旧版: {
        zh: [
          { id: "tip", tbox: "原来的字", bbox: [40, 40, 300, 40], st: "14pt, #tx1" },
          { id: "tip2", tbox: "另一句", bbox: [40, 140, 300, 40], st: "14pt, #tx1" },
        ],
        en: [],
      },
    };
    writeFileSync(join(dir, DECK), JSON.stringify(deck, null, 2) + "\n");
  };
  const title = "上半年先开 7 家，上海和深圳打头",
    retyped = "stores zh 块 title 改字：「" + title + "」→「AI店」",
    pasted = "next zh 块 t1 改字：「" + title + "」→「AI店」";
  const change = (
    deck: Service,
    id: string,
    op: string,
    more: Record<string, unknown>,
    file = STORES,
  ) => ok(deck.change(file, op, { id, ...more }));
  const keeps = async (deck: Service): Promise<string> => {
    await deck.post("/api/since", {});
    return (await deck.call("GET", "/api/archives")).body.timeline[0].id;
  };
  const restores = (deck: Service, id: string, page?: string) =>
    ok(deck.post("/api/archive/restore", { id, ...(page ? { page } : {}) }));
  const alike = (what: string, mine: Mine, lines?: string[], away?: string) =>
    test(
      what,
      async () => {
        const ends: Record<string, unknown>[] = [];
        for (const there of [false, true])
          await Service.use(async deck => {
            const ask = /方案 2|交给 AI 之前/.test(what) ? "" : await taken(deck);
            let late = ask;
            await mine(deck, async work => {
              late ||= await taken(deck);
              if (there) work(deck);
            });
            const said = reply(deck, late);
            if (there && lines) expect(said.toSorted()).toEqual(lines.toSorted());
            if (!there) expect(said).toEqual([]);
            else if (away)
              expect(await refused(deck, late)).toContain("在这之后又改过了，撤销不了");
            else await undoAsk(deck, late);
            const { [away ?? ""]: _, ...end } = read(deck);
            ends.push(end);
          }, deckWith);
        expect(ends[1]).toEqual(ends[0]);
      },
      LONG,
    );

  for (const [what, mine, lines] of [
    [
      "AI 改了标题，用户把它粘到别的页",
      async (deck, ai) => {
        await ai(retitle("AI店"));
        await pastes(deck, await copies(deck, ["title"]), ["t1"]);
      },
      [retyped, pasted],
    ],
    [
      "用户复制以后 AI 又改了一遍",
      async (deck, ai) => {
        await ai(retitle("AI头一遍"));
        const clip = await copies(deck, ["title"]);
        await ai(retitle("AI店"));
        await pastes(deck, clip, ["t1"]);
      },
      [retyped, pasted.replace("AI店", "AI头一遍")],
    ],
    [
      "用户复制以后、粘贴以前又改了这一块的字，AI 挪过它：粘出来的是复制时的字",
      async (deck, ai) => {
        await change(deck, "title", "text", { value: "用户头一句" });
        await ai(
          touches("title", b => (b.bbox = [...b.bbox.slice(0, 1), 200, ...b.bbox.slice(2)])),
        );
        const clip = await copies(deck, ["title"]);
        await change(deck, "title", "text", { value: "用户第二句" });
        await pastes(deck, clip, ["t1"]);
      },
      undefined,
    ],
    [
      "用户改了字、复制、撤掉改的字再粘贴，AI 挪过它：粘出来的是撤掉以前的字",
      async (deck, ai) => {
        await change(deck, "title", "text", { value: "用户头一句" });
        await ai(
          touches("title", b => (b.bbox = [...b.bbox.slice(0, 1), 200, ...b.bbox.slice(2)])),
        );
        const clip = await copies(deck, ["title"]);
        await ok(deck.post("/api/undo"));
        await pastes(deck, clip, ["t1"]);
      },
      undefined,
    ],
    [
      "用户在页面上换了样式还没存就复制",
      async (deck, ai) => {
        await ai(retitle("AI店"));
        await pastes(deck, await copies(deck, ["title"], { typed: { st: "20pt" } }), ["t1"]);
      },
      [retyped, pasted],
    ],
    [
      "用户在 AI 的字上重打了一句还没存就复制：粘出来的字是用户的",
      async (deck, ai) => {
        await ai(retitle("AI店"));
        await pastes(deck, await copies(deck, ["title"], { typed: { tbox: "用户打的" } }), ["t1"]);
      },
      [retyped],
    ],
    [
      "用户把粘出来的那一块再复制、粘到第三页",
      async (deck, ai) => {
        await ai(retitle("AI店"));
        await pastes(deck, await copies(deck, ["title"]), ["t1"]);
        await pastes(deck, await copies(deck, ["t1"], { from: { file: NEXT } }), ["t2"], SUMMARY);
      },
      [retyped, pasted, pasted.replace("next", "summary").replace("t1", "t2")],
    ],
    [
      "用户一次粘两块，AI 只改过一块",
      async (deck, ai) => {
        await ai(retitle("AI店"));
        await pastes(deck, await copies(deck, ["title", "sub"]), ["t1", "t2"]);
      },
      [retyped, pasted],
    ],
    [
      "用户复制一组，AI 改过里面一块",
      async (deck, ai) => {
        await ai(touches("kit-b", b => (b.tbox = "AI 的字")));
        await pastes(deck, await copies(deck, ["kit"]), ["k1", "k2", "k3"]);
      },
      undefined,
    ],
    [
      "用户复制组里的一块，AI 改过它",
      async (deck, ai) => {
        await ai(touches("kit-b", b => (b.tbox = "AI 的字")));
        await pastes(deck, await copies(deck, ["kit-b"]), ["k1"]);
      },
      undefined,
    ],
    [
      "AI 删掉英文的那一块以后用户才复制",
      async (deck, ai) => {
        await ai(deck =>
          deck.outside(
            STORES,
            raw => (raw.en.blocks = raw.en.blocks.filter((b: { id: string }) => b.id !== "sub")),
          ),
        );
        await pastes(deck, await copies(deck, ["sub"]), ["t1"]);
      },
      undefined,
    ],
    [
      "AI 改了版式里的字，用户从版式复制到页上",
      async (deck, ai) => {
        await ai(deck => deck.outside(DECK, raw => (raw.layouts.旧版.zh[0].tbox = "AI 的字")));
        await pastes(deck, await copies(deck, ["tip"], { from: DECK_PART }), ["t1"]);
      },
      undefined,
    ],
    [
      "用户正用着方案 2，AI 改了它，用户复制以后换回方案 1 再粘",
      async (deck, ai) => {
        await two(deck, 2);
        await ai(retitle("AI店"));
        const clip = await copies(deck, ["title"], { from: { file: STORES, n: 2 } });
        await act(deck, "variant-use", 1);
        await pastes(deck, clip, ["t1"]);
      },
      undefined,
    ],
    [
      "AI 把最后一块挪到最前面，用户复制它、粘在同一页：粘出来的在最后",
      async (deck, ai) => {
        await ai(deck => deck.outside(STORES, raw => raw.zh.blocks.unshift(raw.zh.blocks.pop())));
        await pastes(deck, await copies(deck, ["title"]), ["t1"], STORES);
        await ai(deck => deck.outside(STORES, raw => raw.zh.blocks.unshift(raw.zh.blocks.pop())));
      },
      undefined,
    ],
    [
      "用户粘完把粘出来的字改成自己的：回话不提那一块，照样撤得掉",
      async (deck, ai) => {
        await ai(retitle("AI店"));
        await pastes(deck, await copies(deck, ["title"]), ["t1"]);
        await change(deck, "t1", "text", { value: "用户自己写的" }, NEXT);
        await change(deck, "t1", "text", { value: "用户又改了一遍" }, NEXT);
      },
      [retyped],
    ],
    [
      "用户粘完又把粘出来的那一块删了：回话不提那一块，照样撤得掉",
      async (deck, ai) => {
        await ai(retitle("AI店"));
        await pastes(deck, await copies(deck, ["title"]), ["t1"]);
        await change(deck, "t1", "delete", {}, NEXT);
      },
      [retyped],
    ],
    [
      "用户一次粘两块，AI 都改过，用户删掉粘出来的一块：另一块的字还算 AI 的",
      async (deck, ai) => {
        await ai(retitle("AI店"));
        await ai(deck => deck.outside(STORES, raw => (raw.zh.blocks[1].tbox = "AI副标题")));
        await pastes(deck, await copies(deck, ["title", "sub"]), ["t1", "t2"]);
        await change(deck, "t1", "delete", {}, NEXT);
      },
      [
        retyped,
        "stores zh 块 sub 改字：「按城市列出新店数、开业时间和选址类型」→「AI副标题」",
        "next zh 块 t2 改字：「按城市列出新店数、开业时间和选址类型」→「AI副标题」",
      ],
    ],
    [
      "用户粘完把那一页整页复制，再改头一处粘出来的字：复制出来那一页上的字还算 AI 的",
      async (deck, ai) => {
        await ai(retitle("AI店"));
        await pastes(deck, await copies(deck, ["title"]), ["t1"]);
        await listOp(deck, { op: "page-copy", file: "pages/next-2.forge", of: NEXT });
        await change(deck, "t1", "text", { value: "用户自己写的" }, NEXT);
      },
      [retyped, pasted.replace("next", "next-2")],
    ],
    [
      "AI 改了表格的一格，用户粘完改粘出来的另一格：AI 那一格还算 AI 的",
      async (deck, ai) => {
        await ai(touches("stores", b => (b.table[1][0] = "AI 的格")));
        await pastes(deck, await copies(deck, ["stores"]), ["t1"], SUMMARY);
        await change(deck, "t1", "text", { value: "用户的格", cell: [2, 0] }, SUMMARY);
      },
      undefined,
    ],
    [
      "AI 改了字、挪了位置，用户粘完把粘出来的挪了：字还算 AI 的，位置是用户的",
      async (deck, ai) => {
        await ai(
          touches("sub", b => {
            b.tbox = "AI 的字";
            b.bbox = [90, 90, 500, 30];
          }),
        );
        await pastes(deck, await copies(deck, ["sub"]), ["t1"]);
        await change(deck, "t1", "bbox", { value: [300, 310, 420, 25] }, NEXT);
      },
      undefined,
    ],
    [
      "用户复制以后调了页的顺序再粘",
      async (deck, ai) => {
        await ai(retitle("AI店"));
        const clip = await copies(deck, ["title"]),
          [cover, summary, stores, ...rest] = await pagesIn(deck);
        await listOp(deck, {
          op: "page-order",
          file: stores,
          value: [stores, cover, summary, ...rest],
          moved: [stores],
        });
        await pastes(deck, clip, ["t1"]);
      },
      undefined,
    ],
    [
      "用户粘完留了存档，又改，再整份退回那一份",
      async (deck, ai) => {
        await ai(retitle("AI店"));
        await pastes(deck, await copies(deck, ["title"]), ["t1"]);
        const then = await keeps(deck);
        await change(deck, "steps", "text", { value: "用户后来改的" }, NEXT);
        await ok(deck.post("/api/archive/restore", { id: then }));
      },
      [retyped, pasted],
    ],
  ] as [string, Mine, string[] | undefined][])
    alike(what, mine, lines);

  for (const [whole, page] of [
    ["退回那一页", "next"],
    ["整份退回", undefined],
  ] as const) {
    for (const early of [true, false])
      for (const more of [false, true]) {
        const gone = early && page === undefined,
          subbed = "stores zh 块 sub 改字：「按城市列出新店数、开业时间和选址类型」→「AI副标题」";
        alike(
          `用户粘完，${whole}到${early ? "交给 AI 之前" : "AI 改完、粘贴以前"}留的存档${more ? "，AI 接着又改了副标题" : ""}：粘出来的那一块没了，回话不提它${gone ? "" : "，照样撤得掉"}`,
          async (deck, ai) => {
            const before = early ? await keeps(deck) : "";
            await ai(retitle("AI店"));
            const then = before || (await keeps(deck));
            await pastes(deck, await copies(deck, ["title"]), ["t1"]);
            await restores(deck, then, page);
            if (more)
              await ai(deck => deck.outside(STORES, raw => (raw.zh.blocks[1].tbox = "AI副标题")));
          },
          [retyped, ...(more ? [subbed] : [])],
          gone ? STORES : undefined,
        );
      }

    alike(
      `用户粘完，${whole}到粘贴以前，又撤销这次退回：粘出来的 AI 的字还在回话里，撤得掉`,
      async (deck, ai) => {
        await ai(retitle("AI店"));
        const then = await keeps(deck);
        await pastes(deck, await copies(deck, ["title"]), ["t1"]);
        await restores(deck, then, page);
        await ok(deck.post("/api/undo"));
      },
      [retyped, pasted],
    );

    alike(
      `用户粘完改了字、留了存档、撤掉改的字，再${whole}到那一份：粘出来的字是用户的，照样撤得掉`,
      async (deck, ai) => {
        await ai(retitle("AI店"));
        await pastes(deck, await copies(deck, ["title"]), ["t1"]);
        await change(deck, "t1", "text", { value: "用户自己写的" }, NEXT);
        const then = await keeps(deck);
        await ok(deck.post("/api/undo"));
        await restores(deck, then, page);
      },
      [retyped],
    );

    alike(
      `用户粘完留了存档、删掉粘出来的，${whole}到那一份，再改它的字：字是用户的，照样撤得掉`,
      async (deck, ai) => {
        await ai(retitle("AI店"));
        await pastes(deck, await copies(deck, ["title"]), ["t1"]);
        const then = await keeps(deck);
        await change(deck, "t1", "delete", {}, NEXT);
        await restores(deck, then, page);
        await change(deck, "t1", "text", { value: "用户自己写的" }, NEXT);
      },
      [retyped],
    );
  }

  const adds: Work = deck =>
    deck.outside(STORES, raw =>
      raw.zh.blocks.push({ id: "note", tbox: "AI 加的", bbox: [60, 480, 200, 20], st: "@body" }),
    );
  const TWIN = "pages/04-stores-2.forge",
    aiWork: Work = deck => {
      touches("title", b => (b.tbox = "AI店"))(deck);
      touches("sub", b => {
        b.tbox = "AI副标题";
        b.bbox = [b.bbox[0] + 30, b.bbox[1] + 30, ...b.bbox.slice(2)];
      })(deck);
      deck.outside(DECK, raw =>
        ["tip", "tip2"].forEach((id, k) =>
          Object.assign(
            raw.layouts.旧版.zh.find((b: { id: string }) => b.id === id),
            k ? { tbox: "AI 的二", bbox: [90, 190, 300, 40] } : { tbox: "AI 的一" },
          ),
        ),
      );
    };
  const copyPage = (deck: Service, of = STORES, file = "pages/stores-2.forge") =>
    listOp(deck, { op: "page-copy", file, of });
  const COPIES: [
    string,
    string,
    string,
    [string, string],
    (deck: Service) => Promise<unknown>,
    (deck: Service) => Promise<unknown>,
  ][] = [
    [
      "复制一页",
      TWIN,
      "stores-2",
      ["title", "sub"],
      copyPage,
      deck => listOp(deck, { op: "page-del", file: TWIN }),
    ],
    [
      "照这一页加方案",
      SECOND,
      "stores 的方案 2",
      ["title", "sub"],
      deck => act(deck, "variant-add"),
      deck => act(deck, "variant-del", 2),
    ],
    [
      "复制版式",
      DECK,
      "版式「新版」",
      ["tip_2", "tip2_2"],
      deck => ok(deck.change(DECK, "layout-copy", { layout: "旧版", value: "新版" })),
      deck => ok(deck.change(DECK, "layout-del", { layout: "新版" })),
    ],
  ];
  for (const [how, file, where, [first, second], copy, drop] of COPIES) {
    const at = file === DECK ? { layout: "新版" } : {},
      words =
        file === DECK
          ? ["原来的字", "AI 的一", "另一句", "AI 的二"]
          : [title, "AI店", "按城市列出新店数、开业时间和选址类型", "AI副标题"];
    const said = (id: string, from: number) =>
      `${where} zh 块 ${id} 改字：「${words[from]}」→「${words[from + 1]}」`;
    const answers = (deck: Service, ask: string) =>
      reply(deck, ask).filter(line => line.startsWith(`${where} zh`));
    const alone = (what: string, user: (deck: Service) => Promise<unknown>, lines: string[]) =>
      test(
        `AI 改了两块，用户${how}，${what}`,
        async () => {
          const ends: Record<string, unknown>[] = [];
          for (const there of [false, true])
            await Service.use(async deck => {
              const ask = await taken(deck);
              if (there) aiWork(deck);
              await copy(deck);
              await user(deck);
              if (there) {
                expect(answers(deck, ask)).toEqual(lines);
                await undoAsk(deck, ask);
              }
              ends.push(read(deck));
            }, deckWith);
          expect(ends[1]).toEqual(ends[0]);
        },
        LONG,
      );
    const both = [said(first, 0), said(second, 2), `${where} zh 块 ${second} 挪位置`];

    alone(
      "在抄来的那一份里改了一块的字：那一块是用户的，另一块还算 AI 的",
      deck => change(deck, first, "text", { ...at, value: "用户改的" }, file),
      both.slice(1),
    );
    alone(
      "在抄来的那一份里挪了 AI 挪过的一块：位置是用户的，字还算 AI 的",
      deck => change(deck, second, "bbox", { ...at, value: [300, 310, 420, 25] }, file),
      both.slice(0, 2),
    );
    alone(
      "在抄来的那一份里删了一块：回话不提那一块，另一块还算 AI 的",
      deck => change(deck, first, "delete", at, file),
      both.slice(1),
    );
    alone(
      "改了抄来的字又撤销：又算 AI 的",
      async deck => {
        await change(deck, first, "text", { ...at, value: "用户改的" }, file);
        await ok(deck.post("/api/undo"));
      },
      both,
    );
    alone("又把抄来的那一份整个删了：回话不提它", drop, []);
    alone(
      "留了存档，改了抄来的字，整份退回那一份，再改一遍：字是用户的，另一块还算 AI 的",
      async deck => {
        const then = await keeps(deck);
        await change(deck, first, "text", { ...at, value: "用户头一遍" }, file);
        await restores(deck, then);
        await change(deck, first, "text", { ...at, value: "用户第二遍" }, file);
      },
      both.slice(1),
    );
  }

  for (const [what, mine, lines] of [
    [
      "用户复制一页，又复制复制出来的那一页，再改头一份的字：第二份的字还算 AI 的",
      async (deck, ai) => {
        await ai(retitle("AI店"));
        await copyPage(deck);
        await copyPage(deck, TWIN, "pages/stores-3.forge");
        await change(deck, "title", "text", { value: "用户改的" }, TWIN);
      },
      [retyped, retyped.replace("stores", "stores-3")],
    ],
    [
      "用户复制版式、删掉，AI 又改了一遍，用户再复制成同一个名字、改字：字是用户的",
      async (deck, ai) => {
        const copyLayout = () =>
          ok(deck.change(DECK, "layout-copy", { layout: "旧版", value: "新版" }));
        await ai(deck => deck.outside(DECK, raw => (raw.layouts.旧版.zh[0].tbox = "AI 头一遍")));
        await copyLayout();
        await ok(deck.change(DECK, "layout-del", { layout: "新版" }));
        await ai(deck => deck.outside(DECK, raw => (raw.layouts.旧版.zh[0].tbox = "AI 的字")));
        await copyLayout();
        await change(deck, "tip_2", "text", { value: "用户改的", layout: "新版" }, DECK);
      },
      ["版式「旧版」 zh 块 tip 改字：「原来的字」→「AI 的字」"],
    ],
    [
      "用户复制版式，给新版式改了名，再改里面的字：字是用户的",
      async (deck, ai) => {
        await ai(deck => deck.outside(DECK, raw => (raw.layouts.旧版.zh[0].tbox = "AI 的字")));
        await ok(deck.change(DECK, "layout-copy", { layout: "旧版", value: "新版" }));
        await ok(deck.change(DECK, "rename", { layout: "新版", value: "改过名的" }));
        await change(deck, "tip_2", "text", { value: "用户改的", layout: "改过名的" }, DECK);
      },
      ["版式「旧版」 zh 块 tip 改字：「原来的字」→「AI 的字」"],
    ],
    [
      "AI 换了讲稿，用户复制这一页，改复制出来的讲稿：讲稿是用户的",
      async (deck, ai) => {
        await ai(deck => deck.outside(STORES, raw => (raw.zh.notes = [{ text: "AI 的讲稿" }])));
        await copyPage(deck);
        await ok(deck.change(TWIN, "notes", { id: "", value: [{ text: "用户的讲稿" }] }));
      },
      undefined,
    ],
    [
      "AI 在这一页加了一块，用户复制这一页，删掉复制出来的那一块",
      async (deck, ai) => {
        await ai(adds);
        await copyPage(deck);
        if (deck.block(TWIN, "zh", "note")) await change(deck, "note", "delete", {}, TWIN);
      },
      ["stores zh 块 note 加上：「」→「AI 加的」"],
    ],
    [
      "用户正用着方案 2，AI 改了它，用户复制这一页，在复制出来的那一页上换回方案 1，再改方案 2 的字：字是用户的",
      async (deck, ai) => {
        await two(deck, 2);
        await ai(retitle("AI店"));
        await copyPage(deck);
        await act(deck, "variant-use", 1, "stores-2");
        await change(deck, "title", "text", { value: "用户改的" }, "pages/stores-2~2.forge");
      },
      ["stores 的方案 2 zh 块 title 改字：「第二版」→「AI店」"],
    ],
  ] as [string, Mine, string[] | undefined][])
    alike(what, mine, lines);

  test(
    "AI 在这一页加了一块，用户复制这一页，改复制出来的那一块的字：那一块留给用户",
    () =>
      Service.use(async deck => {
        const ask = await taken(deck);
        adds(deck);
        await copyPage(deck);
        await change(deck, "note", "text", { value: "用户改的" }, TWIN);
        expect(reply(deck, ask)).toEqual(["stores zh 块 note 加上：「」→「AI 加的」"]);
        await undoAsk(deck, ask);
        expect([deck.block(STORES, "zh", "note"), deck.block(TWIN, "zh", "note")!.tbox]).toEqual([
          undefined,
          "用户改的",
        ]);
      }, deckWith),
    LONG,
  );

  for (const [what, user, there] of [
    [
      "改这个方案的字",
      deck => change(deck, "title", "text", { value: "用户改的" }, "pages/stores-2~2.forge"),
      "用户改的",
    ],
    ["换成用这个方案", deck => act(deck, "variant-use", 2, "stores-2"), "AI 的方案"],
    ["把这个方案删了", deck => act(deck, "variant-del", 2, "stores-2"), undefined],
  ] as [string, (deck: Service) => Promise<unknown>, string | undefined][]) {
    test(
      `AI 给这一页加了方案，用户复制这一页，在复制出来的那一页上${what}：那个方案留给用户，照样撤得掉`,
      () =>
        Service.use(async deck => {
          const ask = await taken(deck);
          forge(deck, "variant", "add", "stores", "--by", "AI");
          say(deck, SECOND, "AI 的方案");
          await copyPage(deck);
          await user(deck);
          const copy = () =>
              Object.fromEntries(
                Object.entries(inside(deck)).filter(([file]) => file.includes("stores-2")),
              ),
            mine = copy();
          expect(reply(deck, ask)).toEqual(["stores 加了方案 2"]);
          await undoAsk(deck, ask);
          expect(Object.keys(inside(deck))).not.toContain("stores~2.forge");
          expect(copy()).toEqual(mine);
          expect(
            Object.values(mine).filter(text => text.includes(there ?? "AI 的方案")).length,
          ).toBe(there ? 1 : 0);
        }, deckWith),
      LONG,
    );
  }

  test(
    "AI 给这一页加了方案还换成用它，用户复制这一页，改复制出来那一页的字：撤销以后两页都换回原来的方案，用户改过的方案还在",
    () =>
      Service.use(async deck => {
        const ask = await taken(deck),
          first = JSON.parse(deck.text(STORES));
        forge(deck, "variant", "add", "stores", "--by", "AI");
        forge(deck, "variant", "use", "stores", "2", "--by", "AI");
        say(deck, STORES, "AI 的方案");
        await copyPage(deck);
        await change(deck, "title", "text", { value: "用户改的" }, TWIN);
        expect(reply(deck, ask)).toEqual([
          "stores 加了方案 2",
          "stores 换成用方案 2",
          "stores-2 换成用方案 2",
        ]);
        await undoAsk(deck, ask);
        expect([
          JSON.parse(deck.text(STORES)),
          JSON.parse(deck.text(TWIN)),
          titleOf(deck, "pages/stores-2~2.forge"),
        ]).toEqual([first, first, "用户改的"]);
        expect(Object.keys(inside(deck)).filter(file => file.includes("~"))).toEqual([
          "stores-2~2.forge",
        ]);
      }, deckWith),
    LONG,
  );

  test(
    "AI 加了一块，用户在原处把它删了：照样回得了话，照旧撤不了",
    () =>
      Service.use(async deck => {
        const ask = await taken(deck);
        adds(deck);
        await change(deck, "note", "delete", {});
        expect(reply(deck, ask)).toEqual(["stores zh 块 note 加上：「」→「AI 加的」"]);
        expect(await refused(deck, ask)).toContain("在这之后又改过了，撤销不了");
      }, deckWith),
    LONG,
  );

  test(
    "AI 加了一块，用户把它删了，AI 又加回来：照样回得了话，撤销以后这块没了",
    () =>
      Service.use(async deck => {
        const ask = await taken(deck),
          before = JSON.parse(deck.text(STORES));
        adds(deck);
        await change(deck, "note", "delete", {});
        adds(deck);
        expect(reply(deck, ask)).toEqual(["stores zh 块 note 加上：「」→「AI 加的」"]);
        await undoAsk(deck, ask);
        expect(JSON.parse(deck.text(STORES))).toEqual(before);
      }, deckWith),
    LONG,
  );

  for (const [what, user] of [
    ["把粘出来的那一块删了", deck => change(deck, "t1", "delete", {}, NEXT)],
    ["改了粘出来的字", deck => change(deck, "t1", "text", { value: "用户自己写的" }, NEXT)],
  ] as [string, (deck: Service) => Promise<unknown>][])
    for (const first of [true, false]) {
      test(
        `两个 AI 同时干活，头一个改了标题，用户粘到别的页，${first ? `头一个回完话，用户${what}` : `用户${what}，头一个才回话`}：后一个的回话里只有它自己改的，两个都撤得掉`,
        () =>
          Service.use(async deck => {
            const [one, other] = [await taken(deck), await taken(deck, "sales", "另一个 AI")],
              file = (await pagesIn(deck)).find(f => f.endsWith("-sales.forge"))!,
              before = read(deck),
              old = titleOf(deck, file);
            retitle("AI店")(deck);
            await pastes(deck, await copies(deck, ["title"]), ["t1"]);
            const said: string[][] = [];
            if (first) said.push(reply(deck, one));
            await user(deck);
            if (!first) said.push(reply(deck, one));
            say(deck, file, "另一个 AI 改的");
            expect(reply(deck, other)).toEqual([
              `sales zh 块 title 改字：「${old}」→「另一个 AI 改的」`,
            ]);
            expect(said[0]!.toSorted()).toEqual((first ? [retyped, pasted] : [retyped]).toSorted());
            await undoAsk(deck, other);
            expect(titleOf(deck, file)).toBe(old);
            const mine = read(deck)[NEXT];
            await undoAsk(deck, one);
            expect(read(deck)).toEqual({ ...before, [NEXT]: mine });
          }, deckWith),
        LONG,
      );
    }

  test(
    "用户把 AI 改过的一块剪下来再粘：粘出来的 AI 的字也在回话里；原来那块删掉了，照旧撤不了",
    () =>
      Service.use(async deck => {
        const ask = await taken(deck);
        retitle("AI店")(deck);
        const clip = await copies(deck, ["title"]);
        await change(deck, "title", "delete", {});
        await pastes(deck, clip, ["t1"]);
        expect(reply(deck, ask).toSorted()).toEqual([retyped, pasted].toSorted());
        expect(await refused(deck, ask)).toContain("在这之后又改过了，撤销不了");
      }, deckWith),
    LONG,
  );

  test(
    "用户在交给 AI 之前就复制了：粘出来的不算 AI 的",
    () =>
      Service.use(async deck => {
        retitle("上一次 AI 写的")(deck);
        const clip = await copies(deck, ["title"]);
        retitle("后来手改的")(deck);
        const ask = await taken(deck);
        retitle("AI店")(deck);
        await pastes(deck, clip, ["t1"]);
        expect(reply(deck, ask)).toEqual(["stores zh 块 title 改字：「后来手改的」→「AI店」"]);
        await undoAsk(deck, ask);
        expect(deck.block(NEXT, "zh", "t1")!.tbox).toBe("上一次 AI 写的");
      }, deckWith),
    LONG,
  );

  test(
    "用户复制的是 AI 加的一块：粘出来的留给用户",
    () =>
      Service.use(async deck => {
        const ask = await taken(deck);
        adds(deck);
        await pastes(deck, await copies(deck, ["note"]), ["t1"]);
        expect(reply(deck, ask)).toEqual(["stores zh 块 note 加上：「」→「AI 加的」"]);
        await undoAsk(deck, ask);
        expect([deck.block(STORES, "zh", "note"), deck.block(NEXT, "zh", "t1")!.tbox]).toEqual([
          undefined,
          "AI 加的",
        ]);
      }, deckWith),
    LONG,
  );

  test(
    "旧版记下的粘贴没写从哪来：照旧算用户的",
    () =>
      Service.use(async deck => {
        const ask = await taken(deck);
        retitle("AI店")(deck);
        const {
          value: { of: _, ...value },
        } = await copies(deck, ["title"]);
        await pastes(deck, { value }, ["t1"]);
        expect(reply(deck, ask)).toEqual([retyped]);
        await undoAsk(deck, ask);
        expect(deck.block(NEXT, "zh", "t1")!.tbox).toBe("AI店");
      }, deckWith),
    LONG,
  );
});
