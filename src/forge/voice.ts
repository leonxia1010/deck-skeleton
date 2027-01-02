import { PARTS, recorded } from "./recorded.ts";
import { isPageItem, nameIn, nameOf, type Row, wordOf } from "./standing.ts";

export type Voice = {
  settled: (row: Row) => string;
  gone: (row: Row) => string;
  settledOther: (row: Row) => string;
  both: (row: Row, by: string) => string;
  wont: (row: Row, why: string) => string;
  scripts: (paths: string) => string;
  stale: (row: Row) => string;
  seated: (by: string) => string;
  again: string;
};
const CARRIED = (scripts: string) =>
  `这一页带着一段程序（${scripts}），收进来会在你的电脑上跑。信得过`;
const SEATED = (by: string) => `${by}发回的页照他那边的位置放，不能挑放在哪儿`;

export const EVERY = "all";
const AS_PAGE = "页/",
  BARE: ReadonlySet<string> = new Set([
    EVERY,
    ...(["order", "theme", "master", "guides", "settings"] as const).map(wordOf),
    ...[PARTS.order, PARTS.sections, PARTS.orderAndSections].map(words => recorded(words)),
  ]);
export const quoted = (word: string): string =>
  /^(?!~)[\p{L}\p{N}_./~-]+$/u.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`;
const UNSEEN = /[\p{Default_Ignorable_Code_Point}\p{White_Space}]/gu;
function inShort(name: string): boolean {
  const seen = name.replace(UNSEEN, "");
  return !BARE.has(seen) && !/^\p{Dash}/u.test(seen);
}
export const typedAs = (row: Pick<Row, "item" | "title">): string[] => {
  if (!isPageItem(row.item)) return [nameOf(row), wordOf(row.item)];
  const name = nameIn(row.item);
  return [...(inShort(name) ? [name] : []), `${AS_PAGE}${name}`];
};
export const typedOf = (row: Pick<Row, "item" | "title">): string => quoted(typedAs(row)[0]!);

export const placeOf = ({ item, page, number, title }: Row): string =>
  !isPageItem(item)
    ? nameOf({ item, title })
    : page === null && title !== null
      ? `「${title}」`
      : `第 ${number} 页`;

export const ON_PAGE: Voice = {
  settled: row => `${placeOf(row)}已经定过了。要改主意，先撤掉那一条`,
  gone: row => `${placeOf(row)}收过，后来从稿子里删掉了，现在就不在稿子里，不用再留我的`,
  settledOther: row => `${placeOf(row)}已经拿过了。要重新拿，先撤掉那一条`,
  both: row => `${placeOf(row)}两边都改了，没收。写明用谁的再收`,
  wont: (row, why) => `${placeOf(row)}收不了：${why}`,
  scripts: paths => `${CARRIED(paths)}再点一次`,
  stale: row => `${placeOf(row)}刚又改过，没收。看一眼现在的再点`,
  seated: by => SEATED(by),
  again: "再点一次",
};
export const BY_COMMAND: Voice = {
  settled: row =>
    `${typedOf(row)} 已经定过了（${row.side === "theirs" ? "收了" : "没收"}）。要改主意，先在「改动历史」里撤掉那一条`,
  gone: row => `${typedOf(row)} 收过，后来从稿子里删掉了，现在就不在稿子里。要再收，去掉 --mine`,
  settledOther: row => `${typedOf(row)} 已经拿过了。要重新拿，先在「改动历史」里撤掉那一条`,
  both: (row, by) => `${placeOf(row)}两边都改了，没收。用${by}的加 --theirs，留我的加 --mine`,
  wont: (row, why) => `${placeOf(row)}收不了：${why}。留我的加 --mine`,
  scripts: paths => `${CARRIED(paths)}再加 --with-scripts`,
  stale: row => `${placeOf(row)}刚又改过，没收。看一眼现在的，再收一次`,
  seated: by => `${SEATED(by)}。去掉 --after 再收`,
  again: "再跑一次",
};
