import { createHash } from "node:crypto";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { deflateSync } from "node:zlib";
import * as hb from "harfbuzzjs";
import { decompress } from "wawoff2";
import { isElement, textOf, tree, walk, type Element } from "../src/deck/html.ts";
import { norm } from "../src/deck/text.ts";
import {
  builtConfig,
  cleanUp,
  commandFor,
  Deck,
  locate,
  REPO,
  spawn,
  upgrade,
  type At,
  type Command,
  type Done,
  type Server,
} from "../tests/harness.ts";
import { openChrome, screenshots, type Chrome } from "./chrome.ts";
import {
  commitAll,
  copyDeck,
  deckFromTemplate,
  realDecks,
  SAMPLES,
  sh,
  sourceAt,
  stopResidents,
} from "./decks.ts";
import { diff, digest, masked, masker, type Glyphs, type Item } from "./golden-diff.ts";

type Side = {
  label: "A" | "B";
  ref: string;
  deck: Deck;
  items: Map<string, Item & { group: string }>;
  paths: [string, string][];
};
type Input = { key: string; name: string; source?: () => string; make?: (side: Side) => Done };
type Row = {
  稿子: string;
  比的东西: string;
  项数: number;
  不同: number;
  结果: string;
  差在哪: string;
};

const LANGS = "zh-Hans,en";
const FONT_FACE =
  /@font-face\{font-family:'([^']*)';src:url\(data:font\/woff2;base64,([A-Za-z0-9+/=]+)\) format\('woff2'\);font-weight:([^;]*);font-style:([^;]*);font-display:block\}/g;
const PAGE_FOR = /<!--\s*for:\s*([\w\- ]+?)\s*-->/;

const { values } = parseArgs({
  options: {
    a: { type: "string", default: "HEAD" },
    b: { type: "string", default: "." },
    only: { type: "string" },
    samples: { type: "string", default: SAMPLES },
    "build-only": { type: "boolean", default: false },
    "archive-only": { type: "boolean", default: false },
    "edit-only": { type: "boolean", default: false },
    "pages-only": { type: "boolean", default: false },
  },
});

const ONLY = (["build", "archive", "edit", "pages"] as const).filter(
  flow => values[`${flow}-only`],
);
if (ONLY.length > 1)
  throw new Error("--build-only、--archive-only、--edit-only、--pages-only 只能选一个");
type Flow = (typeof ONLY)[number] | "full";
const FLOWS: Flow[] = ONLY.length ? ONLY : ["full", "archive", "edit", "pages"];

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
  return side.paths.reduce(
    (t, [path, label]) =>
      t.replaceAll(pathToFileURL(path).href, `file://${label}`).replaceAll(path, label),
    text,
  );
}

function putHtml(side: Side, group: string, name: string, text: string): void {
  let k = 0;
  const rest = text.replace(FONT_FACE, (_, family, b64, weight, style) => {
    k += 1;
    put(side, "内嵌字体", `${name} 第${k}个 ${family} ${weight} ${style}`, {
      kind: "font",
      data: { css: `${family} ${weight} ${style}`, b64 },
    });
    return `<字体 ${k}>`;
  });
  put(side, group, name, { kind: "text", data: rest });
}

function putDone(side: Side, name: string, done: Done): void {
  const text = `退出码 ${done.code}\n${done.out}${done.code ? "\n" + done.err : ""}`;
  put(side, "命令输出", name, {
    kind: "text",
    data: normalize(side, text).replace(/\d+ KB/g, "<大小> KB"),
  });
}

function putFile(side: Side, base: string, rel: string, group: string): void {
  const path = join(base, rel);
  const raw = readFileSync(path);
  if (rel.endsWith(".pptx")) put(side, "PPTX", rel, { kind: "pptx", data: raw });
  else if (rel.endsWith(".forge"))
    put(side, group, rel, {
      kind: "json",
      data: JSON.parse(normalize(side, raw.toString("utf8"))),
      tolerance: 0.001,
    });
  else if (rel.endsWith(".json"))
    put(side, group, rel, { kind: "json", data: masked(JSON.parse(raw.toString("utf8"))) });
  else if (rel.endsWith(".md"))
    put(side, group, rel, { kind: "text", data: masker()(raw.toString("utf8")) });
  else if (rel.endsWith(".html") && group !== "源文件")
    putHtml(side, group, rel, normalize(side, raw.toString("utf8")));
  else put(side, group, rel, { kind: "bytes", data: digest(raw) });
}

function files(dir: string, skip: (rel: string) => boolean): string[] {
  const out: string[] = [];
  const walk = (at: string) => {
    for (const f of readdirSync(at).sort()) {
      const path = join(at, f),
        rel = relative(dir, path);
      if (skip(rel)) continue;
      if (statSync(path).isDirectory()) walk(path);
      else out.push(rel);
    }
  };
  walk(dir);
  return out;
}

