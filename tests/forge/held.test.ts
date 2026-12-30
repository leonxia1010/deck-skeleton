import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { DeckError } from "../../src/deck/error.ts";
import { filesIn, layOut, treeFrom } from "../../src/forge/archive.ts";
import { allHeld, drop, heldAny, heldIn, hold, ownRepo } from "../../src/forge/held.ts";
import { type Header, type Parcel, readParcel, writeParcel } from "../../src/forge/parcel.ts";
import { cleanUp, REPO, spawn, tempDir } from "../harness.ts";

afterAll(cleanUp);

const COVER = "pages/01-cover.forge",
  DEMO = join(REPO, "skill-forge", "template");
const HEADER: Header = {
  v: 1,
  kind: "deck",
  ts: "2026-12-28T06:20:00.000Z",
  by: "小李",
  title: "2027 开店计划",
  skeleton: "v0.26.0",
  base: null,
  baseBy: "",
  after: [],
};
const STRANGE = (what: string) =>
  `这个文件里有不该有的东西（${what}），没打开。让对方用「打包给同事」重新打一份`;
const HUGE =
  "这个文件里的东西太多，没打开。最多 20000 个文件，拆开最多 1 GB。让对方删掉 assets/ 里用不着的，再打包一次";
const LACKING =
  "这个文件里只有改动，这份稿子里找不到它开始时的样子，收不了。让对方用「打包给同事」发整份";

type Files = Map<string, Uint8Array>;

function filesOf(dir: string): Files {
  return new Map(
    readdirSync(dir, { recursive: true })
      .map(String)
      .filter(path => statSync(join(dir, path)).isFile())
      .sort()
      .map(path => [path, new Uint8Array(readFileSync(join(dir, path)))]),
  );
}
const demo = () => filesOf(DEMO);
const blobId = (bytes: Uint8Array) =>
  createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
const utf8 = (text: string) => new Uint8Array(Buffer.from(text));

function parcelOf(
  files: Files,
  header: Partial<Header> = {},
  carried: (path: string) => boolean = () => true,
): Parcel {
  const tree = Object.fromEntries([...files].map(([path, bytes]) => [path, blobId(bytes)]));
  return readParcel(
    writeParcel(
      { header: { ...HEADER, ...header }, tree, comments: null },
      new Map(
        [...files].filter(([path]) => carried(path)).map(([, bytes]) => [blobId(bytes), bytes]),
      ),
    ),
  );
}
const retitled = (files: Files) =>
  files.set(COVER, utf8(Buffer.from(files.get(COVER)!).toString().replace("}", "}\n")));

function repo(): string {
  const dir = tempDir("forge-held-");
  ownRepo(dir, "打包");
  return dir;
}
const refs = (dir: string) =>
  spawn(["git", "for-each-ref", "--format=%(refname)"], dir).out.split("\n").filter(Boolean);

function refusal(job: () => unknown): string {
  try {
    job();
    return "没拦";
  } catch (e) {
    return e instanceof DeckError ? e.message : `不是人话的报错：${e}`;
  }
}

