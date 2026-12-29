import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Chrome } from "../../src/deck/chrome.ts";
import { cleanUp, hasChrome, REPO, spawn, tempDir, until } from "../harness.ts";
import { Desk, META, Tab } from "./desk.ts";
import { MADE, ownRepo } from "./service.ts";

const CLI = join(REPO, "src", "forge", "cli.ts"),
  LONG = 120_000;
const PAGES = ["cover", "summary", "stores", "sales", "next"];
type Ai = (page: string, id: string, turn: (block: Record<string, any>) => void) => Promise<void>;
type Scene = (tab: Tab, desk: Desk, ai: Ai) => Promise<void>;

let chrome: Chrome, tab: Tab;
const forge = (desk: Desk, ...args: string[]) => {
  const run = spawn([process.execPath, CLI, ...args, desk.dir], desk.dir, { ...process.env });
  expect({ code: run.code, err: run.err }).toEqual({ code: 0, err: "" });
  return run.out;
};
async function call(
  desk: Desk,
  method: string,
  path: string,
  body?: unknown,
): Promise<Record<string, any>> {
  const res = await fetch(new URL(path, desk.url), {
      method,
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    said = (await res.json()) as Record<string, any>;
  expect({ status: res.status, error: said.error }).toEqual({ status: 200, error: undefined });
  return said;
}
async function taken(desk: Desk): Promise<string> {
  const msgs = [{ by: "", ts: "2026-01-01T09:00:00.000Z", text: "改一下" }],
    { rev } = await call(desk, "GET", "/api/review");
  await call(desk, "PUT", "/api/review", {
    state: {
      v: 2,
      deck: "",
      all: [],
      choices: {},
      pages: { stores: { marks: [{ id: "m1", kind: "page", lang: "zh", quote: "", msgs }] } },
    },
    md: "# 批注\n",
    rev,
  });
  const { ask } = await call(desk, "POST", "/api/ask", { id: "m1", msgs });
  const proc = Bun.spawn([process.execPath, CLI, "wait", "--by", "AI", desk.dir], {
    cwd: desk.dir,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  expect(await new Response(proc.stdout).text()).toContain(ask.id);
  return ask.id;
}
function onDisk(desk: Desk): Record<string, unknown> {
  const names = new Map<string, string>(),
    text = JSON.stringify(Object.fromEntries(PAGES.map(page => [page, desk.raw(page)])));
  return JSON.parse(text, (key, value) => {
    if (key !== "id" || !MADE.test(value)) return value;
    if (!names.has(value)) names.set(value, `新 ${names.size + 1}`);
    return names.get(value)!;
  });
}
const pastes = (desk: Desk): Record<string, any>[] =>
  JSON.parse(readFileSync(join(desk.dir, "review", "changes.json"), "utf8")).applied.filter(
    (c: { op: string }) => c.op === "paste",
  );
async function put(page: string): Promise<void> {
  await tab.go(page);
  const before = await tab.on(page);
  await tab.paste();
  await until("粘进来", async () => (await tab.on(page)).length > before.length);
  await tab.settled();
}
async function lift(page: string, id: string): Promise<void> {
  await tab.go(page);
  await tab.pick(id);
  await tab.copy();
}
async function keep(): Promise<void> {
  await tab.save();
  await tab.saved();
  await tab.settled();
}
const move = (block: Record<string, any>) =>
  void (block.bbox = [block.bbox[0], block.bbox[1] + 30, block.bbox[2], block.bbox[3]]);
const rewrite = (block: Record<string, any>) => void (block.tbox = "AI店");

describe.skipIf(!hasChrome())(
  "AI 干活时用户在网页上复制、粘贴（真浏览器）：撤销以后和没有 AI、在同样两个时刻复制和粘贴同一块一样",
  () => {
    const browser = process.env.CHROME;
    beforeAll(async () => {
      chrome = Chrome.open(tempDir("forge-paste-ai-chrome-"));
      tab = await Tab.open(chrome);
      process.env.CHROME = join(REPO, "tests", "fake-browser.ts");
    });
    afterAll(async () => {
      if (browser === undefined) delete process.env.CHROME;
      else process.env.CHROME = browser;
      await chrome?.close();
      cleanUp();
    });

    const scenes: [string, number, Scene][] = [
      [
        "AI 改了标题，用户复制它，粘到别的页",
        2,
        async (_, __, ai) => {
          await ai("stores", "title", rewrite);
          await lift("stores", "title");
          await put("next");
        },
      ],
      [
        "用户用 ⌘D 就地复制一块",
        2,
        async (tab, _, ai) => {
          await ai("stores", "title", rewrite);
          await tab.go("stores");
          await tab.pick("title");
          const before = await tab.on("stores");
          await tab.key("d", META);
          await until("多一块", async () => (await tab.on("stores")).length > before.length);
        },
      ],
      [
        "复制以后用户又改了这一块并存上，再粘：粘的是复制时的字",
        2,
        async (tab, _, ai) => {
          await ai("stores", "sub", move);
          await lift("stores", "sub");
          await tab.retype("stores", "sub", "用户后来改的");
          await keep();
          await put("next");
        },
      ],
      [
        "用户改了字还没存就复制，AI 挪过这一块",
        2,
        async (tab, _, ai) => {
          await ai("stores", "sub", move);
          await tab.retype("stores", "sub", "用户还没存的");
          await lift("stores", "sub");
          await put("next");
        },
      ],
      [
        "粘出来还没存，又从它复制到第三页",
        3,
        async (_, __, ai) => {
          await ai("stores", "title", rewrite);
          await lift("stores", "title");
          await put("next");
          await lift("next", (await tab.on("next")).at(-1)!);
          await put("summary");
        },
      ],
      [
        "用户粘完存上，又把那一页退回到粘贴以前",
        1,
        async (tab, desk, ai) => {
          await ai("stores", "title", rewrite);
          await call(desk, "POST", "/api/since", {});
          const id = (await call(desk, "GET", "/api/archives")).timeline[0].id;
          await tab.go("next");
          const before = await tab.on("next");
          await lift("stores", "title");
          await put("next");
          await keep();
          await call(desk, "POST", "/api/archive/restore", { id, page: "next" });
          await until("粘进来的没了", async () => (await tab.on("next")).length === before.length);
          await tab.settled();
        },
      ],
    ];
    for (const [what, lines, scene] of scenes) {
      test(
        what,
        async () => {
          const ends: unknown[] = [];
          for (const there of [false, true])
            await Desk.use(async desk => {
              const ask = await taken(desk);
              await tab.visit(desk.url);
              await scene(tab, desk, async (page, id, turn) => {
                if (!there) return;
                desk.outside(page, raw =>
                  turn(raw.zh.blocks.find((b: { id: string }) => b.id === id)),
                );
                const { tbox, bbox } = desk.blocks(page).find(b => b.id === id)!;
                await until(
                  "页面换上 AI 改的",
                  async () =>
                    (await tab.words(page, id)) === tbox &&
                    (await tab.frame(page, id))[1] === bbox[1],
                );
                await tab.settled();
              });
              await keep();
              const said = forge(desk, "reply", ask, "好了")
                .split("\n")
                .filter(line => line.startsWith("  - "));
              expect(said.length).toBe(there ? lines : 0);
              if (there) await call(desk, "POST", "/api/undo", { ask });
              ends.push(onDisk(desk));
            }, ownRepo);
          expect(ends[1]).toEqual(ends[0]);
        },
        LONG,
      );
    }

    test(
      "自己打的字、从别的程序粘的字、从别的稿子粘的块，都不写从哪来",
      () =>
        Desk.use(async desk => {
          await tab.visit(desk.url);
          await lift("stores", "title");
          await put("next");
          const copied = JSON.parse(
            await tab.run(`window.clip.getData('application/x-deck-forge')`),
          );
          await tab.hold(JSON.stringify({ ...copied, deck: "别的稿子" }));
          await put("next");
          await tab.run(
            `window.clip = new DataTransfer(); window.clip.setData('text/plain', '别处的字')`,
          );
          await put("next");
          await keep();
          expect(
            pastes(desk).map(c =>
              c.copied?.value.of.map((from: { file: string; id: string }) => [from.file, from.id]),
            ),
          ).toEqual([[["pages/03-stores.forge", "title"]], undefined, undefined]);
        }),
      LONG,
    );
  },
);