function groupOf(rel: string): string {
  if (
    rel.startsWith("pages/") ||
    rel.startsWith("assets/") ||
    rel === "master.html" ||
    rel === "tokens.css" ||
    rel === "theme.css"
  )
    return "源文件";
  if (rel.endsWith(".pptx")) return "PPTX";
  if (rel.endsWith(".html")) return "成品网页";
  if (rel === "deck.json" || rel.startsWith("review/")) return "设置和记录";
  return "其他文件";
}

function run(side: Side, name: Command, ...args: string[]): Done {
  say(`${side.label} ${side.ref}：${name} ${args.join(" ")}`);
  const done = side.deck.run(name, ...args);
  putDone(side, [name, ...args].join(" "), done);
  return done;
}

async function reply(
  side: Side,
  name: string,
  call: Promise<{ status: number; body: any }>,
): Promise<any> {
  const r = await call;
  const body =
    typeof r.body === "string"
      ? normalize(side, r.body)
      : masked(JSON.parse(normalize(side, JSON.stringify(r.body))));
  put(side, "接口回复", name, {
    kind: "json",
    data: {
      status: r.status,
      body: typeof r.body === "string" && /^\d+$/.test(r.body) ? "<mtime>" : body,
    },
  });
  return r.body;
}

function pageList(deck: Deck): {
  files: string[];
  was: { name: string; hidden: boolean; for: string[] | null; from: null }[];
} {
  const names = readdirSync(deck.path("pages"))
    .filter(f => f.endsWith(".html"))
    .sort();
  return {
    files: names,
    was: names.map(f => {
      const head = deck.read(`pages/${f}`).split("<section")[0]!;
      const m = PAGE_FOR.exec(head);
      return {
        name: f.replace(/^\d+[-_]/, "").slice(0, -5),
        hidden: head.includes("<!-- hidden -->"),
        for: m ? m[1]!.split(/\s+/) : null,
        from: null,
      };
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
        if (found.at.text.trim().length >= 2 && !found.inner.includes("<"))
          return { page, ...found };
      }
  }
  throw new Error("找不到能改字的地方");
}

async function settled(s: Server, body: any): Promise<void> {
  const token = typeof body?.token === "string" ? body.token : null;
  const deadline = Date.now() + 60_000;
  while (token) {
    const now = (await s.get("/api/mtime")).body;
    if (now.error || now.tokens?.includes(token)) break;
    if (Date.now() > deadline) throw new Error(`等保存 ${token} 之后的重拼超过 60 秒`);
    await Bun.sleep(50);
  }
  let last = "",
    since = Date.now();
  while (Date.now() - since < 800) {
    const now = (await s.get("/api/mtime")).body.mtime;
    if (now !== last) [last, since] = [now, Date.now()];
    await Bun.sleep(50);
  }
}

async function edits(side: Side): Promise<void> {
  const deck = side.deck;
  const cfg = builtConfig(deck.read("index.html"));
  const lang: string = cfg.langs[0],
    pages: string[] = cfg.pages;
  say(`${side.label} ${side.ref}：本地服务上改稿`);
  const s = await deck.serve();
  const change = async (name: string, call: Promise<{ status: number; body: any }>) => {
    const body = await reply(side, name, call);
    await settled(s, body);
    return body;
  };
  const hit = await target(s, pages, lang);
  await change(
    "01 改字",
    s.post("/api/save", {
      by: "金样",
      edits: [{ page: hit.page, lang, at: hit.at, html: hit.inner + "改" }],
    }),
  );
  for (const page of pages) {
    const got = (await s.get(`/api/page?name=${encodeURIComponent(page)}`)).body;
    if (got.notes?.[lang]) continue;
    await change(
      "02 改讲稿",
      s.post("/api/save", {
        by: "金样",
        edits: [{ page, lang, notes: true, text: "", html: "<p>金样讲稿</p>" }],
      }),
    );
    break;
  }
  const find = hit.at.text.trim().slice(0, 2),
    to = [...find].reverse().join("");
  await change("03 全部替换（只看）", s.post("/api/replace", { find, to, by: "金样" }));
  const replaced = await change(
    "04 全部替换",
    s.post("/api/replace", { find, to, by: "金样", write: true }),
  );
  await change("05 拖出血线", s.put("/api/grid", { name: "body-top", value: 333 }));
  const logo = /<[^>]*\bdata-m="([\w-]+)"/.exec(
    deck.read("master.html").replace(/<!--[\s\S]*?-->/g, ""),
  );
  if (logo)
    await change(
      "06 拖母版元素",
      s.put("/api/master", { name: logo[1], box: { x: 1700, y: 980, w: 120 } }),
    );
  const taken = new Set<string>((await s.get("/api/pages")).body.taken);
  const before = pageList(deck);
  const want: any[] = before.was.map(w => ({ ...w }));
  const copied = freeName(`${want[1].name}-2`, taken);
  want[want.length - 2].hidden = true;
  want.splice(1, 0, want.pop());
  want.splice(3, 0, {
    name: copied,
    hidden: false,
    for: null,
    from: { copy: before.was[1]!.name },
  });
  want.push({ name: freeName("page", taken), hidden: false, for: null, from: { blank: true } });
  await change(
    "07 隐藏、挪、复制、加空白页",
    s.post("/api/save", {
      by: "金样",
      edits: [],
      pages: { base: before.files, was: before.was, want },
    }),
  );
  const middle = pageList(deck);
  await change(
    "08 删一页",
    s.post("/api/save", {
      by: "金样",
      edits: [],
      pages: {
        base: middle.files,
        was: middle.was,
        want: middle.was.filter(w => w.name !== copied),
      },
    }),
  );
  if (replaced.batch)
    await change("09 撤销全部替换", s.post("/api/undo", { batch: replaced.batch }));
  const changes: any[] = (await s.get("/api/changes")).body.changes;
  await change(
    "10 撤销改字",
    s.post("/api/undo", { id: changes.find(c => c.kind === "text")?.id }),
  );
  await change("11 撤销删页", s.post("/api/undo", { id: changes[changes.length - 1].id }));
  await reply(side, "12 改动列表", s.get("/api/changes"));
  putHtml(
    side,
    "成品网页",
    "index.html（本地服务重拼的）",
    normalize(side, deck.read("index.html")),
  );
  await s.stop();
}

function archive(side: Side): void {
  const git = (...args: string[]) => sh(["git", ...args], side.deck.dir).trim();
  const refs = [
    "HEAD",
    ...git("for-each-ref", "--format=%(refname)", "refs/deck-archive").split("\n").filter(Boolean),
  ];
  put(side, "存档", "git 树", {
    kind: "json",
    data: Object.fromEntries(
      refs.map(ref => [
        ref,
        git("log", "--format=%T%x09%P%x09%s", ref)
          .split("\n")
          .map(l => {
            const [tree, parents, subject] = l.split("\t");
            return { tree, parents: parents!.split(" ").filter(Boolean).length, subject };
          }),
      ]),
    ),
  });
}

function withoutShas(value: unknown, shas: Map<string, string>): unknown {
  const label = (sha: string) => shas.get(sha) ?? shas.set(sha, `<存档${shas.size + 1}>`).get(sha)!;
  if (typeof value === "string") return value.replace(/\b[0-9a-f]{40}\b/g, label);
  if (Array.isArray(value)) return value.map(v => withoutShas(v, shas));
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .filter(([k]) => k !== "ts")
        .map(([k, v]) => [k, withoutShas(v, shas)]),
    );
  return value;
}

