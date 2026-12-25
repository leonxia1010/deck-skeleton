import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { cleanUp } from "../harness.ts";
import { type Block, DECK, Service, SUMMARY } from "./service.ts";

afterAll(cleanUp);

const BOX = [0, 0, 90, 60];
const picture = (width: number) => `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="60"></svg>`;
const put = (dir: string, path: string, words: string) => {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), words);
};
const read = (deck: Service, path: string) => readFileSync(join(deck.dir, path), "utf8");
const assets = (deck: Service) => readdirSync(join(deck.dir, "assets"), { recursive: true }).map(String).filter(f => /\./.test(f)).sort();
const ask = (from: string, block: Block, styles = {}) => ({ from, blocks: { zh: [block] }, styles });

function stocked(dir: string): void {
  put(dir, "assets/a/pic.svg", picture(90));
  put(dir, "assets/web/live.html", '<!doctype html><script src="run.js"></script><img src="../a/pic.svg">');
  put(dir, "assets/web/run.js", "1");
  put(dir, "secret.svg", picture(1));
  symlinkSync(join(import.meta.dir, "service.ts"), join(dir, "assets/link.svg"));
}
const pair = (run: (to: Service, from: Service) => Promise<void>, prepare?: (dir: string) => void) => Service.use(from => Service.use(to => run(to, from), prepare), stocked);
const fake = async (answer: (url: URL) => Response | Promise<Response>, run: (at: string) => Promise<void>) => {
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: req => answer(new URL(req.url)) });
  try {
    await run(`http://127.0.0.1:${server.port}`);
  } finally {
    server.stop(true);
  }
};

