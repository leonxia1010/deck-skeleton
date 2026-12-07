import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { deflateSync } from "node:zlib";
import { builtConfig, cleanUp, Deck, locate, makingFor, REPO, spawn, upgrade, type Command, type Done, type Impl, type Server } from "../tests/harness.ts";
import { Chrome, screenshots } from "./chrome.ts";
import { commitAll, copyDeck, deckFromTemplate, realDecks, SAMPLES, sh, stopResidents } from "./decks.ts";
import { diff, digest, masked, masker, type Glyphs, type Item } from "./golden-diff.ts";

type Side = { label: "A" | "B"; impl: Impl; deck: Deck; items: Map<string, Item & { group: string }>; paths: [string, string][] };
type Input = { key: string; name: string; source?: () => string; make?: (side: Side) => Done };
type Row = { 稿子: string; 比的东西: string; 项数: number; 不同: number; 结果: string; 差在哪: string };

const LANGS = "zh-Hans,en";
const FONT_FACE = /@font-face\{font-family:'([^']*)';src:url\(data:font\/woff2;base64,([A-Za-z0-9+/=]+)\) format\('woff2'\);font-weight:([^;]*);font-style:([^;]*);font-display:block\}/g;
const PAGE_FOR = /<!--\s*for:\s*([\w\- ]+?)\s*-->/;

const { values } = parseArgs({
  options: {
    a: { type: "string", default: "python" },
    b: { type: "string", default: "bun" },
    only: { type: "string" },
    samples: { type: "string", default: SAMPLES },
    "build-only": { type: "boolean", default: false },
    "archive-only": { type: "boolean", default: false },
  },
});

const impl = (raw: string): Impl => {
  if (raw !== "python" && raw !== "bun") throw new Error(`--a、--b 只认 python 或 bun，现在是「${raw}」`);
  return raw;
};

if (values["build-only"] && values["archive-only"]) throw new Error("--build-only 和 --archive-only 只能选一个");

const say = (line: string) => console.error(`[${new Date().toTimeString().slice(0, 8)}] ${line}`);

const root = realpathSync(mkdtempSync(join(tmpdir(), "dk-golden-")));
let chrome: Chrome | undefined;

function finish(): void {
  cleanUp();
  stopResidents(root);
  rmSync(root, { recursive: true, force: true, maxRetries: 5 });
}

process.on("SIGINT", () => {
  void chrome?.close();
  finish();
  process.exit(130);
});

function put(side: Side, group: string, name: string, item: Item): void {
  side.items.set(`${group}\u0000${name}`, { ...item, group });
}

function normalize(side: Side, text: string): string {
  return side.paths.reduce((t, [path, label]) => t.replaceAll(pathToFileURL(path).href, `file://${label}`).replaceAll(path, label), text);
}

function putHtml(side: Side, group: string, name: string, text: string): void {
  let k = 0;
  const rest = text.replace(FONT_FACE, (_, family, b64, weight, style) => {
    k += 1;
    put(side, "内嵌字体", `${name} 第${k}个 ${family} ${weight} ${style}`, { kind: "font", data: { css: `${family} ${weight} ${style}`, b64 } });
    return `<字体 ${k}>`;
  });
  put(side, group, name, { kind: "text", data: rest });
}

function putDone(side: Side, name: string, done: Done): void {
  const text = `退出码 ${done.code}\n${done.out}${done.code ? "\n" + done.err : ""}`;
  put(side, "命令输出", name, { kind: "text", data: normalize(side, text).replace(/\d+ KB/g, "<大小> KB") });
}

function putFile(side: Side, base: string, rel: string, group: string): void {
  const path = join(base, rel);
  const raw = readFileSync(path);
  if (rel.endsWith(".pptx")) put(side, "PPTX", rel, { kind: "pptx", data: raw });
  else if (rel.endsWith(".forge")) put(side, group, rel, { kind: "json", data: JSON.parse(normalize(side, raw.toString("utf8"))), tolerance: 0.001 });
  else if (rel.endsWith(".json")) put(side, group, rel, { kind: "json", data: masked(JSON.parse(raw.toString("utf8"))) });
  else if (rel.endsWith(".md")) put(side, group, rel, { kind: "text", data: masker()(raw.toString("utf8")) });
  else if (rel.endsWith(".html") && group !== "源文件") putHtml(side, group, rel, normalize(side, raw.toString("utf8")));
  else put(side, group, rel, { kind: "bytes", data: digest(raw) });
}

