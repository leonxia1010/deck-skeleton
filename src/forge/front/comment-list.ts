import type { Did, View } from "../asks.ts";
import { isWaiting } from "../threads.ts";
import { commandButton } from "./buttons.ts";
import { menuItem, tickItem } from "./commands.ts";
import { heat } from "./comment-pins.ts";
import {
  answer,
  closeThread,
  copyText,
  desk,
  giveToAi,
  hitOf,
  keepDesk,
  keepFromAi,
  offered,
  openThread,
  redraw,
  remove,
  tabNow,
  tabOf,
  threadOpen,
  write,
} from "./comments.ts";
import { el, t } from "./dom.js";
import { action, type Field, field, hinted } from "./fields.ts";
import {
  asksOf,
  atWork,
  CALL,
  canAsk,
  pickWaiter,
  redoAsk,
  type Turn,
  turnOf,
  undoAsk,
  waiters,
} from "./handoff.ts";
import * as host from "./host.ts";
import { icon } from "./icons.ts";
import { mountMenu, openMenu } from "./menu.ts";
import {
  find,
  closed,
  each,
  fresh,
  look,
  lost,
  msgs,
  resolve,
  save,
  served,
  unkept,
  upgrade,
  legacyLost,
  marksOf,
} from "./threads.js";
import { type Thread, type To, whatOf } from "./place.ts";
import { editing, inMaster, openSide } from "./ui.ts";
import { takeShown } from "./variants.ts";

type Row = { readonly thread: Thread; readonly page: string };
type Shown = {
  readonly by: string;
  readonly ts: string;
  readonly text: string;
  readonly mine: boolean;
};
const LOOKED_AT = 60_000;

export const comments: HTMLElement = el("div", "fe-comments-body");
const scope = el("div", "fe-seg"),
  calls = el("div", "fe-calls"),
  list = el("div", "fe-list"),
  foot = el("div", "fe-list-foot");
let whole: Field | null = null,
  reply: { readonly id: string; readonly line: Field } | null = null,
  looking: string | null = null;

export function listHolds(what: "words" | "composing"): boolean {
  return [whole, reply?.line].some(
    line =>
      !!line?.area.isConnected &&
      (what === "composing"
        ? line.composing()
        : document.activeElement === line.area && !!line.area.value.trim()),
  );
}

function ago(ts: string): string {
  const minutes = (Date.now() - Date.parse(ts)) / 60_000;
  if (!ts || Number.isNaN(minutes)) return "";
  if (minutes < 1) return t("刚刚", "just now");
  if (minutes < 60) return Math.floor(minutes) + t(" 分钟前", " min ago");
  if (minutes < 1440) return Math.floor(minutes / 60) + t(" 小时前", " h ago");
  if (minutes < 43_200) return Math.floor(minutes / 1440) + t(" 天前", " d ago");
  return ts.slice(0, 10);
}
function pageName(page: string | null): string {
  if (!page) return "";
  const at = host.pages().indexOf(page);
  return at < 0 ? t("删掉的页", "Deleted slide") : t(`第 ${at + 1} 页`, `Slide ${at + 1}`);
}
function allRows(): Row[] {
  const out: Row[] = [];
  each((thread: Thread, page: string) => out.push({ thread, page }));
  return out;
}

export function commentTools(): HTMLElement[] {
  const now = tabNow(),
    open = allRows().filter(({ thread }) => !closed(thread));
  const waits = open.filter(({ thread }) =>
      ["held", "handing", "waiting", "taken"].includes(turnOf(thread)?.is ?? ""),
    ).length,
    notes = open.filter(({ thread }) => tabOf(thread) === "people").length;
  const tab = (to: To, name: string, count: number) => {
    const button = action(
      count ? `${name} ${count}` : name,
      () => {
        desk.tab = to;
        desk.open = null;
        keepDesk();
        redraw();
      },
      "",
      `fe-tab${to === now ? " on" : ""}`,
    );
    button.dataset.tab = to;
    return button;
  };
  const more = action(
    icon("more"),
    at => {
      mountMenu();
      openMenu(at, [
        ...(host.deck.review ? [] : [tickItem("comment-show-resolved")]),
        menuItem("comment-copy-all"),
        ...(offered("history") && !editing()
          ? [{ label: t("改动历史", "History"), run: () => openSide("history") }]
          : []),
      ]);
    },
    t("更多", "More"),
    "fe-square",
  );
  const add = commandButton("comment-new", "icon");
  add.classList.add("fe-new");
  if (host.deck.review)
    return [
      el("b", "fe-title", `${t("批注", "Comments")}${notes ? ` ${notes}` : ""}`),
      el("span", "fe-gap"),
      add,
      more,
    ];
  return [
    tab("ai", t("交给 AI 的", "For AI"), waits),
    tab("people", t("留言", "Notes"), notes),
    el("span", "fe-gap"),
    add,
    more,
  ];
}

