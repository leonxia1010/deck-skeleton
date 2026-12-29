import { afterAll, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { cleanUp, tempDir } from "../harness.ts";
import { type Block, DECK, Service, SUMMARY } from "./service.ts";

afterAll(cleanUp);

const BOX = [0, 0, 90, 60];
const picture = (width: number) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="60"></svg>`;
const put = (dir: string, path: string, words: string) => {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), words);
};
const read = (deck: Service, path: string) => readFileSync(join(deck.dir, path), "utf8");
const assets = (deck: Service) =>
  readdirSync(join(deck.dir, "assets"), { recursive: true })
    .map(String)
    .filter(f => /\./.test(f))
    .sort();
const everything = (deck: Service) =>
  readdirSync(join(deck.dir, "assets"), { recursive: true, withFileTypes: true })
    .map(
      entry =>
        join(entry.parentPath, entry.name).slice(deck.dir.length + 1) +
        (entry.isFile() ? ` ${readFileSync(join(entry.parentPath, entry.name), "utf8")}` : "/"),
    )
    .sort();
const ask = (from: string, block: Block, styles = {}) => ({
  from,
  blocks: { zh: [block] },
  styles,
});

function stocked(dir: string): void {
  put(dir, "assets/a/pic.svg", picture(90));
  put(
    dir,
    "assets/web/live.html",
    '<!doctype html><script src="run.js"></script><img src="../a/pic.svg">',
  );
  put(dir, "assets/web/run.js", "1");
  put(dir, "assets/b.svg", picture(80));
  put(dir, "secret.svg", picture(1));
  symlinkSync(join(import.meta.dir, "service.ts"), join(dir, "assets/link.svg"));
}
const pair = (
  run: (to: Service, from: Service) => Promise<void>,
  prepare?: (dir: string) => void,
) => Service.use(from => Service.use(to => run(to, from), prepare), stocked);
const fake = async (
  answer: (url: URL) => Response | Promise<Response>,
  run: (at: string) => Promise<void>,
) => {
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: req => answer(new URL(req.url)),
  });
  try {
    await run(`http://127.0.0.1:${server.port}`);
  } finally {
    void server.stop(true);
  }
};

