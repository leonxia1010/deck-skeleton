import { existsSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { keepIn } from "../deck/assets.ts";
import { Conflict } from "../deck/error.ts";
import { pageName } from "../deck/names.ts";
import { textAt } from "../deck/read.ts";
import { write } from "../deck/store.ts";
import { allThere, type Edit } from "./block-steps.ts";
import { deckRaw, type Doc, layoutThere, load, pageRaw, type Shown, store } from "./book.ts";
import { parseRaw } from "./deck.ts";
import { patchForge } from "./format.ts";
import { type Change, type History, orderIn, saidIn } from "./history.ts";
import { fileless, inOrder, placed } from "./lineup.ts";
import { seatsAt } from "./numbers.ts";
import { pagesNow, readPages } from "./pages.ts";
import { cutIn, spliced, turned as turnedCut } from "./patch.ts";
import { mustStand, stateNow } from "./stands.ts";
import { type Done, done, entry, remember } from "./store.ts";
import { type Rewound, sameVariant } from "./turn.ts";
import {
  absent,
  align,
  changedSince,
  type Group,
  groupOf,
  variantFile,
  writeUse,
} from "./variants.ts";

function seatIn(group: Group, page: string, n: number): string {
  const seat = group.all.find(v => v.n === n);
  if (!seat)
    throw new Conflict(
      `${page} 这一页没有方案 ${n}，有的是方案 ${group.all.map(v => v.n).join("、")}`,
    );
  return seat.file;
}

export function variantEdit(
  root: string,
  e: Edit,
  was: ReadonlySet<string>,
  history: History,
  shown: Shown,
): Done {
  if (!readPages(root).includes(e.file))
    throw new Conflict(`${e.file} 不在了，等页面换上新内容再改`);
  const page = pageName(e.file),
    group = groupOf(root, e.file),
    from = e.op === "variant-add" ? (e.n ?? group.use) : group.use;
  const used = [
    ...group.all.map(v => v.n),
    ...history.applied.filter(c => c.variants && pageName(c.file) === page).map(c => c.variants!.n),
    ...history.applied
      .flatMap(c => seatsAt((c.take ?? c.restore)?.numbers ?? [], page))
      .map(seat => seat.n),
  ];
  const n = e.op === "variant-add" ? Math.max(...used) + 1 : e.n!,
    source = seatIn(group, page, e.op === "variant-add" ? from : n);
  const noted = e.op === "variant-note",
    moved = e.op === "variant-order",
    note = e.note?.replace(/\s+/g, " ").trim() ?? "";
  if (noted && (saidIn(history.applied)[page]?.[n]?.note ?? "") === note)
    return done(e.file, "", null, history);
  const seats = inOrder(group.all, orderIn(history.applied)[page]).map(v => v.n),
    order = placed(seats, n, e.to ?? 1);
  if (moved && isDeepStrictEqual(order, seats)) return done(e.file, "", null, history);
  if (!fileless(e.op) && e.op !== "variant-add" && n === group.use) {
    if (e.op === "variant-use") return done(e.file, "", null, history);
    throw new Conflict(`方案 ${n} 正在用，不能删。先用别的方案，再删它`);
  }
  const variants = noted
    ? { n, note }
    : moved
      ? { n, order }
      : e.op === "variant-use"
        ? { n, from }
        : {
            n,
            ...(e.op === "variant-add" ? { from, ...(note ? { note } : {}) } : {}),
            body: load(root, { file: source }, shown).text,
          };
  const change = entry(e.by, e.op, { file: e.file }, { variants });
  const { rev, ...wrote } = turnVariant(root, shown, change, true, "", []);
  remember(root, was, history, change, null);
  return { ...done(e.file, rev, change, history), ...wrote };
}

export function turnVariant(
  root: string,
  shown: Shown,
  c: Change,
  forward: boolean,
  verb: string,
  known: readonly string[],
): Rewound {
  const page = pageName(c.file),
    { n, from, body } = c.variants!;
  if (!pagesNow(root).includes(c.file)) throw new Conflict(`${absent(page)}，${verb}不了`);
  keepIn(root, ["pages"]);
  const group = groupOf(root, c.file),
    there = (k: number) => group.all.some(v => v.n === k),
    doc = load(root, { file: c.file }, shown);
  if (fileless(c.op)) return { rev: doc.rev, files: [] };
  if (c.op === "variant-use") {
    const [was, now] = forward ? [from!, n] : [n, from!];
    if (group.use !== was)
      throw new Conflict(
        `${page} 这一页后来又换过方案，现在用的是方案 ${group.use}，${verb}不了。先${verb === "重做" ? "换回" : "撤销后面那几条，或者先换回"}方案 ${was}`,
      );
    if (!there(now)) throw new Conflict(`${absent(page, now)}，${verb}不了`);
    return putInUse(root, shown, c, doc, group, now, forward, verb || "换", known);
  }
  if ((c.op === "variant-add") === forward) {
    if (there(n)) throw new Conflict(`${page} 这一页已经有方案 ${n} 了，${verb}不了`);
    const file = variantFile(page, n),
      raw = parseRaw(body!, file);
    if (typeof raw.layout === "string") layoutThere(deckRaw(root), raw.layout);
    const text = align(doc.raw, raw) ? patchForge(body!, raw) : body!;
    write(join(root, file), text);
    return { rev: doc.rev, files: [c.file, file], revs: { [file]: shown.keep(file, text) } };
  }
  if (!there(n)) throw new Conflict(`${absent(page, n)}，${verb}不了`);
  if (n === group.use)
    throw new Conflict(`${page} 现在用的就是方案 ${n}，${verb}不了。先换成别的方案`);
  const file = variantFile(page, n);
  if (!sameVariant(pageRaw(root, file), body!))
    throw new Conflict(changedSince(`${page} 的方案 ${n} `, verb));
  rmSync(join(root, file));
  return { rev: doc.rev, files: [c.file, file] };
}

function putInUse(
  root: string,
  shown: Shown,
  c: Change,
  doc: Doc,
  group: Group,
  n: number,
  forward: boolean,
  verb: string,
  known: readonly string[],
): Rewound {
  const page = pageName(c.file),
    next = load(root, { file: seatIn(group, page, n) }, shown),
    aside = variantFile(page, group.use);
  if (existsSync(join(root, aside)))
    throw new Conflict(
      `${page} 现在用的是方案 ${group.use}，可是又有一个 ${aside}，${verb}不了。先把这个文件挪走`,
    );
  if (forward) {
    const before = next.text;
    delete c.cuts;
    if (align(doc.raw, next.raw)) {
      const text = patchForge(before, next.raw);
      store(root, next, shown, text);
      c.cuts = [cutIn(next.key, before, text)];
    }
    allThere(next);
    const now = stateNow(root);
    mustStand(now, { ...now, raws: new Map([...now.raws, [c.file, next.raw]]) }, known, verb);
  }
  renameSync(join(root, c.file), join(root, aside));
  renameSync(join(root, next.file), join(root, c.file));
  const record = writeUse(root, page, n),
    cut = forward ? undefined : c.cuts?.[0]?.cut;
  if (cut) {
    const then = load(root, { file: aside }, shown),
      text = spliced(then.text, turnedCut(cut));
    if (text !== null) store(root, then, shown, text);
  }
  const revs = Object.fromEntries(
    [c.file, aside].map(file => [file, shown.keep(file, textAt(join(root, file)))]),
  );
  return { rev: revs[c.file]!, files: [c.file, aside, next.file, record], revs };
}
