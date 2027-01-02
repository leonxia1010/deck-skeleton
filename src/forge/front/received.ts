import { PARTS, recorded, toldInEnglish } from "../recorded.ts";
import type { Row } from "../standing.ts";
import type { Received, Standing, Took } from "../take.ts";
import {
  type Against,
  comparing,
  compareTo,
  endCompare,
  keepHeld,
  lookAgain,
  lookingBack,
  showPage,
  showThen,
  type Sight,
} from "./compare.ts";
import { showTab } from "./comments.ts";
import { hold } from "./doc.js";
import { el, get, keep, post, sectionOf, send, t, who } from "./dom.js";
import { action } from "./fields.ts";
import { blocked } from "./history.js";
import * as host from "./host.ts";
import { icon } from "./icons.ts";
import { startOver } from "./kept.ts";
import { type Choice, type Item, openMenu } from "./menu.ts";
import { clearWarning, drawBanner, say, warn, type Way } from "./notice.ts";
import { editing, go, ui } from "./ui.ts";

type Side = "theirs" | "mine";
type Reply = { readonly code: number; readonly body: any };
type Place = {
  item: string | null;
  on: string | null;
  sure: boolean;
  readonly refused: Map<string, string>;
  readonly after: Map<string, string | null>;
};

export const HELD_RECEIVED = "received:";
const LIMIT = 2 ** 27,
  TOO_BIG = "这个文件超过 128 MB，网页上收不了。让 AI 用命令收：take <文件>",
  STOPPED = "没收成，本地服务停了",
  WONT = "收不了：";
const picker = el("input") as HTMLInputElement;

const isPage = ({ item }: Row) => item.startsWith("page/");
const isOpen = ({ state }: Row) => state !== "settled";
const isGone = ({ state, how, side }: Row) =>
  state === "settled" && how === "added" && side === "theirs";
const openIn = (rows: readonly Row[]) => rows.filter(isOpen).length;
const unsaid = (error: string) => (): Reply => ({ code: 0, body: { error } });
const partOf = ({ item, title }: Row) =>
  item === "order"
    ? title!
    : recorded(PARTS[item.split("/")[0] as keyof typeof PARTS], { name: title ?? "" });
const placeOf = (row: Row) =>
  !isPage(row) ? partOf(row) : row.how === "added" ? `「${row.title}」` : `第 ${row.number} 页`;
const verdict = ({ side }: Row) => (side === "theirs" ? "收了" : "没收");
const yes = ({ state }: Row, by: string) => (state === "both" ? `用${by}的` : "收");
const no = ({ state }: Row) => (state === "both" ? "留我的" : "不收");
const yesTip = ({ state, how }: Row, by: string) =>
  how === "dropped"
    ? `照${by}的删掉这一页，能撤`
    : state === "both"
      ? `换成${by}的这一页，我改的会被换掉，能撤`
      : how === "added"
        ? "把这一页放进稿子，能撤"
        : `把这一页换成${by}改的，能撤`;
const noTip = ({ state }: Row, by: string) =>
  `${state === "both" ? `留着我的，${by}的不收` : "留着我现在的"}。这一项就定了，能撤`;

function asks(row: Row, by: string): string | null {
  const goes =
    row.how === "dropped"
      ? `这一${isPage(row) ? "页" : "样"}会删掉，能撤`
      : row.state === "both" && row.how === "changed"
        ? "你改的会被换掉，能撤"
        : "";
  if (row.scripts.length)
    return t(
      `这一页带着一段程序（${row.scripts.join("、")}），收进来会在你的电脑上跑。${goes && `${goes}。`}信得过${by}再点一次`,
      `This slide carries a program (${row.scripts.join(", ")}) that will run on your computer. If you trust ${by}, click again`,
    );
  return goes ? `再点一次，${goes}` : null;
}
const grey = ({ wont, item }: Row, { refused }: Place) => wont !== null || refused.has(item);
const direct = (row: Row, place: Place) =>
  row.state === "open" &&
  row.how !== "dropped" &&
  isPage(row) &&
  !row.scripts.length &&
  !grey(row, place);

