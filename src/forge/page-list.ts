import { BadRequest, Conflict } from "../deck/error.ts";
import { pageName } from "../deck/names.ts";
import { whyNoArchive } from "./archive.ts";
import { type Edit, turnStep } from "./block-steps.ts";
import {
  aligned,
  apply,
  deckRaw,
  type Doc,
  langsOf,
  layoutThere,
  load,
  pageRaw,
  putPages,
  type Shown,
  store,
} from "./book.ts";
import { parseRaw, type Raw } from "./deck.ts";
import { formatForge, patchForge } from "./format.ts";
import type { History } from "./history.ts";
import { SAMPLES } from "./kit.ts";
import {
  leftOver,
  namesUsed,
  newPage,
  type Pages,
  pagesSeen,
  photoFor,
  type Placed,
} from "./pages.ts";
import { cutIn, type Cuts, PAGE, type Touch } from "./patch.ts";
import { movedWhole, remarked, sectionName, unmarked } from "./sections.ts";
import { same } from "./shape.ts";
import { type Done, done, entry, remember } from "./store.ts";
import { bodiesOf, dropBodies, pageOf, putBodies, variantFile } from "./variants.ts";

export function turned(
  list: readonly string[],
  e: Edit,
  deck: Raw,
  used: () => readonly string[],
): Placed[] {
  const at = (file: string) => {
    if (!list.includes(file)) throw new Conflict(`${file} 不在了，等页面换上新内容再改`);
    return list.indexOf(file);
  };
  const files = list.map((file): Placed => ({ file }));
  if (e.op === "page-del") return files.toSpliced(at(e.file), 1);
  if (e.op === "page-order") {
    const want = e.value as string[],
      held = [...list].sort();
    if (!same([...want].sort(), held) || !e.moved!.every(f => list.includes(f)))
      throw new BadRequest("value 要写全部页面文件的新顺序，moved 写挪了哪几页");
    return want.map(file => ({ file }));
  }
  const name = pageName(e.file);
  if (list.some(f => pageName(f) === name) || used().includes(name))
    throw new Conflict(`新页的名字 ${name} 已经用过了，换一个名字`);
  if (e.op === "page-add") layoutThere(deck, e.value);
  else at(e.of!);
  return files.toSpliced(at(e.after ?? e.of!) + 1, 0, {
    file: e.file,
    text: "",
    like: e.of ?? null,
  });
}

export function whyNotDelete(root: string): string {
  const why = whyNoArchive(root);
  return why && `没删：${why}。删掉的页要靠存档找回，现在先用隐藏`;
}

export const turnsOf = (
  list: readonly string[],
  e: Edit,
  after: readonly Placed[],
  rawOf: (file: string) => Raw,
) =>
  remarked(
    list.map(file => ({ file, section: sectionName(rawOf(file).section) })),
    after.map(p => p.file),
    { moved: e.moved, under: e.under },
  );

export function mark(doc: Doc, section: string | null): Touch {
  const step = turnStep("", doc.raw, "section", section ?? undefined);
  apply(doc, PAGE, [step], true, () => doc.file);
  return { page: pageOf(doc.file), block: PAGE, step };
}

