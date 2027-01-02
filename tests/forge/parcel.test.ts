import { afterAll, describe, expect, test } from "bun:test";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { createHash } from "node:crypto";
import { cpSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DeckError } from "../../src/deck/error.ts";
import { type Header, type Manifest, readParcel, writeParcel } from "../../src/forge/parcel.ts";
import { unfit } from "../../src/forge/travel.ts";
import { cleanUp, REPO, tempDir } from "../harness.ts";

afterAll(cleanUp);

const BROKEN = "这个文件坏了或没下完，让对方再发一次";
const STRANGE = (what: string) =>
  `这个文件里有不该有的东西（${what}），没打开。让对方用「打包给同事」重新打一份`;
const HUGE =
  "这个文件里的东西太多，没打开。最多 20000 个文件，拆开最多 1 GB。让对方删掉 assets/ 里用不着的，再打包一次";
const LONG_LISTING =
  "这个文件的清单太大，没打开。清单里是文件名和批注，最多 92 MB、800 万项。让对方删掉用不着的文件和批注，再打包一次";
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
const ID = "9f2c".repeat(10),
  COVER = "pages/01-cover.forge",
  STORES = "pages/03-stores.forge";
const DEMO = join(REPO, "skill-forge", "template"),
  PAGE = JSON.stringify({ zh: { title: "附录", blocks: [] }, en: { title: "Extra", blocks: [] } });
const UNSEEN = [
    ["\u061c", "\\u061c"],
    ["\u200e", "\\u200e"],
    ["\u200f", "\\u200f"],
    ["\u202a", "\\u202a"],
    ["\u202e", "\\u202e"],
    ["\u2066", "\\u2066"],
    ["\u2069", "\\u2069"],
    ["\u2028", "\\u2028"],
    ["\u2029", "\\u2029"],
  ] as const,
  LOOKALIKES = [
    ["s", "ſ"],
    ["k", "K"],
    ["å", "Å"],
    ["ß", "ẞ"],
    ["ß", "SS"],
    ["σ", "ς"],
    ["µ", "μ"],
    ["ŉ", "ʼN"],
    ["ᾀ", "ἈΙ"],
    ["ẛ", "ṡ"],
    ["в", "ᲀ"],
    ["é", "É"],
  ] as const;

type Files = Map<string, Uint8Array>;
type Raw = Record<string, any>;

const sha1 = (...parts: (string | Uint8Array)[]) =>
  parts.reduce((hash, part) => hash.update(part), createHash("sha1")).digest("hex");
const blobId = (bytes: Uint8Array) => sha1(`blob ${bytes.length}\0`, bytes);

function filesOf(dir: string): Files {
  const paths = readdirSync(dir, { recursive: true })
    .map(String)
    .filter(path => statSync(join(dir, path)).isFile())
    .sort();
  return new Map(paths.map(path => [path, new Uint8Array(readFileSync(join(dir, path)))]));
}

const demo = () => filesOf(DEMO);
const contents = (files: Files) =>
  new Map([...files.values()].map(bytes => [blobId(bytes), bytes]));
const manifestOf = (files: Files, header: Partial<Header> = {}): Manifest => ({
  header: { ...HEADER, ...header },
  tree: Object.fromEntries([...files].map(([path, bytes]) => [path, blobId(bytes)])),
  comments: null,
});
const parcelOf = (files: Files, header?: Partial<Header>) =>
  writeParcel(manifestOf(files, header), contents(files));

function changed(file: string, change: (raw: Raw) => void, files = demo()): Files {
  const raw = JSON.parse(strFromU8(files.get(file)!));
  change(raw);
  return files.set(file, strToU8(JSON.stringify(raw)));
}

function forged(
  manifest: unknown,
  bytes: ReadonlyMap<string, Uint8Array>,
  more: Record<string, Uint8Array> = {},
): Uint8Array {
  return zipSync({
    "parcel.json": strToU8(JSON.stringify(manifest)),
    ...Object.fromEntries([...bytes].map(([id, content]) => [`files/${id}`, content])),
    ...more,
  });
}

function carrying(more: Record<string, string>, files = demo()): Uint8Array {
  const all = new Map([
    ...files,
    ...Object.entries(more).map(([path, text]) => [path, strToU8(text)] as const),
  ]);
  return forged(manifestOf(all), contents(all));
}

const forgedFrom = (files: Files) => forged(manifestOf(files), contents(files));

function refusal(job: () => unknown): string {
  const dir = tempDir("forge-parcel-"),
    inside = join(dir, "a", "b"),
    was = process.cwd();
  cpSync(DEMO, inside, { recursive: true });
  const before = readdirSync(dir, { recursive: true }).length;
  process.chdir(inside);
  try {
    job();
    return "没拦";
  } catch (e) {
    if (!(e instanceof DeckError)) return `不是人话的报错：${e}`;
    return e.message;
  } finally {
    process.chdir(was);
    expect(readdirSync(dir, { recursive: true }).length).toBe(before);
  }
}

const refused = (file: Uint8Array) => refusal(() => readParcel(file));

function entryAt(zip: Buffer, name: string): number {
  const at = zip.lastIndexOf(name) - 46;
  expect(zip.readUInt32LE(at)).toBe(0x02014b50);
  return at;
}