async function archiveFlow(side: Side): Promise<void> {
  const deck = side.deck;
  const pages: string[] = builtConfig(deck.read("index.html")).pages;
  const page = pages[1] ?? pages[0]!;
  say(`${side.label} ${side.ref}：本地服务上留底、比、退回`);
  const s = await deck.serve();
  const shas = new Map<string, string>();
  const step = async (name: string, call: Promise<{ status: number; body: any }>) => {
    const r = await call;
    await settled(s, r.body);
    return reply(
      side,
      name,
      Promise.resolve({ status: r.status, body: withoutShas(r.body, shas) }),
    ).then(() => r.body);
  };
  const base: string = (await step("01 存档列表（开始）", s.get("/api/archives"))).timeline[0].id;
  const file = deck.pageFile(page);
  deck.write(file, deck.read(file) + "\n<!-- 金样 -->\n");
  await step("02 拖出血线，留底", s.put("/api/grid", { name: "body-top", value: 333 }));
  await step("03 和开始时比", s.post("/api/archive/compare", { id: base }));
  const kept: string = (await step("04 存档列表（比着）", s.get("/api/archives"))).timeline.find(
    (a: any) => a.kept_at === "page-save",
  ).id;
  const view = await s.get(`/api/archive/view?id=${base}`);
  put(side, "接口回复", "05 看开始时的样子", { kind: "json", data: { status: view.status } });
  putHtml(side, "存档网页", "开始时的样子", normalize(side, view.body));
  await step("06 退回一页", s.post("/api/archive/restore", { id: base, page }));
  await step("07 再退回同一页", s.post("/api/archive/restore", { id: base, page }));
  deck.write("theme.css", deck.read("theme.css") + "\n/* 金样 */\n");
  await step("08 改了配色以后整份退回到留底那份", s.post("/api/archive/restore", { id: kept }));
  await step("09 停止对比", s.post("/api/archive/compare", { id: null }));
  await step("10 存档列表（结束）", s.get("/api/archives"));
  putHtml(
    side,
    "成品网页",
    "index.html（本地服务重拼的）",
    normalize(side, deck.read("index.html")),
  );
  await s.stop();
}

type Spot = { page: string; at: At; inner: string; tag: string; nth: number };

function stampedOf(section: string, ...tags: string[]) {
  const top = tree(section).children.find(isElement);
  const all = top ? [...walk(top)].filter(n => n.attrs.some(([k]) => k === "data-e")) : [];
  return tags.map(tag => all.filter(n => n.tag === tag));
}

async function spotsOf(s: Server, page: string, lang: string, tag: string): Promise<Spot[]> {
  const section = await s.section(page, lang);
  return stampedOf(section, tag)[0]!.map((_, nth) => ({
    page,
    tag,
    nth,
    ...locate(section, { tag, nth }),
  }));
}