function files(dir: string, skip: (rel: string) => boolean): string[] {
  const out: string[] = [];
  const walk = (at: string) => {
    for (const f of readdirSync(at).sort()) {
      const path = join(at, f), rel = relative(dir, path);
      if (skip(rel)) continue;
      if (statSync(path).isDirectory()) walk(path);
      else out.push(rel);
    }
  };
  walk(dir);
  return out;
}

function groupOf(rel: string): string {
  if (rel.startsWith("pages/") || rel.startsWith("assets/") || rel === "master.html" || rel === "theme.css") return "源文件";
  if (rel.endsWith(".pptx")) return "PPTX";
  if (rel.endsWith(".html")) return "成品网页";
  if (rel === "deck.json" || rel.startsWith("review/")) return "设置和记录";
  return "其他文件";
}

function run(side: Side, name: Command, ...args: string[]): Done {
  say(`${side.label} ${side.impl}：${name} ${args.join(" ")}`);
  const done = side.deck.run(name, ...args);
  putDone(side, [name, ...args].join(" "), done);
  return done;
}

async function reply(side: Side, name: string, call: Promise<{ status: number; body: any }>): Promise<any> {
  const r = await call;
  const body = typeof r.body === "string" ? normalize(side, r.body) : masked(JSON.parse(normalize(side, JSON.stringify(r.body))));
  put(side, "接口回复", name, { kind: "json", data: { status: r.status, body: typeof r.body === "string" && /^\d+$/.test(r.body) ? "<mtime>" : body } });
  return r.body;
}

function pageList(deck: Deck): { files: string[]; was: { name: string; hidden: boolean; for: string[] | null; from: null }[] } {
  const names = readdirSync(deck.path("pages")).filter(f => f.endsWith(".html")).sort();
  return {
    files: names,
    was: names.map(f => {
      const head = deck.read(`pages/${f}`).split("<section")[0]!;
      const m = PAGE_FOR.exec(head);
      return { name: f.replace(/^\d+[-_]/, "").slice(0, -5), hidden: head.includes("<!-- hidden -->"), for: m ? m[1]!.split(/\s+/) : null, from: null };
    }),
  };
}

function freeName(base: string, taken: Set<string>): string {
  let name = base;
  for (let k = 2; taken.has(name); k++) name = `${base}-${k}`;
  taken.add(name);
  return name;
}

async function target(s: Server, pages: string[], lang: string) {
  for (const page of pages.slice(1)) {
    const section = await s.section(page, lang);
    for (const tag of ["h2", "h1", "p", "li"])
      for (let nth = 0; ; nth++) {
        let found;
        try {
          found = locate(section, { tag, nth });
        } catch {
          break;
        }
        if (found.at.text.trim().length >= 2 && !found.inner.includes("<")) return { page, ...found };
      }
  }
  throw new Error("找不到能改字的地方");
}

async function settled(s: Server): Promise<void> {
  let last = "", since = Date.now();
  while (Date.now() - since < 800) {
    const now = (await s.get("/api/mtime")).body.mtime;
    if (now !== last) [last, since] = [now, Date.now()];
    await Bun.sleep(50);
  }
}