function sizedAs(zip: Uint8Array, name: string, size: number): Uint8Array {
  const out = Buffer.from(zip),
    at = entryAt(out, name);
  out.writeUInt32LE(size, at + 24);
  out.writeUInt32LE(size, out.readUInt32LE(at + 42) + 22);
  return out;
}

describe("打包再读", () => {
  test("整份稿子：读出来的清单和每个文件的内容都和打进去的一样", () => {
    const files = demo(),
      manifest: Manifest = {
        ...manifestOf(files),
        comments: { v: 2, threads: [{ id: "c1", text: "改短" }] },
      },
      file = writeParcel(manifest, contents(files));
    const parcel = readParcel(file);
    expect(parcel.manifest).toEqual(manifest);
    expect(
      Object.entries(parcel.manifest.tree).map(([path, id]) => [
        path,
        strFromU8(parcel.bytes.get(id)!, true),
      ]),
    ).toEqual([...files].map(([path, bytes]) => [path, strFromU8(bytes, true)]));
    expect(files.size).toBeGreaterThan(10);
  });

  test("文件里只有清单和按内容编号的条目，编号是清单的 sha1，读几次都一样", () => {
    const files = demo(),
      file = parcelOf(files),
      entries = unzipSync(file);
    expect(Object.keys(entries).sort()).toEqual(
      [
        "parcel.json",
        ...new Set([...files.values()].map(bytes => `files/${blobId(bytes)}`)),
      ].sort(),
    );
    expect([readParcel(file).id, readParcel(file).id]).toEqual([
      sha1(entries["parcel.json"]!),
      sha1(entries["parcel.json"]!),
    ]);
  });

  test("只发改动：清单列整份稿子，内容只带改过的那几个", () => {
    const files = demo(),
      cover = files.get(COVER)!,
      manifest = manifestOf(files, {
        kind: "changes",
        base: ID,
        baseBy: "小李",
        after: ["ab".repeat(20)],
      });
    const parcel = readParcel(writeParcel(manifest, new Map([[blobId(cover), cover]])));
    expect(parcel.manifest).toEqual(manifest);
    expect([...parcel.bytes]).toEqual([[blobId(cover), cover]]);
  });

  test("只有批注：文件就是一段 JSON，浏览器不用 zip 也写得出来", () => {
    const manifest: Manifest = {
        header: { ...HEADER, kind: "comments", base: ID, by: "" },
        tree: {},
        comments: { v: 2, threads: [] },
      },
      file = writeParcel(manifest, new Map());
    expect(JSON.parse(strFromU8(file))).toEqual(manifest);
    expect(readParcel(strToU8(JSON.stringify(manifest, null, 2)))).toEqual({
      id: sha1(JSON.stringify(manifest, null, 2)),
      manifest,
      bytes: new Map(),
    });
  });

  test("0.22.0 建的老稿子，内容一样的两个文件，带方案的页，都打得进去读得出来", () => {
    const old = filesOf(join(REPO, "tests", "fixtures", "forge", "old-deck"));
    const files = new Map([...old].filter(([path]) => /^(deck\.|pages\/|assets\/)/.test(path)));
    const page = [...files.keys()].find(path => path.startsWith("pages/"))!,
      name = page.replace(/^pages\/\d+-|\.forge$/g, "");
    files
      .set("assets/一样的.txt", strToU8("x"))
      .set("assets/也一样.txt", strToU8("x"))
      .set(`pages/${name}~2.forge`, files.get(page)!)
      .set(`pages/${name}~.json`, strToU8('{"use":2}\n'));
    expect(readParcel(parcelOf(files)).manifest).toEqual(manifestOf(files));
  });
});