async function first(
  s: Server,
  pages: string[],
  lang: string,
  tags: string[],
  ok: (x: Spot) => boolean = () => true,
): Promise<Spot | null> {
  for (const tag of tags)
    for (const page of pages)
      for (const x of await spotsOf(s, page, lang, tag)) if (ok(x)) return x;
  return null;
}

async function again(s: Server, x: Spot, lang: string): Promise<Spot> {
  return { ...x, ...locate(await s.section(x.page, lang), { tag: x.tag, nth: x.nth }) };
}

async function listsOf(
  s: Server,
  page: string,
  lang: string,
  parentTag: string,
  childTag: string,
): Promise<{ at: At; kids: At[] }[]> {
  const section = await s.section(page, lang);
  const [parents, children] = stampedOf(section, parentTag, childTag) as [Element[], Element[]];
  return parents.map((p, nth) => ({
    at: locate(section, { tag: parentTag, nth }).at,
    kids: children.flatMap((c, k) =>
      c.parent === p ? [locate(section, { tag: childTag, nth: k }).at] : [],
    ),
  }));
}

async function firstList(
  s: Server,
  pages: string[],
  lang: string,
  parentTag: string,
  childTag: string,
  least: number,
) {
  for (const page of pages) {
    const nth = (await listsOf(s, page, lang, parentTag, childTag)).findIndex(
      l => l.kids.length >= least,
    );
    if (nth >= 0) return { page, nth, parentTag };
  }
  return null;
}

