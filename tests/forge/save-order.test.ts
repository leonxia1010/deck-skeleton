import { afterAll, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { frameOf } from "../../src/forge/frame.ts";
import { ForgeService } from "../../src/forge/serve.ts";
import { cleanUp, copyDemo, REPO, tempDir } from "../harness.ts";

afterAll(cleanUp);

const FILE = "pages/06-lab.forge";
const LANGS = ["zh", "en"];
const FILLS = ["#accent1", "#accent2", "#accent3", "#accent4", "#accent5", null];
const MOVABLE = ["same", "apart", "pair", "pair-a", "pair-b", "box", "box-a", "rule", "rule2"];

type Raw = Record<string, any>;
type Op = { lang: string; id?: string; op: string; value: unknown; layout?: string };
type Target = {
  name: string;
  file: string;
  layout?: string;
  list: (raw: Raw, lang: string) => Raw[];
  start: (dir: string) => void;
  pages: boolean;
};

const kind = (c: Raw) => [c.block, c.op, c.lang].join();

const side = (lang: string) => ({
  blocks: [
    { id: "same", rect: "", bbox: [100, 100, 80, 40], fill: "#accent1" },
    {
      id: "apart",
      rect: "",
      bbox: lang === "zh" ? [100, 200, 80, 40] : [130, 200, 80, 40],
      fill: lang === "zh" ? "#accent2" : "#accent3",
    },
    {
      id: "pair",
      group: [
        { id: "pair-a", rect: "", bbox: [300, 100, 100, 60], fill: "#accent3" },
        { id: "pair-b", rect: "", bbox: [420, 100, 100, 60], fill: "#accent4" },
      ],
    },
    {
      id: "box",
      local_coord: true,
      bbox: [300, 300, 120, 60],
      group: [{ id: "box-a", rect: "", bbox: [0, 0, 60, 60], fill: "#accent1" }],
    },
    { id: "rule", line: lang === "zh" ? "100,400->300,400" : "100,400->320,400", stroke: "#tx1" },
    { id: "rule2", line: "0,0->100,50", bbox: [500, 400, 100, 50], stroke: "#tx1" },
  ],
  notes: [],
});

function random(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function find(list: Raw[], id: string): Raw | null {
  for (const b of list) {
    if (b.id === id) return b;
    const inner = Array.isArray(b.group) ? find(b.group, id) : null;
    if (inner) return inner;
  }
  return null;
}

function nextOp(target: Target, raw: Raw, pick: () => number, last: Op | null): Op {
  const n = (k: number) => Math.floor(pick() * k);
  if (target.pages && pick() < 0.15)
    return { lang: LANGS[n(LANGS.length)]!, op: "layout", value: ["lab", null][n(2)] };
  const lang = last?.id && pick() < 0.6 ? last.lang : LANGS[n(LANGS.length)]!;
  const id = last?.id && pick() < 0.4 ? last.id : MOVABLE[n(MOVABLE.length)]!;
  const block = find(target.list(raw, lang), id)!;
  const op = (o: Op): Op => (target.layout ? { ...o, layout: target.layout } : o);
  const f = frameOf(block)!;
  const step = () => (n(5) - 2) * 10 || 10;
  const kind =
    typeof block.line === "string"
      ? ["bbox", "line"][n(2)]
      : "rect" in block
        ? ["bbox", "size", "fill"][n(3)]
        : ["bbox", "size"][n(2)];
  if (kind === "fill") return op({ lang, id, op: "fill", value: FILLS[n(FILLS.length)] });
  if (kind === "size")
    return op({
      lang,
      id,
      op: "bbox",
      value: [f[0], f[1], f[2] + step(), Math.max(10, f[3] + step())],
    });
  if (kind === "line") {
    const at = /^([-\d.]+),([-\d.]+)->([-\d.]+),([-\d.]+)$/.exec(block.line)!.slice(1).map(Number);
    const [ox, oy] = Array.isArray(block.bbox) ? block.bbox : [0, 0];
    const ends = [ox + at[0]!, oy + at[1]!, ox + at[2]!, oy + at[3]!];
    ends[n(2) * 2 + 1] += step();
    return op({ lang, id, op: "line", value: ends });
  }
  return op({ lang, id, op: "bbox", value: [f[0] + step(), f[1] + step(), f[2], f[3]] });
}

const deckWithLab = (dir: string) => {
  const deck = JSON.parse(
    readFileSync(join(REPO, "skill-forge", "template", "deck.forge"), "utf8"),
  );
  deck.layouts = { lab: { zh: side("zh").blocks, en: side("en").blocks } };
  writeFileSync(join(dir, "deck.forge"), JSON.stringify(deck, null, 2) + "\n");
};
const TARGETS: Target[] = [
  {
    name: "页面，夹着换版式",
    file: FILE,
    list: (raw, lang) => raw[lang].blocks,
    start: dir =>
      writeFileSync(
        join(dir, FILE),
        JSON.stringify({ zh: side("zh"), en: side("en") }, null, 2) + "\n",
      ),
    pages: true,
  },
  {
    name: "deck.forge 里的版式",
    file: "deck.forge",
    layout: "lab",
    list: (raw, lang) => raw.layouts.lab[lang],
    start: deckWithLab,
    pages: false,
  },
];

test.each(TARGETS)(
  "随机几十串挪、改大小、换填充、拖线头（$name）：保存后的文件和保存前预览的整页一样，历史一条条撤完回到一开始",
  async target => {
    const dir = tempDir("forge-order-");
    copyDemo(dir);
    deckWithLab(dir);
    writeFileSync(
      join(dir, FILE),
      JSON.stringify({ zh: side("zh"), en: side("en") }, null, 2) + "\n",
    );
    const service = new ForgeService(dir);
    await service.start();
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: req => service.handle(req, "127.0.0.1"),
    });
    const call = async (path: string, body?: unknown) => {
      const res = await fetch(`http://127.0.0.1:${server.port}${path}`, {
        method: body === undefined ? "GET" : "POST",
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { status: res.status, body: (await res.json()) as Raw };
    };
    const text = () => readFileSync(join(dir, target.file), "utf8");
    try {
      for (let seed = 1; seed <= 40; seed++) {
        target.start(dir);
        const start = text();
        const pick = random(seed);
        const ops: Op[] = [];
        let raw = JSON.parse(start);
        for (let k = 0, count = 4 + Math.floor(pick() * 10); k < count; k++) {
          ops.push(nextOp(target, raw, pick, ops.at(-1) ?? null));
          const seen = await call("/api/preview", { file: target.file, ops });
          expect([seed, seen.body.failed]).toEqual([seed, null]);
          raw = seen.body.raw;
        }
        let rev = (await call("/api/edit")).body.revs[target.file];
        let last: string | undefined;
        let previous: Raw | undefined;
        const before = new Map<string, string>();
        for (const o of ops) {
          const now = text();
          const done = await call("/api/edit", {
            ...o,
            file: target.file,
            rev,
            ...(last ? { join: last } : {}),
          });
          expect([seed, done.status]).toEqual([seed, 200]);
          const c = done.body.change;
          rev = done.body.rev;
          if (!c) continue;
          if (c.id !== last && c.op !== "layout")
            expect([seed, kind(c) === kind(previous ?? {}) && previous!.steps.length > 0]).toEqual([
              seed,
              false,
            ]);
          if (!before.has(c.id)) before.set(c.id, now);
          last = c.id;
          previous = c;
        }
        expect([seed, JSON.parse(text())]).toEqual([seed, raw]);
        const changes = (await call("/api/changes")).body.changes as Raw[];
        for (const c of changes.reverse()) {
          expect((await call("/api/undo", {})).status).toBe(200);
          expect([seed, c.id, text()]).toEqual([seed, c.id, before.get(c.id)!]);
        }
        expect([seed, text()]).toEqual([seed, start]);
        writeFileSync(
          join(dir, "review", "changes.json"),
          JSON.stringify({ applied: [], undone: [] }),
        );
      }
    } finally {
      void server.stop(true);
    }
  },
  60000,
);