describe("路径不对的文件，不打开也不往外写", () => {
  const paths = [
    "../x",
    "assets/../../x",
    "assets/../deck.json",
    "/etc/x",
    "~/x",
    ".git/hooks/x",
    "assets/.git/hooks/x",
    "assets/.GIT/hooks/x",
    "assets/a\\..\\x",
    "assets//x",
    "assets/./x",
    "assets/",
    "assets/e\u0301.png",
    "assets/.gitignore",
    "assets/web/.GitAttributes",
    "assets/.old/x.svg",
    "pages/.x.forge",
    "pages/a/b.forge",
    "pages/x.html",
    "pages/~.json",
    "index.html",
    "Deck.forge",
    "skeleton/cli.js",
    "review/changes.json",
    "a.png",
    "__proto__",
  ];
  for (const path of paths)
    test(path, () => {
      const files = demo(),
        bytes = strToU8("x"),
        tree = JSON.stringify({ ...manifestOf(files).tree }).replace(
          /}$/,
          `,${JSON.stringify(path)}:"${blobId(bytes)}"}`,
        );
      const manifest = JSON.stringify({ header: HEADER, tree: {}, comments: null }).replace(
        '"tree":{}',
        () => `"tree":${tree}`,
      );
      expect(
        refused(
          zipSync({
            ...unzipSync(forged({}, new Map([...contents(files), [blobId(bytes), bytes]]))),
            "parcel.json": strToU8(manifest),
          }),
        ),
      ).toBe(STRANGE(path));
    });

  test("一个名字长过 240 个字节，文件系统存不下：拦下；刚好 240 的照收", () => {
    const fits = `pages/01-${"长".repeat(77)}.forge`,
      long = [`pages/${"a".repeat(235)}.forge`, `assets/${"长".repeat(81)}/a.png`];
    expect(readParcel(carrying({ [fits]: "{}" })).manifest.tree[fits]).toBeDefined();
    for (const path of long)
      expect(refused(carrying({ [path]: "{}" }))).toBe(STRANGE(`${path.slice(0, 80)}…`));
  });

  test("路径里有控制字符：照样拦，报出来的字不带控制字符", () => {
    expect(refused(carrying({ "assets/\x1b[2J.png": "x" }))).toBe(STRANGE("assets/\\x1b[2J.png"));
  });

  test("路径里有改变文字方向的字符、换行用的字符：拦，报出来写成编码；拼表情用的零宽连字照收", () => {
    for (const [hidden, code] of UNSEEN)
      expect(refused(carrying({ [`assets/web/photo${hidden}gnp.js`]: "x" }))).toBe(
        STRANGE(`assets/web/photo${code}gnp.js`),
      );
    const family = "assets/👨\u200d👩\u200d👧.png";
    expect(readParcel(carrying({ [family]: "x" })).manifest.tree[family]).toBeDefined();
  });

  test("两个文件只差大小写", () => {
    expect(refused(carrying({ "assets/Logo.svg": "<svg/>" }))).toBe(STRANGE("assets/Logo.svg"));
    expect(refused(carrying({ "assets/É.png": "a", "assets/é.png": "b" }))).toBe(
      STRANGE("assets/é.png"),
    );
  });

  test("大小写要换个字母才对得上的，也是同一个名字：长 s、开尔文号、德文的 ß、希腊词尾的 ς", () => {
    for (const [one, other] of LOOKALIKES)
      expect(
        refused(carrying({ [`assets/q${one}.svg`]: "a", [`assets/q${other}.svg`]: "b" })),
        `${one} ${other}`,
      ).toStartWith("这个文件里有不该有的东西（assets/q");
  });

  test("这块磁盘当成一个文件的两个名字，都不会一起收下", () => {
    const dir = tempDir("forge-disk-");
    for (const [one, other] of [["a", "b"] as const, ...LOOKALIKES]) {
      writeFileSync(join(dir, `q${one}.svg`), "a");
      const merged = existsSync(join(dir, `q${other}.svg`)),
        files = { [`assets/q${one}.svg`]: "a", [`assets/q${other}.svg`]: "b" };
      if (merged) expect(refused(carrying(files)), `${one} ${other}`).not.toBe("没拦");
      if (one === "a") expect([merged, refused(carrying(files))]).toEqual([false, "没拦"]);
    }
  });

  test("两页的名字只差大小写，或者一模一样，或者有一页没有名字：说清是哪一页", () => {
    const pages = (...names: string[]) =>
      refused(carrying(Object.fromEntries(names.map(name => [`pages/${name}.forge`, PAGE]))));
    expect(pages("09-appendix", "10-Appendix")).toBe(
      "这个文件里第 9 页 appendix 和第 10 页 Appendix 的名字只差大小写，没打开。让对方改掉一个名字，再打包一次",
    );
    expect(pages("00-Next")).toBe(
      "这个文件里第 1 页 Next 和第 6 页 next 的名字只差大小写，没打开。让对方改掉一个名字，再打包一次",
    );
    expect(pages("09-dup", "10-dup")).toBe(
      "这个文件里第 9 页和第 10 页都叫 dup，没打开。让对方改掉一个名字，再打包一次",
    );
    for (const name of ["09-", "09- ", "09-\u200b"])
      expect(pages(name), JSON.stringify(name)).toBe(
        "这个文件里第 9 页没有名字，没打开。让对方写上名字，再打包一次",
      );
    expect(pages("09-appendix", "appendix~2"), "一页和它自己的方案不算同名").toBe("没拦");
  });

  test("一个名字又当文件又当文件夹", () => {
    expect(refused(carrying({ "assets/a": "x", "assets/A/b": "y" }))).toBe(STRANGE("assets/A/b"));
  });

  test("压缩包里多出清单没列的东西", () => {
    const files = demo(),
      extra = strToU8("x");
    expect(refused(forged(manifestOf(files), contents(files), { "../x": extra }))).toBe(
      STRANGE("../x"),
    );
    expect(
      refused(forged(manifestOf(files), contents(files), { [`files/${blobId(extra)}`]: extra })),
    ).toBe(STRANGE(`files/${blobId(extra)}`));
  });
});

