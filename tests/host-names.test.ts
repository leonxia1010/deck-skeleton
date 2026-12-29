import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { copyDemo, Deck, newDeck, spawn, tempDir, until, type Server } from "./harness.ts";
import { FORGE_CLI } from "./roundtrip.ts";

const WHY =
  "用这个地址打不开这份稿子。在开着这个服务的那台电脑上用 127.0.0.1 或 localhost 打开；别的设备用 serve --lan 打印的那个地址打开";
const TITLE = "只给自己人看的方案";
const ARCHIVES = "/api/archives";

function forgeDeck(): Deck {
  const tmp = tempDir(),
    dir = join(tmp, "稿子");
  copyDemo(dir);
  mkdirSync(join(tmp, "t"));
  const deck = new Deck(dir, tmp, FORGE_CLI);
  deck.setConfig({ title: TITLE });
  deck.runOk("build");
  return deck;
}

function htmlDeck(): Deck {
  const deck = newDeck({ title: TITLE });
  deck.runOk("build");
  return deck;
}

const editions = [
  [
    "forge 版",
    forgeDeck,
    "/api/edit",
    ["/api/export", "/api/webs", "/api/lend?file=x"],
    ["/api/edit", "/api/changes"],
  ],
  ["HTML 版", htmlDeck, "/api/save", ["/api/export", "/api/check"], ["/api/changes"]],
] as const;

const at = (s: Server, name: string) => ({
  headers: {
    Host: `${name}:${s.port}`,
    Origin: `http://${name.toLowerCase()}:${s.port}`,
    "Sec-Fetch-Site": "same-origin",
  },
});

async function statuses(s: Server, names: string[], path = "/"): Promise<Record<string, number>> {
  const got: Record<string, number> = {};
  for (const name of names) got[name] = (await s.get(path, at(s, name))).status;
  return got;
}

const all = (names: string[], status: number) =>
  Object.fromEntries(names.map(name => [name, status]));

const OWN = ["127.0.0.1", "localhost", "[::1]", "LOCALHOST", "localhost."];
const NETWORK = [
  "192.168.1.20",
  "[fe80::1]",
  "desk",
  "notlocalhost",
  "desk.local",
  "DESK.local.",
  hostname(),
];
const FOREIGN = [
  "evil.example",
  "evil.example.",
  "localhost.evil.example",
  "127.0.0.1.evil.example",
  "desk.local.evil.example",
  "evillocal.example",
  "desk.notlocal",
];