async function editFlow(side: Side): Promise<void> {
  const deck = side.deck;
  const cfg = builtConfig(deck.read("index.html"));
  const langs: string[] = cfg.langs,
    lang = langs[0]!,
    pages: string[] = cfg.pages;
  const others = langs.slice(1);
  say(`${side.label} ${side.ref}：本地服务上只走改稿`);
  const s = await deck.serve();
  const step = async (name: string, call: Promise<{ status: number; body: any }>) => {
    const body = await reply(side, name, call);
    await settled(s, body);
    return body;
  };
  const save = (name: string, ...edits: unknown[]) =>
    step(name, s.post("/api/save", { by: "金样", edits }));
  const undo = (name: string, body: unknown) => step(name, s.post("/api/undo", body));
  const recorded = async (): Promise<any[]> => (await s.get("/api/changes")).body.changes;
  const notesOf = async (page: string): Promise<string> =>
    (await s.get(`/api/page?name=${encodeURIComponent(page)}`)).body.notes?.[lang] ?? "";
  const plainOf = (html: string) => norm(textOf(tree(html)));

  const hit = await first(
    s,
    pages.slice(1),
    lang,
    ["h2", "h1", "p", "li"],
    x => x.at.text.trim().length >= 2 && !x.inner.includes("<"),
  );
  if (!hit) throw new Error("找不到能改字的地方");
  await save("01 改字", { page: hit.page, lang, at: hit.at, html: hit.inner + "改" });
  const edited = await again(s, hit, lang);
  await save("02 同一段再改一次", {
    page: hit.page,
    lang,
    at: edited.at,
    html: edited.inner + "<b>二</b>",
  });
  const twice = await again(s, hit, lang);
  await save("03 交了没变的字", { page: hit.page, lang, at: twice.at, html: twice.inner });
  await save("04 字对不上", {
    page: hit.page,
    lang,
    at: { ...twice.at, text: "对不上的字" },
    html: "x",
  });
  await save("05 页面不在", { page: "没有这一页", lang, at: twice.at, html: "x" });

  let bare: string | undefined, noted: string | undefined;
  for (const page of pages) {
    if (await notesOf(page)) noted ??= page;
    else bare ??= page;
  }
  if (bare) {
    await save("06 加讲稿", {
      page: bare,
      lang,
      notes: true,
      text: "",
      html: "<p>金样讲稿</p><div>第二段&nbsp;字</div>",
    });
    await save("07 删讲稿", {
      page: bare,
      lang,
      notes: true,
      text: plainOf(await notesOf(bare)),
      html: "",
    });
  }
  if (noted) {
    await save("08 改讲稿", {
      page: noted,
      lang,
      notes: true,
      text: plainOf(await notesOf(noted)),
      html: "<p>金样改过的讲稿</p>",
    });
    await save("09 讲稿对不上", {
      page: noted,
      lang,
      notes: true,
      text: "对不上的讲稿",
      html: "<p>x</p>",
    });
  }

  const find = hit.at.text.trim().slice(0, 2),
    to = [...find].reverse().join("");
  await step("10 全部替换（只看）", s.post("/api/replace", { find, to, by: "金样" }));
  const replaced = await step(
    "11 全部替换",
    s.post("/api/replace", { find, to, by: "金样", langs: [lang], write: true }),
  );
  await step("12 替换成空白", s.post("/api/replace", { find, to: "  " }));

  const block = await first(s, pages.slice(1), lang, ["p", "h2", "li"], x => x.page !== hit.page);
  if (block) {
    const box = async (name: string, value: unknown, more: object = {}) =>
      save(name, {
        page: block.page,
        lang,
        at: (await again(s, block, lang)).at,
        box: value,
        ...more,
      });
    await box("13 挪位置", { left: "40px", top: "100px" });
    await box("14 改大小", { width: "50%" });
    await box("15 换填充（rgb 写法）", { background: "rgb(10, 20, 30)" }, { synced: others });
    await box("16 半透明填充", { background: "rgba(10, 20, 30, .5)" });
    await box("17 去掉横坐标", { left: null });
    await box("18 定住位置", { position: "absolute" });
    await box("19 位置写错", { left: "40" });
  }

  const img = await first(s, pages, lang, ["img"]);
  if (img) {
    const data = "data:image/png;base64," + photo(4, 4).toString("base64");
    await save("20 换图", {
      page: img.page,
      lang,
      at: img.at,
      image: { name: "新 标志.PNG", data },
    });
    await save("21 同一张图再换一次", {
      page: img.page,
      lang,
      at: (await again(s, img, lang)).at,
      image: { name: "新 标志.PNG", data },
    });
    await save("22 选的不是图片", {
      page: img.page,
      lang,
      at: (await again(s, img, lang)).at,
      image: { name: "a.txt", data: "data:text/plain;base64,aGk=" },
    });
  }

  const ul = await firstList(s, pages, lang, "ul", "li", 2);
  if (ul) {
    const list = async () => (await listsOf(s, ul.page, lang, "ul", "li"))[ul.nth]!;
    let l = await list();
    await save("23 列表调顺序", {
      page: ul.page,
      lang,
      at: l.at,
      kids: [...l.kids].reverse().map(at => ({ at })),
    });
    l = await list();
    await save("24 列表加一条", {
      page: ul.page,
      lang,
      at: l.at,
      kids: [...l.kids.map(at => ({ at })), { like: l.kids.at(-1), html: "金样新加的一条" }],
      synced: others,
    });
    l = await list();
    await save("25 列表删一条", {
      page: ul.page,
      lang,
      at: l.at,
      kids: l.kids.slice(1).map(at => ({ at })),
    });
  }
  const table =
    (await firstList(s, pages, lang, "tbody", "tr", 1)) ??
    (await firstList(s, pages, lang, "table", "tr", 1));
  if (table) {
    const t = (await listsOf(s, table.page, lang, table.parentTag, "tr"))[table.nth]!;
    await save("26 表格加一行", {
      page: table.page,
      lang,
      at: t.at,
      kids: [...t.kids.map(at => ({ at })), { like: t.kids.at(-1), cells: ["金样", null] }],
    });
  }

  const marked = await first(
    s,
    pages.slice(1),
    lang,
    ["ul", "p"],
    x => x.page !== hit.page && x.page !== block?.page,
  );
  let tied: string | null = null;
  if (marked) {
    const twin = others.length ? await again(s, marked, others[0]!).catch(() => null) : null;
    if (twin) {
      await save(
        "27 两种语言一起标版本",
        {
          page: marked.page,
          lang,
          at: (await again(s, marked, lang)).at,
          for: ["internal"],
          synced: [others[0]],
          tie: "金样|mark|1",
        },
        {
          page: marked.page,
          lang: others[0],
          at: twin.at,
          for: ["internal"],
          synced: [lang],
          tie: "金样|mark|1",
        },
      );
      tied = (await recorded()).at(-1)?.batch ?? null;
    } else
      await save("27 标版本", {
        page: marked.page,
        lang,
        at: (await again(s, marked, lang)).at,
        for: ["internal"],
      });
    await save("28 不认识的人", {
      page: marked.page,
      lang,
      at: (await again(s, marked, lang)).at,
      for: ["没有这类人"],
    });
  }

  const cut = await first(
    s,
    pages.slice(1),
    lang,
    ["p", "div"],
    x => x.page !== marked?.page && x.page !== block?.page && x.page !== ul?.page,
  );
  if (cut) {
    const later = (await spotsOf(s, cut.page, lang, "p")).at(-1) ?? cut;
    const state = {
      v: 2,
      pages: {
        [cut.page]: {
          marks: [
            { id: "m1", lang, kind: "text", quote: later.at.text.slice(0, 10), at: later.at },
            { id: "m2", lang, kind: "box", at: cut.at },
          ],
        },
      },
    };
    await step("29 写批注", s.put("/api/review", { state, md: "" }));
    await step("30 批注位置（分开写之前）", s.get("/api/review"));
    await save("31 两版分开写", {
      page: cut.page,
      lang,
      at: (await again(s, cut, lang)).at,
      split: "internal",
    });
    await step("32 批注位置（分开写之后）", s.get("/api/review"));
  }

  const all = await recorded();
  if (replaced.batch) await undo("33 撤销全部替换", { batch: replaced.batch });
  const text = all.find(c => c.kind === "text" && c.steps?.length);
  if (text) {
    await undo("34 撤销改字的上一步", { id: text.id, step: true });
    await undo("35 撤销改字整条", { id: text.id });
    await undo("36 再撤一次同一条", { id: text.id });
  }
  for (const [k, c] of all
    .filter(c => c.kind === "kids")
    .reverse()
    .entries())
    await undo(`37 撤销加删 第${k + 1}条`, { id: c.id });
  const boxDone = all.find(c => c.kind === "box");
  if (boxDone) await undo("38 撤销挪位置", { id: boxDone.id });
  if (tied) await undo("39 撤销一起标的版本", { batch: tied });
  const split = all.find(c => c.kind === "split");
  if (split) await undo("40 撤销两版分开写", { id: split.id });
  await undo("41 撤销不在记录里的", { id: "e0" });
  await undo("42 撤销不在记录里的一批", { batch: "b0" });
  await step("43 改动列表", s.get("/api/changes"));
  await step("44 批注位置", s.get("/api/review"));
  putHtml(
    side,
    "成品网页",
    "index.html（本地服务重拼的）",
    normalize(side, deck.read("index.html")),
  );
  await s.stop();
}

