import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, relative } from "node:path";
import { cleanUp, REPO, spawn } from "../harness.ts";
import { type Block, named, ownRepo, Service, SUMMARY } from "./service.ts";

afterAll(cleanUp);

const CLI = join(REPO, "src", "forge", "cli.ts"),
  LINE = "refs/deck-archive/main",
  NONE = "没有这一份存档";

function git(dir: string, args: string[], input = ""): string {
  const done = Bun.spawnSync(
    ["git", "-c", "user.name=t", "-c", "user.email=t@localhost", "-C", dir, ...args],
    { stdin: Buffer.from(input), stdout: "pipe", stderr: "pipe" },
  );
  expect([done.exitCode, done.stderr.toString()]).toEqual([0, ""]);
  return done.stdout.toString().trim();
}
const retitle = (text: string) => (raw: Block) => void (named(raw.zh.blocks, "title").tbox = text);
const kept = async (deck: Service): Promise<Block[]> =>
  (await deck.call("GET", "/api/archives")).body.timeline;
async function changed(deck: Service, file: string, text: string): Promise<string> {
  deck.outside(file, retitle(text));
  await deck.call("GET", "/api/mtime");
  return (await kept(deck))[0]!.id;
}
const view = async (deck: Service, id: string): Promise<[number, string]> => {
  const res = await fetch(`${deck.base}/api/archive/view?id=${id}`);
  return [res.status, await res.text()];
};
const seen = async (deck: Service, id: string) => {
  const [status, said] = await view(deck, id);
  return [status, status === 200 ? "画出来了" : said];
};
async function answers(deck: Service, id: string): Promise<Record<string, unknown>> {
  const said = async (reply: ReturnType<Service["call"]>) => {
    const { status, body } = await reply;
    return [status, body.error];
  };
  return {
    看: await seen(deck, id),
    看一页: await said(deck.call("GET", `/api/archive/page?id=${id}&name=summary`)),
    对比: await said(deck.call("GET", `/api/archive/compare?id=${id}`)),
    退回: await said(deck.post("/api/archive/restore", { id })),
    退回一页: await said(deck.post("/api/archive/restore", { id, page: "summary" })),
  };
}
const all = (said: [number, string]) => ({
  看: said,
  看一页: said,
  对比: said,
  退回: said,
  退回一页: said,
});

function keptWith(dir: string, path: string, body: string): string {
  const [name, ...up] = path.split("/").reverse() as [string, ...string[]],
    blob = git(dir, ["hash-object", "-w", "--stdin"], body);
  const inner = up.reduce(
    (tree, folder) => git(dir, ["mktree"], `040000 tree ${tree}\t${folder}\n`),
    git(dir, ["mktree"], `100644 blob ${blob}\t${name}\n`),
  );
  const tree = git(
    dir,
    ["mktree"],
    `${git(dir, ["ls-tree", LINE])}\n${git(dir, ["ls-tree", inner])}\n`,
  );
  const id = git(dir, ["commit-tree", tree, "-p", LINE, "-m", "build"]);
  git(dir, ["update-ref", LINE, id]);
  return id;
}

describe("存档的编号", () => {
  test("存档编号不在这条线上，看、对比、退回都不行", () =>
    Service.use(async deck => {
      const [{ id: start }] = (await kept(deck)) as [Block],
        late = await changed(deck, SUMMARY, "后来的标题"),
        now = deck.text(SUMMARY);
      expect((await view(deck, start))[0]).toBe(200);
      const tree = git(deck.dir, ["rev-parse", `${start}^{tree}`]),
        stray = git(deck.dir, ["commit-tree", tree, "-m", "x"]);
      for (const id of [tree, stray, "0".repeat(40), start.slice(0, 8), LINE, "HEAD", ""])
        expect(await answers(deck, id)).toEqual(all([409, NONE]));
      expect((await view(deck, late))[0]).toBe(200);
      git(deck.dir, ["update-ref", LINE, start]);
      expect(await answers(deck, late)).toEqual(all([409, NONE]));
      expect(deck.text(SUMMARY)).toBe(now);
      expect((await view(deck, start))[0]).toBe(200);
    }, ownRepo));
});

describe("存档里的路径", () => {
  test("存档里有 .. 的路径，不往外写", () =>
    Service.use(async deck => {
      const name = `${basename(deck.dir)}-写到外面了`,
        out = join(tmpdir(), name),
        path = relative(join(tmpdir(), "x", deck.dir), out),
        now = deck.text(SUMMARY);
      try {
        const id = keptWith(deck.dir, path, "不该在这里");
        const said = `那一份里有不该有的路径（${path}），没打开。换一份再试`,
          no = [409, said],
          looks = await answers(deck, id),
          { code, err } = spawn(
            [process.execPath, CLI, "build", "--final", "--at", id, deck.dir],
            deck.dir,
          );
        expect(existsSync(out)).toBe(false);
        expect(looks).toMatchObject({ 看: no, 看一页: no, 退回: no, 退回一页: no });
        expect([code, err]).toEqual([1, `${said}\n`]);
        expect(deck.text(SUMMARY)).toBe(now);
      } finally {
        rmSync(out, { force: true });
      }
    }, ownRepo));

  test("pages/ 里有别的文件、图的名字里有反斜杠：那一份照样能看、能对比、能退回", () => {
    const NOTE = "pages/草稿.md",
      LOGO = "assets/a\\b.svg";
    return Service.use(
      async deck => {
        const [{ id }] = (await kept(deck)) as [Block],
          was = named(JSON.parse(deck.text(SUMMARY)).zh.blocks, "title").tbox;
        writeFileSync(join(deck.dir, NOTE), "改过");
        await changed(deck, SUMMARY, "后来的标题");
        const [status, html] = await view(deck, id);
        expect([status, html.includes(was)]).toEqual([200, true]);
        expect((await deck.call("GET", `/api/archive/compare?id=${id}`)).body).toMatchObject({
          id,
          ts: expect.stringMatching(/^\d{4}-\d\d-\d\dT/),
          pages: ["summary"],
          other: [NOTE],
        });
        expect((await deck.post("/api/archive/restore", { id })).status).toBe(200);
        expect([
          readFileSync(join(deck.dir, NOTE), "utf8"),
          existsSync(join(deck.dir, LOGO)),
        ]).toEqual(["原来的", true]);
      },
      dir => {
        ownRepo(dir);
        mkdirSync(join(dir, "assets"), { recursive: true });
        writeFileSync(join(dir, NOTE), "原来的");
        writeFileSync(join(dir, LOGO), `<svg xmlns="http://www.w3.org/2000/svg"/>`);
      },
    );
  });
});