describe("坏了或没下完的文件", () => {
  test("只下到一半：剪在哪里都拦得住", () => {
    const file = parcelOf(demo());
    for (const kept of [0, 1, 2, 30, file.length >> 1, file.length - 23, file.length - 1])
      expect([kept, refused(file.slice(0, kept))]).toEqual([kept, BROKEN]);
    const words = strToU8(
      JSON.stringify({ header: { ...HEADER, kind: "comments" }, tree: {}, comments: null }),
    );
    expect(refused(words.slice(0, -1))).toBe(BROKEN);
  });

  test("内容和编号对不上", () => {
    const files = demo(),
      bytes = contents(files);
    expect(
      refused(
        forged(
          manifestOf(files),
          new Map([...bytes].map(([id, content], k) => [id, k ? content : strToU8("换过的")])),
        ),
      ),
    ).toBe(BROKEN);
  });

  test("清单在压缩包里坏了一位：要么拦下，要么读出来和原来一样", () => {
    const files = demo(),
      manifest: Manifest = {
        ...manifestOf(files),
        comments: { v: 2, threads: [{ id: "c1", text: "改短" }] },
      },
      file = Buffer.from(writeParcel(manifest, contents(files)));
    const at = entryAt(file, "parcel.json"),
      from = file.readUInt32LE(at + 42),
      start = from + 30 + file.readUInt16LE(from + 26) + file.readUInt16LE(from + 28),
      bits = file.readUInt32LE(at + 20) * 8;
    const read = (bit: number) => {
      const hurt = Buffer.from(file);
      hurt[start + (bit >> 3)]! ^= 1 << (bit & 7);
      try {
        return readParcel(hurt).manifest;
      } catch (e) {
        return e instanceof DeckError ? "拦下了" : `不是人话的报错：${e}`;
      }
    };
    const wrong = Array.from({ length: bits }, (_, bit) => ({ bit, got: read(bit) })).filter(
      ({ got }) => got !== "拦下了" && !Bun.deepEquals(got, manifest),
    );
    expect({ bits, wrong: wrong.length, first: wrong[0] }).toEqual({
      bits,
      wrong: 0,
      first: undefined,
    });
    expect(bits).toBeGreaterThan(5000);
  });

  test("整份稿子少带了一个文件", () => {
    const files = demo(),
      bytes = contents(files);
    bytes.delete(blobId(files.get(COVER)!));
    expect(refused(forged(manifestOf(files), bytes))).toBe(BROKEN);
  });

  test("少了 deck.forge 或 deck.json", () => {
    for (const file of ["deck.forge", "deck.json"]) {
      const files = demo();
      files.delete(file);
      expect([file, refused(forgedFrom(files))]).toEqual([file, BROKEN]);
    }
  });

  test("压缩包写的大小和拆出来的不一样，多写少写都拦", () => {
    const files = demo(),
      name = `files/${blobId(files.get(COVER)!)}`,
      file = parcelOf(files),
      size = files.get(COVER)!.length;
    expect(readParcel(sizedAs(file, name, size)).id).toBe(readParcel(file).id);
    for (const said of [0, 1, size - 1, size + 1, size * 2])
      expect([said, refused(sizedAs(file, name, said))]).toEqual([said, BROKEN]);
  });

  test("写着 10 个字节，拆开是 256 MB：不等它拆完就停", () => {
    const files = demo().set("assets/big.bin", new Uint8Array(1 << 28)),
      file = sizedAs(forgedFrom(files), `files/${blobId(files.get("assets/big.bin")!)}`, 10);
    let took = Infinity;
    expect(
      refusal(() => {
        const from = performance.now();
        try {
          readParcel(file);
        } finally {
          took = performance.now() - from;
        }
      }),
    ).toBe(BROKEN);
    expect(took).toBeLessThan(3000);
  });

  test("清单缺东西、写错类型、编号像路径", () => {
    const files = demo(),
      good = manifestOf(files),
      { comments: _, ...noComments } = good;
    const bad: unknown[] = [
      null,
      [],
      {},
      noComments,
      { ...good, tree: [] },
      { ...good, tree: { ...good.tree, [COVER]: "../../x" } },
      { ...good, tree: { ...good.tree, [COVER]: null } },
      ...[
        { v: 0 },
        { v: "1" },
        { kind: "其他" },
        { ts: "昨天" },
        { ts: "2026-99-99T00:00:00Z" },
        { by: null },
        { title: 3 },
        { skeleton: "最新" },
        { base: "../../heads/main" },
        { base: undefined },
        { baseBy: 1 },
        { after: ["../x"] },
        { after: ID },
      ].map(more => ({ ...good, header: { ...HEADER, ...more } })),
    ];
    for (const manifest of bad)
      expect([
        JSON.stringify(manifest)?.slice(0, 200),
        refused(forged(manifest, contents(files))),
      ]).toEqual([JSON.stringify(manifest)?.slice(0, 200), BROKEN]);
  });

  test("种类和装法对不上：说是批注却带文件，说是整份却只有一段 JSON", () => {
    const files = demo();
    expect(refused(forged(manifestOf(files, { kind: "comments" }), contents(files)))).toBe(BROKEN);
    expect(refused(strToU8(JSON.stringify(manifestOf(files))))).toBe(BROKEN);
    expect(refused(strToU8(JSON.stringify(manifestOf(files, { kind: "comments" }))))).toBe(BROKEN);
  });

  test("一层套一层套了一百万层的 JSON", () => {
    const nest = "[".repeat(1e6) + "]".repeat(1e6),
      words = JSON.stringify({ header: { ...HEADER, kind: "comments" }, tree: {}, comments: 0 });
    expect(refused(strToU8(words.replace('"comments":0', `"comments":${nest}`)))).toBe(BROKEN);
    expect(refused(forgedFrom(demo().set(COVER, strToU8(`{"zh":${nest}}`))))).toBe(
      STRANGE(`${COVER} 不是一段好的 JSON`),
    );
  });

  test("别的文件：空的、一张图、一句话", () => {
    for (const file of [
      new Uint8Array(),
      readFileSync(join(DEMO, "assets/logo.svg")),
      strToU8("PK 你好"),
    ])
      expect(refused(file)).toBe(BROKEN);
  });
});