type Listed = ReturnType<typeof pageList>;
type Wanted = {
  name: string;
  hidden: boolean;
  for: string[] | null;
  from: { copy: string } | { blank: true } | null;
};

function moved<T>(list: T[], from: number, to: number): T[] {
  const [item] = list.splice(from, 1);
  list.splice(to, 0, item!);
  return list;
}

function changed(list: Wanted[], name: string, more: Partial<Wanted>): Wanted[] {
  return list.map(w => (w.name === name ? { ...w, ...more } : w));
}

async function pagesFlow(side: Side): Promise<void> {
  const deck = side.deck;
  const cfg = builtConfig(deck.read("index.html"));
  const langs: string[] = cfg.langs,
    lang = langs[0]!;
  say(`${side.label} ${side.ref}：本地服务上只走页面操作`);
  const s = await deck.serve();
  const shas = new Map<string, string>();
  const step = async (name: string, call: Promise<{ status: number; body: any }>) => {
    const r = await call;
    await settled(s, r.body);
    await reply(side, name, Promise.resolve({ status: r.status, body: withoutShas(r.body, shas) }));
    return r.body;
  };
  const save = (
    name: string,
    change: (list: Wanted[]) => Wanted[],
    more: { edits?: unknown[]; from?: Listed } = {},
  ) => {
    const now = more.from ?? pageList(deck);
    const want = change(now.was.map(w => ({ ...w })));
    return step(
      name,
      s.post("/api/save", {
        by: "金样",
        edits: more.edits ?? [],
        pages: { base: now.files, was: now.was, want },
      }),
    );
  };
  const at = (name: string) => pageList(deck).was.findIndex(w => w.name === name);

  const taken = new Set<string>((await step("01 用过的名字", s.get("/api/pages"))).taken);
  const start = pageList(deck).was.map(w => w.name);
  const [a, b, c] = [start[1]!, start[2]!, start[3]!];
  await save("02 隐藏一页", l => changed(l, a, { hidden: true }));
  await save("03 取消隐藏", l => changed(l, a, { hidden: false }));
  await save("04 整页只给自己人", l => changed(l, b, { for: ["internal"] }));
  await save("05 整页改回都给", l => changed(l, b, { for: null }));
  await save("06 挪一页", l => moved(l, at(a), at(a) + 2));
  await save("07 同一页再挪一次", l => moved(l, at(a), at(a) + 1));
  await save("08 几页一起挪到最前", l => {
    const front = [l[2]!, l[4]!];
    return [...front, ...l.filter(w => !front.includes(w))];
  });
  const copied = freeName(`${a}-2`, taken),
    blank = freeName("page", taken);
  const hit = await first(
    s,
    [a],
    lang,
    ["h2", "h1", "p", "li"],
    x => x.at.text.trim().length >= 2 && !x.inner.includes("<"),
  );
  await save(
    "09 复制一页，新页上改字",
    l => {
      l.splice(at(a) + 1, 0, { name: copied, hidden: false, for: null, from: { copy: a } });
      return l;
    },
    { edits: hit ? [{ page: copied, lang, at: hit.at, html: hit.inner + "改" }] : [] },
  );
  await save("10 新建空白页", l => {
    l.splice(1, 0, { name: blank, hidden: false, for: null, from: { blank: true } });
    return l;
  });
  await save("11 删一页", l => l.filter(w => w.name !== c));
  const kept: string = (await step("12 存档列表", s.get("/api/archives"))).timeline.find(
    (x: any) => x.kept_at === "before-page-ops",
  ).id;
  await step("13 存档里删掉的页", s.get(`/api/archive/pages?id=${kept}`));
  await step(
    "14 从存档退回删掉的页",
    s.post("/api/archive/restore", { id: kept, page: c, deleted: true }),
  );
  await step("15 再退回一次", s.post("/api/archive/restore", { id: kept, page: c, deleted: true }));
  await step("16 存档编号不对", s.get("/api/archive/pages?id=0"));

  await save("17 不让存：最后一页也删", () => []);
  await save("18 不让存：全部隐藏", l => l.map(w => ({ ...w, hidden: true })));
  await save("19 不让存：名字用过了", l => [
    ...l.filter(w => w.name !== a),
    { name: a, hidden: false, for: null, from: { blank: true } },
  ]);
  await save("20 不让存：要复制的页不在", l => [
    ...l,
    { name: freeName("gone", taken), hidden: false, for: null, from: { copy: "没有这一页" } },
  ]);
  const loaded = pageList(deck);
  deck.write("pages/99-golden-extra.html", deck.read(`pages/${loaded.files[1]}`));
  await save("21 载入后多了一页", l => moved(l, 1, 0), { from: loaded });
  deck.remove("pages/99-golden-extra.html");
  const again = pageList(deck),
    other = `pages/${again.files[2]}`,
    text = deck.read(other);
  deck.write(other, "<!-- hidden -->\n" + text);
  await save("22 载入后别处隐藏了", l => moved(l, 1, 0), { from: again });
  deck.write(other, text);
  deck.write(
    "pages/98-golden-half.html",
    `<!-- hidden -->\n<section class="slide" lang="${lang}">\n</section>\n`,
  );
  await save("23 缺语言的页取消隐藏", l => changed(l, "golden-half", { hidden: false }));
  deck.remove(deck.pageFile("golden-half"));
  const locked = deck.path(`pages/${pageList(deck).files[1]}`);
  sh(["chflags", "uchg", locked], deck.dir);
  try {
    await save("24 改文件名出错，全部退回", l => moved(l, 2, 0));
  } finally {
    sh(["chflags", "nouchg", locked], deck.dir);
  }
  const twin = `pages/97-${a}.html`;
  deck.write(twin, deck.read(`pages/${pageList(deck).files[0]}`));
  await save("25 两页同名", l => changed(l, a, { hidden: true }));
  deck.remove(twin);

  const all: any[] = (await step("26 改动列表", s.get("/api/changes"))).changes;
  for (const [k, x] of all
    .filter(x =>
      ["hide", "unhide", "delete", "reorder", "copy", "new", "page-for"].includes(x.kind),
    )
    .reverse()
    .entries()) {
    await step(
      `27 撤销第${String(k + 1).padStart(2, "0")}条 ${x.kind}`,
      s.post("/api/undo", { id: x.id }),
    );
  }
  await step("28 用过的名字（结束）", s.get("/api/pages"));
  await step("29 改动列表（结束）", s.get("/api/changes"));
  putHtml(
    side,
    "成品网页",
    "index.html（本地服务重拼的）",
    normalize(side, deck.read("index.html")),
  );
  await s.stop();
}