function nextOpen(rows: readonly Row[], item: string): string | null {
  const at = rows.findIndex(row => row.item === item),
    open = [...rows.slice(at + 1), ...rows.slice(0, at + 1)].filter(
      row => isPage(row) && isOpen(row),
    );
  return open[0]?.item ?? null;
}

async function standingOf(id: string): Promise<Standing | null> {
  const { code, body }: Reply = await get(`api/received?id=${id}`).catch(unsaid("本地服务停了"));
  if (code === 200) return body;
  say(body.error);
  if (code === 409 && (comparing()?.id ?? id) === id) endCompare();
  return null;
}
export const lookReceived = (id: string) =>
  void window.open(`api/received/view?id=${id}`, "_blank");

type Compared = Against & { readonly pick: (row: Row) => void };
function dealing({ id }: Standing, place: Place, undone: (row: Row) => void = () => {}) {
  const leave = (item: string | null, said: string): void => {
    place.item = item;
    keepHeld();
    startOver(said);
  };
  const asking = async (items: readonly Row[], more: object): Promise<Took | null> => {
    if (blocked()) return null;
    hold(true);
    const { code, body }: Reply = await post("api/take", {
      id,
      items: items.map(({ item, seen }) => ({ item, seen })),
      ...more,
      by: who(),
    }).catch(unsaid(STOPPED));
    hold(false);
    if (code === 200) return body;
    say(body.error);
    void lookAgain();
    return null;
  };
  const undo = async (row: Row): Promise<void> => {
    if (blocked()) return;
    const found: Reply = await get(
      `api/received/decision?id=${id}&item=${encodeURIComponent(row.item)}`,
    ).catch(unsaid("没撤掉，本地服务停了"));
    if (found.code !== 200) {
      say(found.body.error);
      return void lookAgain();
    }
    hold(true);
    const { code, body }: Reply = await post("api/undo", { id: found.body.id }).catch(
      unsaid("没撤掉，本地服务停了"),
    );
    hold(false);
    if (code !== 200) return say(code === 409 ? `先撤掉后面的改动：${body.error}` : body.error);
    undone(row);
    leave(isPage(row) ? row.item : null, t("撤掉了 1 处", "Undid 1 change"));
  };
  const settledActs = (row: Row, said: string): HTMLElement[] => {
    const back = keep(
      action(
        t("撤掉", "Undo"),
        () => void undo(row),
        t("撤掉这个决定，这一项回到没定", "Undo this choice"),
      ),
    );
    return [el("span", "fe-verdict", said), back];
  };
  return { leave, asking, undo, settledActs };
}