async function edits(side: Side): Promise<void> {
  const deck = side.deck;
  const cfg = builtConfig(deck.read("index.html"));
  const lang: string = cfg.langs[0], pages: string[] = cfg.pages;
  say(`${side.label} ${side.impl}：本地服务上改稿`);
  const s = await deck.serve();
  const change = async (name: string, call: Promise<{ status: number; body: any }>) => {
    const body = await reply(side, name, call);
    await settled(s);
    return body;
  };
  const hit = await target(s, pages, lang);
  await change("01 改字", s.post("/api/save", { by: "金样", edits: [{ page: hit.page, lang, at: hit.at, html: hit.inner + "改" }] }));
  for (const page of pages) {
    const got = (await s.get(`/api/page?name=${encodeURIComponent(page)}`)).body;
    if (got.notes?.[lang]) continue;
    await change("02 改讲稿", s.post("/api/save", { by: "金样", edits: [{ page, lang, notes: true, text: "", html: "<p>金样讲稿</p>" }] }));
    break;
  }
  const find = hit.at.text.trim().slice(0, 2), to = [...find].reverse().join("");
  await change("03 全部替换（只看）", s.post("/api/replace", { find, to, by: "金样" }));
  const replaced = await change("04 全部替换", s.post("/api/replace", { find, to, by: "金样", write: true }));
  await change("05 拖出血线", s.put("/api/grid", { name: "body-top", value: 333 }));
  const logo = /<[^>]*\bdata-m="([\w-]+)"/.exec(deck.read("master.html").replace(/<!--[\s\S]*?-->/g, ""));
  if (logo) await change("06 拖母版元素", s.put("/api/master", { name: logo[1], box: { x: 1700, y: 980, w: 120 } }));
  const taken = new Set<string>((await s.get("/api/pages")).body.taken);
  const before = pageList(deck);
  const want: any[] = before.was.map(w => ({ ...w }));
  const copied = freeName(`${want[1].name}-2`, taken);
  want[want.length - 2].hidden = true;
  want.splice(1, 0, want.pop());
  want.splice(3, 0, { name: copied, hidden: false, for: null, from: { copy: before.was[1]!.name } });
  want.push({ name: freeName("page", taken), hidden: false, for: null, from: { blank: true } });
  await change("07 隐藏、挪、复制、加空白页", s.post("/api/save", { by: "金样", edits: [], pages: { base: before.files, was: before.was, want } }));
  const middle = pageList(deck);
  await change("08 删一页", s.post("/api/save", { by: "金样", edits: [], pages: { base: middle.files, was: middle.was, want: middle.was.filter(w => w.name !== copied) } }));
  if (replaced.batch) await change("09 撤销全部替换", s.post("/api/undo", { batch: replaced.batch }));
  const changes: any[] = (await s.get("/api/changes")).body.changes;
  await change("10 撤销改字", s.post("/api/undo", { id: changes.find(c => c.kind === "text")?.id }));
  await change("11 撤销删页", s.post("/api/undo", { id: changes[changes.length - 1].id }));
  await reply(side, "12 改动列表", s.get("/api/changes"));
  putHtml(side, "成品网页", "index.html（本地服务重拼的）", normalize(side, deck.read("index.html")));
  await s.stop();
}

function archive(side: Side): void {
  const git = (...args: string[]) => sh(["git", ...args], side.deck.dir).trim();
  const refs = ["HEAD", ...git("for-each-ref", "--format=%(refname)", "refs/deck-archive").split("\n").filter(Boolean)];
  put(side, "存档", "git 树", {
    kind: "json",
    data: Object.fromEntries(refs.map(ref => [ref, git("log", "--format=%T%x09%P%x09%s", ref).split("\n").map(l => {
      const [tree, parents, subject] = l.split("\t");
      return { tree, parents: parents!.split(" ").filter(Boolean).length, subject };
    })])),
  });
}

function withoutShas(value: unknown, shas: Map<string, string>): unknown {
  const label = (sha: string) => shas.get(sha) ?? shas.set(sha, `<存档${shas.size + 1}>`).get(sha)!;
  if (typeof value === "string") return value.replace(/\b[0-9a-f]{40}\b/g, label);
  if (Array.isArray(value)) return value.map(v => withoutShas(v, shas));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).filter(([k]) => k !== "ts").map(([k, v]) => [k, withoutShas(v, shas)]));
  return value;
}

async function archiveFlow(side: Side): Promise<void> {
  const deck = side.deck;
  const pages: string[] = builtConfig(deck.read("index.html")).pages;
  const page = pages[1] ?? pages[0]!;
  say(`${side.label} ${side.impl}：本地服务上留底、比、退回`);
  const s = await deck.serve();
  const shas = new Map<string, string>();
  const step = async (name: string, call: Promise<{ status: number; body: any }>) => {
    const r = await call;
    await settled(s);
    return reply(side, name, Promise.resolve({ status: r.status, body: withoutShas(r.body, shas) })).then(() => r.body);
  };
  const base: string = (await step("01 存档列表（开始）", s.get("/api/archives"))).timeline[0].id;
  const file = deck.pageFile(page);
  deck.write(file, deck.read(file) + "\n<!-- 金样 -->\n");
  await step("02 拖出血线，留底", s.put("/api/grid", { name: "body-top", value: 333 }));
  await step("03 和开始时比", s.post("/api/archive/compare", { id: base }));
  const kept: string = (await step("04 存档列表（比着）", s.get("/api/archives"))).timeline.find((a: any) => a.kept_at === "page-save").id;
  const view = await s.get(`/api/archive/view?id=${base}`);
  put(side, "接口回复", "05 看开始时的样子", { kind: "json", data: { status: view.status } });
  putHtml(side, "存档网页", "开始时的样子", normalize(side, view.body));
  await step("06 退回一页", s.post("/api/archive/restore", { id: base, page }));
  await step("07 再退回同一页", s.post("/api/archive/restore", { id: base, page }));
  deck.write("theme.css", deck.read("theme.css") + "\n/* 金样 */\n");
  await step("08 改了配色以后整份退回到留底那份", s.post("/api/archive/restore", { id: kept }));
  await step("09 停止对比", s.post("/api/archive/compare", { id: null }));
  await step("10 存档列表（结束）", s.get("/api/archives"));
  putHtml(side, "成品网页", "index.html（本地服务重拼的）", normalize(side, deck.read("index.html")));
  await s.stop();
}

