import { BadRequest, Conflict } from "../deck/error.ts";
import { pageName } from "../deck/names.ts";
import { readersOf, readerWords } from "./audience.ts";
import {
  allThere,
  type Cell,
  copiedFrom,
  type Edit,
  lookNamed,
  notesIn,
  pagePart,
  stepsFor,
  storeData,
  versionsOf,
} from "./block-steps.ts";
import {
  aligned,
  apply,
  blockIn,
  blocksOf,
  deckRaw,
  type Doc,
  find,
  label,
  langsOf,
  layoutsIn,
  load,
  pageRaw,
  type Part,
  partName,
  partOf,
  rawAt,
  seatsNow,
  Shown,
  store,
  type Where,
  whereOf,
} from "./book.ts";
import { type ChartEdit, chartWhat, malformed } from "./chart-edit.ts";
import { DECK_FILE, idMaker, type Json, parseRaw, type Raw } from "./deck.ts";
import { patchForge } from "./format.ts";
import { reachOf } from "./frame.ts";
import {
  bothWays,
  COUNTED,
  HIDES,
  isSource,
  JOINABLE,
  LISTS,
  MARKS,
  type Op,
  OPS,
  PAGED,
  readHistory,
  SHARING,
  SHEETS,
  VARIED,
  WEBBED,
} from "./history.ts";
import { LOOKS, PHOTO, SAMPLES } from "./kit.ts";
import { fromFor, newName, renameEdit, sheetEdit, sheetFor } from "./layout-edit.ts";
import { renameIn, shiftSheet } from "./layouts.ts";
import { notesChanged, plain, textKeyOf } from "./listing.ts";
import { addedWhat, idsWithin, NEW, type New } from "./newblock.ts";
import { TOO_FAR, tooFar } from "./offpage.ts";
import { listEdit, mark, turned, turnsOf } from "./page-list.ts";
import { idsFor, type Pasted, PASTED, slotsOf } from "./paste.ts";
import { leftOver, namesUsed, newPage, pagesNow, readPages } from "./pages.ts";
import { cutIn, PAGE, spliced, type Step, turned as turnedCut } from "./patch.ts";
import { isRaw, leaf, list, maybe, object, rule, same, text } from "./shape.ts";
import { flawsOf, stateNow } from "./stands.ts";
import { unmarked } from "./sections.ts";
import { allOrNothing, type Done, done, entry, remember } from "./store.ts";
import { STYLES } from "./style.ts";
import { recorded, SAID } from "./recorded.ts";
import { variantEdit } from "./variant-edit.ts";
import { variantFiles, variantIn } from "./variants.ts";
import { walk } from "./walk.ts";
import { webCut, webEdit } from "./web-edit.ts";
import { htmlAt } from "./webtext.ts";

const NOTE_LIST = list(
  object({
    text: rule(text, t => (t.trim() ? null : { at: "", says: "是空的，要删这一条就不写它" })),
    for: maybe(list(text)),
  }),
);

const READERS = leaf(
  '给谁看的列表，如 ["internal"]；都能看写 null',
  (v): v is string[] | null =>
    v === null || (Array.isArray(v) && v.length > 0 && v.every(a => typeof a === "string")),
);

const isCount = (v: Json | undefined) => typeof v === "number" && Number.isInteger(v) && v > 0;

const isFiles = (v: Json | undefined) =>
  Array.isArray(v) && v.every(f => typeof f === "string" && f !== DECK_FILE && isSource(f));