function theirs(now: Standing, place: Place): Compared {
  const { id, by, rows } = now,
    { leave, asking, undo, settledActs } = dealing(now, place);
  const here = (): Row | undefined => {
    const { name } = host.current();
    return (
      (place.on === name && rows.find(row => row.item === place.item)) ||
      rows.find(row => isPage(row) && row.page === name)
    );
  };
  const sightOf = (row: Row | undefined): Sight | string => {
    if (!row) return "这一页没有要定的";
    if (row.how === "dropped") return `${by}删了这一页`;
    return {
      at: `api/received/page?id=${id}&item=${encodeURIComponent(row.item)}`,
      instead: error => {
        if (!error.startsWith(WONT)) return null;
        place.refused.set(row.item, error);
        return error;
      },
      lands: ({ secs, pages = [] }) => {
        if (row.page !== null) return null;
        const his = (sectionOf(secs[0]!) as HTMLElement).dataset.page!,
          after = pages[pages.indexOf(his) - 1] ?? null;
        place.after.set(row.item, after);
        return (place.on = after ?? host.list()[0]!.dataset.page!);
      },
    };
  };
  const pick = (row: Row): void => {
    const sight = sightOf(row);
    Object.assign(place, { item: row.item, on: row.page ?? host.current().name, sure: false });
    keepHeld();
    if (row.page !== null) showPage(row.page);
    if (typeof sight !== "string") void showThen(sight);
  };
  const decide = async (row: Row, side: Side): Promise<void> => {
    const took = await asking([row], {
      ...(side === "mine" || row.state === "both" ? { side } : {}),
      ...(side === "theirs" && row.scripts.length ? { scripts: true } : {}),
    });
    if (!took) return;
    const at = placeOf(row),
      came = took.comments[row.item],
      said =
        side === "mine"
          ? row.state === "both"
            ? `${at}留了我的`
            : `没收${at}`
          : row.how === "dropped"
            ? `照${by}的，删掉了${at}`
            : `收了${at}${came ? `，带着 ${came} 条批注` : ""}`;
    leave(nextOpen(took.rows, row.item), [said, ...took.told].join("。"));
  };
  const takeAll = async (all: readonly Row[]): Promise<void> => {
    const took = await asking(all, {});
    if (!took) return;
    const { changes, stopped } = took,
      n = changes.length,
      done = n ? `收了 ${n} 页` : "";
    if (!stopped) return leave(nextOpen(took.rows, all.at(-1)!.item), done);
    const at = placeOf(all.find(row => row.item === stopped.item)!),
      why = stopped.why.startsWith(at) ? stopped.why : `${at}收不了：${stopped.why}`,
      left = stopped.untouched.length,
      said = [done, why, left ? `后面 ${left} 页没动` : ""].filter(Boolean).join("。");
    if (n) return leave(stopped.item, said);
    say(said);
    void lookAgain();
  };
  const lines = (row: Row): Choice => {
    const label = isPage(row)
      ? row.label
      : isOpen(row)
        ? partOf(row)
        : `${partOf(row)}，${verdict(row)}`;
    const sure = asks(row, by);
    if (isGone(row))
      return {
        label: `✓ ${label}`,
        sub: [{ label: "再收一次", ...(sure && { sure }), run: () => void decide(row, "theirs") }],
      };
    if (!isOpen(row))
      return { label: `✓ ${label}`, sub: [{ label: "撤掉", run: () => void undo(row) }] };
    if (isPage(row))
      return { label, faint: grey(row, place), on: row === here(), run: () => pick(row) };
    return {
      label,
      sub: [
        { label: yes(row, by), ...(sure && { sure }), run: () => void decide(row, "theirs") },
        { label: no(row), run: () => void decide(row, "mine") },
      ],
    };
  };
  const menu = (): Item[] => {
    const all = rows.filter(row => direct(row, place));
    return [
      ...[...rows.filter(isOpen), ...rows.filter(row => !isOpen(row))].map(lines),
      "-",
      ...(all.length
        ? [{ label: `收下${by}改的和加的 ${all.length} 页`, run: () => void takeAll(all) }]
        : []),
      { label: `看${by}的整份稿子`, run: () => lookReceived(id) },
    ];
  };
  const note = (row: Row): string => {
    if (row.how === "dropped" && isOpen(row)) return `${by}删了这一页`;
    if (row.how !== "added" || !isOpen(row) || grey(row, place)) return "";
    const what = row.label.startsWith("你删掉的") ? `你删掉的，${by}改了` : `${by}加的`,
      after = place.after.get(row.item);
    if (after === undefined) return what;
    return `${what}，收了排在${after === null ? "最前面" : `第 ${host.pages().indexOf(after) + 1} 页后面`}`;
  };
  const acts = (row: Row): HTMLElement[] => {
    if (!isOpen(row)) return settledActs(row, verdict(row));
    const sure = asks(row, by),
      leaveIt = keep(action(no(row), () => void decide(row, "mine"), noTip(row, by))),
      take: HTMLButtonElement = keep(
        action(
          place.sure ? sure! : yes(row, by),
          () => {
            if (!sure || place.sure) return void decide(row, "theirs");
            if (blocked()) return;
            place.sure = true;
            drawBanner();
          },
          "",
          "fe-main",
        ),
      );
    take.disabled = grey(row, place);
    take.title = take.disabled ? "这一页收不了，原因写在页面上" : yesTip(row, by);
    return [take, leaveIt];
  };
  return {
    id,
    pick,
    held: () => `${HELD_RECEIVED}${id}:${place.item ?? ""}`,
    sides: [`${by}的`, "我的"],
    sight: () => sightOf(here()),
    bar: sides => {
      const row = here(),
        open = openIn(rows),
        said = row ? note(row) : "";
      const all = keep(
        action(
          [open ? `${open} 项没定` : "都定了", icon("caret")],
          at => openMenu(at, menu()),
          `${by}改了哪几样，哪几样还没定`,
        ),
      );
      const from = el("span", "fe-said fe-from");
      from.append(el("span", "fe-who", by), "发回的");
      from.title = `${by}发回的`;
      return [
        from,
        all,
        sides,
        ...(said ? [el("span", "fe-note", said)] : []),
        ...(row ? acts(row) : []),
      ];
    },
    refresh: () => refreshed(id, place),
    left: () => {
      const was = place.sure;
      place.sure = false;
      if (place.item !== null && place.on !== host.current().name) {
        place.item = null;
        keepHeld();
      }
      if (was) drawBanner();
    },
  };
}