function drawScope(): void {
  const pick = (page: boolean, name: string) =>
    action(
      name,
      () => {
        desk.page = page;
        keepDesk();
        redraw();
      },
      "",
      desk.page === page ? "on" : "",
    );
  scope.replaceChildren(pick(false, t("全部", "All")), pick(true, t("这一页", "This slide")));
}
function drawCalls(tab: To): void {
  const waiting = waiters().map(waiter => waiter.by),
    names = waiting.length ? waiting : atWork();
  calls.hidden = tab !== "ai" || !served || (!names.length && !canAsk());
  if (calls.hidden) return;
  calls.classList.toggle("fe-nobody", !names.length);
  if (names.length)
    return calls.replaceChildren(
      el("i", "fe-live"),
      el("span", "", `${names.join("、")} ${waiting.length ? "在等" : "在改"}`),
    );
  calls.replaceChildren(
    el("b", "", "没有 AI 在等，在终端里对它说"),
    el("p", "", CALL),
    action("复制这句", () => copyText(CALL, "复制好了，贴到终端里")),
  );
}

const pulse = (words: string) => said("fe-doing", el("i"), words);
function said(look: string, ...parts: (Node | string)[]): HTMLElement {
  const row = el("div", `fe-state ${look}`);
  row.append(...parts);
  return row;
}
function statusOf(turn: Turn): HTMLElement {
  if (turn.is === "held") return said("", "还没交给 AI");
  if (turn.is === "handing") return pulse("正在交");
  const { ask, stuck } = turn,
    by = ask.by ?? ask.to?.by ?? "AI";
  if (turn.is === "waiting")
    return stuck
      ? said("fe-bad", icon("warning"), `${by} 走了，没接到`)
      : pulse(`等 ${ask.to?.by ?? "AI"} 处理`);
  if (turn.is === "taken")
    return stuck
      ? said("fe-bad", icon("warning"), `${by} 接到了，两分钟没动静，去终端看看`)
      : pulse(`${by} 接到了`);
  if (turn.is === "failed") return said("fe-bad", icon("warning"), `${by} 出错了`);
  return ask.undone
    ? said("", "已撤销")
    : said(
        "fe-ok",
        icon("tick"),
        `${by} ${ask.did && !ask.did.length && !ask.left.length ? "回话了" : "改好了"}`,
      );
}

const plain = (text: string) => text.replace(/\s+/g, " ").trim();
function didLine(did: Did, more: boolean): HTMLElement {
  const row = el("div", "fe-did"),
    where = [
      did.page
        ? pageName(did.page) + (did.variant ? ` 的方案 ${did.variant}` : "")
        : did.layout
          ? `版式「${did.layout}」`
          : "",
      did.lang && host.deck.langs.length > 1 ? did.lang : "",
    ]
      .filter(Boolean)
      .join(" ");
  if (more || !(did.old || did.new))
    row.append(el("span", "", [did.what, where].filter(Boolean).join("，")));
  if (did.old) row.append(el("del", "", plain(did.old)));
  if (did.new) row.append(el("ins", "", plain(did.new)));
  return row;
}
const stuckFiles = ({ left }: View): HTMLElement[] =>
  left.length ? [said("fe-bad", icon("warning"), `${left.join("、")} 撤销时退不回，要自己改`)] : [];
