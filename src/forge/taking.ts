import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { KEPT_AFTER_TAKE } from "../deck/archive.ts";
import { DeckError, plainMessage } from "../deck/error.ts";
import { pageName } from "../deck/names.ts";
import { workerNow } from "./asks.ts";
import { mustBeDeck } from "./deck.ts";
import { placesOf, tornIn } from "./heard.ts";
import { drop } from "./held.ts";
import { keepMoment, moment } from "./kept.ts";
import { minute } from "./named.ts";
import { packOf, writtenIn } from "./pack.ts";
import { pagesNow } from "./pages.ts";
import { readParcel } from "./parcel.ts";
import { Past } from "./past.ts";
import {
  arrive,
  laterSaid,
  newWords,
  type Received,
  type Standing,
  type Waiting,
  waiting,
} from "./receive.ts";
import { isOpen, isPageItem, nameIn, nameOf, type Row, type Taken, wordOf } from "./standing.ts";
import { checked, take, type Took } from "./take.ts";
import { pageAt } from "./variant.ts";
import { BY_COMMAND, EVERY, placeOf, quoted, typedAs, typedOf } from "./voice.ts";
import { Shown } from "./book.ts";
import type { Item } from "./fitted.ts";
import type { Change } from "./history.ts";

type Wanted = {
  side: Taken["side"] | undefined;
  scripts: boolean;
  by: string | undefined;
  after: string | undefined;
};

const COLUMN = 12,
  SAMPLES = 3;

const widthOf = (word: string) =>
  [...word].reduce((sum, c) => sum + (/[\p{Script=Han}，。、：；（）「」]/u.test(c) ? 2 : 1), 0);

const lineOf = (row: Row) => {
  const word = typedOf(row);
  return `  ${word}${" ".repeat(Math.max(COLUMN - widthOf(word), 1))}${isOpen(row) ? "" : "✓ "}${row.label}`;
};
const direct = (row: Row, scripts = false) =>
  row.state === "open" &&
  row.how !== "dropped" &&
  isPageItem(row.item) &&
  row.wont === null &&
  (scripts || !row.scripts.length);

function sampled(open: readonly Row[]): string {
  const plain = open.filter(row => row.how !== "dropped" && !row.scripts.length);
  return (plain.length ? plain : open).slice(0, SAMPLES).map(typedOf).join(" ");
}

const titled = ({ title }: Pick<Standing, "title">) => `《${title}》`;
const refusal = ({ rows }: Pick<Standing, "rows">) =>
  rows.find(row => row.wont !== null)?.wont ?? null;

function offers(
  file: string,
  standing: Standing,
  packed: boolean,
  say: (line: string) => void,
): void {
  const { rows, by } = standing,
    open = rows.filter(isOpen),
    wont = refusal(standing),
    head = `${titled(standing)}里的页`;
  if (wont) return say(`${head}一页也拿不了：${wont}`);
  say(packed ? `${head}，${by}打包的` : head);
  for (const row of [...open, ...rows.filter(row => !isOpen(row))]) say(lineOf(row));
  if (!rows.length) return say("没有能拿的，每一页都和这份稿子里的一样");
  if (!open.length) return say("都拿过了");
  say(`拿哪几页：take ${quoted(file)} ${sampled(open)} --after 页名 --by 名字`);
}

function headOf({ by, ts, whole }: Standing): string {
  return `${by}${whole ? "打包的" : "发回的"}，${minute(ts)}`;
}

function brings(root: string, { added, pages }: Received["comments"]): string[] {
  if (!added) return [];
  const places = placesOf(root, pages);
  return [`带来 ${added} 条批注${places ? `，在${places}` : ""}`];
}

function shows(
  standing: Standing,
  say: (line: string) => void,
  came: readonly string[] = [],
  broken: readonly string[] = [],
): void {
  const { rows } = standing,
    open = rows.filter(isOpen);
  say([headOf(standing), ...came].join("。"));
  for (const line of broken) say(line);
  for (const row of [...open, ...rows.filter(row => !isOpen(row))]) say(lineOf(row));
  if (!rows.length) say("没有要收的，页和设置都和这份稿子里的一样，或者对方没动过");
  else if (!open.length) say("都定了");
}

