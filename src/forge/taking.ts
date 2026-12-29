import { existsSync, readFileSync, statSync } from "node:fs";
import { KEPT_AFTER_TAKE } from "../deck/archive.ts";
import { DeckError } from "../deck/error.ts";
import { pageName } from "../deck/names.ts";
import { workerNow } from "./asks.ts";
import { type Change, Shown } from "./edit.ts";
import { drop } from "./held.ts";
import { keepMoment, moment } from "./kept.ts";
import { minute } from "./named.ts";
import { pagesNow } from "./pages.ts";
import { Past } from "./past.ts";
import { isPageItem, type Item, nameIn, nameOf, type Row, type Taken, wordOf } from "./standing.ts";
import {
  BY_COMMAND,
  checked,
  EVERY,
  isOpen,
  laterSaid,
  placeOf,
  receive,
  type Standing,
  take,
  type Took,
  typedAs,
  typedOf,
  waiting,
} from "./take.ts";

type Wanted = {
  side: Taken["side"] | undefined;
  scripts: boolean;
  by: string | undefined;
};

const COLUMN = 12,
  SAMPLES = 3;

const widthOf = (word: string) =>
  [...word].reduce((sum, c) => sum + (/[\p{Script=Han}，。、：；（）「」]/u.test(c) ? 2 : 1), 0);
const quoted = (word: string) =>
  /^[\p{L}\p{N}_./~-]+$/u.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`;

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

function headOf({ by, ts, whole }: Standing): string {
  return `${by}${whole ? "打包的" : "发回的"}，${minute(ts)}`;
}

function shows(standing: Standing, say: (line: string) => void): void {
  const { rows, by, written } = standing,
    open = rows.filter(isOpen);
  say(headOf(standing));
  if (written) say(`${by}新写了 ${written} 条批注，这一版还收不进来`);
  for (const row of [...open, ...rows.filter(row => !isOpen(row))]) say(lineOf(row));
  if (!rows.length) say("没有要收的，页和设置都和这份稿子里的一样，或者对方没动过");
  else if (!open.length) say("都定了");
}

function hints(file: string, { rows, by }: Standing, say: (line: string) => void): void {
  const single = rows.filter(row => row.state === "open" && row.wont === null).slice(0, SAMPLES),
    name = quoted(file);
  if (single.length)
    say(`收哪几样：take ${name} ${single.map(row => quoted(typedOf(row))).join(" ")} --by 名字`);
  if (rows.some(row => direct(row))) say(`${by}改的和加的页全收：take ${name} ${EVERY} --by 名字`);
  if (rows.some(row => row.state === "both"))
    say(`两边都改了的，写明用谁的：--theirs 用${by}的，--mine 留我的`);
}

function told(root: string, { file, take: taken }: Change): string {
  const { how, side, number, title = null } = taken!,
    item = taken!.item as Item,
    word = nameOf({ item, title });
  if (!isPageItem(item)) return `${side === "mine" ? "没收" : "收了"} ${word}`;
  if (side === "mine")
    return file.startsWith("pages/") ? `留了我的 ${word}（第 ${number} 页）` : `没收 ${word}`;
  if (how === "dropped") return `收了 ${word}（删掉了第 ${number} 页）`;
  const name = pageName(file),
    at = pagesNow(root).findIndex(path => pageName(path) === name) + 1;
  return `收了 ${word}（第 ${at} 页${name === nameIn(item) ? "" : `，在这里叫 ${name}`}）`;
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
  const { rows, by } = standing,
    later = laterSaid(root, standing);
  if (later) throw new DeckError(later);
  if (what[0] === EVERY) return rows.filter(row => direct(row, scripts));
  const able = rows.map(typedOf).join("、");
  return what.map(word => {
    const row = rows.find(one => typedAs(one).includes(word));
    if (row) return checked(row, { side, scripts }, by, BY_COMMAND);
    throw new DeckError(
      `${by}发回的里没有 ${word} 这一样要收的${able ? `。能写的有：${able}` : ""}`,
    );
  });
}

async function takes(
  root: string,
  id: string,
  rows: readonly Row[],
  { side, scripts, by }: Wanted,
): Promise<Took> {
  const past = new Past(root);
  try {
    const took = await take(
      root,
      past,
      {
        id,
        items: rows.map(({ item, seen }) => ({ item, seen })),
        ...(side ? { side } : {}),
        scripts,
        by: by ?? workerNow(root) ?? "",
      },
      new Shown(root),
      BY_COMMAND,
    );
    if (took.changes.length && side !== "mine") keepMoment(root, moment(root), KEPT_AFTER_TAKE);
    return took;
  } finally {
    past.close();
  }
}

export async function taking(
  root: string,
  file: string | undefined,
  what: readonly string[],
  wanted: Wanted,
  say: (line: string) => void,
): Promise<void> {
  if (file === undefined) {
    const all = waiting(root);
    for (const standing of all) shows(standing, say);
    if (!all.length) say("没有等着收的");
    return;
  }
  if (!existsSync(file) || !statSync(file).isFile())
    throw new DeckError(`找不到要收的文件：${file}`);
  const standing = receive(root, readFileSync(file)),
    { id, fresh } = standing;
  if (!what.length) {
    const later = laterSaid(root, standing);
    if (later) return say(later);
    shows(standing, say);
    return hints(file, standing, say);
  }
  let landed = 0;
  try {
    const rows = chosen(root, standing, what, wanted);
    if (!rows.length) {
      say(`${standing.by}改的和加的页里，没有能直接收的`);
      return;
    }
    const took = await takes(root, id, rows, wanted);
    landed = took.changes.length;
    for (const change of took.changes) say(told(root, change));
    for (const line of took.told) say(line);
    if (took.stopped) throw new DeckError(stopLine(took));
  } catch (e) {
    if (fresh && !landed) drop(root, id);
    throw e;
  }
}