function checkPageOp(body: Raw, listed: boolean): void {
  if (!isFiles([body.file!])) throw new BadRequest("整页的操作，file 要写 pages/某页.forge");
  if (
    VARIED.includes(body.op as Op) &&
    (variantIn(body.file as string) ||
      !(isCount(body.n) || (body.op === "variant-add" && body.n === undefined)))
  )
    throw new BadRequest(
      "方案的操作，file 要写页面文件；n 要写方案几，加方案时写照哪一个加，不写就照正在用的",
    );
  if (listed && !isFiles(body.pages))
    throw new BadRequest("pages 要写现在全部页面文件的列表，按顺序");
  if (
    body.op === "page-add" &&
    (!isFiles([body.after!]) ||
      !(body.value === null || (typeof body.value === "string" && body.value)))
  )
    throw new BadRequest("新建页要写 after：放在哪一页后面；value：版式的名字，不用版式写 null");
  if (body.op === "page-add" && body.kit !== undefined && !SAMPLES.some(s => s.name === body.kit))
    throw new BadRequest(
      `kit 要写样页的名字，不照样页就不写。有 ${SAMPLES.map(s => s.name).join("、")}`,
    );
  if (
    body.op === "page-copy" &&
    !(isFiles([body.of!]) && (body.after === undefined || isFiles([body.after])))
  )
    throw new BadRequest("复制页要写 of：复制哪一页；after：放在哪一页后面");
  if (
    body.added !== undefined &&
    !(body.op === "page-del" && typeof body.added === "string" && body.added)
  )
    throw new BadRequest("added 只在删页时写，写加这一页的那条改动的编号");
  if (
    body.op === "page-order" &&
    !(
      isFiles(body.value) &&
      isFiles(body.moved) &&
      (body.moved as Json[]).length &&
      (body.under === undefined || isFiles([body.under]))
    )
  )
    throw new BadRequest(
      "调顺序要写 value：全部页面文件的新顺序；moved：挪了哪几页；under：挪到哪一节的最前面，写那一节里的一页，不是就不写",
    );
}