describe("打包和收到的文件留在稿子自己的 git 里", () => {
  test("留下再读：抬头、批注、每个文件的字节都一样；同一份留两次还是一份", () => {
    const dir = repo(),
      parcel = parcelOf(demo()),
      held = hold(dir, "received", parcel);
    expect(held).toEqual({
      id: parcel.id,
      header: parcel.manifest.header,
      tree: expect.stringMatching(/^[0-9a-f]{40}$/),
      comments: null,
    });
    expect(hold(dir, "received", parcel)).toEqual(held);
    expect(refs(dir)).toEqual([`refs/deck-received/${parcel.id}`]);
    expect(heldIn(dir, "received", parcel.id)).toEqual(held);
    const out = tempDir("forge-laid-");
    layOut(dir, held.tree, out);
    expect(filesOf(out)).toEqual(demo());
  });

  test("只有改动的那一份：接着它开始时的样子，拼出来和同事那边是同一棵树", () => {
    const dir = repo(),
      whole = retitled(demo());
    hold(dir, "given", parcelOf(demo()));
    const back = hold(
      dir,
      "received",
      parcelOf(whole, { kind: "changes" }, path => path === COVER),
    );
    expect(back.tree).toBe(hold(repo(), "given", parcelOf(whole)).tree);
  });

  test("这里没有它开始时的样子：不收，什么都不留", () => {
    const dir = repo(),
      changes = (files: Files) =>
        parcelOf(files, { kind: "changes" }, path => path === COVER || path === "assets/x");
    expect(refusal(() => hold(dir, "received", changes(retitled(demo()))))).toBe(LACKING);
    expect(refs(dir)).toEqual([]);
    expect(spawn(["git", "count-objects"], dir).out).toStartWith("0 objects");
  });

  test("清单里的编号在这里是一棵树，不是一个文件：不收", () => {
    const dir = repo(),
      { id, manifest, bytes } = parcelOf(demo(), { kind: "changes" }),
      tree = treeFrom(dir, []);
    const inside = treeFrom(dir, [
      ["a", hold(dir, "given", parcelOf(demo())).header && blobId(demo().get(COVER)!)],
    ]);
    for (const odd of [tree, inside])
      expect(
        refusal(() =>
          hold(dir, "received", {
            id,
            manifest: { ...manifest, tree: { ...manifest.tree, "assets/x": odd } },
            bytes,
          }),
        ),
      ).toBe(LACKING);
    expect(allHeld(dir, "received")).toEqual([]);
  });

  test.each(["assets/git~1/x.svg", "assets/.g\u200cit/x.svg", "assets/.git /x.svg"])(
    "清单里有 git 不收的文件名 %j：不收，不会少一个文件还说收好了",
    path => {
      const dir = repo(),
        { id, manifest, bytes } = parcelOf(demo()),
        tree = { ...manifest.tree, [path]: blobId(demo().get(COVER)!) };
      expect(
        refusal(() => hold(dir, "received", { id, manifest: { ...manifest, tree }, bytes })),
      ).toBe(STRANGE(path));
      expect(refs(dir)).toEqual([]);
    },
  );

  test("只发改动、没带 deck.forge：拼成整份以后再查一遍块的 id", () => {
    const dir = repo(),
      raw = JSON.parse(Buffer.from(demo().get(COVER)!).toString());
    delete raw.zh.blocks[0].id;
    hold(dir, "given", parcelOf(demo()));
    const parcel = parcelOf(
      demo().set(COVER, utf8(JSON.stringify(raw))),
      { kind: "changes" },
      path => path === COVER,
    );
    expect(refusal(() => hold(dir, "received", parcel))).toBe(STRANGE(`${COVER} 里没有 id 的块`));
    expect(allHeld(dir, "received")).toEqual([]);
  });

  test("只发改动，列的文件这里都有，可摊开超过 1 GB：不收，什么都不留", () => {
    const dir = repo(),
      big = new Uint8Array(3_000_000),
      whole = demo().set("assets/big.bin", big);
    hold(dir, "given", parcelOf(whole));
    const had = readdirSync(dir, { recursive: true }),
      { id, manifest, bytes } = parcelOf(retitled(whole), { kind: "changes" }, p => p === COVER),
      copies = (count: number) =>
        Object.fromEntries(
          Array.from({ length: count }, (_, k) => [`assets/c${k}.bin`, blobId(big)]),
        ),
      listing = (count: number): Parcel => ({
        id,
        manifest: { ...manifest, tree: { ...manifest.tree, ...copies(count) } },
        bytes,
      });
    expect(refusal(() => hold(dir, "received", listing(358)))).toBe(HUGE);
    expect(readdirSync(dir, { recursive: true })).toEqual(had);
    expect(allHeld(dir, "received")).toEqual([]);
    expect(filesIn(dir, hold(dir, "received", listing(300)).tree).size).toBe(whole.size + 300);
  });

  test("只有批注的那一份也留得住", () => {
    const dir = repo(),
      comments = { v: 2, pages: {}, all: [] },
      manifest = { header: { ...HEADER, kind: "comments" as const }, tree: {}, comments };
    const parcel = readParcel(writeParcel(manifest, new Map())),
      held = hold(dir, "received", parcel);
    expect(held).toMatchObject({ id: parcel.id, header: manifest.header, comments });
    const out = tempDir("forge-laid-");
    layOut(dir, held.tree, out);
    expect(readdirSync(out)).toEqual([]);
  });

  test("两摞分开列，找开始的那一份时先看打包的再看收到的；只拿得掉收到的", () => {
    const dir = repo(),
      [mine, his, both] = ["小李", "小王", "小陈"].map(by => parcelOf(demo(), { by })) as [
        Parcel,
        Parcel,
        Parcel,
      ];
    for (const parcel of [mine, both]) hold(dir, "given", parcel);
    for (const parcel of [his, both]) hold(dir, "received", parcel);
    const names = (pile: "given" | "received") =>
      allHeld(dir, pile)
        .map(held => held.header.by)
        .sort();
    expect([names("given"), names("received")]).toEqual([
      ["小李", "小陈"].sort(),
      ["小王", "小陈"].sort(),
    ]);
    expect([mine, his].map(({ id }) => heldAny(dir, id)?.header.by)).toEqual(["小李", "小王"]);
    expect(heldIn(dir, "given", his.id)).toBeNull();
    for (const id of [mine.id, his.id, his.id, "../deck-given/" + mine.id, "", "--stdin"])
      drop(dir, id);
    expect([names("given"), names("received")]).toEqual([["小李", "小陈"].sort(), ["小陈"]]);
    expect(heldAny(dir, his.id)).toBeNull();
    expect(heldAny(dir, "../deck-given/" + mine.id)).toBeNull();
  });

  test("git gc 以后还在", () => {
    const dir = repo(),
      { id } = hold(dir, "given", parcelOf(demo()));
    expect(spawn(["git", "gc", "-q", "--prune=now"], dir).code).toBe(0);
    const out = tempDir("forge-laid-");
    layOut(dir, heldIn(dir, "given", id)!.tree, out);
    expect(filesOf(out)).toEqual(demo());
  });

  test("没有仓库，或者只有外面那个仓库里有：都当没有", () => {
    const dir = repo(),
      { id } = hold(dir, "received", parcelOf(demo())),
      inside = join(dir, "稿子");
    mkdirSync(inside);
    for (const root of [tempDir("forge-held-"), inside]) {
      expect(allHeld(root, "received")).toEqual([]);
      expect(heldAny(root, id)).toBeNull();
      drop(root, id);
    }
    expect(refs(dir)).toHaveLength(1);
  });
});

test("收稿时没有自己的仓库、没有 git，说的是收稿", () => {
  const up = tempDir("forge-held-"),
    dir = join(up, "稿子");
  ownRepo(up, "收稿");
  ownRepo(up, "收稿");
  mkdirSync(dir);
  expect(refusal(() => ownRepo(dir, "收稿"))).toBe(
    "稿子文件夹放在另一个 git 仓库里面，收不了稿。把稿子文件夹挪到那个仓库外面再收",
  );
  const PATH = process.env.PATH;
  process.env.PATH = up;
  try {
    expect(refusal(() => ownRepo(dir, "收稿"))).toBe(
      "收稿要用 git，这台电脑上没找到。先装 git（macOS 上跑 xcode-select --install），再收",
    );
  } finally {
    process.env.PATH = PATH;
  }
});
