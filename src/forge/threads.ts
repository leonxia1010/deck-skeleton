import type { Json, Raw } from "./deck.ts";
import { numberOf, type Numbers, originAt } from "./numbers.ts";
import {
  leaf,
  list,
  maybe,
  number,
  object,
  oneOf,
  raw,
  rule,
  type Shape,
  type Shaped,
  text,
  textOrNull,
} from "./shape.ts";
import { manyLines, oneLine, shown } from "./shown.ts";

export type ReviewState = Raw;
export type Replies = Readonly<Record<string, Json>>;

const PLACE = object({ e: text, text: maybe(text) });
export const SAID = object({ by: text, ts: text, text });
export const THREAD = object({
  id: text,
  kind: text,
  lang: text,
  quote: maybe(text),
  at: maybe(PLACE),
  area: maybe(raw),
  variant: maybe(number),
  waits: maybe(text),
  msgs: list(SAID),
});

const COMING = rule(
  object({
    id: leaf(
      "编号",
      (v): v is string => typeof v === "string" && /^[\w-]{1,64}$/.test(v) && !(v in {}),
    ),
    kind: oneOf(["el", "area", "page", "deck"]),
    lang: text,
    quote: maybe(text),
    at: maybe(object({ e: textOrNull, text, tag: maybe(text) })),
    selector: maybe(text),
    area: maybe(object({ x: number, y: number, w: number, h: number, W: number, H: number })),
    pin: maybe(object({ x: number, y: number })),
    blocks: maybe(list(text)),
    variant: maybe(number),
    msgs: rule(list(SAID), msgs => (msgs.length ? null : { at: "", says: "是空的" })),
  }),
  ({ kind, area }) => (kind === "area" && !area ? { at: "的 area ", says: "没写" } : null),
);
const OPEN = COMING as Shape<Coming>;

type Said = Shaped<typeof SAID>;
type Coming = Shaped<typeof COMING> & { chart?: Json; to?: Json; resolved?: Json; waits?: Json };
type Spoken = Said & { mine: boolean };
export type ReviewGiven = {
  title: string;
  langs: readonly string[];
  pages: readonly string[];
  compare: string | null;
  done: readonly Json[];
  replies: Replies;
  lost: (thread: Raw) => boolean;
  everyone?: boolean;
};
export type Joined = {
  state: ReviewState;
  added: number;
  pages: string[];
  dropped: number;
  moved: boolean;
};
type Seat = {
  page: string | null;
  threads: Json[];
  k: number;
  rank: number;
  said: Set<string> | null;
  news: Json[];
};

const BY_AI = "AI",
  LAST = "9",
  SHORT = 40;

const listIn = (v: Json | undefined): Json[] => (Array.isArray(v) ? v : []);
const marksIn = (page: Json): Json[] => (raw.fits(page) ? listIn(page.marks) : []);
const pagesIn = ({ pages }: ReviewState): [name: string, page: Json][] =>
  raw.fits(pages) ? Object.entries(pages) : [];
const threadsIn = (state: Json): Raw[] =>
  raw.fits(state)
    ? [...listIn(state.all), ...pagesIn(state).flatMap(([, page]) => marksIn(page))].filter(
        raw.fits,
      )
    : [];
const timeOf = (said: Json) =>
  raw.fits(said) && typeof said.ts === "string" && said.ts ? said.ts : LAST;
const inTime = (a: Json, b: Json) => (timeOf(a) < timeOf(b) ? -1 : timeOf(a) > timeOf(b) ? 1 : 0);

const aiSaid = (replies: Replies, id: string): Json[] =>
  listIn(replies[id])
    .filter(raw.fits)
    .map(({ ts, text }) => ({ by: BY_AI, ts: ts ?? "", text: String(text ?? "") }));

function withReplies(thread: Json, replies: Replies): Json {
  if (!raw.fits(thread) || typeof thread.id !== "string") return thread;
  const said = aiSaid(replies, thread.id);
  return said.length ? { ...thread, msgs: [...listIn(thread.msgs), ...said].sort(inTime) } : thread;
}

function unwaited(thread: Json): Json {
  if (!raw.fits(thread)) return thread;
  const { waits: _, ...rest } = thread;
  return rest;
}