const inWords = (told: readonly string[]) => {
  const said = told.join("。");
  return t(said, toldInEnglish(said));
};
const wontSaid = (error: string) =>
  t(error, `This slide cannot be taken: ${toldInEnglish(error.slice(WONT.length))}`);
const pagesOf = (title: string) => t(`《${title}》里的页`, `Slides in “${title}”`);
const wholeOther = (id: string): Way => [
  t("看整份稿子", "See the whole deck"),
  () => lookReceived(id),
];

function another(now: Standing, place: Place): Compared {
  const { id, by, title, rows } = now,
    seat = () => host.current().name ?? "",
    on = (row: Row) => row.page === seat(),
    { leave, asking, undo, settledActs } = dealing(now, place, row => {
      const before = host.pages()[host.pages().indexOf(seat()) - 1];
      if (on(row) && before !== undefined) showPage(before);
    });
  const here = (): Row | undefined =>
    rows.find(row => row.item === place.item && (isOpen(row) || on(row))) ??
    rows.find(row => !isOpen(row) && on(row));
  const sightOf = (row: Row | undefined): Sight | string => {
    if (!row) return t("先在条上挑一页", "Pick a slide in the bar first");
    const after = isOpen(row) ? `&after=${encodeURIComponent(seat())}` : "";
    return {
      at: `api/received/page?id=${id}&item=${encodeURIComponent(row.item)}${after}`,
      instead: error => {
        if (!error.startsWith(WONT)) return null;
        place.refused.set(row.item, error);
        return wontSaid(error);
      },
    };
  };
  const pick = (row: Row): void => {
    Object.assign(place, { item: row.item, sure: false });
    keepHeld();
    if (!isOpen(row)) return showPage(row.page!);
    void showThen(sightOf(row) as Sight);
  };
  const takeIt = async (row: Row): Promise<void> => {
    const took = await asking([row], {
      after: seat(),
      ...(row.scripts.length ? { scripts: true } : {}),
    });
    if (took) leave(row.item, inWords(took.told));
  };
  const nameOf = (row: Row) =>
    t(row.label, `Slide ${row.number}: ${row.title ?? ""}${isOpen(row) ? "" : ", taken"}`);
  const again = (row: Row): Choice => {
    const sure = asks(row, by);
    return {
      label: t("再拿一次", "Take again"),
      ...(sure && { sure }),
      run: () => void takeIt(row),
    };
  };
  const menu = (): Item[] => [
    ...rows.map((row): Choice =>
      isOpen(row)
        ? {
            label: nameOf(row),
            faint: grey(row, place),
            on: row === here(),
            run: () => pick(row),
          }
        : {
            label: `✓ ${nameOf(row)}`,
            sub: [
              isGone(row) ? again(row) : { label: t("撤掉", "Undo"), run: () => void undo(row) },
            ],
          },
    ),
    "-",
    { label: t("看那份的整份稿子", "See that whole deck"), run: () => lookReceived(id) },
  ];
  const takeButton = (row: Row | undefined): HTMLElement => {
    const sure = row ? asks(row, by) : null,
      take: HTMLButtonElement = keep(
        action(
          place.sure ? sure! : t("拿这一页", "Take this slide"),
          () => {
            if (!sure || place.sure) return void takeIt(row!);
            if (blocked()) return;
            place.sure = true;
            drawBanner();
          },
          "",
          "fe-main",
        ),
      ),
      wont = !!row && grey(row, place);
    take.disabled = !row || wont || !lookingBack();
    const after = host.pages().indexOf(seat()) + 1;
    take.title = wont
      ? t("这一页拿不了，原因写在页面上", "This slide cannot be taken. The slide says why")
      : take.disabled
        ? t("先看着那份的一页，再拿", "Look at a slide of that deck first")
        : t(`放在第 ${after} 页后面，能撤`, `Goes after slide ${after}. You can undo it`);
    return take;
  };
  return {
    id,
    pick,
    held: () => `${HELD_RECEIVED}${id}:${place.item ?? ""}`,
    get sides() {
      return [t("那份的", "Theirs"), t("我的", "Mine")] as const;
    },
    sight: () => sightOf(here()),
    bar: sides => {
      const row = here(),
        n = rows.length,
        from = el("span", "fe-said fe-from"),
        all = keep(
          action(
            [t(`${n} 页`, `${n} ${n === 1 ? "slide" : "slides"}`), icon("caret")],
            at => openMenu(at, menu()),
            t("挑那份稿子的一页来看", "Pick a slide of that deck to look at"),
          ),
        );
      from.append(t("《", "Slides in “"), el("span", "fe-who", title), t("》里的页", "”"));
      from.title = pagesOf(title);
      return [
        from,
        all,
        sides,
        ...(row && !isOpen(row) ? settledActs(row, t("拿了", "Taken")) : [takeButton(row)]),
      ];
    },
    refresh: () => refreshed(id, place),
    left: () => {
      const was = place.sure;
      place.sure = false;
      if (rows.some(row => row.item === place.item && !isOpen(row) && !on(row))) {
        place.item = null;
        keepHeld();
      }
      if (was) drawBanner();
    },
  };
}