describe("太大的文件", () => {
  test("一个条目写着 2 GB：拆之前就拦", () => {
    const files = demo();
    expect(refused(sizedAs(parcelOf(files), `files/${blobId(files.get(COVER)!)}`, 2 ** 31))).toBe(
      HUGE,
    );
  });

  test("两万个以上的条目", () => {
    const names = Object.fromEntries(
      Array.from({ length: 20_001 }, (_, k) => [
        `files/${k.toString(16).padStart(40, "0")}`,
        [new Uint8Array(), { level: 0 }] as const,
      ]),
    );
    expect(refused(zipSync(names as never))).toBe(HUGE);
  });

  test("正好两万个文件：打得进去，也读得出来", () => {
    const files = demo();
    for (let k = files.size; k < 20_000; k++) files.set(`assets/${k}.txt`, strToU8(String(k)));
    expect(Object.keys(readParcel(parcelOf(files)).manifest.tree).length).toBe(20_000);
    expect(refusal(() => parcelOf(files.set("assets/more.txt", strToU8("x"))))).toStartWith(
      "这份稿子太大，没打包。",
    );
  });

  test("批注正好 32 MB：打得进去，也读得出来；多一个字节，不打包，别人打好的也不打开", () => {
    const files = demo(),
      saying = (bytes: number) => ({ ...manifestOf(files), comments: "a".repeat(bytes - 2) });
    const fits = readParcel(writeParcel(saying(2 ** 25), contents(files)));
    expect(String(fits.manifest.comments).length).toBe(2 ** 25 - 2);
    expect(refusal(() => writeParcel(saying(2 ** 25 + 1), contents(files)))).toBe(
      "这份稿子的批注太多，没打包。批注最多 32 MB，删掉用不着的，再打包",
    );
    expect(refused(forged(saying(2 ** 25 + 1), contents(files)))).toBe(
      "这个文件带的批注太多，没打开。批注最多 32 MB，让对方删掉用不着的，再发一次",
    );
  });

  test("清单写着 97 MB：拆之前就拦，说的是清单", () => {
    expect(refused(sizedAs(parcelOf(demo()), "parcel.json", 97_000_000))).toBe(LONG_LISTING);
  });

  test("清单拆开十几 MB，里面塞了八百多万个空数组：不打开", () => {
    const { header, tree } = manifestOf(demo()),
      padded = `{"header":${JSON.stringify(header)},"tree":${JSON.stringify(tree)},"comments":null,"pad":[${"[],".repeat(4_100_000)}0]}`;
    expect(refused(forged(null, contents(demo()), { "parcel.json": strToU8(padded) }))).toBe(
      LONG_LISTING,
    );
  });

  const words = (bytes: number) => {
    const page = JSON.parse(strFromU8(demo().get(STORES)!)),
      bare = strToU8(JSON.stringify({ ...page, note: "" })).length;
    return JSON.stringify({ ...page, note: "a".repeat(bytes - bare) });
  };
  test("一页正好 8 MB：打得进去，也读得出来；多一个字节，不打包也不打开，说是哪一页", () => {
    const with8 = (bytes: number) => demo().set(STORES, strToU8(words(bytes)));
    expect(readParcel(parcelOf(with8(2 ** 23))).manifest.tree[STORES]).toBeDefined();
    expect(refusal(() => parcelOf(with8(2 ** 23 + 1)))).toBe(
      `这份稿子里的 ${STORES} 太大，没打包。这样的文件一个最多 8 MB。删掉里面用不着的，或者拆成几页，再打包`,
    );
    expect(refused(forgedFrom(with8(2 ** 23 + 1)))).toBe(
      `这个文件里的 ${STORES} 太大，没打开。这样的文件一个最多 8 MB。让对方删掉里面用不着的，或者拆成几页，再打包一次`,
    );
  });

  test.each<[string, () => Record<string, string>, string]>([
    [
      "三千多页",
      () =>
        Object.fromEntries(
          Array.from({ length: 3000 }, (_, k) => [`pages/${100 + k}-p${k}.forge`, "{}"]),
        ),
      "的页太多，没打开。最多 3000 页，加起来最多 64 MB。让对方把稿子拆成几份，或者删掉用不着的页，再打包一次",
    ],
    [
      "所有页加起来超过 64 MB",
      () =>
        Object.fromEntries(
          Array.from({ length: 9 }, (_, k) => [
            `pages/${10 + k}-p${k}.forge`,
            words(7_500_000 + k),
          ]),
        ),
      "的页太多，没打开。最多 3000 页，加起来最多 64 MB。让对方把稿子拆成几份，或者删掉用不着的页，再打包一次",
    ],
    [
      "页里塞了四百多万个空数组",
      () => ({
        "pages/10-p.forge": `{"pad":[${"[],".repeat(2_100_000)}0]}`,
      }),
      "的页太大，没打开。所有页加起来最多 400 万项内容，一个数、一段字都算一项。让对方把稿子拆成几份，或者删掉用不着的页，再打包一次",
    ],
    [
      "网页和样式加起来超过 128 MB",
      () => ({
        "assets/a.html": `<html>${" ".repeat(70_000_000)}`,
        "assets/a.css": " ".repeat(70_000_000),
      }),
      "的网页太大，没打开。assets/ 里的 HTML、CSS、JS 和 SVG 加起来最多 128 MB。让对方把写在里面的图和视频拿出来，单独放进 assets/，再打包一次",
    ],
  ])("%s：不打开", (_, more, sentence) => {
    expect(refused(carrying(more()))).toBe(`这个文件里${sentence}`);
  });

  test("老实的大稿子：两百页、几百张图、上万条批注，打得进去，读出来一样", () => {
    const files = demo();
    for (let k = 0; k < 200; k++) files.set(`pages/${100 + k}-p${k}.forge`, files.get(STORES)!);
    for (let k = 0; k < 300; k++)
      files.set(`assets/photos/${k}.jpg`, new Uint8Array(500_000).fill(k));
    const comments = {
      v: 2,
      deck: "",
      choices: {},
      pages: {},
      all: Array.from({ length: 10_000 }, (_, k) => ({
        id: `m${k}`,
        kind: "deck",
        lang: "zh",
        msgs: [{ by: "小王", ts: "2026-12-28T07:00:00.000Z", text: `第 ${k} 条` }],
      })),
    };
    const { manifest, bytes } = readParcel(
      writeParcel({ ...manifestOf(files), comments }, contents(files)),
    );
    expect(manifest).toEqual({ ...manifestOf(files), comments });
    expect(bytes).toEqual(contents(files));
  });

  test("同一份内容列在一千多个路径下，写到磁盘上会超过 1 GB", () => {
    const files = demo(),
      big = new Uint8Array(1 << 20);
    for (let k = 0; k < 1025; k++) files.set(`assets/${k}.bin`, big);
    const tree = Object.fromEntries(
        [...files].map(([path, bytes]) => [path, bytes === big ? blobId1M : blobId(bytes)]),
      ),
      bytes = new Map([...contents(demo()), [blobId1M, big]]);
    expect(refused(forged({ ...manifestOf(demo()), tree }, bytes))).toBe(HUGE);
    expect(refusal(() => writeParcel({ header: HEADER, tree, comments: null }, bytes))).toBe(
      "这份稿子太大，没打包。最多 20000 个文件，加起来最多 1 GB。删掉 assets/ 里用不着的，再打包",
    );
  });
});