function through(
  state: ReviewState,
  each: (thread: Json, page: string | null) => Json,
): ReviewState {
  const told = (threads: Json[], page: string | null) => threads.map(one => each(one, page));
  return {
    ...state,
    ...(Array.isArray(state.all) && { all: told(state.all, null) }),
    ...(raw.fits(state.pages) && {
      pages: Object.fromEntries(
        pagesIn(state).map(([name, page]) => [
          name,
          raw.fits(page) && Array.isArray(page.marks)
            ? { ...page, marks: told(page.marks, name) }
            : page,
        ]),
      ),
    }),
  };
}

export const carried = (state: ReviewState, replies: Replies): ReviewState =>
  through(state, thread => withReplies(thread, replies));

export type Spot = { variant: number } | { waits: string };
export type SpotOf = (page: string, spot: Spot) => Spot | null;

export const placed = (state: ReviewState, spotOf: SpotOf): ReviewState =>
  through(state, (thread, page) => {
    if (page === null || !raw.fits(thread)) return unwaited(thread);
    const { waits, variant, ...rest } = thread,
      awaited = typeof waits === "string" ? spotOf(page, { waits }) : null;
    if (awaited) return { ...rest, ...awaited };
    return typeof variant === "number"
      ? { ...rest, ...spotOf(page, { variant }) }
      : unwaited(thread);
  });

export function arrived(
  sent: ReviewState,
  spotOf: SpotOf = (_, spot) => spot,
): { state: ReviewState; torn: boolean } {
  const state = placed(sent, spotOf),
    noted = (threads: Json[]) =>
      threads
        .filter(raw.fits)
        .filter(thread => OPEN.fits(thread))
        .map(thread => ({ ...thread, to: "people" }));
  const whole: ReviewState = {
    v: 2,
    deck: "",
    pages: Object.fromEntries(
      pagesIn(state).map(([name, page]) => [name, { marks: noted(marksIn(page)) }]),
    ),
    all: noted(listIn(state.all)),
    choices: raw.fits(state.choices) ? state.choices : {},
  };
  return { state: whole, torn: threadsIn(state).length > threadsIn(whole).length };
}

export function writtenSince(now: Json, then: Json): number {
  const said = (message: Json | undefined) =>
      raw.fits(message) ? JSON.stringify([message.ts, message.by, message.text]) : "",
    keyOf = ({ id, msgs }: Raw) => JSON.stringify([id, said(listIn(msgs)[0])]),
    had = new Map(
      threadsIn(then).map(thread => [keyOf(thread), new Set(listIn(thread.msgs).map(said))]),
    );
  return threadsIn(now)
    .map(thread => {
      const known = had.get(keyOf(thread));
      return known ? listIn(thread.msgs).filter(message => !known.has(said(message))).length : 1;
    })
    .reduce((sum, count) => sum + count, 0);
}

const cleaned = (node: Json, key = ""): Json =>
  typeof node === "string"
    ? (key === "text" ? manyLines : key === "by" ? shown : oneLine)(node)
    : Array.isArray(node)
      ? node.map(one => cleaned(one))
      : raw.fits(node)
        ? Object.fromEntries(Object.entries(node).map(([name, one]) => [name, cleaned(one, name)]))
        : node;
const wordsOf = (message: Json | undefined) =>
  raw.fits(message) ? JSON.stringify([message.ts, message.by, message.text]) : "";
const opening = (thread: Raw) => wordsOf(cleaned(listIn(thread.msgs)[0] ?? null));

function withoutReplies(thread: Json, replies: Replies): Json {
  if (!raw.fits(thread) || typeof thread.id !== "string") return thread;
  const mine = new Set(aiSaid(replies, thread.id).map(one => wordsOf(cleaned(one))));
  return mine.size
    ? {
        ...thread,
        msgs: listIn(thread.msgs).filter((one, k) => !k || !mine.has(wordsOf(cleaned(one)))),
      }
    : thread;
}

export const shed = (state: ReviewState, replies: Replies): ReviewState =>
  through(state, thread => withoutReplies(thread, replies));

export const onPages = (state: Json, keeps: (page: string) => boolean): Json =>
  raw.fits(state) && raw.fits(state.pages)
    ? {
        ...state,
        pages: Object.fromEntries(Object.entries(state.pages).filter(([name]) => keeps(name))),
      }
    : state;