const placeAt = (): Place => ({
  item: null,
  on: null,
  sure: false,
  refused: new Map(),
  after: new Map(),
});
const barOf = (now: Standing, place: Place): Compared => (now.whole ? another : theirs)(now, place);

async function latest(now: Standing): Promise<Standing | null> {
  if (now.newer === null) return now;
  const later = await standingOf(now.newer);
  return later && latest(later);
}
const saysLater = ({ by }: Standing, { ts }: Standing): void =>
  say(`${by}后来又发过一份（${dayAndMinute(ts)}），这一份里有的那一份都有`);

async function refreshed(id: string, place: Place): Promise<Compared | null> {
  const now = await standingOf(id),
    last = now && (await latest(now));
  if (!last || comparing()?.id !== id) return null;
  if (last === now) return barOf(now, { ...place, sure: false });
  const next = barOf(last, placeAt()),
    row = last.rows.find(one => one.item === place.item && isOpen(one)),
    looking = lookingBack();
  compareTo(next);
  if (row && looking) next.pick(row);
  saysLater(now!, last);
  return null;
}

async function enter(now: Standing, wanted?: string): Promise<void> {
  const last = await latest(now);
  if (!last) return;
  const item =
    last === now && wanted !== undefined
      ? wanted
      : last.rows.find(row => isPage(row) && isOpen(row))?.item;
  if (ui.view.at !== "edit" && ui.view.at !== "show") go({ at: "edit" });
  const against = barOf(last, placeAt()),
    row = last.rows.find(one => one.item === item && isPage(one));
  compareTo(against);
  if (row && (isOpen(row) || (last.whole && row.page !== null))) against.pick(row);
  if (last !== now) saysLater(now, last);
}
function toComments({ pages }: Received["comments"]): void {
  const first = host.pages().find(name => pages.includes(name));
  if (ui.view.at !== "edit") go({ at: "edit" });
  if (first !== undefined) showPage(first);
  showTab("people");
}
export async function reopen(kept: string): Promise<void> {
  const [id, item] = kept.slice(HELD_RECEIVED.length).split(/:(.*)/s),
    now = await standingOf(id!);
  if (now) await enter(now, item);
}
export async function compareReceived(id: string): Promise<void> {
  const now = await standingOf(id);
  if (now) await enter(now);
}