async function onePass(
  input: Input,
  side: Side,
  source: string | undefined,
  flow: Flow,
): Promise<void> {
  const deck = side.deck;
  mkdirSync(join(deck.tmp, "t"), { recursive: true });
  side.paths = [
    [deck.dir, "<稿子>"],
    [join(deck.tmp, "t"), "<临时>"],
    [deck.tmp, "<根>"],
  ];
  if (input.make) putDone(side, "新建", input.make(side));
  else {
    copyDeck(source!, deck.dir);
    say(`${side.label} ${side.ref}：升级骨架`);
    putDone(side, "升级", upgrade(deck.dir, deck.env, deck.cli));
  }
  run(side, "build");
  putHtml(side, "成品网页", "index.html（改稿前）", normalize(side, deck.read("index.html")));
  if (flow === "build") {
    run(side, "build", "--presenter");
    run(side, "build", "--final");
    run(side, "build", "--version", "internal");
  } else if (flow === "archive") await archiveFlow(side);
  else if (flow === "edit") await editFlow(side);
  else if (flow === "pages") await pagesFlow(side);
  else await everythingElse(side);
  files(deck.dir, rel => rel === ".git" || rel === "skeleton").forEach(rel =>
    putFile(side, deck.dir, rel, groupOf(rel)),
  );
  archive(side);
  const cfg = deck.config();
  const output: string = cfg.output || `${input.name}.html`;
  const shown =
    flow === "build"
      ? [output, output.replace(/\.html$/, "") + "-presenter.html", "index.html"]
      : flow === "full"
        ? [output]
        : [];
  chrome ??= openChrome(join(root, "chrome"));
  for (const file of shown) {
    say(`${side.label} ${side.ref}：截图 ${file}`);
    for (const shot of await screenshots(chrome, deck.path(file), cfg.langs))
      put(side, "截图", `${file} ${shot.lang} 第${String(shot.page).padStart(2, "0")}页`, {
        kind: "png",
        data: shot.png,
      });
  }
}

async function everythingElse(side: Side): Promise<void> {
  await edits(side);
  run(side, "build");
  run(side, "build", "--presenter");
  run(side, "build", "--final");
  run(side, "check");
  say(`${side.label} ${side.ref}：pptx --keep`);
  const pptx = side.deck.run("pptx", "--keep");
  stopResidents(root);
  const kept = /中间文件在 (.+)$/m.exec(pptx.out)?.[1];
  if (kept) side.paths.unshift([kept, "<中间文件>"]);
  putDone(side, "pptx --keep", pptx);
  if (kept)
    files(kept, rel => rel === "chrome").forEach(rel =>
      putFile(side, kept, rel, ".forge 等中间文件"),
    );
}