function idFrom(id: string, first: string): string {
  let sum = 0x811c9dc5;
  for (const c of first) sum = Math.imul(sum ^ c.codePointAt(0)!, 0x01000193);
  return `${id}-${(sum >>> 0).toString(36)}`;
}

function calledAs(
  { id, msgs: [first] }: Coming,
  by: string,
): { ids: [string, string]; openings: [string, string] } {
  const said = wordsOf(first);
  return {
    ids: [id, idFrom(id, said)],
    openings: [said, wordsOf({ ...first!, by: first!.by || by })],
  };
}

export const awaiting = (
  state: Json,
  originOf: (page: string, spot: Spot) => string | null,
): Json =>
  raw.fits(state)
    ? placed(state, (page, spot) => {
        const waits = originOf(page, spot);
        return waits === null ? null : { waits };
      })
    : state;

export function seated(
  state: ReviewState,
  was: Numbers,
  now: Numbers,
  known: (page: string, origin: string) => string = (_, origin) => origin,
): ReviewState | null {
  let turned = false;
  const next = through(state, (thread, page) => {
    if (page === null || !raw.fits(thread)) return thread;
    const { waits, variant, ...rest } = thread,
      of =
        typeof waits === "string"
          ? known(page, waits)
          : typeof variant === "number"
            ? originAt(was, page, variant)
            : null;
    if (of === null) return thread;
    const to = numberOf(now, page, of);
    if (to === null ? waits === of : to === variant) return thread;
    turned = true;
    return to === null ? { ...rest, waits: of } : { ...rest, variant: to };
  });
  return turned ? next : null;
}

function filed<T>(shelf: Map<string, T[]>, id: string, one: T): void {
  const row = shelf.get(id);
  if (row) row.push(one);
  else shelf.set(id, [one]);
}

const withNews = (msgs: readonly Json[], news: readonly Json[]): Json[] => {
  const [first, ...rest] = msgs;
  return [first!, ...[...rest, ...news].sort(inTime)];
};