describe("从另一份稿子带文件过来", () => {
  test("图存在原来的文件夹，网页连着它引的文件一起；已经有一样的就不再存", () =>
    pair(async (to, from) => {
      const block = {
        group: [
          { image: "assets/a/pic.svg", bbox: BOX },
          { html: "assets/web/live.html", poster: "assets/a/pic.svg", bbox: BOX },
        ],
      };
      const got = await to.post("/api/bring", ask(from.base, block));
      expect([got.status, got.body.blocks, got.body.files.sort()]).toEqual([
        200,
        { zh: [block] },
        ["assets/a/pic.svg", "assets/web/live.html", "assets/web/run.js"],
      ]);
      expect([read(to, "assets/a/pic.svg"), read(to, "assets/web/run.js")]).toEqual([
        picture(90),
        "1",
      ]);
      const before = everything(to);
      await to.post("/api/bring", ask(from.base, block));
      expect(everything(to)).toEqual(before);
    }));

  test("网页引的文件和这边的撞了名字、内容不一样：整套另放一个文件夹，引用照样通，这边的不动；再带一次还是那一套", () =>
    pair(
      async (to, from) => {
        const got = await to.post(
          "/api/bring",
          ask(from.base, { html: "assets/web/live.html", bbox: BOX }),
        );
        expect(got.body.blocks).toEqual({
          zh: [{ html: "assets/live-2/web/live.html", bbox: BOX }],
        });
        expect(assets(to)).toEqual([
          "live-2/a/pic.svg",
          "live-2/web/live.html",
          "live-2/web/run.js",
          "logo.svg",
          "web/run.js",
        ]);
        expect(read(to, "assets/web/run.js")).toBe("这边的");
        const pasted = await to.change("pages/02-summary.forge", "paste", {
          value: { blocks: got.body.blocks },
        });
        expect([pasted.status, pasted.body.error]).toEqual([200, undefined]);
        expect(
          (await to.post("/api/bring", ask(from.base, { html: "assets/web/live.html", bbox: BOX })))
            .body,
        ).toMatchObject({ blocks: got.body.blocks, files: [] });
      },
      dir => put(dir, "assets/web/run.js", "这边的"),
    ));

  test("样式：两边都有的留着名字，只有那边有的写开，哪边都没有的不收", () =>
    pair(async (to, from) => {
      const styles = { body: "99pt", shout: "40pt, bold" };
      const got = await to.post(
        "/api/bring",
        ask(
          from.base,
          { tbox: { runs: [{ text: "字", st: "@shout, #accent1" }] }, st: "@body", bbox: BOX },
          styles,
        ),
      );
      expect(got.body.blocks.zh[0]).toEqual({
        tbox: { runs: [{ text: "字", st: "40pt, bold, #accent1" }] },
        st: "@body",
        bbox: BOX,
      });
      const lost = await to.post(
        "/api/bring",
        ask(from.base, { tbox: "字", st: "@nowhere", bbox: BOX }, styles),
      );
      expect([lost.status, lost.body.error]).toEqual([409, expect.stringContaining("@nowhere")]);
    }));

  test("拿不到、不该拿的，说清为什么，这边一个文件也不多", () =>
    pair(async (to, from) => {
      const before = assets(to);
      const cases: [string, string, string][] = [
        [from.base, "assets/none.svg", "找不到 assets/none.svg"],
        [from.base, "secret.svg", "不在那份稿子的 assets/ 里"],
        [from.base, "assets/../secret.svg", "不在那份稿子的 assets/ 里"],
        [from.base, "assets/link.svg", "是个链接"],
        ["http://example.com", "assets/a/pic.svg", "这台电脑上开着的稿子"],
        ["http://127.0.0.1@example.com", "assets/a/pic.svg", "这台电脑上开着的稿子"],
        [`${from.base}/api/lend?file=`, "assets/a/pic.svg", "这台电脑上开着的稿子"],
        ["file:///etc", "assets/a/pic.svg", "这台电脑上开着的稿子"],
        ["http://127.0.0.1:1", "assets/a/pic.svg", "本地服务没开着"],
      ];
      for (const [at, image, why] of cases) {
        const got = await to.post("/api/bring", ask(at, { image, bbox: BOX }));
        expect([at, image, got.status, got.body.error]).toEqual([
          at,
          image,
          409,
          expect.stringContaining(why),
        ]);
      }
      for (const body of [null, { from: from.base }, { from: from.base, blocks: { zh: ["字"] } }])
        expect((await to.post("/api/bring", body)).status).toBe(400);
      const ask1 = ask("", { image: "assets/a/pic.svg", bbox: BOX });
      await fake(
        () => Response.redirect(`${from.base}/api/lend?file=assets/a/pic.svg`),
        async at => expect((await to.post("/api/bring", { ...ask1, from: at })).status).toBe(409),
      );
      await fake(
        () => Response.json({ files: { "assets/a/pic.svg": "", "../out.svg": "" } }),
        async at =>
          expect((await to.post("/api/bring", { ...ask1, from: at })).body.error).toContain(
            "../out.svg",
          ),
      );
      await fake(
        () => new Response("not found", { status: 404 }),
        async at =>
          expect((await to.post("/api/bring", { ...ask1, from: at })).body.error).toContain(
            "那边没给",
          ),
      );
      expect([assets(to), existsSync(join(to.dir, "..", "out.svg"))]).toEqual([before, false]);
    }));

  test("只有这台电脑上、用 127.0.0.1 或 localhost 打开的页面能带、能拿；别的网站不行", () =>
    pair(async (to, from) => {
      const block = ask(from.base, { image: "assets/a/pic.svg", bbox: BOX }),
        lend = `${from.base}/api/lend?file=assets/a/pic.svg`;
      const send = (headers: Record<string, string>) =>
        fetch(`${to.base}/api/bring`, {
          method: "POST",
          body: JSON.stringify(block),
          headers,
        }).then(r => r.status);
      expect([
        await send({ origin: "http://example.com" }),
        await send({ host: "example.com" }),
      ]).toEqual([403, 403]);
      expect([
        (await fetch(lend)).status,
        (await fetch(lend, { headers: { host: "example.com" } })).status,
      ]).toEqual([200, 403]);
      expect((await fetch(lend)).headers.get("access-control-allow-origin")).toBeNull();
      await Service.use(
        async far => {
          expect([
            (await far.call("GET", "/api/lend?file=assets/logo.svg")).status,
            (await far.post("/api/bring", block)).status,
          ]).toEqual([403, 403]);
        },
        undefined,
        "192.168.1.9",
      );
      for (const file of ["deck.json", "assets/../deck.json", DECK, ""])
        expect((await from.call("GET", `/api/lend?file=${encodeURIComponent(file)}`)).status).toBe(
          400,
        );
      const dotted = await to.post(
        "/api/bring",
        ask(from.base.replace("127.0.0.1", "localhost."), { image: "assets/a/pic.svg", bbox: BOX }),
      );
      expect([dotted.status, dotted.body.files]).toEqual([200, ["assets/a/pic.svg"]]);
    }));

  test("这边的 assets/ 里有链接指到稿子外面：不顺着它往外写，说清是哪一处，这边一个文件也不多", () => {
    const outside = tempDir("forge-outside-");
    return pair(
      async (to, from) => {
        put(from.dir, "assets/shared/pic.svg", picture(91));
        put(from.dir, "assets/shared/in/pic.svg", picture(92));
        put(from.dir, "assets/gone.svg", picture(93));
        put(from.dir, "assets/far.html", '<!doctype html><script src="shared/run.js"></script>');
        put(from.dir, "assets/shared/run.js", "1");
        symlinkSync(join(outside, "new.svg"), join(to.dir, "assets/gone.svg"));
        const before = everything(to);
        for (const [block, at] of [
          [{ image: "assets/shared/pic.svg" }, "assets/shared/pic.svg"],
          [{ image: "assets/shared/in/pic.svg" }, "assets/shared/in/pic.svg"],
          [{ image: "assets/gone.svg" }, "assets/gone.svg"],
          [{ html: "assets/far.html" }, "assets/shared/run.js"],
        ] as const) {
          const got = await to.post(
            "/api/bring",
            ask(from.base, {
              group: [
                { image: "assets/a/pic.svg", bbox: BOX },
                { ...block, bbox: BOX },
              ],
            }),
          );
          expect([got.status, got.body.error]).toEqual([
            409,
            expect.stringContaining(`${at} 存不进这份稿子，那里有个链接指到稿子外面`),
          ]);
        }
        expect([readdirSync(outside), everything(to)]).toEqual([[], before]);
      },
      dir => symlinkSync(outside, join(dir, "assets/shared")),
    );
  });

  test("一组里有一样带不过来，整组都不存；拿来的东西有一样不对，也一样都不存，说的话里没有这台电脑上的路径", () =>
    pair(async (to, from) => {
      put(from.dir, "assets/a/words.txt", "字");
      const before = everything(to),
        page = "assets/web/live.html",
        image = { image: "assets/a/pic.svg", bbox: BOX },
        web = { html: page, bbox: BOX };
      const refuse = async (at: string, block: Block, why: string) => {
        const got = await to.post("/api/bring", ask(at, block));
        expect([why, got.status, got.body.error, everything(to)]).toEqual([
          why,
          409,
          expect.stringContaining(why),
          before,
        ]);
        expect(got.body.error).not.toContain(dirname(to.dir));
      };
      await refuse(
        from.base,
        { group: [image, web, { image: "assets/a/words.txt", bbox: BOX }] },
        "assets/a/words.txt 不是图片，也不是网页",
      );
      await refuse(
        from.base,
        { group: [image, web, { image: "assets/a/none.svg", bbox: BOX }] },
        "找不到 assets/a/none.svg",
      );
      const files = {
          [page]: '<!doctype html><script src="run.js"></script>',
          "assets/web/run.js": "1",
        },
        long = `assets/web/${"长".repeat(300)}.js`;
      for (const [given, why] of [
        [{ ...files, "assets/extra/anything.exe": "1" }, "没要的文件 assets/extra/anything.exe"],
        [{ ...files, "assets/dir/": "" }, "assets/dir/ 不是 assets/ 里的文件"],
        [{ ...files, "assets/web/a\0b.js": "" }, "看不见的字符"],
        [{ ...files, "../out.js": "" }, "../out.js 不是 assets/ 里的文件"],
        [{ [page]: files[page]! }, "引的 run.js 找不到"],
        [
          {
            [page]: `<!doctype html><script src="${long.slice("assets/web/".length)}"></script>`,
            [long]: "1",
          },
          "存不进这份稿子的 assets/",
        ],
      ] as [Record<string, string>, string][]) {
        const lent = Object.fromEntries(
          Object.entries(given).map(([path, words]) => [
            path,
            Buffer.from(words).toString("base64"),
          ]),
        );
        await fake(
          url =>
            url.searchParams.get("file") === page
              ? Response.json({ files: lent })
              : Response.json({
                  files: { "assets/a/pic.svg": Buffer.from(picture(7)).toString("base64") },
                }),
          at => refuse(at, { group: [image, web] }, why),
        );
      }
      const flood = () =>
        new Response(
          new ReadableStream({ pull: stream => stream.enqueue(new Uint8Array(1 << 20).fill(65)) }),
        );
      await fake(flood, at => refuse(at, image, "超过 100 MB"));
    }));

  test("那份稿子里拼得出来的图都带得过来，粘得上，拼得出来", () =>
    pair(async (to, from) => {
      for (const name of ["shot.bmp", "photo.avif"]) {
        put(from.dir, `assets/a/${name}`, "BM");
        const block = { image: `assets/a/${name}`, bbox: BOX },
          got = await to.post("/api/bring", ask(from.base, block));
        expect([got.status, got.body.blocks, got.body.files]).toEqual([
          200,
          { zh: [block] },
          [`assets/a/${name}`],
        ]);
        const pasted = await to.change(SUMMARY, "paste", { value: { blocks: got.body.blocks } });
        expect([
          pasted.status,
          pasted.body.error,
          (await to.call("GET", "/api/mtime")).body.error,
        ]).toEqual([200, undefined, ""]);
      }
    }));

  test("这边那个名字上已经是一张不一样的图，或者是个文件夹：换个名字放，原来的不动", () =>
    pair(
      async (to, from) => {
        put(from.dir, "assets/b/pic.svg", picture(95));
        const got = await to.post(
          "/api/bring",
          ask(from.base, {
            group: [
              { image: "assets/a/pic.svg", bbox: BOX },
              { image: "assets/b/pic.svg", bbox: BOX },
            ],
          }),
        );
        expect(got.body.files).toEqual(["assets/a/pic-2.svg", "assets/b/pic-2.svg"]);
        expect(got.body.blocks.zh[0].group.map((b: Block) => b.image)).toEqual(got.body.files);
        expect([
          read(to, "assets/a/pic-2.svg"),
          read(to, "assets/b/pic-2.svg"),
          read(to, "assets/a/pic.svg"),
        ]).toEqual([picture(90), picture(95), picture(5)]);
      },
      dir => {
        put(dir, "assets/a/pic.svg", picture(5));
        mkdirSync(join(dir, "assets/b/pic.svg"), { recursive: true });
      },
    ));

  test("从同一个服务的另一个本机名字带图：马上就成，不多存一份", () =>
    Service.use(async deck => {
      const block = { image: "assets/logo.svg", bbox: BOX },
        began = Date.now(),
        got = await deck.post(
          "/api/bring",
          ask(deck.base.replace("127.0.0.1", "localhost"), block),
        );
      expect([got.status, got.body.blocks, got.body.files, Date.now() - began < 3000]).toEqual([
        200,
        { zh: [block] },
        [],
        true,
      ]);
    }));

  test("那份稿子半天不给文件的时候，这边照样能改、能看", () =>
    Service.use(async deck => {
      let answer = () => {};
      const waiting = new Promise<Response>(done => (answer = () => done(new Response("{}"))));
      await fake(
        () => waiting,
        async at => {
          const bringing = deck.post(
              "/api/bring",
              ask(at, { image: "assets/a/pic.svg", bbox: BOX }),
            ),
            began = Date.now();
          expect([
            (await deck.change(SUMMARY, "bbox", { id: "title", value: [60, 40, 800, 40] })).status,
            (await deck.call("GET", "/api/mtime")).status,
            Date.now() - began < 3000,
          ]).toEqual([200, 200, true]);
          answer();
          expect((await bringing).status).toBe(409);
        },
      );
    }));
});