describe("从另一份稿子带文件过来", () => {
  test("图存在原来的文件夹，网页连着它引的文件一起；已经有一样的就不再存", () =>
    pair(async (to, from) => {
      const block = { group: [{ image: "assets/a/pic.svg", bbox: BOX }, { html: "assets/web/live.html", poster: "assets/a/pic.svg", bbox: BOX }] };
      const got = await to.post("/api/bring", ask(from.base, block));
      expect([got.status, got.body.blocks, got.body.files.sort()]).toEqual([200, { zh: [block] }, ["assets/a/pic.svg", "assets/web/live.html", "assets/web/run.js"]]);
      expect([read(to, "assets/a/pic.svg"), read(to, "assets/web/run.js")]).toEqual([picture(90), "1"]);
      const again = await to.post("/api/bring", ask(from.base, block));
      expect([again.body.files, again.body.token]).toEqual([[], null]);
    }));

  test("网页引的文件和这边的撞了名字、内容不一样：整套另放一个文件夹，引用照样通，这边的不动；再带一次还是那一套", () =>
    pair(
      async (to, from) => {
        const got = await to.post("/api/bring", ask(from.base, { html: "assets/web/live.html", bbox: BOX }));
        expect(got.body.blocks).toEqual({ zh: [{ html: "assets/live-2/web/live.html", bbox: BOX }] });
        expect(assets(to)).toEqual(["live-2/a/pic.svg", "live-2/web/live.html", "live-2/web/run.js", "logo.svg", "web/run.js"]);
        expect(read(to, "assets/web/run.js")).toBe("这边的");
        const pasted = await to.change("pages/02-summary.forge", "paste", { value: { blocks: got.body.blocks } });
        expect([pasted.status, pasted.body.error]).toEqual([200, undefined]);
        expect((await to.post("/api/bring", ask(from.base, { html: "assets/web/live.html", bbox: BOX }))).body).toMatchObject({ blocks: got.body.blocks, files: [] });
      },
      dir => put(dir, "assets/web/run.js", "这边的"),
    ));

  test("样式：两边都有的留着名字，只有那边有的写开，哪边都没有的不收", () =>
    pair(async (to, from) => {
      const styles = { body: "99pt", shout: "40pt, bold" };
      const got = await to.post("/api/bring", ask(from.base, { tbox: { runs: [{ text: "字", st: "@shout, #accent1" }] }, st: "@body", bbox: BOX }, styles));
      expect(got.body.blocks.zh[0]).toEqual({ tbox: { runs: [{ text: "字", st: "40pt, bold, #accent1" }] }, st: "@body", bbox: BOX });
      const lost = await to.post("/api/bring", ask(from.base, { tbox: "字", st: "@nowhere", bbox: BOX }, styles));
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
        expect([at, image, got.status, got.body.error]).toEqual([at, image, 409, expect.stringContaining(why)]);
      }
      for (const body of [null, { from: from.base }, { from: from.base, blocks: { zh: ["字"] } }]) expect((await to.post("/api/bring", body)).status).toBe(400);
      const ask1 = ask("", { image: "assets/a/pic.svg", bbox: BOX });
      await fake(() => Response.redirect(`${from.base}/api/lend?file=assets/a/pic.svg`), async at => expect((await to.post("/api/bring", { ...ask1, from: at })).status).toBe(409));
      await fake(() => Response.json({ files: { "assets/a/pic.svg": "", "../out.svg": "" } }), async at => expect((await to.post("/api/bring", { ...ask1, from: at })).body.error).toContain("../out.svg"));
      await fake(() => new Response("not found", { status: 404 }), async at => expect((await to.post("/api/bring", { ...ask1, from: at })).body.error).toContain("那边没给"));
      expect([assets(to), existsSync(join(to.dir, "..", "out.svg"))]).toEqual([before, false]);
    }));

  test("只有这台电脑上、用 127.0.0.1 或 localhost 打开的页面能带、能拿；别的网站不行", () =>
    pair(async (to, from) => {
      const block = ask(from.base, { image: "assets/a/pic.svg", bbox: BOX }), lend = `${from.base}/api/lend?file=assets/a/pic.svg`;
      const send = (headers: Record<string, string>) => fetch(`${to.base}/api/bring`, { method: "POST", body: JSON.stringify(block), headers }).then(r => r.status);
      expect([await send({ origin: "http://example.com" }), await send({ host: "example.com" })]).toEqual([403, 403]);
      expect([(await fetch(lend)).status, (await fetch(lend, { headers: { host: "example.com" } })).status]).toEqual([200, 403]);
      expect((await fetch(lend)).headers.get("access-control-allow-origin")).toBeNull();
      await Service.use(async far => {
        expect([(await far.call("GET", "/api/lend?file=assets/logo.svg")).status, (await far.post("/api/bring", block)).status]).toEqual([403, 403]);
      }, undefined, "192.168.1.9");
      for (const file of ["deck.json", "assets/../deck.json", DECK, ""]) expect((await from.call("GET", `/api/lend?file=${encodeURIComponent(file)}`)).status).toBe(400);
    }));

  test("从同一个服务的另一个本机名字带图：马上就成，不多存一份", () =>
    Service.use(async deck => {
      const block = { image: "assets/logo.svg", bbox: BOX }, began = Date.now(), got = await deck.post("/api/bring", ask(deck.base.replace("127.0.0.1", "localhost"), block));
      expect([got.status, got.body.blocks, got.body.files, Date.now() - began < 3000]).toEqual([200, { zh: [block] }, [], true]);
    }));

  test("那份稿子半天不给文件的时候，这边照样能改、能看", () =>
    Service.use(async deck => {
      let answer = () => {};
      const waiting = new Promise<Response>(done => (answer = () => done(new Response("{}"))));
      await fake(() => waiting, async at => {
        const bringing = deck.post("/api/bring", ask(at, { image: "assets/a/pic.svg", bbox: BOX })), began = Date.now();
        expect([(await deck.change(SUMMARY, "bbox", { id: "title", value: [60, 40, 800, 40] })).status, (await deck.call("GET", "/api/mtime")).status, Date.now() - began < 3000]).toEqual([200, 200, true]);
        answer();
        expect((await bringing).status).toBe(409);
      });
    }));
});