function parseEdit(body: Json): Edit {
  if (!isRaw(body)) throw new BadRequest("要的是一个 JSON 对象");
  if (!OPS.includes(body.op as Op)) throw new BadRequest(`op 只能是 ${OPS.join("、")}`);
  const paged = PAGED.includes(body.op as Op),
    listed = LISTS.includes(body.op as Op);
  for (const k of body.op === "page-add" ||
  body.op === "page-order" ||
  VARIED.includes(body.op as Op)
    ? ["file"]
    : paged
      ? ["file", "rev"]
      : body.op === "add" || body.op === "paste" || body.op === "notes"
        ? ["file", "rev", "lang"]
        : ["file", "rev", "lang", "id"])
    if (typeof body[k] !== "string" || !body[k]) throw new BadRequest(`要写 ${k}`);
  if (
    body.layout !== undefined &&
    (typeof body.layout !== "string" || !body.layout || body.file !== DECK_FILE)
  )
    throw new BadRequest(`layout 要写版式的名字，只在 file 是 ${DECK_FILE} 时写`);
  if (SHEETS.includes(body.op as Op) && body.file !== DECK_FILE)
    throw new BadRequest(`新建、复制、删除版式要写 file: ${DECK_FILE}`);
  if ((body.op === "layout-copy" || body.op === "layout-del") && body.layout === undefined)
    throw new BadRequest("要写 layout：复制或删除哪个版式");
  if (
    listed ||
    VARIED.includes(body.op as Op) ||
    COUNTED.includes(body.op as Op) ||
    body.op === "notes"
  )
    checkPageOp(body, listed);
  for (const [ops, want] of [
    [MARKS, READERS],
    [["notes"], NOTE_LIST],
  ] as const) {
    const fault = ops.some(op => op === body.op) ? want.fault(body.value) : null;
    if (fault) throw new BadRequest(`value ${fault.at}${fault.says}`);
  }
  if (
    body.op === "look" &&
    (body.file !== DECK_FILE || body.layout !== undefined || !lookNamed(body.value))
  )
    throw new BadRequest(
      `换风格要写 file: ${DECK_FILE}；value 要写风格的名字，有 ${LOOKS.map(l => l.name).join("、")}`,
    );
  if (body.op === "rename" && body.layout === undefined)
    throw new BadRequest(`改版式的名字要写 file: ${DECK_FILE} 和 layout: 现在的名字`);
  if (
    body.revs !== undefined &&
    !(isRaw(body.revs) && Object.values(body.revs).every(r => typeof r === "string"))
  )
    throw new BadRequest('revs 要写成 {"文件": "版本"}');
  if (body.by !== undefined && typeof body.by !== "string") throw new BadRequest("by 要写成文字");
  if (body.join !== undefined && typeof body.join !== "string")
    throw new BadRequest("join 要写上一步改动的编号");
  for (const [k, ops] of [
    ["batch", ["text", "notes"]],
    ["what", ["text", "notes", "paste"]],
  ] as const)
    if (
      body[k] !== undefined &&
      !(ops.some(op => op === body.op) && typeof body[k] === "string" && body[k])
    )
      throw new BadRequest(`${k} 要写成文字，只在 op 是 ${ops.join("、")} 时写`);
  if (
    body.note === undefined
      ? body.op === "variant-note"
      : !(
          typeof body.note === "string" &&
          (body.op === "variant-note" || (body.op === "variant-add" && body.note))
        )
  )
    throw new BadRequest(
      "note 要写成文字，只在 op 是 variant-add、variant-note 时写；variant-note 一定要写，清掉说明就写空的",
    );
  if (body.op === "variant-order" && !isCount(body.to))
    throw new BadRequest("挪方案要写 to：挪到第几个，从 1 数");
  const cell = body.cell;
  if (
    cell !== undefined &&
    body.op !== "chart" &&
    !(
      body.op === "text" &&
      Array.isArray(cell) &&
      cell.length === 2 &&
      cell.every(n => typeof n === "number" && Number.isInteger(n) && n >= 0)
    )
  )
    throw new BadRequest("cell 要写 [行, 格]，从 0 数，只在 op 是 text 时写");
  if ((body.op === "para-move" || body.op === "row-move") && body.to === undefined)
    throw new BadRequest("挪的时候要写 to：挪到第几个，从 0 数");
  if (body.op === "set") {
    const field =
      typeof body.key === "string" && Object.hasOwn(STYLES, body.key) ? STYLES[body.key]! : null;
    if (!field) throw new BadRequest(`key 只能是 ${Object.keys(STYLES).join("、")}`);
    const fault = field.value.fault(body.value);
    if (fault) throw new BadRequest(`value ${fault.says}`);
  }
  if (body.op === "chart") {
    const fault = malformed(body);
    if (fault) throw new BadRequest(fault);
  }
  if (WEBBED.includes(body.op as Op)) {
    const { html, was, value, at, seen } = body,
      words = list(text);
    if (typeof html !== "string") throw new BadRequest("改网页块要写 html：网页的路径");
    if (body.op === "web-source" && [was, value].some(said => typeof said !== "string"))
      throw new BadRequest("改源码要写 was：读到的版本；value：改成什么");
    if (body.op === "web-text") {
      if (!list(words).fits(seen))
        throw new BadRequest("改字要写 seen：页面上这份网页的每一句，一句里分几段字就写几段");
      const line = typeof at === "number" ? seen[at] : undefined;
      if (!line) throw new BadRequest("at 要写第几句，从 0 数");
      if (!words.fits(value) || value.length !== line.length)
        throw new BadRequest("value 要写改成什么，和 seen 里这一句的段数一样多");
    }
  }
  if (body.op === "add") {
    const fault = NEW.fault(body.value);
    if (fault) throw new BadRequest(`value ${fault.at}${fault.says}`);
    if (body.id !== undefined && (typeof body.id !== "string" || !body.id))
      throw new BadRequest("id 要写成文字；不写就由服务起");
  }
  if (body.op === "paste") {
    const fault = PASTED.fault(body.value);
    if (fault) throw new BadRequest(`value ${fault.at}${fault.says}`);
    const { ids } = body,
      count = slotsOf(body.value as Pasted).size;
    if (
      ids !== undefined &&
      !(
        Array.isArray(ids) &&
        ids.length === count &&
        new Set(ids).size === count &&
        ids.every(id => typeof id === "string" && id)
      )
    )
      throw new BadRequest(`ids 要写 ${count} 个不重的 id；不写就由服务起`);
  }
  return {
    ...(body as Omit<Edit, "by">),
    ...(paged ? { lang: "", id: PAGE } : body.op === "notes" ? { id: PAGE } : {}),
    by: (body.by as string | undefined) ?? "",
  };
}