function showsWaiting(all: readonly Waiting[], say: (line: string) => void): void {
  for (const one of all)
    if (one.stuck === null) shows(one, say);
    else {
      say(one.by ? headOf(one) : "收到的一份");
      say(`  ${one.stuck}`);
    }
  if (!all.length) say("没有等着收的");
  if (all.some(({ stuck }) => stuck !== null)) say("读不出来的，在网页的「改动历史」里点 × 拿掉");
}

function hints(file: string, { rows, by }: Standing, say: (line: string) => void): void {
  const single = rows.filter(row => row.state === "open" && row.wont === null),
    name = quoted(file);
  if (single.length) say(`收哪几样：take ${name} ${sampled(single)} --by 名字`);
  if (rows.some(row => direct(row))) say(`${by}改的和加的页全收：take ${name} ${EVERY} --by 名字`);
  if (rows.some(row => row.state === "both"))
    say(`两边都改了的，写明用谁的：--theirs 用${by}的，--mine 留我的`);
}

function leftOpen(
  file: string,
  { rows, whole }: Standing,
  landed: readonly Change[],
  say: (line: string) => void,
): void {
  const done = new Set(landed.map(({ take }) => take!.item)),
    left = rows.filter(row => row.state !== "settled" && !done.has(row.item)).map(typedOf);
  if (left.length)
    say(
      `还有 ${left.length} ${whole ? "页没拿" : "样没定"}：${left.join("、")}。看清单：take ${quoted(file)}`,
    );
}

function told(root: string, { file, take: taken }: Change, comments = 0): string {
  const { how, side, number, title = null } = taken!,
    item = taken!.item as Item,
    word = nameOf({ item, title });
  if (!isPageItem(item)) return `${side === "mine" ? "没收" : "收了"} ${word}`;
  if (side === "mine")
    return file.startsWith("pages/") ? `留了我的 ${word}（第 ${number} 页）` : `没收 ${word}`;
  if (how === "dropped") return `收了 ${word}（删掉了第 ${number} 页）`;
  const name = pageName(file),
    at = pagesNow(root).findIndex(path => pageName(path) === name) + 1;
  return `收了 ${word}（第 ${at} 页${name === nameIn(item) ? "" : `，在这里叫 ${name}`}）${comments ? `，带着 ${comments} 条批注` : ""}`;
}

function stopLine({ changes, rows, stopped }: Took): string {
  const { item, why, untouched } = stopped!,
    row = rows.find(one => one.item === item),
    unit = [item, ...untouched, ...changes.map(({ take }) => take!.item)].every(isPageItem)
      ? "页"
      : "项",
    left = untouched.length ? `。后面 ${untouched.length} ${unit}没动` : "",
    place = row ? placeOf(row) : wordOf(item);
  return `${changes.length ? `收了 ${changes.length} ${unit}。` : ""}${why.startsWith(place) ? why : `${place}收不了：${why}`}${left}`;
}

function chosen(
  root: string,
  standing: Standing,
  what: readonly string[],
  { side, scripts }: Wanted,
): Row[] {
  const { rows, by, whole } = standing,
    later = laterSaid(root, standing),
    wont = whole ? refusal(standing) : null;
  if (later ?? wont) throw new DeckError((later ?? wont)!);
  if (what[0] === EVERY) return rows.filter(row => direct(row, scripts));
  const able = rows.map(typedOf).join("、");
  return what.map(word => {
    const row = rows.find(one => typedAs(one).includes(word));
    if (row) return whole ? row : checked(row, { side, scripts }, by, BY_COMMAND);
    throw new DeckError(
      `${
        whole
          ? `${titled(standing)}里没有能拿的 ${word} 这一页，或者这份稿子里已经有一模一样的`
          : `${by}发回的里没有 ${word} 这一样要收的`
      }${able ? `。能写的有：${able}` : ""}`,
    );
  });
}