describe.each(editions)("%s：请求里写的是哪个主机名", (_, make, write, mine, asks) => {
  test("别的网站的域名指到这台电脑来问：页面、字体、轮询、批注、写入都回 403，只有那一句话，什么也没写", async () => {
    await using deck = make();
    const s = await deck.serve();
    expect((await s.get("/")).body).toContain(TITLE);
    const evil = at(s, "evil.example");
    for (const path of ["/", "/index.html", "/nothing", "/api/fonts", "/api/archive/view?id=x"])
      expect([path, await s.get(path, evil)]).toEqual([path, { status: 403, body: WHY }]);
    for (const path of ["/api/mtime", "/api/review", "/api/changes", "/api/page", ARCHIVES])
      expect([path, await s.get(path, evil)]).toEqual([
        path,
        { status: 403, body: { error: WHY } },
      ]);
    const said = { status: 403, body: { error: WHY } };
    expect(await s.post(write, {}, evil)).toEqual(said);
    expect(await s.put("/api/review", { state: {}, md: "# 别的网站写的\n" }, evil)).toEqual(said);
    expect(deck.has("review/review.md")).toBe(false);
  });

  test.each([false, true])(
    "127.0.0.1、localhost、[::1] 照常，大写、末尾带点也认，存档也看得到（--lan：%p）",
    async lan => {
      await using deck = make();
      const s = await deck.serve({ lan });
      for (const path of ["/", "/api/mtime", ARCHIVES])
        expect([path, await statuses(s, OWN, path)]).toEqual([path, all(OWN, 200)]);
    },
  );

  test("没开 --lan：局域网的地址、不带点的名字、.local 的名字、这台电脑自己的名字都回 403", async () => {
    await using deck = make();
    const s = await deck.serve();
    expect(await statuses(s, NETWORK)).toEqual(all(NETWORK, 403));
  });

  test("开了 --lan：打印的地址和局域网里的名字能看、能提意见，不能改、不能看存档；外面的域名回 403", async () => {
    await using deck = make();
    const s = await deck.serve({ lan: true });
    const printed = await until(
      "服务打出局域网地址",
      async () => /其他设备：http:\/\/(.+):\d+\//.exec(s.log())?.[1],
    );
    const names = [printed, ...NETWORK];
    expect(await statuses(s, names)).toEqual(all(names, 200));
    for (const path of [ARCHIVES, ...mine])
      expect([path, await statuses(s, names, path)]).toEqual([path, all(names, 403)]);
    for (const name of names) {
      const how = at(s, name),
        md = `# ${name}\n`;
      expect([name, (await s.put("/api/review", { state: {}, md }, how)).status]).toEqual([
        name,
        200,
      ]);
      expect(deck.read("review/review.md")).toBe(md);
      expect([name, (await s.post(write, {}, how)).status]).toEqual([name, 403]);
    }
    for (const path of ["/", "/api/mtime"])
      expect([path, await statuses(s, FOREIGN, path)]).toEqual([path, all(FOREIGN, 403)]);
  });

  test("开了 --lan，在这台电脑上用局域网里的名字打开：页面得知这里不能改；用 127.0.0.1 或 localhost 打开才得知能改", async () => {
    await using deck = make();
    const s = await deck.serve({ lan: true });
    const told = async (names: readonly string[]) => {
      const got: Record<string, unknown> = {};
      for (const name of names)
        for (const path of asks)
          got[`${name} ${path}`] = (await s.get(path, at(s, name))).body.local;
      return got;
    };
    const every = (names: readonly string[], local: boolean) =>
      Object.fromEntries(names.flatMap(name => asks.map(path => [`${name} ${path}`, local])));
    expect(await told(NETWORK)).toEqual(every(NETWORK, false));
    expect(await told(OWN)).toEqual(every(OWN, true));
  });

  test("这台电脑自己的名字带点、不以 .local 结尾：开了 --lan 认它，不认同一个域里的别的名字", async () => {
    await using deck = make();
    const named = join(deck.tmp, "named.ts");
    writeFileSync(
      named,
      `import { mock } from "bun:test";
import * as os from "node:os";
mock.module("node:os", () => ({ ...os, hostname: () => "Desk.Office.Example" }));
`,
    );
    const env = { BUN_OPTIONS: `--preload ${named}` },
      names = [
        "desk.office.example",
        "Desk.Office.Example.",
        "other.office.example",
        "evildesk.office.example",
      ];
    expect(await statuses(await deck.serve({ lan: true, env }), names)).toEqual({
      "desk.office.example": 200,
      "Desk.Office.Example.": 200,
      "other.office.example": 403,
      "evildesk.office.example": 403,
    });
    expect(await statuses(await deck.serve({ env }), names)).toEqual(all(names, 403));
  });

  test("请求里没写主机名：什么也不给", async () => {
    await using deck = make();
    const s = await deck.serve({ lan: true });
    for (const line of ["GET / HTTP/1.0", `GET ${s.url}/ HTTP/1.0`, "GET / HTTP/1.1"]) {
      const said = spawn(
        ["sh", "-c", `printf '%s\\r\\n\\r\\n' "$1" | nc -w 2 127.0.0.1 ${s.port}`, "sh", line],
        deck.tmp,
      ).out;
      expect([line, said]).toEqual([line, expect.stringMatching(/^HTTP\/1\.1 40[03] /)]);
      expect(said).not.toContain(TITLE);
    }
  });
});