function seenDoc(doc: Doc, edit: Edit, shown: Shown): Doc {
  if (edit.rev === doc.rev) return doc;
  const then = shown.text(doc.file, edit.rev);
  if (then === undefined)
    throw new Conflict(`${doc.file} 在外面改过了，页面上的还是旧的。等页面换上新内容再改`, doc.rev);
  const seen: Doc = { ...doc, rev: edit.rev, text: then, raw: parseRaw(then, doc.file) };
  if (edit.id === PAGE) {
    const part = pagePart(edit.op, edit.lang);
    if (!same(part.read(seen.raw), part.read(doc.raw)))
      throw new Conflict(
        `${doc.file} 的${part.name}在外面改过了，没写。等页面换上新内容再改`,
        doc.rev,
      );
    return seen;
  }
  for (const id of edit.ids ?? [edit.id]) {
    const moved = doc.langs.filter(l => !same(blockIn(seen, l, id), blockIn(doc, l, id)));
    if (moved.length)
      throw new Conflict(
        `${label(doc.part, moved.join("、"), id)} 在外面改过了，没写。等页面换上新内容再改`,
        doc.rev,
      );
  }
  return seen;
}

function withId(
  root: string,
  e: Edit,
  doc: Doc,
  deck: Raw,
  pages: () => Raw[],
  staged: () => Raw[],
): Edit {
  if (e.op !== "add" && e.op !== "paste") return e;
  const layout =
    isRaw(deck.layouts) && typeof doc.raw.layout === "string"
      ? deck.layouts[doc.raw.layout]
      : undefined;
  const here = new Set(
    [
      doc.raw,
      ...(doc.part.kind === "page" ? [deck.master ?? null, layout ?? null] : pages()),
    ].flatMap(idsWithin),
  );
  const given = e.op === "paste" ? e.ids : e.id === undefined ? undefined : [e.id],
    taken = given?.find(id => here.has(id));
  if (taken !== undefined)
    throw new Conflict(
      `已经有一块的 id 是 ${taken}，加不了。换一个 id，或者不写，由服务起`,
      doc.rev,
    );
  const fresh = idMaker(root, () => [e.value ?? null, ...staged()]),
    ids = given ?? (e.op === "paste" ? idsFor(e.value as Pasted, here, fresh) : [fresh()]);
  return { ...e, id: ids[0]!, ...(e.op === "paste" ? { ids } : {}) };
}

const PLACING: readonly Op[] = ["bbox", "line", "add", "paste"];

function withinReach(doc: Doc, e: Edit, steps: readonly Step[], deck: Raw): void {
  if (!PLACING.includes(e.op)) return;
  const size = [deck.width as number, deck.height as number] as const,
    placed = e.ids ?? [e.id];
  const far = (block: Raw) => {
    const box = reachOf(block);
    return box !== null && tooFar(box, size) && placed.some(id => find([block], id));
  };
  if (
    new Set(steps.map(s => s.lang))
      .values()
      .some(lang => blocksOf(doc.raw, doc.part, lang)?.some(far))
  )
    throw new Conflict(TOO_FAR);
}

function whatOf(root: string, doc: Doc, e: Edit, steps: readonly Step[]): string | undefined {
  if (MARKS.includes(e.op))
    return readerWords(versionsOf(root, doc.langs), e.value as string[] | null);
  if (e.op === "notes") {
    const [was, now] = notesChanged(steps[0]!);
    return now.length && plain(was) === plain(now)
      ? readerWords(versionsOf(root, doc.langs), readersOf(now[0]!.for))
      : undefined;
  }
  if (e.op === "page-section")
    return recorded(
      steps[0]!.old === undefined
        ? SAID.sectionAdded
        : steps[0]!.new === undefined
          ? SAID.sectionRemoved
          : SAID.sectionRenamed,
    );
  if (e.op === "add") return addedWhat(e.value as New);
  if (e.op === "paste")
    return recorded(SAID.pasted, { n: steps.filter(s => s.lang === e.lang).length });
  if (e.op === "set") return STYLES[e.key!]!.what;
  if (e.op === "look") return recorded(SAID.look, { title: lookNamed(e.value)!.title.zh });
  if (e.op === "chart")
    return chartWhat(steps[0]!.old as Raw, steps[0]!.new as Raw, e as unknown as ChartEdit);
  if (e.op === "image" && steps[0]?.key === "poster")
    return recorded(e.value === null ? SAID.stillRemoved : SAID.stillSwapped);
  if (e.op !== "bbox") return undefined;
  const mine = steps.find(s => s.lang === e.lang && s.key === "bbox");
  const size = (v: Json | undefined) => (Array.isArray(v) ? JSON.stringify(v.slice(2)) : "");
  return mine && mine.old !== undefined && size(mine.old) !== size(mine.new)
    ? recorded(SAID.resized)
    : undefined;
}

