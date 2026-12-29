import { afterAll, expect, test } from "bun:test";
import { lineOf, putBlobs, treeFrom } from "../../src/forge/archive.ts";
import { cleanUp, spawn, tempDir } from "../harness.ts";
import { type Block, named, ownRepo, Service, SUMMARY } from "./service.ts";

afterAll(cleanUp);

const empty = () => {
  const dir = tempDir("forge-line-");
  ownRepo(dir);
  return dir;
};

test("lineOf 给出每份存档在线上的位置，按留下的先后", () =>
  Service.use(async deck => {
    for (const text of ["第二份", "第三份", "第四份", "第五份"]) {
      deck.outside(SUMMARY, raw => void (named(raw.zh.blocks, "title").tbox = text));
      await deck.call("GET", "/api/mtime");
    }
    const { timeline } = (await deck.call("GET", "/api/archives")).body,
      ids = timeline.map(({ id }: Block) => id).reverse();
    expect(ids).toHaveLength(5);
    expect([...lineOf(deck.dir)]).toEqual(ids.map((id: string, k: number) => [id, k]));
  }, ownRepo));

test("一份存档都没有时，lineOf 是空的", () => expect(lineOf(empty()).size).toBe(0));

test.each([[3], [150]])(
  "putBlobs 存进 %i 份内容，treeFrom 照清单拼成一棵树，每个字节都在",
  count => {
    const dir = empty(),
      contents = Array.from({ length: count }, (_, k) =>
        k ? Uint8Array.from([k, 0, 10, 13, 255, 10]) : new Uint8Array(),
      ),
      ids = putBlobs(dir, contents),
      paths = contents.map((_, k) => `assets/图 ${String(k).padStart(3, "0")}\n.bin`);
    const tree = treeFrom(
      dir,
      ids.map((id, k) => [paths[k]!, id]),
    );
    const read = (path: string) =>
      new Uint8Array(
        Bun.spawnSync(["git", "-C", dir, "cat-file", "blob", `${tree}:${path}`]).stdout,
      );
    expect(paths.map(read)).toEqual(contents);
    expect(
      spawn(["git", "ls-tree", "-r", "-z", "--name-only", tree], dir).out.split("\0").slice(0, -1),
    ).toEqual(paths);
    expect(spawn(["git", "fsck", "--strict"], dir).code).toBe(0);
  },
);