function dayAndMinute(ts: string): string {
  const at = new Date(ts),
    two = (n: number) => String(n).padStart(2, "0"),
    year = at.getFullYear() === new Date().getFullYear() ? "" : `${at.getFullYear()}-`;
  return `${year}${two(at.getMonth() + 1)}-${two(at.getDate())} ${two(at.getHours())}:${two(at.getMinutes())}`;
}
async function receive(file: File): Promise<void> {
  clearWarning();
  if (file.size > LIMIT) return warn(TOO_BIG);
  const { code, body }: Reply = await send("api/receive", file).catch(unsaid(STOPPED));
  if (code !== 200) return warn(code === 413 ? TOO_BIG : body.error);
  const { by, title, rows, comments, id, whole, newer, told } = body as Received;
  if (newer !== null) return enter(body);
  if (told)
    return say(
      inWords(told),
      comments.added ? [t("去看", "See them"), () => toComments(comments)] : undefined,
    );
  if (whole) {
    if (!rows.length)
      return say(
        t(
          `《${title}》里没有能拿的，每一页都和这份稿子里的一样`,
          `Nothing to take from “${title}”: every slide is the same as in this deck`,
        ),
        wholeOther(id),
      );
    const [{ wont }] = rows as [Row];
    if (wont !== null && rows.every(row => row.wont === wont))
      return say(
        t(
          `${pagesOf(title)}一页也拿不了：${wont}`,
          `No slide of “${title}” can be taken. ${toldInEnglish(wont)}`,
        ),
        wholeOther(id),
      );
    return enter(body);
  }
  const open = openIn(rows),
    said = [
      `收到${by}发回的`,
      open ? `${open} 项没定` : rows.length ? "都定了" : "页和设置没有要收的",
      comments.added ? `带来 ${comments.added} 条批注` : "",
      comments.dropped ? `有 ${comments.dropped} 串批注写坏了，没收进来` : "",
    ].filter(Boolean);
  if (rows.length) await enter(body);
  say(said.join("，"), comments.added ? ["看批注", () => showTab("people")] : undefined);
}
async function receiveAll(files: readonly File[]): Promise<void> {
  for (const file of files) await receive(file);
}
export const askReceived = (): void => picker.click();

export function mountReceived(): void {
  picker.type = "file";
  picker.accept = ".deck";
  picker.hidden = true;
  picker.onchange = () => {
    const files = [...picker.files!];
    picker.value = "";
    void receiveAll(files);
  };
  document.body.append(picker);
  document.addEventListener(
    "dragover",
    e => {
      const items = [...(e.dataTransfer?.items ?? [])];
      if (editing() && items.some(({ kind, type }) => kind === "file" && !type)) e.preventDefault();
    },
    true,
  );
  document.addEventListener(
    "drop",
    e => {
      const decks = [...(e.dataTransfer?.files ?? [])].filter(({ name }) => /\.deck$/i.test(name));
      if (!editing() || !decks.length) return;
      e.preventDefault();
      e.stopPropagation();
      void receiveAll(decks);
    },
    true,
  );
}