async function onePass(input: Input, side: Side, source: string | undefined): Promise<void> {
  const deck = side.deck;
  mkdirSync(join(deck.tmp, "t"), { recursive: true });
  side.paths = [[deck.dir, "<稿子>"], [join(deck.tmp, "t"), "<临时>"], [deck.tmp, "<根>"]];
  if (input.make) putDone(side, "新建", input.make(side));
  else {
    copyDeck(source!, deck.dir);
    say(`${side.label} ${side.impl}：升级骨架`);
    putDone(side, "升级", upgrade(deck.dir, side.impl, deck.env));
  }
  run(side, "build");
  putHtml(side, "成品网页", "index.html（改稿前）", normalize(side, deck.read("index.html")));
  if (values["build-only"]) {
    run(side, "build", "--presenter");
    run(side, "build", "--final");
    run(side, "build", "--version", "internal");
  } else if (values["archive-only"]) await archiveFlow(side);
  else await everythingElse(side);
  files(deck.dir, rel => rel === ".git" || rel === "skeleton").forEach(rel => putFile(side, deck.dir, rel, groupOf(rel)));
  archive(side);
  const cfg = deck.config();
  const output: string = cfg.output || `${input.name}.html`;
  const shown = values["build-only"] ? [output, output.replace(/\.html$/, "") + "-presenter.html", "index.html"] : values["archive-only"] ? [] : [output];
  chrome ??= await Chrome.open(join(root, "chrome"));
  for (const file of shown) {
    say(`${side.label} ${side.impl}：截图 ${file}`);
    for (const shot of await screenshots(chrome, deck.path(file), cfg.langs))
      put(side, "截图", `${file} ${shot.lang} 第${String(shot.page).padStart(2, "0")}页`, { kind: "png", data: shot.png });
  }
}

async function everythingElse(side: Side): Promise<void> {
  await edits(side);
  run(side, "build");
  run(side, "build", "--presenter");
  run(side, "build", "--final");
  run(side, "check");
  say(`${side.label} ${side.impl}：pptx --keep`);
  const pptx = side.deck.run("pptx", "--keep");
  stopResidents(root);
  const kept = /中间文件在 (.+)$/m.exec(pptx.out)?.[1];
  if (kept) side.paths.unshift([kept, "<中间文件>"]);
  putDone(side, "pptx --keep", pptx);
  if (kept) files(kept, rel => rel === "chrome").forEach(rel => putFile(side, kept, rel, ".forge 等中间文件"));
}

function fixturesSource(): string {
  const dir = join(root, "src", "测试稿");
  deckFromTemplate(dir, { title: "测试", langs: LANGS.split(",") });
  for (const f of ["50-pptx.html", "51-pptx-shapes.html"]) copyFileSync(join(REPO, "tests", "fixtures", f), join(dir, "pages", f));
  writeFileSync(join(dir, "assets", "t-photo.png"), photo(800, 200));
  const master = join(dir, "master.html");
  writeFileSync(master, readFileSync(master, "utf8").replace('<!-- <img data-m="logo" src="assets/mark.svg" alt=""> -->', '<img data-m="logo" src="assets/mark.svg" alt="">'));
  commitAll(dir, "金样：测试稿");
  return dir;
}

function templateSource(): string {
  const dir = join(root, "src", "模板");
  deckFromTemplate(dir);
  commitAll(dir, "金样：模板");
  return dir;
}

function photo(w: number, h: number): Buffer {
  const crc = (b: Buffer) => {
    let c = ~0;
    for (const x of b) {
      c ^= x;
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
    return ~c >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc(body), 8 + data.length);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: w }, () => [200, 80, 40]).flat())]);
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