export function joined(
  mine: ReviewState,
  theirs: ReviewState,
  known: readonly ReviewState[],
  by: string,
  nameOf: (page: string) => string | null,
  only?: readonly string[],
  here?: readonly string[],
): Joined {
  const now = new Map<string | null, Json[]>([
      [null, [...listIn(mine.all)]],
      ...pagesIn(mine).map(([name, page]): [string, Json[]] => [name, [...marksIn(page)]]),
    ]),
    touched = new Set<string>(),
    left = new Map<string, string>(),
    told = new Map<string, Raw[]>(),
    heardOf = new Map<string, Set<string> | null>(),
    seats = new Map<string, Seat[]>(),
    ranks = new Map([...now.keys()].map((page, rank) => [page, rank]));
  let added = 0,
    dropped = 0;

  for (const thread of known.flatMap(threadsIn))
    if (typeof thread.id === "string") filed(told, thread.id, thread);
  const seated = (page: string | null, threads: Json[], k: number): void => {
    const thread = threads[k];
    if (raw.fits(thread) && typeof thread.id === "string")
      filed(seats, thread.id, {
        page,
        threads,
        k,
        rank: ranks.get(page)!,
        said: null,
        news: [],
      });
  };
  for (const [page, threads] of now) threads.forEach((_, k) => seated(page, threads, k));

  const heard = (id: string, first: string): Set<string> | null => {
    const key = `${id}\n${first}`;
    if (!heardOf.has(key)) {
      const same = (told.get(id) ?? []).filter(thread => opening(thread) === first);
      heardOf.set(
        key,
        same.length
          ? new Set(same.flatMap(thread => listIn(thread.msgs).map(one => wordsOf(cleaned(one)))))
          : null,
      );
    }
    return heardOf.get(key)!;
  };
  const seatOf = (
    ids: readonly string[],
    fits: (thread: Raw) => boolean = () => true,
  ): Seat | undefined =>
    ids
      .flatMap(id => seats.get(id) ?? [])
      .filter(({ threads, k }) => fits(threads[k] as Raw))
      .sort((a, b) => a.rank - b.rank || a.k - b.k)[0];
  const join = (thread: Coming, page: string | null): void => {
    const first = wordsOf(thread.msgs[0]),
      before = heard(thread.id, first),
      isNews = (message: Said) => !before?.has(wordsOf(message)),
      signed = (message: Said) =>
        isNews(message) ? { ...message, by: message.by || by } : message,
      news = thread.msgs.filter(isNews).map(signed);
    if (!news.length) return;
    const { ids, openings } = calledAs(thread, by),
      seat = seatOf(ids, one => openings.includes(opening(one)));
    if (seat) {
      const said = (seat.said ??= new Set(
          listIn((seat.threads[seat.k] as Raw).msgs).map(one => wordsOf(cleaned(one))),
        )),
        more = news.filter(message => !said.has(wordsOf(message)));
      for (const message of more) {
        said.add(wordsOf(cleaned(message)));
        seat.news.push(message);
      }
      added += more.length;
      if (seat.page !== null && page !== null && here && !here.includes(seat.page))
        left.set(seat.page, page);
      if (more.length && seat.page !== null) touched.add(left.get(seat.page) ?? seat.page);
      return;
    }
    const threads = now.get(page) ?? [];
    threads.push({
      ...thread,
      id: seatOf([thread.id]) ? ids[1] : thread.id,
      msgs: thread.msgs.map(signed),
      resolved: false,
      to: "people",
    } as Raw);
    now.set(page, threads);
    if (!ranks.has(page)) ranks.set(page, ranks.size);
    seated(page, threads, threads.length - 1);
    added += before ? news.length : 1;
    if (page !== null) touched.add(page);
  };

  for (const [page, threads] of [
    [null, listIn(theirs.all)] as const,
    ...pagesIn(theirs).map(([name, one]) => [name, marksIn(one)] as const),
  ]) {
    if (only && (page === null || !only.includes(page))) continue;
    const to = page === null ? null : nameOf(page);
    for (const thread of threads) {
      const clean = cleaned(thread);
      if (!OPEN.fits(clean)) dropped++;
      else if (page === null || to !== null) join(clean, to);
    }
  }

  for (const { threads, k, news } of [...seats.values()].flat())
    if (news.length) {
      const kept = threads[k] as Raw;
      threads[k] = {
        ...kept,
        msgs: withNews(listIn(kept.msgs), news),
        resolved: false,
        to: "people",
      };
    }

  for (const [from, to] of left) {
    now.set(to, [...(now.get(to) ?? []), ...now.get(from)!]);
    now.set(from, []);
  }

  const { pages } = mine;
  return {
    state: {
      v: 2,
      deck: "",
      pages: Object.fromEntries(
        [...now].flatMap(([name, marks]) => {
          if (name === null) return [];
          const page = raw.fits(pages) && Object.hasOwn(pages, name) ? pages[name]! : null;
          return [[name, { ...(raw.fits(page) ? page : {}), marks }]];
        }),
      ),
      all: now.get(null)!,
      choices: raw.fits(mine.choices) ? mine.choices : {},
    },
    added,
    pages: [...touched].sort(),
    dropped,
    moved: left.size > 0,
  };
}

export const isOld = (state: ReviewState): boolean =>
  state.v !== 2 &&
  (String(state.deck ?? "").trim() !== "" ||
    pagesIn(state).some(
      ([, page]) =>
        raw.fits(page) &&
        (page.status === "revise" ||
          page.status === "drop" ||
          String(page.note ?? "").trim() !== "" ||
          marksIn(page).length > 0),
    ));

export function spokenIn(thread: Pick<Coming, "id" | "msgs">, replies: Replies): Spoken[] {
  const own = thread.msgs.map(({ by, ts, text: words }) => ({ by, ts, text: words, mine: true })),
    others = listIn(replies[thread.id])
      .filter(raw.fits)
      .map(({ by, ts, text: words }) => ({
        by: String(by || BY_AI),
        ts: String(ts || ""),
        text: String(words || ""),
        mine: false,
      }));
  return [...own, ...others].sort(inTime);
}
export const isClosed = (thread: Pick<Coming, "id" | "resolved">, done: readonly Json[]): boolean =>
  thread.resolved === true || (thread.resolved == null && done.includes(thread.id));
export const isForAi = ({ to }: Pick<Coming, "to">): boolean => to !== "people";

