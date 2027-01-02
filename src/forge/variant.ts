import { DeckError } from "../deck/error.ts";
import { pageName } from "../deck/names.ts";
import { workerNow } from "./asks.ts";
import { Shown } from "./book.ts";
import { edit } from "./edit.ts";
import { orderIn, readHistory, type Said, saidIn } from "./history.ts";
import { inOrder } from "./lineup.ts";
import { readPages } from "./pages.ts";
import { type Group, groupOf } from "./variants.ts";

type Verb = "list" | "add" | "use" | "delete" | "note" | "move";
const OPS = {
  add: "variant-add",
  use: "variant-use",
  delete: "variant-del",
  note: "variant-note",
  move: "variant-order",
} as const;

export function pageAt(root: string, wanted: string): { file: string; at: number } {
  const pages = readPages(root),
    named = pages.findIndex(f => pageName(f) === wanted || f === wanted || f === `pages/${wanted}`);
  const at = named >= 0 ? named : /^\d+$/.test(wanted) ? Number(wanted) - 1 : -1,
    file = pages[at];
  if (!file)
    throw new DeckError(
      `没有「${wanted}」这一页。写页名或第几页，这份稿子有 ${pages.length} 页：${pages.map(pageName).join("、")}`,
    );
  return { file, at };
}

function told({ by, note }: Pick<Said, "by" | "note"> = { by: "", note: "" }): string {
  return by || note ? `  ${[by && `${by} 加的`, note].filter(Boolean).join("：")}` : "";
}

const numbers = (group: Group) => group.all.map(v => v.n).join("、");

function countOf(wanted: string, group: Group): number {
  const n = Number(wanted.replace(/^方案\s*/, ""));
  if (!group.all.some(v => v.n === n))
    throw new DeckError(`没有方案「${wanted}」，这一页有的是方案 ${numbers(group)}`);
  return n;
}

export function variant(
  root: string,
  verb: Verb,
  wanted: string,
  which: string | undefined,
  by: string,
  say: (line: string) => void,
  { note, to }: { note?: string | undefined; to?: string | undefined } = {},
): void {
  const { file, at } = pageAt(root, wanted),
    page = `第 ${at + 1} 页「${pageName(file)}」`,
    before = groupOf(root, file);
  if (verb === "list") {
    say(before.all.length === 1 ? `${page}只有一个方案` : `${page}有 ${before.all.length} 个方案`);
    const { applied } = readHistory(root),
      said = saidIn(applied)[pageName(file)] ?? {};
    for (const { n, file: held } of inOrder(before.all, orderIn(applied)[pageName(file)]))
      say(`  方案 ${n}  ${held}${n === before.use ? "  正在用" : ""}${told(said[n])}`);
    return;
  }
  const n = which === undefined ? undefined : countOf(which, before),
    { change } = edit(
      root,
      {
        op: OPS[verb],
        file,
        by: by || (workerNow(root) ?? ""),
        ...(n === undefined ? {} : { n }),
        ...(verb === "note" ? { note: note ?? "" } : verb === "add" && note ? { note } : {}),
        ...(verb === "move" ? { to: placeOf(to) } : {}),
      },
      new Shown(root),
    );
  if (!change)
    return say(
      verb === "note"
        ? `${page}方案 ${n} 的说明本来就是这句，没有改`
        : verb === "move"
          ? `${page}方案 ${n} 本来就排在那里，没有改`
          : `${page}本来就在用方案 ${n}，没有改`,
    );
  const made = change.variants!,
    held = groupOf(root, file).all.find(v => v.n === made.n)?.file;
  if (verb === "add")
    return say(`${page}加了方案 ${made.n}，照方案 ${made.from} 写的，改这个文件：${held}`);
  if (verb === "use") return say(`${page}换成用方案 ${made.n} 了，方案 ${made.from} 还留着`);
  if (verb === "note")
    return say(
      made.note
        ? `${page}方案 ${made.n} 的说明改成了：${made.note}`
        : `${page}方案 ${made.n} 的说明去掉了`,
    );
  if (verb === "move")
    return say(
      `${page}方案 ${made.n} 挪到了第 ${made.order!.indexOf(made.n) + 1} 个，现在的顺序：${made.order!.map(k => `方案 ${k}`).join("、")}`,
    );
  say(`${page}的方案 ${made.n} 删掉了`);
}

function placeOf(to: string | undefined): number {
  const place = Number(to);
  if (!Number.isInteger(place) || place < 1)
    throw new DeckError(`挪到第几个要写 1、2、3 这样的数，写的是「${to ?? ""}」`);
  return place;
}