const blobId1M = blobId(new Uint8Array(1 << 20));

type Case = { name: string; files: () => Files; where: string; told: string };

const picture = (path: string) => (raw: Raw) =>
  void (raw.zh.blocks[0] = { id: "pic", image: path, bbox: [0, 0, 10, 10] });
const linked = (href: string) => (raw: Raw) =>
  void (raw.zh.blocks[0] = {
    id: "t",
    tbox: { runs: [{ text: "点我", href }] },
    bbox: [0, 0, 10, 10],
  });
const settings = (more: Raw) => changed("deck.json", raw => void Object.assign(raw, more));

const CASES: Case[] = [
  {
    name: "图在稿子目录外面",
    files: () => changed(STORES, picture("~/Desktop/a.png")),
    where: `${STORES} 里的 ~/Desktop/a.png`,
    told: "第 3 页的图 ~/Desktop/a.png 在稿子目录外面，带不过去。放进 assets/ 再打包",
  },
  {
    name: "图绕出 assets/",
    files: () => changed(STORES, picture("assets/../../a.png")),
    where: `${STORES} 里的 assets/../../a.png`,
    told: "第 3 页的图 assets/../../a.png 在稿子目录外面，带不过去。放进 assets/ 再打包",
  },
  {
    name: "图在稿子目录里、不在 assets/ 里",
    files: () => changed(STORES, picture("a.png")),
    where: `${STORES} 里的 a.png`,
    told: "第 3 页的图 a.png 不在 assets/ 里，带不过去。放进 assets/ 再打包",
  },
  {
    name: "图藏在组里",
    files: () =>
      changed(
        STORES,
        raw => void (raw.en.blocks[0] = { id: "g", group: [{ id: "p", image: "/etc/a.png" }] }),
      ),
    where: `${STORES} 里的 /etc/a.png`,
    told: "第 3 页的图 /etc/a.png 在稿子目录外面，带不过去。放进 assets/ 再打包",
  },
  {
    name: "翻页时跑的程序在外面",
    files: () => changed(STORES, raw => void (raw.web = { js: "../x.js" })),
    where: `${STORES} 里的 ../x.js`,
    told: "第 3 页的文件 ../x.js 在稿子目录外面，带不过去。放进 assets/ 再打包",
  },
  {
    name: "版式的底图在外面",
    files: () =>
      changed(
        "deck.forge",
        raw => void (raw.layouts = { 内页: { bg_image: "../a.png", zh: [], en: [] } }),
      ),
    where: "deck.forge 里的 ../a.png",
    told: "版式「内页」的图 ../a.png 在稿子目录外面，带不过去。放进 assets/ 再打包",
  },
  {
    name: "没在用的方案里的图在外面",
    files: () =>
      demo().set("pages/stores~2.forge", changed(STORES, picture("../a.png")).get(STORES)!),
    where: "pages/stores~2.forge 里的 ../a.png",
    told: "第 3 页的方案 2 的图 ../a.png 在稿子目录外面，带不过去。放进 assets/ 再打包",
  },
  {
    name: "链接是一段程序",
    files: () => changed("pages/05-next.forge", linked("javascript:alert(1)")),
    where: "pages/05-next.forge 里的 javascript:alert(1)",
    told: "第 5 页有个链接不是网址（javascript:alert(1)）。改成网址或去掉再打包",
  },
  {
    name: "链接是一段程序，前面垫了空格和大写",
    files: () => changed(STORES, linked(" JavaScript:alert(1)")),
    where: `${STORES} 里的  JavaScript:alert(1)`,
    told: "第 3 页有个链接不是网址（ JavaScript:alert(1)）。改成网址或去掉再打包",
  },
  {
    name: "母版上的链接",
    files: () =>
      changed(
        "deck.forge",
        raw => void (raw.master.zh[1].tbox = { runs: [{ text: "x", href: "file:///etc/passwd" }] }),
      ),
    where: "deck.forge 里的 file:///etc/passwd",
    told: "母版有个链接不是网址（file:///etc/passwd）。改成网址或去掉再打包",
  },
  {
    name: "导出名是一条路径",
    files: () => settings({ output: "../x" }),
    where: "deck.json 里的 ../x",
    told: 'deck.json 的 output 写的 ../x 不是文件名。写成 "store-plan" 这样，不带文件夹，再打包',
  },
  {
    name: "导出名用反斜杠",
    files: () => settings({ output: "..\\x" }),
    where: "deck.json 里的 ..\\x",
    told: 'deck.json 的 output 写的 ..\\x 不是文件名。写成 "store-plan" 这样，不带文件夹，再打包',
  },
  {
    name: "模板在外面",
    files: () => settings({ pptx: { template: "../x.pptx" } }),
    where: "deck.json 里的 ../x.pptx",
    told: "模板 ../x.pptx 在稿子目录外面，带不过去。放进 assets/，改掉 deck.json 里的路径再打包",
  },
  {
    name: "模板在稿子目录里、不在 assets/ 里",
    files: () => settings({ pptx: { template: "x.pptx" } }),
    where: "deck.json 里的 x.pptx",
    told: "模板 x.pptx 不在 assets/ 里，带不过去。放进 assets/，改掉 deck.json 里的路径再打包",
  },
  {
    name: "字体在外面",
    files: () => settings({ fonts: [{ file: "/Library/Fonts/x.ttf", family: "X" }] }),
    where: "deck.json 里的 /Library/Fonts/x.ttf",
    told: "字体 /Library/Fonts/x.ttf 在稿子目录外面，带不过去。放进 assets/，改掉 deck.json 里的路径再打包",
  },
  {
    name: "字体的粗细里藏着标签",
    files: () =>
      settings({
        fonts: [{ file: "assets/x.ttf", family: "X", weight: "400}</style><img src=x>" }],
      }),
    where: "deck.json 里的 400}</style><img src=x>",
    told: 'deck.json 里字体的 weight 写的 400}</style><img src=x> 不对，只用字母、数字、空格和 . _ % + -，如 "400"、"bold"，可变字体写范围，如 "400 700"。改好再打包',
  },
  {
    name: "字体的正斜里藏着样式",
    files: () =>
      settings({ fonts: [{ file: "assets/x.ttf", family: "X", style: "italic;src:url(x)" }] }),
    where: "deck.json 里的 italic;src:url(x)",
    told: 'deck.json 里字体的 style 写的 italic;src:url(x) 不对，只用字母、数字、空格和 . _ % + -，如 "normal"、"italic"、"oblique 10deg"。改好再打包',
  },
  {
    name: "网页图标带着标签",
    files: () => settings({ favicon: '"><script>' }),
    where: 'deck.json 里的 "><script>',
    told: '网页图标 "><script> 不在 assets/ 里，带不过去。放进 assets/，改掉 deck.json 里的路径再打包',
  },
  {
    name: "块没有 id",
    files: () => changed(STORES, raw => void delete raw.zh.blocks[0].id),
    where: `${STORES} 里没有 id 的块`,
    told: `第 3 页有个块没有 id，或者和别的块重了。在 ${STORES} 里给它写一个，再打包`,
  },
  {
    name: "组里的块没有 id",
    files: () =>
      changed(STORES, raw => void (raw.zh.blocks[0] = { id: "g", group: [{ tbox: "x" }] })),
    where: `${STORES} 里没有 id 的块`,
    told: `第 3 页有个块没有 id，或者和别的块重了。在 ${STORES} 里给它写一个，再打包`,
  },
  {
    name: "两块同一个 id",
    files: () => changed(STORES, raw => void (raw.zh.blocks[1].id = raw.zh.blocks[0].id)),
    where: `${STORES} 里没有 id 的块`,
    told: `第 3 页有个块没有 id，或者和别的块重了。在 ${STORES} 里给它写一个，再打包`,
  },
  {
    name: "母版的块没有 id",
    files: () => changed("deck.forge", raw => void delete raw.master.en[0].id),
    where: "deck.forge 里没有 id 的块",
    told: "母版有个块没有 id，或者和别的块重了。在 deck.forge 里给它写一个，再打包",
  },
  {
    name: "页面不是 JSON",
    files: () => demo().set(STORES, strToU8("{")),
    where: `${STORES} 不是一段好的 JSON`,
    told: `${STORES} 写坏了，不是一整段 {…} 的 JSON。改好再打包`,
  },
];

