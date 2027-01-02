import { existsSync, lstatSync } from "node:fs";
import { join, relative } from "node:path";
import { BrokenFile, DeckError, plainMessage } from "../deck/error.ts";
import { pageName } from "../deck/names.ts";
import { running } from "../deck/output.ts";
import {
  around,
  type Ask,
  beat,
  BEAT_MS,
  type Done,
  find,
  finish,
  leave,
  newId,
  nextFor,
  repliesNow,
  sweep,
  take,
  writeReplies,
} from "./asks.ts";
import { stampIds } from "./build.ts";
import { DECK_FILE, loadDeck, type Raw } from "./deck.ts";
import { didIn } from "./did.ts";
import { bookNow, pageIn } from "./book.ts";
import { wordsOf } from "./listing.ts";
import { HISTORY } from "./history.ts";
import { pagesNow } from "./pages.ts";
import { isPage } from "./paths.ts";
import { rawIn } from "./shape.ts";
import { flawsOf, flawsTurned, stateOf } from "./stands.ts";
import { isWaiting } from "./threads.ts";
import { type Group, groupsNow, isRecord, keyOf } from "./variants.ts";
import { walk } from "./walk.ts";
import { readable, snapshot, turnedFiles, unreadFolder, unreadIn, worked } from "./worked.ts";

const POLL_MS = 300;

export type Self = (command: "wait" | "reply", ...rest: string[]) => string;

export function selfIn(deckArg: string | undefined): Self {
  const quoted = (arg: string) =>
    /^[\w@%+=:,./-]+$/.test(arg) ? arg : `'${arg.replaceAll("'", `'\\''`)}'`;
  const here = relative(process.cwd(), Bun.main),
    program = here.startsWith("..") ? Bun.main : here;
  return (command, ...rest) =>
    [
      "bun",
      quoted(program),
      command,
      ...rest,
      ...(deckArg === undefined ? [] : [quoted(deckArg)]),
    ].join(" ");
}

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
const indented = (text: string) => text.trim().replace(/\n/g, "\n    ");
const quotedName = (by: string) => (/^[\w-]+$/.test(by) ? by : `'${by.replaceAll("'", `'\\''`)}'`);

type Seen = { where: string; words: string };

function blockIn(root: string, ask: Ask, id: string, group: Group | undefined): Seen | null {
  const book = bookNow(root),
    deck = book.get("")!.raw,
    page =
      ask.page === null || isWaiting(ask.thread)
        ? undefined
        : (book.get(keyOf(ask.page, seenIn(ask, group)?.n ?? 1)) ?? pageIn(book, ask.page));
  const within = (list: unknown) =>
    walk(Array.isArray(list) ? (list as Raw[]) : []).find(b => b.id === id);
  const side = (holder: unknown, lang: string) =>
    typeof holder === "object" && holder !== null ? (holder as Raw)[lang] : undefined;
  const { lang } = ask.thread,
    own = page && within(side(side(page.raw, lang), "blocks"));
  if (own) return { where: `块 ${id}`, words: wordsOf(own) };
  for (const [name, layer] of [
    ["母版", deck.master],
    ...Object.entries((deck.layouts ?? {}) as Raw).map(
      ([n, l]) => [`版式「${oneLine(n)}」`, l] as const,
    ),
  ] as const) {
    const block = within(side(layer, lang));
    if (block)
      return {
        where: `块 ${id}，它在 ${DECK_FILE} 的${name}里，改了会动到每一张用它的页`,
        words: wordsOf(block),
      };
  }
  return null;
}

const seenIn = (ask: Ask, group: Group | undefined) =>
  group?.all.find(v => v.n === ask.thread.variant) ?? group?.all.find(v => v.n === group.use);

function placeOf(root: string, ask: Ask): string[] {
  const { thread } = ask,
    files = pagesNow(root);
  const names = files.map(pageName),
    n = ask.page === null ? -1 : names.indexOf(ask.page),
    group = groupsNow(root, files)[files[n] ?? ""],
    seat = seenIn(ask, group);
  const page =
    ask.page === null
      ? "整份稿子"
      : n < 0
        ? `页面 ${oneLine(ask.page)}（现在的稿子里没有这一页了）`
        : isWaiting(thread)
          ? `第 ${n + 1} 页 ${ask.page} 的一个方案（这个方案现在不在稿子里）`
          : `第 ${n + 1} 页 ${ask.page}${seat ? ` 的方案 ${seat.n}` : ""}（${seat?.file ?? files[n]}）`;
  const seen = thread.at ? blockIn(root, ask, thread.at.e, group) : null;
  const area = thread.area && `一块区域 ${JSON.stringify(thread.area)}`;
  const spot = thread.at
    ? (seen?.where ?? `块 ${oneLine(thread.at.e)}（现在的稿子里找不到这一块了）`)
    : (area ?? (ask.page === null ? null : "整页"));
  const words = seen?.words || thread.at?.text;
  return [
    `在哪：${page}${spot ? `，${spot}` : ""}。用户看的是 ${oneLine(thread.lang)}`,
    ...(group
      ? [
          `这一页有 ${group.all.length} 个方案，放映和导出用的是方案 ${group.use}：${group.all.map(v => `方案 ${v.n} 是 ${v.file}`).join("，")}`,
        ]
      : []),
    ...(words ? [`这一块的原文：${indented(words)}`] : []),
    ...(thread.quote ? [`用户选中的字：${indented(thread.quote)}`] : []),
  ];
}

function talkOf(root: string, ask: Ask): string[] {
  const answers = repliesNow(root)[ask.thread.id];
  const theirs = (Array.isArray(answers) ? answers : []).flatMap(r => {
    const { by, ts, text } = r as Record<string, unknown>;
    return typeof text === "string"
      ? [{ who: `${typeof by === "string" ? by : "AI"} 回`, ts: String(ts ?? ""), text }]
      : [];
  });
  const said = ask.thread.msgs.map(m => ({ who: m.by || "用户", ts: m.ts, text: m.text })),
    last = said.pop()!;
  const before = [...said, ...theirs].sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0));
  return [
    ...(before.length
      ? ["之前的对话：", ...before.map(m => `  - ${oneLine(m.who)}：${indented(m.text)}`)]
      : []),
    `这次要做的，${oneLine(last.who)}说：${indented(last.text)}`,
  ];
}