function resumed(before: readonly Step[], steps: readonly Step[]): Step[] {
  return steps.map(s => {
    const prev = before.find(x => x.lang === s.lang && x.key === s.key)?.prev;
    return prev === undefined ? s : { prev, ...s };
  });
}

function joinSteps(before: readonly Step[], steps: readonly Step[]): Step[] {
  const out = before.map(s => ({ ...s }));
  for (const s of steps) {
    const was = out.find(x => x.lang === s.lang && x.key === s.key);
    if (was)
      Object.assign(
        was,
        { new: s.new },
        was.prev === undefined && s.prev !== undefined ? { prev: s.prev } : {},
      );
    else out.push(s);
  }
  return out.filter(s => !same(s.old, s.new));
}

export function edit(root: string, body: Json, shown: Shown): Done {
  const given = parseEdit(body);
  return allOrNothing(root, shown, [], () => written(root, given, shown));
}

function written(root: string, given: Edit, shown: Shown): Done {
  const history = readHistory(root),
    was = flawsOf(stateNow(root));
  if (LISTS.includes(given.op)) return listEdit(root, given, was, history, shown);
  if (VARIED.includes(given.op)) return variantEdit(root, given, was, history, shown);
  const doc = load(root, given, shown),
    deck = deckRaw(root);
  if (!PAGED.includes(given.op) && !doc.langs.includes(given.lang))
    throw new BadRequest(`lang 只能是 ${doc.langs.join("、")}`);
  const e = withId(
    root,
    given,
    doc,
    deck,
    () => [
      ...pagesNow(root).map(f => pageRaw(root, f)),
      ...variantFiles(root)
        .map(f => rawAt(root, f))
        .filter(isRaw),
    ],
    () => [],
  );
  const seen = seenDoc(doc, e, shown);
  if (e.op === "rename") return renameEdit(root, e, was, doc, seen, history, shown);
  if (SHEETS.includes(e.op)) return sheetEdit(root, e, was, doc, seen, history, shown);
  if (WEBBED.includes(e.op)) return webEdit(root, e, was, doc, seen, history, shown);
  const last = history.applied.at(-1),
    found = stepsFor(root, doc, e, deck),
    file = seatsNow(root).held(doc.file, e.op);
  if (!found.length) return done(e.file, seen.rev, null, history);
  const into =
    last &&
    last.id === e.join &&
    JOINABLE.includes(e.op) &&
    last.op === e.op &&
    (e.op !== "set" || last.what === whatOf(root, doc, e, found)) &&
    last.file === file &&
    last.layout === e.layout &&
    last.block === e.id &&
    last.lang === e.lang &&
    last.by === e.by
      ? last
      : null;
  const steps = into ? resumed(into.steps, found) : found;
  const moved = (lang: string) => label(doc.part, lang, e.id);
  apply(doc, e.id, steps, true, moved);
  withinReach(doc, e, steps, deck);
  if (HIDES.includes(e.op)) allThere(doc);
  if (COUNTED.includes(e.op))
    leftOver(
      root,
      doc.langs,
      readPages(root).map(f => (f === doc.file ? doc.raw : pageRaw(root, f))),
    );
  const text = patchForge(doc.text, doc.raw),
    rev = store(root, doc, shown, text);
  const beside = SHARING.includes(e.op)
    ? aligned(root, [doc], shown).map(d => ({ doc: d, text: patchForge(d.text, d.raw) }))
    : [];
  const revs = Object.fromEntries(beside.map(b => [b.doc.file, store(root, b.doc, shown, b.text)]));
  const cuts = [{ doc, text }, ...beside].flatMap(b => {
    const joined = into?.cuts?.find(c => (c.page ?? "") === b.doc.key),
      start = !into ? b.doc.text : joined ? spliced(b.doc.text, turnedCut(joined.cut)) : null;
    return start === null ? [] : [cutIn(b.doc.key, start, b.text)];
  });
  if (seen !== doc) apply(seen, e.id, steps, true, moved);
  const all = into ? joinSteps(into.steps, steps) : steps;
  const what = e.what ?? whatOf(root, doc, e, all),
    copied = copiedFrom(e);
  const change = entry(
    e.by,
    e.op,
    { ...whereOf(doc.part), file },
    {
      lang: e.lang,
      block: e.id,
      steps: all,
      ...(cuts.length ? { cuts } : {}),
      ...(e.batch === undefined ? {} : { batch: e.batch }),
      ...(what ? { what } : {}),
      ...(copied ? { copied } : {}),
    },
    into?.id,
  );
  remember(root, was, history, change, into, all.length > 0);
  const said = done(
    e.file,
    seen === doc ? rev : shown.keep(e.file, patchForge(seen.text, seen.raw)),
    change,
    history,
  );
  return beside.length ? { ...said, files: [e.file, ...Object.keys(revs)], revs } : said;
}