describe("带过来、没保存就不要了的文件，不留在 assets/ 里", () => {
  const image = { image: "assets/a/pic.svg", bbox: BOX },
    web = { html: "assets/web/live.html", bbox: BOX };
  const bring = async (to: Service, from: Service, block: Block): Promise<string[]> =>
    (await to.post("/api/bring", ask(from.base, block))).body.files;
  const drop = async (to: Service, ...files: string[]) =>
    (await to.post("/api/asset", { drop: files })).body.gone.sort();
  const keep = (to: Service, block: Block) =>
    to.change(SUMMARY, "paste", { value: { blocks: { zh: [block] } } });

  test("图：交还就删，连同为它新建的文件夹；这份稿子本来就有的那张不删", () =>
    pair(async (to, from) => {
      const before = everything(to),
        files = await bring(to, from, image);
      expect(files).toEqual(["assets/a/pic.svg"]);
      expect([await drop(to, ...files), everything(to)]).toEqual([files, before]);
      put(to.dir, "assets/a/pic.svg", picture(90));
      const own = everything(to),
        had = await bring(to, from, image);
      expect([had, await drop(to, "assets/a/pic.svg", "assets/logo.svg"), everything(to)]).toEqual([
        [],
        [],
        own,
      ]);
    }));

  test("网页：连同它引的文件一起删；页面先把引的文件交还了，网页还没定去留时都留着", () =>
    pair(async (to, from) => {
      const before = everything(to),
        files = await bring(to, from, web),
        held = everything(to);
      expect(files.sort()).toEqual([
        "assets/a/pic.svg",
        "assets/web/live.html",
        "assets/web/run.js",
      ]);
      expect([await drop(to, "assets/a/pic.svg", "assets/web/run.js"), everything(to)]).toEqual([
        [],
        held,
      ]);
      expect([await drop(to, "assets/web/live.html"), everything(to)]).toEqual([files, before]);
    }));

  test("两个标签页各带了一次：一个不要了，留着；都不要了才删", () =>
    pair(async (to, from) => {
      const before = everything(to),
        first = await bring(to, from, image),
        second = await bring(to, from, image);
      expect([first, second]).toEqual([["assets/a/pic.svg"], ["assets/a/pic.svg"]]);
      expect([await drop(to, ...first), assets(to).includes("a/pic.svg")]).toEqual([[], true]);
      expect([await drop(to, ...second), everything(to)]).toEqual([first, before]);
    }));

  test("存进过稿子的：交还也不删，撤销、连记录都清掉以后也不删", () =>
    pair(async (to, from) => {
      const files = await bring(to, from, web);
      expect((await keep(to, web)).status).toBe(200);
      const held = everything(to);
      expect([await drop(to, "assets/a/pic.svg", "assets/web/run.js"), everything(to)]).toEqual([
        [],
        held,
      ]);
      expect((await to.post("/api/undo", {})).status).toBe(200);
      expect([await drop(to, ...files), everything(to)]).toEqual([[], held]);
      put(to.dir, "review/changes.json", JSON.stringify({ applied: [], undone: [] }));
      const other = await bring(to, from, { image: "assets/b.svg", bbox: BOX });
      expect([await drop(to, ...files, ...other), assets(to)]).toEqual([
        ["assets/b.svg"],
        held.filter(f => !f.endsWith("/")).map(f => f.split(" ")[0]!.slice("assets/".length)),
      ]);
    }));

  test("带过来以后被改过的文件是用户的：不删", () =>
    pair(async (to, from) => {
      const files = await bring(to, from, image);
      put(to.dir, "assets/a/pic.svg", picture(123));
      expect([await drop(to, ...files), read(to, "assets/a/pic.svg")]).toEqual([[], picture(123)]);
    }));

  test("页面用的图、AI 用转义写法提到的图：不删", () =>
    pair(async (to, from) => {
      put(from.dir, "assets/图.svg", picture(77));
      const files = await bring(to, from, { image: "assets/图.svg", bbox: BOX });
      const raw = JSON.parse(to.text(SUMMARY));
      raw.zh.blocks.push({ id: "said", image: "assets/图.svg", bbox: BOX });
      writeFileSync(join(to.dir, SUMMARY), JSON.stringify(raw).replaceAll("图", "\\u56fe"));
      expect([await drop(to, ...files), existsSync(join(to.dir, "assets/图.svg"))]).toEqual([
        [],
        true,
      ]);
    }));
});

test("请求头里的地址写坏了：说地址不对，不是出错", () =>
  Service.use(async deck => {
    for (const host of [`${new URL(deck.base).host}@evil.com`, "a b", "127.0.0.1:99999"]) {
      for (const at of ["/", "/api/mtime", "/api/webs", "/api/lend?file=assets/logo.svg"]) {
        const got = await fetch(deck.base + at, { headers: { host } });
        expect([host, at, got.status, await got.text()]).toEqual([
          host,
          at,
          400,
          expect.stringContaining("地址不对"),
        ]);
      }
      expect(
        (await fetch(`${deck.base}/api/edit`, { method: "POST", body: "{}", headers: { host } }))
          .status,
      ).toBe(400);
    }
  }));