function outcome(ask: View): HTMLElement[] {
  if (ask.state !== "done") return stuckFiles(ask);
  const open = looking === ask.id && !ask.undone,
    did = ask.did ?? [],
    acts = el("div", "fe-acts"),
    first = did.find(one => one.kind === "text" && one.lang === host.current().lang) ?? did[0];
  const shown = open ? did : first && !ask.undone ? [first] : [];
  if (did.length && !ask.undone)
    acts.append(action(open ? "收起改动" : "看改了什么", () => seeChanges(ask, !open)));
  if (canAsk() && ask.undoable) acts.append(action("撤销这处", () => void undoAsk(ask)));
  if (canAsk() && ask.undone) acts.append(action("恢复这处", () => void redoAsk(ask)));
  const checked = ask.layout,
    notes: HTMLElement[] = [];
  if (checked?.error) notes.push(said("fe-bad", icon("warning"), `版面没查成：${checked.error}`));
  else if (checked?.found.length)
    notes.push(
      said("fe-bad", icon("warning"), `版面有 ${checked.found.length} 处要看`),
      ...checked.found.map(line => el("p", "fe-found", line)),
    );
  else if (checked && !ask.undone) notes.push(said("", "版面查过，没有问题"));
  else if (did.length && !ask.undone && Date.now() - Date.parse(ask.finished!) < LOOKED_AT)
    notes.push(said("", "正在查版面"));
  notes.push(...stuckFiles(ask));
  if (ask.gone) notes.push(said("", "后来又改过，撤不了这处"));
  if (ask.stays) notes.push(said("", ask.stays));
  return [
    ...shown.map(one => didLine(one, open)),
    ...notes,
    ...(acts.childElementCount ? [acts] : []),
  ];
}
function seeChanges(ask: View, on: boolean): void {
  looking = on ? ask.id : null;
  const page = ask.did?.find(did => did.page)?.page,
    thread = hitOf(ask.thread)?.th,
    now = host.current();
  if (thread) look(thread);
  if (on && page && page !== now.name) {
    const at = host.list().findIndex(section => section.getAttribute("data-page") === page);
    if (at >= 0) host.show(at);
  }
  redraw();
}
export function changedHere(): Element[] {
  if (!looking) return [];
  const { el, name, lang } = host.current(),
    ask = allRows()
      .flatMap(({ thread }) => asksOf(thread))
      .find(one => one.id === looking && !one.undone);
  return (ask?.did ?? [])
    .filter(did => did.page === name && (!did.lang || did.lang === lang))
    .flatMap(did => el.querySelector(`.b[data-id="${CSS.escape(did.block)}"]`) ?? []);
}

const AT_ONCE = 10_000;
const reach = new Map<string, number>();
function lengthy(tag: string, look: string, said: string, text: string): HTMLElement[] {
  const upTo = reach.get(said) ?? AT_ONCE;
  if (text.length <= upTo) return [el(tag, look, text)];
  const start = text.slice(0, upTo).replace(/[\uD800-\uDBFF]$/, "");
  return [
    el(tag, look, `${start}…`),
    action(t("看后面的", "Show more"), () => {
      reach.set(said, upTo + AT_ONCE);
      drawComments();
    }),
  ];
}
function message({ by, ts, text }: Shown, thread: Thread): HTMLElement {
  const row = el("div", "fe-reply"),
    top = el("p", "fe-who-said");
  top.append(el("b", "", by || t("没署名", "No name")), el("span", "", ago(ts)));
  row.append(top, ...lengthy("p", "fe-said-text", `${thread.id} ${ts}`, text));
  return row;
}
const aboutAll = () => t("对整份稿子说一句", "About the whole deck"),
  answerHere = () => t("回复", "Reply");
export const lostHere = (): string =>
  t(
    "这个浏览器存不下批注，关掉页面就没了。写完马上复制出来",
    "This browser cannot keep your comments. They are gone once you close this page. Copy them right after writing",
  );