export type Preview = {
  file: string;
  raw: Raw;
  given: ReadonlyMap<string, Raw>;
  pages: string[];
  added: { at: number; id: string; ids?: string[] }[];
  failed: { at: number; error: string } | null;
  spare: Record<string, string>;
  webs: ReadonlyMap<string, string>;
};

type Desk = {
  docOf: (file: Json | undefined) => Doc;
  docs: ReadonlyMap<string, Doc>;
  pages: () => string[];
  added: Preview["added"];
  spare: Preview["spare"];
  webs: Preview["webs"];
  run: (ops: readonly Json[]) => Preview["failed"];
  typeIn: (texts: readonly Json[]) => void;
};

function desk(root: string, home: string | undefined, shown: Shown): Desk {
  const docs = new Map<string, Doc>();
  const docOf = (file: Json | undefined): Doc => {
    if (typeof file !== "string") throw new BadRequest("ops 里的 file 要写成文字");
    if (!docs.has(file)) docs.set(file, load(root, { file }, shown));
    return docs.get(file)!;
  };
  const added: Preview["added"] = [],
    spare: Preview["spare"] = {},
    webs = new Map<string, string>();
  let list = pagesNow(root);
  const aside = () =>
    variantFiles(root).flatMap(file => (docs.has(file) || rawAt(root, file) ? [docOf(file)] : []));
  const turn = (op: Raw): void => {
    const e = parseEdit({ ...op, rev: op.rev ?? "-", pages: list }),
      deck = docOf(DECK_FILE);
    const next = turned(list, e, deck.raw, () => namesUsed(root, bothWays(readHistory(root))));
    if (next.some(p => p.text !== undefined)) {
      const raw =
        e.op === "page-copy"
          ? unmarked(structuredClone(docOf(e.of).raw))
          : newPage(deck.raw, e.value as string | null, e.kit);
      if (SAMPLES.find(s => s.name === e.kit)?.photo) spare[PHOTO.src] = PHOTO.svg;
      docs.set(e.file, {
        ...deck,
        file: e.file,
        key: pageName(e.file),
        part: partOf(e),
        rev: "-",
        text: "",
        raw,
      });
    }
    if (e.op === "page-del" || e.op === "page-order")
      for (const [file, section] of turnsOf(list, e, next, f => docOf(f).raw))
        mark(docOf(file), section);
    list = next.map(p => p.file);
  };
  const step = (op: Json, at: number): void => {
    if (!isRaw(op)) throw new BadRequest("ops 里每一条都要是 {…}");
    if (LISTS.includes(op.op as Op)) return turn(op);
    const doc = docOf(op.file ?? home);
    const given = parseEdit({ ...op, file: doc.file, rev: doc.rev }),
      deck = docOf(DECK_FILE).raw;
    const e = withId(
      root,
      given,
      doc,
      deck,
      () => [...list.map(docOf), ...aside()].map(d => d.raw),
      () => [...docs.values()].map(d => d.raw),
    );
    if (e.op === "image" && e.data !== undefined)
      throw new BadRequest("预览里换图要写 src，先用 /api/asset 存图");
    const pages = () => [...list.map(docOf), ...aside()];
    if (SHEETS.includes(e.op)) {
      const { name, sheet } = sheetFor(doc, pages(), e);
      shiftSheet(doc, name, sheet, e.op !== "layout-del");
      return;
    }
    if (e.op === "rename") {
      const now = newName(e.value);
      if (now !== e.layout)
        renameIn([doc, ...pages()], e.layout!, now, fromFor(doc, e.layout!), true, null);
      return;
    }
    const here = { ...doc, part: partOf(e) };
    if (WEBBED.includes(e.op)) {
      const { path, after } = webCut(root, here, e, path => webs.get(path) ?? htmlAt(root, path));
      return void webs.set(path, after);
    }
    const steps = stepsFor(root, here, e, deck);
    apply(here, e.id, steps, true, lang => label(here.part, lang, e.id));
    withinReach(here, e, steps, deck);
    if (e.op === "add" || e.op === "paste")
      added.push({ at, id: e.id, ...(e.ids ? { ids: e.ids } : {}) });
  };
  const run = (ops: readonly Json[]): Preview["failed"] => {
    for (const [at, op] of ops.entries()) {
      try {
        step(op, at);
      } catch (err) {
        if (!(err instanceof Conflict || err instanceof BadRequest)) throw err;
        return { at, error: err.message };
      }
    }
    return null;
  };
  const typeIn = (texts: readonly Json[]): void => {
    for (const [at, op] of texts.entries()) {
      try {
        step(op, at);
      } catch (err) {
        if (!(err instanceof Conflict)) throw err;
      }
    }
  };
  return { docOf, docs, pages: () => list, added, spare, webs, run, typeIn };
}