export function briefOf(root: string, ask: Ask, by: string, self: Self): string {
  const { langs } = bookNow(root).get("")!;
  return [
    `新的一句话，编号 ${ask.id}`,
    ...placeOf(root, ask),
    ...talkOf(root, ask),
    "",
    `照技能的写法改 forge 文件，块的 id 不动。${langs.length > 1 ? `这份稿子有 ${langs.join("、")}：意思变了，或者改的是样子，就每种语言一起改；有哪种没改要在回话里说。` : ""}改完跑：`,
    `  ${self("reply", ask.id, "'怎么改的，一两句'")}`,
    "做不了就跑：",
    `  ${self("reply", ask.id, "--failed", "'为什么做不了'")}`,
    "时间由命令写，review/ 里的文件不用动。回完话马上再跑这条，接着等下一句：",
    `  ${self("wait", "--by", quotedName(by))}`,
  ].join("\n");
}

const SHELLS = /(^|[/-])(sh|bash|zsh|dash|fish|env|nohup|timeout)$/;

function owner(): number {
  const listed = Bun.which("ps")
    ? Bun.spawnSync(["sh", "-c", "ps -axo pid=,ppid=,comm= 2>/dev/null"], {
        stderr: "ignore",
      }).stdout.toString()
    : "";
  const known = new Map(
    [...listed.matchAll(/^\s*(\d+)\s+(\d+)\s+(.*?)\s*$/gm)].map(([, pid, parent, name]) => [
      Number(pid),
      { parent: Number(parent), name: name! },
    ]),
  );
  let pid = process.ppid;
  while (SHELLS.test(known.get(pid)?.name ?? "")) pid = known.get(pid)!.parent;
  if (pid <= 1)
    throw new DeckError(
      "找不到是哪个程序开的这条命令，不等：程序退了没人知道，话会被白白接走。别在命令后面加 &，用你的工具自己的后台运行",
    );
  return pid;
}