describe("稿子里的值也查：打包的人先听到，收到这种文件的人打不开", () => {
  for (const { name, files, where, told } of CASES)
    test(name, () => {
      const texts = Object.fromEntries(
        [...files()]
          .filter(([path]) => /\.(forge|json)$/.test(path))
          .map(([path, bytes]) => [path, strFromU8(bytes)]),
      );
      expect(unfit(texts).map(fault => fault.why)).toEqual([told]);
      expect(refused(forgedFrom(files()))).toBe(STRANGE(where));
    });

  test("示范稿、网址、邮件地址、电话、页内链接、样式名叫 image、没画出来的语言，都不拦", () => {
    const files = changed(
      "deck.forge",
      raw => void Object.assign(raw.styles, { image: "9pt", file: "8pt" }),
    );
    for (const [file, href] of [
      [COVER, "https://example.com"],
      [STORES, "mailto:a@example.com"],
      ["pages/04-sales.forge", "#next"],
      ["pages/05-next.forge", "HTTP://example.com"],
      ["pages/02-summary.forge", "tel:+862155550000"],
    ] as const)
      changed(file, linked(href), files);
    changed(STORES, raw => void (raw.fr = { blocks: [{ tbox: "没有 id" }] }), files);
    changed(
      "deck.json",
      raw =>
        void Object.assign(raw, {
          output: "开店计划.html",
          pptx: { template: "assets/tpl/x.pptx" },
          fonts: [{ file: "assets/x.ttf", family: "X" }],
          favicon: "assets/logo.svg",
        }),
      files,
    );
    expect(readParcel(forgedFrom(files)).manifest).toEqual(manifestOf(files));
  });

  test("字体名里写着标签，标题里写着占位：收下，画的时候它只是字", () => {
    const files = changed(
      "deck.json",
      raw =>
        void Object.assign(raw, {
          title: "{{FONTS}}",
          fonts: [
            {
              file: "assets/x.ttf",
              family: `x'}</style><img src=x>`,
              weight: 700,
              style: "oblique 10deg",
            },
            { file: "assets/x.ttf", family: "Y", weight: "400 700" },
          ],
        }),
    );
    expect(readParcel(forgedFrom(files)).manifest).toEqual(manifestOf(files));
  });

  test("只发改动、没带 deck.forge 时，带来的页照样查链接和图", () => {
    const files = changed(STORES, linked("javascript:alert(1)")),
      page = files.get(STORES)!;
    expect(
      refused(forged(manifestOf(files, { kind: "changes" }), new Map([[blobId(page), page]]))),
    ).toBe(STRANGE(`${STORES} 里的 javascript:alert(1)`));
  });
});