function typedIn(body: Raw): Json[] {
  const texts = body.texts ?? [];
  if (!Array.isArray(texts) || !texts.every(op => isRaw(op) && op.op === "text"))
    throw new BadRequest('texts 里只能写改字：[{"op": "text", …}]');
  return texts;
}

export function preview(root: string, body: Json, shown: Shown): Preview {
  if (!isRaw(body) || typeof body.file !== "string" || !Array.isArray(body.ops))
    throw new BadRequest("要写 file 和 ops");
  const file = body.file,
    texts = typedIn(body),
    { docOf, docs, pages, added, spare, webs, run, typeIn } = desk(root, file, shown);
  const failed = run(body.ops);
  const raw = failed ? (docs.get(file)?.raw ?? {}) : structuredClone(docOf(file).raw);
  if (!failed) typeIn(texts);
  return {
    file,
    raw,
    given: new Map([...docs].map(([name, doc]) => [name, doc.raw])),
    pages: pages(),
    added,
    failed,
    spare,
    webs,
  };
}

export function storeAsset(root: string, body: Json): { src: string } {
  if (!isRaw(body) || typeof body.data !== "string")
    throw new BadRequest("要写 data：图片的 data: 网址");
  if (body.name !== undefined && typeof body.name !== "string")
    throw new BadRequest("name 要写成文字");
  return { src: storeData(root, body.data, body.name as string | undefined, body.near) };
}

function swapRuns(runs: Json[], find: string, to: string): Json[] {
  const texts = runs.map(r =>
    typeof r === "string"
      ? r
      : isRaw(r) && r.field === undefined && typeof r.text === "string"
        ? r.text
        : null,
  );
  const sizes = texts.map(t => (t === null ? 1 : t.length));
  const starts = sizes.map((_, k) => sizes.slice(0, k).reduce((a, b) => a + b, 0));
  const joined = texts.map(t => t ?? "\u0000").join("");
  const owner = (pos: number) => starts.findIndex((at, k) => pos >= at && pos < at + sizes[k]!);
  const out = [...texts];
  const hits: number[] = [];
  for (let k = joined.indexOf(find); k >= 0; k = joined.indexOf(find, k + find.length))
    hits.push(k);
  for (const s of hits.reverse()) {
    const e = s + find.length,
      i = owner(s),
      j = owner(e - 1);
    if (i === j) out[i] = out[i]!.slice(0, s - starts[i]!) + to + out[i]!.slice(e - starts[i]!);
    else {
      out[i] = out[i]!.slice(0, s - starts[i]!) + to;
      for (let k = i + 1; k < j; k++) out[k] = "";
      out[j] = out[j]!.slice(e - starts[j]!);
    }
  }
  const kept = runs.flatMap((r, k) =>
    out[k] === texts[k]
      ? [r]
      : out[k] === ""
        ? []
        : [typeof r === "string" ? out[k]! : { ...(r as Raw), text: out[k]! }],
  );
  return kept.length ? kept : [{ text: "" }];
}