function replyLine(thread: Thread): Field {
  if (reply?.id === thread.id) return reply.line;
  const line = field(
    answerHere(),
    desk.replies[thread.id] ?? "",
    text => {
      if (text) desk.replies[thread.id] = text;
      else delete desk.replies[thread.id];
      keepDesk();
    },
    (text, at) => {
      const post = (waiter?: string) => {
        line.area.value = "";
        line.area.dispatchEvent(new Event("input"));
        answer(thread, text, waiter);
      };
      if (tabOf(thread) === "ai" && canAsk()) pickWaiter(at, post);
      else post();
    },
  );
  reply = { id: thread.id, line };
  return line;
}
function inputRow({ area, send }: Field): HTMLElement {
  const row = el("div", "fe-line");
  row.append(area, send);
  row.onclick = () => area.focus();
  return row;
}
function actions(thread: Thread, turn: Turn | null): HTMLElement {
  const acts = el("div", "fe-acts"),
    done = closed(thread),
    answered = msgs(thread).some((one: Shown) => !one.mine);
  if (!host.deck.review)
    acts.append(
      action(done ? t("重新打开", "Reopen") : t("解决", "Resolve"), () => {
        resolve(thread, !done);
        if (!done) desk.open = null;
        keepDesk();
        heat(null);
        save();
        redraw();
      }),
    );
  if (canAsk() && !done && !turn && tabOf(thread) === "people")
    acts.append(action("交给 AI", at => pickWaiter(at, waiter => giveToAi(thread, waiter))));
  if (canAsk() && (turn?.is === "held" || (turn?.is === "waiting" && !answered)))
    acts.append(action("不交给 AI 了", () => keepFromAi(thread)));
  acts.append(
    action(
      icon("more"),
      at => {
        mountMenu();
        openMenu(at, [
          {
            label: t("删掉这一串", "Delete thread"),
            danger: true,
            sure: t("再点一次就删掉", "Click again to delete"),
            run: () => remove(thread),
          },
        ]);
      },
      t("更多", "More"),
      "fe-square",
    ),
    el("span", "fe-gap"),
    action(icon("close"), closeThread, t("收起（Esc）", "Collapse (Esc)"), "fe-square"),
  );
  return acts;
}
function handAgain(thread: Thread, turn: Turn | null): HTMLElement[] {
  if (!canAsk() || !turn || turn.is === "handing" || closed(thread)) return [];
  const again = turn.is === "failed" || ("stuck" in turn && turn.stuck);
  if (turn.is !== "held" && !again) return [];
  const acts = el("div", "fe-acts");
  acts.append(
    action(again ? "重新交" : "交给 AI", at =>
      pickWaiter(at, waiter => giveToAi(thread, waiter, again || undefined)),
    ),
  );
  return [acts];
}
function isLost(thread: Thread, page: string): boolean {
  if (closed(thread) || (thread.variant && takeShown(page, thread.variant) === false)) return false;
  const { name, lang, el } = host.current();
  return (
    (!!page && host.pages().indexOf(page) < 0) ||
    (!isWaiting(thread) &&
      (lost(thread) ||
        !!legacyLost[thread.id as keyof typeof legacyLost] ||
        (thread.kind === "el" && page === name && thread.lang === lang && !find(thread, el))))
  );
}
function card({ thread, page }: Row): HTMLElement {
  const [first, ...rest] = msgs(thread) as [Shown | undefined, ...Shown[]],
    open = threadOpen() && thread.id === desk.open,
    turn = turnOf(thread),
    done = closed(thread);
  const row = el("div", ["fe-cc", open && "on", done && "fe-done"].filter(Boolean).join(" ")),
    main = el("button", "fe-cc-main") as HTMLButtonElement,
    top = el("span", "fe-cc-top"),
    asks = asksOf(thread),
    [words, ...further] = lengthy("span", "fe-cc-text", thread.id, first?.text ?? "");
  row.dataset.thread = thread.id;
  main.type = "button";
  top.append(
    el("b", "", first?.by || t("没署名", "No name")),
    el("span", "", ago(first?.ts ?? "")),
  );
  if (fresh(thread)) top.append(el("span", "fe-news", t("有新回复", "New reply")));
  top.append(
    el(
      "em",
      "",
      pageName(page) +
        (thread.variant && takeShown(page, thread.variant) !== undefined
          ? `，方案 ${thread.variant}`
          : ""),
    ),
  );
  main.append(
    top,
    el(
      "span",
      "fe-cc-what",
      whatOf(thread) +
        (page && host.deck.langs.length > 1 && thread.lang !== host.current().lang
          ? ` [${thread.lang}]`
          : ""),
    ),
    words!,
  );
  main.onclick = () => (open ? closeThread() : openThread(thread.id));
  row.append(main, ...further);
  if (isLost(thread, page))
    row.append(
      said(
        "fe-bad",
        icon("warning"),
        t("原来那样东西找不到了", "The place it was attached to is gone"),
      ),
    );

  const answers = (one: Shown) =>
    one.mine ? undefined : asks.find(ask => ask.finished === one.ts && ask.reply === one.text);
  if (open) {
    let stated = false;
    rest.forEach(one => {
      const ask = answers(one),
        latest = !!ask && !!turn && "ask" in turn && turn.ask.id === ask.id;
      row.append(message(one, thread));
      if (latest) row.append(statusOf(turn));
      if (ask) row.append(...outcome(ask));
      stated ||= latest;
    });
    if (turn && !stated) row.append(statusOf(turn));
    row.append(...handAgain(thread, turn), inputRow(replyLine(thread)), actions(thread, turn));
    return row;
  }
  if (turn) row.append(statusOf(turn));
  const last = rest.at(-1);
  if (turn && "ask" in turn && (turn.is === "done" || turn.is === "failed"))
    row.append(el("p", "fe-cc-answer", turn.ask.reply ?? ""), ...outcome(turn.ask));
  else if (last && !turn && tabOf(thread) === "ai") row.append(el("p", "fe-cc-answer", last.text));
  row.append(...handAgain(thread, turn));
  if (tabOf(thread) === "people" && rest.length)
    row.append(
      said(
        "",
        t(`${rest.length} 条回复`, `${rest.length} ${rest.length > 1 ? "replies" : "reply"}`),
      ),
    );
  return row;
}