export async function wait(root: string, by: string, self: Self): Promise<void> {
  if (!existsSync(join(root, DECK_FILE)))
    throw new DeckError(`${root} 里没有 ${DECK_FILE}，这里不是 forge 版的稿子目录`);
  const me = { id: newId("w"), by, since: new Date().toISOString() },
    program = owner();
  const quit = () => {
    leave(root, me.id);
    process.exit(130);
  };
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, quit);
  sweep(root);
  beat(root, me);
  console.log(`${by} 在等网页上的话。来了就打印在这里，这条命令也就结束了`);
  let stuck = "",
    told = "";
  for (let last = Date.now(); ; await Bun.sleep(POLL_MS)) {
    if (!running(program)) {
      console.log("开着这条命令的程序已经退了，不等了");
      quit();
    }
    if (Date.now() - last >= BEAT_MS) {
      beat(root, me);
      last = Date.now();
    }
    try {
      const ask = nextFor(root, me.id);
      if (!ask) continue;
      const brief = briefOf(root, ask, by, self),
        before = snapshot(root);
      if (!take(root, ask.id, by, before)) continue;
      leave(root, me.id);
      console.log(brief);
      return;
    } catch (e) {
      if (e instanceof Error && "code" in e && e.code === "ENOENT") continue;
      if (!(e instanceof BrokenFile)) throw e;
      if (e.message === stuck && told !== stuck) {
        console.log(`有一句话在等，先把这个文件改好才接得了：${e.message}`);
        told = stuck;
      }
      stuck = e.message;
    }
  }
}

function changedLines(done: Done): string[] {
  const did = didIn(done.patch!),
    clip = (s: string) => (oneLine(s).length > 40 ? oneLine(s).slice(0, 40) + "…" : oneLine(s));
  if (!did.length) return done.left.length ? [] : ["记下来了：这一句没有改稿子"];
  return [
    "记下来了，这一句改了：",
    ...did.map(
      d =>
        `  - ${[d.page === null ? null : d.page + (d.variant ? ` 的方案 ${d.variant}` : ""), d.page === null && (d.layout === null ? DECK_FILE : `版式「${d.layout}」`), d.lang, d.block && `块 ${d.block}`, d.what].filter(Boolean).join(" ")}${d.old || d.new ? `：「${clip(d.old)}」→「${clip(d.new)}」` : ""}`,
    ),
  ];
}

const leftLines = (left: readonly string[]): string[] =>
  left.length ? [`撤销这一句时退不回 ${left.join("、")}。用户要退回，就由你改回去`] : [];

function brokenLines(root: string, left: readonly string[]): string[] {
  const { texts, unread } = readable(root);
  return [...unread, ...unreadIn(texts)]
    .filter(
      ({ file }) => left.includes(file) || [DECK_FILE, HISTORY].includes(file) || isPage(file),
    )
    .map(({ file, why }) => {
      const said =
        isRecord(file) || texts[file] === undefined || rawIn(texts[file])
          ? why
          : `${file} 现在读不出来：要写成合法的 JSON，最外层是 {…}`;
      return `${said}。现在就改好，不用再回话${left.includes(file) ? "。改好以后，撤销还是退不回它" : ""}`;
    });
}