function fixturesSource(): string {
  const dir = join(root, "src", "测试稿");
  deckFromTemplate(dir, { title: "测试", langs: LANGS.split(",") });
  for (const f of ["50-pptx.html", "51-pptx-shapes.html"])
    copyFileSync(join(REPO, "tests", "fixtures", f), join(dir, "pages", f));
  writeFileSync(join(dir, "assets", "t-photo.png"), photo(800, 200));
  const master = join(dir, "master.html");
  writeFileSync(
    master,
    readFileSync(master, "utf8").replace(
      "</section>",
      '  <img data-m="logo" src="assets/mark.svg" alt="">\n</section>',
    ),
  );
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
  const row = Buffer.concat([
    Buffer.from([0]),
    Buffer.from(Array.from({ length: w }, () => [200, 80, 40]).flat()),
  ]);
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function inputs(): Input[] {
  const real = realDecks(values.samples);
  const missing = ["sample", "round1"].filter(k => !(k in real));
  if (missing.length)
    say(`真稿子清单 ${values.samples} 里没有 ${missing.join("、")}（或清单不在），这几份不比`);
  const all: Input[] = [
    {
      key: "demo",
      name: "示范稿",
      make: side =>
        spawn(
          commandFor(side.deck.cli, "new", [side.deck.dir, "--title", "示范稿", "--langs", LANGS]),
          side.deck.tmp,
          side.deck.env,
        ),
    },
    { key: "template", name: "模板", source: templateSource },
    { key: "fixtures", name: "测试稿", source: fixturesSource },
    ...Object.entries(real).map(([key, path]) => ({
      key,
      name: basename(path),
      source: () => path,
    })),
  ];
  const only = values.only?.split(",");
  return only ? all.filter(i => only.includes(i.key)) : all;
}

async function glyphsIn(woff2: string): Promise<Glyphs> {
  const face = new hb.Face(new hb.Blob(await decompress(Buffer.from(woff2, "base64"))));
  const font = new hb.Font(face);
  const out: Glyphs = {};
  for (const cp of face.collectUnicodes()) {
    const glyph = font.nominalGlyph(cp)!;
    out[cp] = [
      createHash("sha1").update(font.glyphToPath(glyph)).digest("hex").slice(0, 16),
      font.glyphHAdvance(glyph),
    ];
  }
  return out;
}

async function glyphsOf(sides: Side[]): Promise<Map<string, Glyphs>> {
  const fonts = [
    ...new Set(
      sides.flatMap(s =>
        [...s.items.values()].flatMap(i => (i.kind === "font" ? [i.data.b64] : [])),
      ),
    ),
  ];
  return new Map(await Promise.all(fonts.map(async f => [f, await glyphsIn(f)] as const)));
}

function compare(
  key: string,
  a: Side,
  b: Side,
  glyphs: Map<string, Glyphs>,
): { rows: Row[]; details: string[] } {
  const groups = new Map<string, { count: number; diffs: string[]; notes: Set<string> }>();
  for (const id of new Set([...a.items.keys(), ...b.items.keys()])) {
    const x = a.items.get(id),
      y = b.items.get(id);
    const group = (x ?? y)!.group,
      name = id.split("\u0000")[1]!;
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
    稿子: key,
    比的东西: group,
    项数: g.count,
    不同: g.diffs.length,
    结果: g.diffs.length ? "不同" : "一致",
    差在哪: g.diffs.length ? g.diffs[0]!.slice(0, 120) : [...g.notes].join("、"),
  }));
  return {
    rows,
    details: [...groups].flatMap(([group, g]) => g.diffs.map(d => `${key} ${group} ${d}`)),
  };
}

function program(ref: string): string {
  return join(sourceAt(ref, join(root, "programs")), "src", "cli.ts");
}

async function main(): Promise<number> {
  const [cliA, cliB] = [program(values.a!), program(values.b!)];
  say(`A=${values.a}，B=${values.b}，临时目录 ${root}`);
  const rows: Row[] = [],
    details: string[] = [];
  for (const input of inputs()) {
    const source = input.source?.();
    for (const flow of FLOWS) {
      const key = FLOWS.length > 1 ? `${input.key} ${flow}` : input.key;
      const sides = (["A", "B"] as const).map((label, k): Side => {
        const tmp = join(root, input.key, flow, label);
        mkdirSync(tmp, { recursive: true });
        return {
          label,
          ref: k ? values.b! : values.a!,
          deck: new Deck(join(tmp, input.name), tmp, k ? cliB : cliA),
          items: new Map(),
          paths: [],
        };
      });
      say(key);
      for (const side of sides) await onePass(input, side, source, flow);
      const out = compare(key, sides[0]!, sides[1]!, await glyphsOf(sides));
      rows.push(...out.rows);
      details.push(...out.details);
      rmSync(join(root, input.key, flow), { recursive: true, force: true, maxRetries: 5 });
    }
  }
  console.table(rows);
  details.forEach(d => console.log(d));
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