function swapText(v: Json | undefined, find: string, to: string): Json | undefined {
  if (typeof v === "string") return v.split(find).join(to);
  if (Array.isArray(v)) return v.map(x => swapText(x, find, to)!);
  if (!isRaw(v)) return v;
  if (Array.isArray(v.runs)) return { ...v, runs: swapRuns(v.runs, find, to) };
  return typeof v.text === "string" ? { ...v, text: v.text.split(find).join(to) } : v;
}

type Found = Where & {
  page: string;
  lang: string;
  id: string;
  cell: Cell | null;
  note: number | null;
  old: string;
  new: string;
  value: Json;
};

function swapsIn(doc: Doc, langs: readonly string[], find: string, to: string): Found[] {
  const parts: Part[] =
    doc.file === DECK_FILE
      ? [{ kind: "master" }, ...layoutsIn(doc.raw).map((name): Part => ({ kind: "layout", name }))]
      : [doc.part];
  return parts.flatMap(part =>
    langs.flatMap(lang => {
      const swap = (id: string, cell: Cell | null, note: number | null, old: Json): Found[] => {
        const value = swapText(old, find, to)!;
        return same(value, old)
          ? []
          : [
              {
                ...whereOf(part),
                page: partName(part),
                lang,
                id,
                cell,
                note,
                old: plain(old),
                new: plain(value),
                value,
              },
            ];
      };
      return [
        ...walk(blocksOf(doc.raw, part, lang)).flatMap(block => {
          const id = block.id as string,
            key = textKeyOf(block),
            rows = Array.isArray(block.table) ? block.table : [];
          return [
            ...(key === null ? [] : swap(id, null, null, block[key]!)),
            ...rows.flatMap((row, r) => {
              const cells = Array.isArray(row)
                ? row
                : isRaw(row) && Array.isArray(row.tr)
                  ? row.tr
                  : [];
              return cells.flatMap((cell, c) => swap(id, [r, c], null, cell));
            }),
          ];
        }),
        ...(part.kind === "page"
          ? notesIn(doc.raw, lang).flatMap((note, k) => swap(PAGE, null, k, note))
          : []),
      ];
    }),
  );
}

export function asked(
  root: string,
  body: Raw,
): { find: string; to: string; langs: string[]; batch: string; what: string } {
  const { find, to = "" } = body;
  if (typeof find !== "string" || !find) throw new Conflict("要查找的字是空的");
  if (typeof to !== "string") throw new BadRequest("to 要写成文字");
  if (to && !to.trim()) throw new Conflict("替换成的字里只有空白");
  const all = langsOf(root),
    wanted = Array.isArray(body.langs) && body.langs.length ? body.langs : all;
  return {
    find,
    to,
    langs: all.filter(l => wanted.includes(l)),
    batch: "b" + Date.now().toString(36),
    what: recorded(to ? SAID.replaced : SAID.erased, { name: find, to }),
  };
}

export function findAll(
  root: string,
  body: Json,
  shown: Shown,
): { hits: Found[]; batch: string; what: string } {
  if (!isRaw(body)) throw new BadRequest("要的是一个 JSON 对象");
  const { find, to, langs, batch, what } = asked(root, body),
    ops = body.ops ?? [],
    texts = typedIn(body);
  if (!Array.isArray(ops)) throw new BadRequest("ops 要写成列表 […]");
  const { docOf, pages, run, typeIn } = desk(root, undefined, shown),
    failed = run(ops);
  if (failed) throw new Conflict(failed.error);
  typeIn(texts);
  const here = new Set(pages().map(pageName)),
    aside =
      body.variants === true
        ? variantFiles(root).filter(
            file => here.has(variantIn(file)!.page) && rawAt(root, file) !== null,
          )
        : [];
  return {
    hits: [DECK_FILE, ...pages(), ...aside].flatMap(file => swapsIn(docOf(file), langs, find, to)),
    batch,
    what,
  };
}