export function listEdit(
  root: string,
  e: Edit,
  was: ReadonlySet<string>,
  history: History,
  shown: Shown,
): Done {
  const before = pagesSeen(root, e.pages!),
    langs = langsOf(root),
    deck = deckRaw(root),
    unkept =
      e.op === "page-del" &&
      !history.applied.some(
        c =>
          c.id === e.added &&
          (c.op === "page-add" || c.op === "page-copy") &&
          pageName(c.file) === pageName(e.file),
      )
        ? whyNotDelete(root)
        : "";
  if (unkept) throw new Conflict(unkept);
  const list = turned(before, e, deck, () =>
    namesUsed(root, [...history.applied, ...history.undone]),
  );
  const source =
    e.op === "page-del" || e.op === "page-copy"
      ? load(root, { file: e.of ?? e.file }, shown)
      : null;
  if (source && source.rev !== e.rev)
    throw new Conflict(
      `${source.file} 在外面改过了，没${e.op === "page-del" ? "删" : "复制"}。等页面换上新内容再改`,
      source.rev,
    );
  const kit = e.op === "page-add" ? e.kit : undefined,
    photo = photoFor(root, kit),
    sample = SAMPLES.find(s => s.name === kit)?.title.zh;
  const body =
    source && e.op === "page-copy" && "section" in source.raw
      ? patchForge(source.text, unmarked(source.raw))
      : (source?.text ??
        (e.op === "page-add"
          ? formatForge(newPage(deck, e.value as string | null, kit, photo?.src))
          : undefined));
  const made = list.find(p => p.text !== undefined);
  if (made) made.text = body;
  const raws = new Map(before.map(f => [f, pageRaw(root, f)]));
  leftOver(
    root,
    langs,
    list.map(p => (p === made ? parseRaw(body!, p.file) : raws.get(p.file)!)),
  );
  const turns = turnsOf(before, e, list, f => raws.get(f)!);
  if (
    e.op === "page-order" &&
    !turns.size &&
    same(
      list.map(p => p.file),
      before,
    )
  )
    return done(e.file, "", null, history);
  const marks: Touch[] = [],
    cuts: Cuts = [],
    seen: [string, string][] = [],
    beside: string[] = [];
  for (const [at, section] of turns) {
    const doc = load(root, { file: at }, shown);
    marks.push(mark(doc, section));
    for (const d of [doc, ...aligned(root, [doc], shown)]) {
      const text = patchForge(d.text, d.raw),
        rev = store(root, d, shown, text);
      cuts.push(cutIn(d.key, d.text, text));
      if (e.revs?.[d.file] === d.rev) seen.push([d.file, rev]);
      if (d !== doc) beside.push(d.file);
    }
  }
  const variants = source && bodiesOf(root, pageName(source.file));
  if (variants && e.op === "page-copy")
    for (const [n, text] of Object.entries(variants.bodies))
      variants.bodies[n] = patchForge(
        text,
        unmarked(parseRaw(text, variantFile(pageName(source.file), Number(n)))),
      );
  const wrote = putPages(root, shown, history, list),
    now = (at: string) => wrote.moves[at] ?? at,
    file = now(e.file);
  if (variants)
    beside.push(
      ...(e.op === "page-del"
        ? dropBodies
        : (r: string, page: string) => putBodies(r, page, variants))(root, pageName(file)),
    );
  const last = history.applied.at(-1),
    names = e.moved?.map(pageName);
  const into =
    last &&
    !marks.length &&
    !last.pages?.marks &&
    last.id === e.join &&
    last.op === "page-order" &&
    e.op === last.op &&
    last.by === e.by &&
    same(last.pages!.moved, names)
      ? last
      : null;
  const section =
    e.op === "page-order"
      ? movedWhole(
          before.map(f => ({ file: f, section: sectionName(raws.get(f)!.section) })),
          e.moved!,
        )
      : null;
  const pages: Pages = {
    before: into?.pages!.before ?? before,
    after: wrote.pages,
    ...(body === undefined ? {} : { body }),
    ...(e.of === undefined ? {} : { of: pageName(e.of) }),
    ...(sample === undefined ? {} : { sample }),
    ...(photo?.made ? { photo: photo.src } : {}),
    ...(names ? { moved: names } : {}),
    ...(section === null ? {} : { section }),
    ...(marks.length ? { marks } : {}),
    ...(variants ? { variants } : {}),
  };
  const change = entry(e.by, e.op, { file }, { ...(cuts.length ? { cuts } : {}), pages }, into?.id);
  remember(root, was, history, change, into, !into || !same(pages.before, pages.after));
  return {
    ...done(file, made ? shown.keep(file, body!) : "", change, history),
    files: [...(made ? [file] : []), ...[...turns.keys()].map(now), ...beside],
    revs: Object.fromEntries(seen.map(([at, rev]) => [now(at), rev])),
    ...(photo === undefined ? {} : { made: [photo.src] }),
    ...wrote,
  };
}