export function reply(
  root: string,
  id: string,
  said: string,
  by: string | undefined,
  failed: boolean,
  self: Self,
): void {
  const found = find(root, id);
  if (found === null) {
    const lost = lstatSync(join(root, "review"), { throwIfNoEntry: false })
      ? unreadFolder(root, "review")
      : null;
    if (lost)
      throw new DeckError(
        `还没回话：${lost.why}。交给 AI 的话和回话都记在这个文件夹里，先把它放回来再跑一次`,
      );
    throw new DeckError(`没有编号是 ${id} 的话。编号在 wait 打印的第一行，或 review/review.md 里`);
  }
  const next = (name: string) =>
    console.log(`接着等下一句：${self("wait", "--by", quotedName(name))}`);
  if (found === "thread") {
    writeReplies(root, { thread: id, by: by ?? "AI", text: said });
    return console.log("回好了，时间也写好了");
  }
  if (found.done) {
    writeReplies(root);
    console.log(`这一句已经回过了：${found.done.text}。没再写`);
    return next(found.done.by);
  }
  const { ask } = found,
    name = by ?? found.take?.by ?? "AI";
  settle(root, failed);
  if (!found.take) take(root, ask.id, name);
  const turn = found.take ? found : { ...found, take: { ask: ask.id, by: name, ts: ask.ts } };
  const { lost, ...work } = workOf(root, turn, failed);
  const done = finish(root, turn, {
    by: name,
    text: said,
    ...(failed ? { failed: true as const } : {}),
    ...work,
  });
  writeReplies(root);
  console.log(
    [
      "回好了，时间也写好了",
      ...(lost === undefined ? changedLines(done) : [lost]),
      ...leftLines(done.left),
      ...brokenLines(root, done.left),
    ].join("\n"),
  );
  next(name);
}

function settle(root: string, failed: boolean): void {
  try {
    stampIds(loadDeck(root), line => console.log(line));
  } catch (e) {
    if (failed && plainMessage(e) !== null) return;
    if (!(e instanceof DeckError)) throw e;
    throw new DeckError(`还没回话：稿子现在拼不出来，先改好再跑一次。${e.message}`);
  }
}

type Work = Pick<Done, "patch" | "own" | "seen" | "taken" | "left"> & { lost?: string };

function workOf(root: string, turn: Parameters<typeof around>[1], failed: boolean): Work {
  const { before, ts, by } = turn.take!;
  if (!before)
    return {
      left: [],
      lost: "这一句不是用 wait 接的，改了什么没记下来，网页上的「撤销这处」用不了。用户要退回，就由你改回去",
    };
  const { texts: now, unread } = readable(root);
  try {
    if (unread[0]) throw new BrokenFile(unread[0].why);
    const { finished, busy, kept } = around(root, turn),
      { patch, variants, own, seen, taken, left } = worked(
        root,
        before,
        now,
        ts,
        finished,
        busy,
        by!,
        kept,
      );
    return {
      patch: {
        ...patch,
        ...(variants.length ? { variants } : {}),
        ...flawsTurned(flawsOf(stateOf(root, before)), flawsOf(stateOf(root, now))),
      },
      ...(own.length ? { own } : {}),
      seen,
      ...(taken.length ? { taken } : {}),
      left,
    };
  } catch (e) {
    if (!(e instanceof BrokenFile)) throw e;
    const early = unreadIn(before).find(({ why }) => why === e.message);
    if (!failed && !early)
      throw new DeckError(`还没回话：这一句改了什么现在算不出来，先改好再跑一次。${e.message}`);
    const lost = unread.map(({ file }) => file).filter(file => file !== HISTORY),
      turned = turnedFiles(before, now).filter(file => !lost.some(at => file.startsWith(`${at}/`))),
      left = [...new Set([...turned, ...lost])];
    if (!left.length) return { patch: { touches: [], cuts: [] }, left };
    return {
      left,
      lost: `这一句改了什么没记下来：${early ? `接这句话的时候 ${early.file} 就读不出来` : "有文件读不出来"}。以后改好也补不上，网页上的「撤销这处」用不了`,
    };
  }
}