test("比这里新的格式：说清要更新技能，不说文件坏了", () => {
  const files = demo();
  expect(
    refused(
      forged(
        { ...manifestOf(files), header: { ...HEADER, v: 3, skeleton: "v1.4.0" } },
        contents(files),
      ),
    ),
  ).toBe("这个文件是用骨架 v1.4.0 做的，这里的骨架旧，读不了。先更新技能，再打开");
});

describe("打包时就拦下带不过去的文件，说的是它真正的毛病", () => {
  const told = (path: string) => refusal(() => parcelOf(demo().set(path, strToU8("x"))));

  test("pages/ 里有不是页面的文件：让人挪走，不让人改名", () => {
    for (const path of ["pages/草稿.md", "pages/old/01-cover.forge"])
      expect(told(path)).toBe(`${path} 不是页面文件，带不过去。从 pages/ 里挪走再打包`);
  });

  test("文件名里有反斜杠或看不见的字符，或者太长", () => {
    const long = `assets/${"长".repeat(1000)}.png`,
      name = `assets/${"长".repeat(79)}.png`;
    for (const [path, shown] of [
      ["assets/a\\b.png", "assets/a\\b.png"],
      ["assets/a\nb.png", "assets/a\\x0ab.png"],
      ["pages/a\\b.forge", "pages/a\\b.forge"],
      [long, `${long.slice(0, 80)}…`],
      [name, `${name.slice(0, 80)}…`],
    ] as const) {
      expect(told(path)).toBe(
        `${shown} 这个文件名带不过去：里面有反斜杠或看不见的字符，或者太长。改个名字再打包`,
      );
    }
  });

  test("文件名里有改变文字方向的字符：写成编码说出来", () => {
    for (const [hidden, code] of UNSEEN)
      expect(told(`assets/web/photo${hidden}gnp.js`)).toBe(
        `assets/web/photo${code}gnp.js 这个文件名带不过去：里面有反斜杠或看不见的字符，或者太长。改个名字再打包`,
      );
  });

  test("路径里有以点开头的名字", () => {
    for (const path of ["assets/.gitignore", "assets/.old/x.svg", "pages/.x.forge"])
      expect(told(path)).toBe(`${path} 里有以点开头的名字，带不过去。改个名字再打包`);
  });

  test("两页的名字只差大小写、一模一样、没有名字：说第几页、哪个文件", () => {
    expect(told("pages/09-Next.forge")).toBe(
      "第 5 页 next 和第 9 页 Next 的名字只差大小写，带不过去。把 pages/05-next.forge 或 pages/09-Next.forge 改个名字再打包",
    );
    expect(told("pages/09-next.forge")).toBe(
      "第 5 页和第 9 页都叫 next，带不过去。把 pages/05-next.forge 或 pages/09-next.forge 改个名字再打包",
    );
    expect(told("pages/09-.forge")).toBe(
      "第 9 页没有名字，带不过去。给 pages/09-.forge 在数字后面写上名字再打包",
    );
  });

  test("两个文件名只差大小写", () => {
    expect(told("assets/LOGO.svg")).toBe(
      "assets/LOGO.svg 和另一个文件只差大小写，带不过去。改个名字再打包",
    );
  });
});
