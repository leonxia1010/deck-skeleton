import { join } from "node:path";
import { keepIn } from "../deck/assets.ts";
import { Conflict } from "../deck/error.ts";
import { sha1 } from "../deck/stamps.ts";
import { write } from "../deck/store.ts";
import { type Edit, refuse } from "./block-steps.ts";
import { blockIn, type Doc, label, seatsNow, type Shown, whereOf } from "./book.ts";
import type { Change, History } from "./history.ts";
import { narrowed, spliced } from "./patch.ts";
import { same } from "./shape.ts";
import { onDisk, withPage } from "./shelf.ts";
import { allOrNothing, type Done, done, entry, remember } from "./store.ts";
import { apart, type Rewound, webFile, websOn } from "./turn.ts";
import { blockFaults } from "./uses.ts";
import { changedSince } from "./variants.ts";
import { textsOf } from "./webline.ts";
import {
  flipped,
  htmlAt,
  lineCut,
  linesIn,
  takenBack,
  type Web,
  type WebState,
  webState,
} from "./webtext.ts";

export function webCut(root: string, doc: Doc, e: Edit, read: (path: string) => string) {
  const block = blockIn(doc, e.lang, e.id),
    late = (what: string) => new Conflict(`${what}在外面改过了，没写。等页面换上新内容再改`);
  if (!block || block.html !== e.html) throw late(`${label(doc.part, e.lang, e.id)} `);
  const path = webFile(root, block.html),
    before = read(path),
    whole = (typed: string) =>
      before.includes("\r\n") && !typed.includes("\r\n") ? typed.replaceAll("\n", "\r\n") : typed,
    current = e.op === "web-text" ? same(textsOf(linesIn(before)), e.seen) : sha1(before) === e.was;
  if (!current) throw late(`${path} `);
  const cut =
      e.op === "web-text"
        ? lineCut(before, e.at!, e.value as string[])
        : narrowed(before, whole(e.value as string)),
    after = spliced(before, cut)!;
  if (e.op === "web-source") {
    const faults = (html: string) => blockFaults(withPage(onDisk(root), path, html), block),
      known = faults(before);
    refuse(faults(after).filter(why => !known.includes(why)));
  }
  return { path, before, after, cut };
}

function putWeb(root: string, path: string, html: string): WebState {
  keepIn(root, [path]);
  write(join(root, path), html);
  return webState(path, html);
}

export function webEdit(
  root: string,
  e: Edit,
  was: ReadonlySet<string>,
  doc: Doc,
  seen: Doc,
  history: History,
  shown: Shown,
): Done {
  const { path, before, after, cut } = webCut(root, doc, e, path => htmlAt(root, path));
  if (before === after) return done(e.file, seen.rev, null, history);
  const change = entry(
    e.by,
    e.op,
    { ...whereOf(doc.part), file: seatsNow(root).held(doc.file, e.op) },
    { lang: e.lang, block: e.id, web: { path, was: sha1(before), now: sha1(after), cut } },
  );
  return allOrNothing(root, shown, [{ path }], () => {
    const web = putWeb(root, path, after);
    remember(root, was, history, change, null);
    return { ...done(e.file, seen.rev, change, history), made: [path], web };
  });
}

export function webTurned(
  root: string,
  c: Change,
  web: Web,
  forward: boolean,
  since: readonly Change[],
): Rewound {
  const path = webFile(root, web.path),
    later = websOn(path, since),
    verb = forward ? "重做" : "撤销";
  if (!apart(c, later))
    throw new Conflict(`${path} 改过源码，要从最近的一条往回撤销。先撤销这一条后面的那几条`);
  const turn = takenBack(
    htmlAt(root, path),
    forward ? flipped(web) : web,
    later.map(x => x.web!),
  );
  if (!turn) throw new Conflict(changedSince(`${path} `, verb));
  c.web = forward ? flipped(turn.web) : turn.web;
  later.forEach((x, k) => (x.web = turn.later[k]!));
  return {
    rev: "",
    files: [seatsNow(root).of(c)],
    made: [path],
    web: putWeb(root, path, turn.html),
  };
}