function rowsOf(tab: To): Row[] {
  const { name } = host.current(),
    born = ({ thread }: Row) => thread.msgs[0]?.ts ?? "",
    here = ({ page }: Row) => Number(page === name);
  return allRows()
    .filter(
      ({ thread, page }) =>
        tabOf(thread) === tab &&
        ((thread.id === desk.open && threadOpen()) ||
          ((!closed(thread) || desk.resolved) && (!desk.page || page === name))),
    )
    .sort(
      (a, b) =>
        (tab === "people" ? here(b) - here(a) : 0) ||
        (born(a) < born(b) ? 1 : born(a) > born(b) ? -1 : 0),
    );
}
export function drawComments(): void {
  const tab = tabNow(),
    { name, lang, el: section } = host.current(),
    typing = [whole, reply?.line].find(line => !!line && line.area === document.activeElement);
  (marksOf(name) as Thread[]).forEach(thread => thread.lang === lang && upgrade(thread, section));
  if (!whole) build();
  hinted(whole!, aboutAll());
  if (reply) hinted(reply.line, answerHere());
  drawScope();
  drawCalls(tab);
  const rows = rowsOf(tab),
    top = list.scrollTop;
  list.replaceChildren(
    ...(rows.length
      ? rows.map(card)
      : [
          el(
            "p",
            "fe-none",
            tab === "ai"
              ? t("还没有交给 AI 的", "Nothing for AI yet")
              : host.deck.review
                ? t("还没有批注", "No comments yet")
                : t("还没有留言", "No notes yet"),
          ),
        ]),
    ...(served || host.deck.review
      ? []
      : [
          el(
            "p",
            "fe-none",
            unkept
              ? lostHere()
              : t(
                  "没开本地服务，批注只存在这个浏览器里",
                  "No local server. Comments stay in this browser only",
                ),
          ),
        ]),
  );
  list.scrollTop = top;
  whole!.area.disabled = inMaster();
  if (typing?.area.isConnected) typing.area.focus({ preventScroll: true });
}
export function postDrafts(): void {
  const words = desk.whole.trim();
  if (words) {
    desk.whole = "";
    if (whole) {
      whole.area.value = "";
      whole.area.dispatchEvent(new Event("input"));
    }
    write({ kind: "deck" }, words, "people");
  }
  for (const [id, text] of Object.entries(desk.replies)) {
    const thread = hitOf(id)?.th;
    if (!thread || !text.trim()) continue;
    if (reply?.id === id) reply = null;
    answer(thread, text.trim());
  }
}
export function seatList(id: string): void {
  list.querySelector(`[data-thread="${id}"]`)?.scrollIntoView({ block: "nearest" });
  if (reply?.id === id) reply.line.area.focus({ preventScroll: true });
}
function build(): void {
  whole = field(
    aboutAll(),
    desk.whole,
    text => {
      desk.whole = text;
      keepDesk();
    },
    (text, at) => {
      const post = (waiter?: string) => {
        whole!.area.value = "";
        whole!.area.dispatchEvent(new Event("input"));
        write({ kind: "deck" }, text, canAsk() ? tabNow() : "people", waiter);
      };
      if (tabNow() === "ai" && canAsk()) pickWaiter(at, post);
      else post();
    },
  );
  whole.area.classList.add("fe-whole");
  foot.append(inputRow(whole));
  comments.append(scope, calls, list, foot);
}