function inputs(): Input[] {
  const real = realDecks(values.samples);
  const missing = ["sample", "round1"].filter(k => !(k in real));
  if (missing.length) say(`真稿子清单 ${values.samples} 里没有 ${missing.join("、")}（或清单不在），这几份不比`);
  const all: Input[] = [
    { key: "demo", name: "示范稿", make: side => spawn(makingFor(side.impl, "new", [side.deck.dir, "--title", "示范稿", "--langs", LANGS]), side.deck.tmp, side.deck.env) },
    { key: "template", name: "模板", source: templateSource },
    { key: "fixtures", name: "测试稿", source: fixturesSource },
    ...Object.entries(real).map(([key, path]) => ({ key, name: basename(path), source: () => path })),
  ];
  const only = values.only?.split(",");
  return only ? all.filter(i => only.includes(i.key)) : all;
}

async function glyphsOf(sides: Side[]): Promise<Map<string, Glyphs>> {
  const fonts = [...new Set(sides.flatMap(s => [...s.items.values()].flatMap(i => (i.kind === "font" ? [i.data.b64] : []))))];
  if (!fonts.length) return new Map();
  const r = Bun.spawnSync(["python3", "-I", join(import.meta.dir, "font_bridge.py")], { stdin: Buffer.from(JSON.stringify(fonts)) });
  if (r.exitCode !== 0) throw new Error(`读字体失败：${r.stderr.toString()}`);
  const parsed = JSON.parse(r.stdout.toString()) as Glyphs[];
  return new Map(fonts.map((f, k) => [f, parsed[k]!]));
}

function compare(key: string, a: Side, b: Side, glyphs: Map<string, Glyphs>): { rows: Row[]; details: string[] } {
  const groups = new Map<string, { count: number; diffs: string[]; notes: Set<string> }>();
  for (const id of [...new Set([...a.items.keys(), ...b.items.keys()])]) {
    const x = a.items.get(id), y = b.items.get(id);
    const group = (x ?? y)!.group, name = id.split("\u0000")[1]!;
    const g = groups.get(group) ?? { count: 0, diffs: [], notes: new Set() };
    g.count += 1;
    if (!x || !y) g.diffs.push(`${name}：只有 ${x ? "A" : "B"} 有`);
    else {
      const d = diff(x, y, glyphs);
      if (d.diff) g.diffs.push(`${name}：${d.diff}`);
      if (d.note) g.notes.add(d.note);
    }
    groups.set(group, g);
  }
  const rows = [...groups].map(([group, g]) => ({
    稿子: key, 比的东西: group, 项数: g.count, 不同: g.diffs.length,
    结果: g.diffs.length ? "不同" : "一致", 差在哪: g.diffs.length ? g.diffs[0]!.slice(0, 120) : [...g.notes].join("、"),
  }));
  return { rows, details: [...groups].flatMap(([group, g]) => g.diffs.map(d => `${key} ${group} ${d}`)) };
}

async function main(): Promise<number> {
  const [implA, implB] = [impl(values.a!), impl(values.b!)];
  say(`A=${implA}，B=${implB}，临时目录 ${root}`);
  const rows: Row[] = [], details: string[] = [];
  for (const input of inputs()) {
    const sides = (["A", "B"] as const).map((label, k): Side => {
      const tmp = join(root, input.key, label);
      mkdirSync(tmp, { recursive: true });
      return { label, impl: k ? implB : implA, deck: new Deck(join(tmp, input.name), tmp, k ? implB : implA), items: new Map(), paths: [] };
    });
    const source = input.source?.();
    for (const side of sides) await onePass(input, side, source);
    const out = compare(input.key, sides[0]!, sides[1]!, await glyphsOf(sides));
    rows.push(...out.rows);
    details.push(...out.details);
    rmSync(join(root, input.key), { recursive: true, force: true, maxRetries: 5 });
  }
  console.table(rows);
  details.slice(0, 40).forEach(d => console.log(d));
  if (details.length > 40) console.log(`……另有 ${details.length - 40} 处`);
  console.log(details.length ? `共 ${details.length} 处不同` : "全部一致");
  return details.length ? 1 : 0;
}

let code = 1;
try {
  code = await main();
} finally {
  await chrome?.close();
  finish();
}
process.exit(code);