export const squash = (words: string): string => words.replace(/[ \t\n\r\f]+/g, " ").trim();
const short = (words: string) => {
  const said = squash(words);
  return said.length > SHORT ? `${said.slice(0, SHORT)}…` : said;
};

function stampOf(ts: string): string {
  const d = new Date(ts),
    two = (n: number) => String(n).padStart(2, "0");
  return Number.isNaN(d.getTime())
    ? ""
    : `${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
}

function spotOf(thread: Coming, lost: ReviewGiven["lost"]): string {
  const { kind, area, blocks, at, chart, selector } = thread;
  if (kind === "area" && area)
    return `一块区域（左 ${area.x}，上 ${area.y}，宽 ${area.w}，高 ${area.h}，页面 ${area.W}×${area.H}${blocks ? `，里面是块 ${blocks.join("、")}` : ""}）`;
  if (kind !== "el") return "整页";
  if (!at) return selector || "整页";
  return [
    chart ? "图表 " : "",
    `块 ${at.e}`,
    at.text.trim() ? `「${short(at.text)}」` : "",
    !isWaiting(thread) && lost(thread as Raw) ? "（现在的稿子里找不到这个位置了）" : "",
  ].join("");
}

export const isWaiting = ({ waits }: { readonly waits?: Json }): boolean =>
  typeof waits === "string";
const seatIn = (thread: Coming): string =>
  isWaiting(thread) ? "一个不在稿子里的方案，" : thread.variant ? `方案 ${thread.variant}，` : "";

const pickedIn = ({ kind, quote, at }: Coming): boolean =>
  kind === "el" &&
  !!quote &&
  !!at &&
  squash(quote.replace(/…$/, "")) !== squash(at.text) &&
  quote !== short(at.text);

export function reviewMd(state: ReviewState, given: ReviewGiven): string {
  const { title, langs, pages, compare, done, replies, lost, everyone = false } = given;
  const wanted = (thread: Coming) =>
      !isClosed(thread, done) &&
      !!spokenIn(thread, replies).at(-1)?.mine &&
      (everyone || isForAi(thread)),
    threadLines = (thread: Coming, spot: string) => [
      `- 编号 ${thread.id}${spot}`,
      ...spokenIn(thread, replies).map(({ by, ts, text: words }) => {
        const when = stampOf(ts);
        return `  - ${by || "没署名"}${when && `（${when}）`}：${words.replace(/\s*\n\s*/g, " ")}`;
      }),
    ],
    onPage = (thread: Coming) =>
      threadLines(
        thread,
        `｜${langs.length > 1 ? `${thread.lang}，` : ""}位置：${seatIn(thread)}${spotOf(thread, lost)}${pickedIn(thread) ? `｜选中的字「${thread.quote}」` : ""}`,
      );
  const marks = new Map(
      pagesIn(state).map(([name, page]) => [name, (marksIn(page) as Coming[]).filter(wanted)]),
    ),
    choices = raw.fits(state.choices) ? state.choices : {};
  const pageLines = (name: string, head: string): string[] => {
    const open = marks.get(name) ?? [],
      pick = choices[name];
    if (!open.length && !pick) return [];
    return [
      head,
      "",
      ...(pick ? [`这一页用：${pick === "old" ? `旧版（${compare}）` : "新版"}`, ""] : []),
      ...open.flatMap(onPage),
      ...(open.length ? [""] : []),
    ];
  };
  const whole = (listIn(state.all) as Coming[]).filter(wanted),
    lines = [
      ...(whole.length
        ? ["## 整份稿子", "", ...whole.flatMap(thread => threadLines(thread, "")), ""]
        : []),
      ...pages.flatMap((name, k) => pageLines(name, `## 第 ${k + 1} 页 ${name}`)),
      ...[...marks.keys()]
        .filter(name => !pages.includes(name))
        .flatMap(name => pageLines(name, `## 现在稿子里没有的页面 ${name}`)),
    ];
  return `# 批注：${title}\n\n${lines.length ? lines.join("\n") : "（没有等着回的批注）\n"}\n每处理完一条，跑：bun skeleton/cli.js reply <编号> '怎么改的，一两句' --by 名字\n它盖上时间，写进 review/replies.json。不要自己写时间，也不要改这个文件和 comments.json。\n`;
}