async function takes(
  root: string,
  id: string,
  rows: readonly Row[],
  { side, scripts, by, after }: Wanted,
): Promise<Took> {
  const past = new Past(root);
  try {
    return await take(
      root,
      past,
      {
        id,
        items: rows.map(({ item, seen }) => ({ item, seen })),
        ...(side ? { side } : {}),
        ...(after === undefined ? {} : { after: pageName(pageAt(root, after).file) }),
        scripts,
        by: by ?? workerNow(root) ?? "",
      },
      new Shown(root),
      BY_COMMAND,
    );
  } finally {
    past.close();
  }
}

function keptAfter(root: string): string[] {
  try {
    keepMoment(root, moment(root), KEPT_AFTER_TAKE);
    return [];
  } catch (e) {
    if (plainMessage(e) === null) throw e;
    return ["收下的都在稿子里，只是收完的样子没留成一份存档"];
  }
}

function writtenNew(root: string, folder: string, { id, whole }: Received): number {
  if (whole) return 0;
  try {
    return newWords(root, id, writtenIn(folder));
  } catch (e) {
    if (plainMessage(e) === null) throw e;
    return 0;
  }
}

export async function taking(
  root: string,
  file: string | undefined,
  what: readonly string[],
  wanted: Wanted,
  say: (line: string) => void,
): Promise<void> {
  mustBeDeck(root);
  if (file === undefined) return showsWaiting(waiting(root), say);
  const folder = existsSync(file) && statSync(file).isDirectory();
  if (!folder && !(existsSync(file) && statSync(file).isFile()))
    throw new DeckError(`找不到要收的文件：${file}`);
  if (folder && realpathSync(file) === realpathSync(root))
    throw new DeckError(
      "这就是这份稿子自己，没有别的稿子的页可拿。要多一页一样的，在网页上复制那一页",
    );
  const parcel = folder ? packOf(file) : readParcel(readFileSync(file));
  if (what.length && parcel.manifest.header.kind === "comments")
    throw new DeckError(
      `这个文件里只有批注，没有页可收。去掉后面写的那几样，再收一次：take ${quoted(file)}`,
    );
  const came = arrive(root, parcel),
    written = folder ? writtenNew(root, file, came.received) : 0,
    unheard = written
      ? [`那一份里新写了 ${written} 条批注，读目录不带批注。要带过来，让对方打包发回，再收那个文件`]
      : [];
  try {
    await answered(root, file, what, wanted, came, !folder, unheard, say);
  } finally {
    if (folder && came.received.fresh) drop(root, came.received.id);
  }
}

async function answered(
  root: string,
  file: string,
  what: readonly string[],
  wanted: Wanted,
  { received, back }: ReturnType<typeof arrive>,
  packed: boolean,
  unheard: readonly string[],
  say: (line: string) => void,
): Promise<void> {
  const { id, by, whole, comments, told: heard } = received;
  if (heard) return heard.forEach(say);
  if (!what.length) {
    const later = laterSaid(root, received);
    if (later) return say(later);
    if (whole) return offers(file, received, packed, say);
    shows(received, say, [...brings(root, comments), ...unheard], tornIn(comments));
    return hints(file, received, say);
  }
  let landed = 0;
  try {
    const rows = chosen(root, received, what, wanted),
      took = rows.length ? await takes(root, id, rows, wanted) : null;
    landed = took?.changes.length ?? 0;
    if (took?.stopped && !landed) throw new DeckError(stopLine(took));
    const unkept = landed && wanted.side !== "mine" ? keptAfter(root) : [];
    const lines = took
      ? [
          ...(whole
            ? []
            : took.changes.map(one => told(root, one, took.comments[one.take!.item as Item]))),
          ...took.told,
        ]
      : [whole ? `${titled(received)}里没有能直接拿的页` : `${by}改的和加的页里，没有能直接收的`];
    for (const line of [
      ...lines,
      ...brings(root, comments),
      ...unheard,
      ...tornIn(comments),
      ...unkept,
    ])
      say(line);
    if (took?.stopped) throw new DeckError(stopLine(took));
    if (what[0] === EVERY) leftOpen(file, received, took?.changes ?? [], say);
  } catch (e) {
    if (!landed) back();
    throw e;
  }
}
