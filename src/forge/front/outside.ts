import type { Drawn, Seen } from "../drawn.ts";
import { DECK_FILE, numberOf, pageFile, textKey, variants } from "./address.js";
import { openClash } from "./clash.ts";
import {
  disk,
  follow,
  giveUp,
  insist,
  local,
  mine,
  nameIn,
  nextPaint,
  raws,
  reading,
  revs,
  seen,
  sending,
  served,
  swapIn,
  takeGroups,
  waiting,
} from "./doc.js";
import { isObj, norm, post, same, t } from "./dom.js";
import { freshen } from "./fresh.ts";
import * as host from "./host.ts";
import { midway, resting, restingInField, unfinished } from "./midway.ts";
import { say, tellOutside } from "./notice.ts";
import { markCur } from "./pages.js";
import { plainOf } from "./text.js";
import { editing, inMaster, query, showAt } from "./ui.ts";
import { nameAt } from "./variants.ts";

type Raw = Record<string, unknown>;
type Page = {
  readonly file: string;
  readonly rev: string;
  readonly raw: Raw;
  readonly secs: readonly string[];
  readonly notes: host.PageNotes;
  readonly quiet?: boolean;
};
type Answer = {
  readonly drawn: Drawn;
  readonly changed: readonly Page[];
  readonly web: Readonly<Record<string, string>>;
};
type Edit = { readonly op?: string; readonly value?: unknown };
type Takes = {
  readonly made: readonly string[];
  readonly used: readonly string[];
  readonly gone: readonly string[];
  readonly lost: boolean;
};
type State = "showing" | "midway" | "both" | "clear";
type Clash = { readonly page: Page; readonly rev: string };

const ACTS = {
  showing: "wait",
  midway: "wait",
  both: "ask",
  clear: "swap",
} as const satisfies Record<State, string>;
const revOf = (file: string) => (revs as Record<string, string>)[file]!;
const editsOn = (file: string) => mine(file) as Edit[];

let behind = false,
  asking = false,
  kept = false,
  reopening = false,
  painted: Pick<Seen, "files" | "web" | "stills"> | null = null,
  asked: Promise<void> = Promise.resolve(),
  comeBack = () => {};
const clashes = new Map<string, Clash>();
let tale = {
  changed: new Set<string>(),
  added: new Set<string>(),
  gone: 0,
  moved: false,
  deck: false,
  takes: new Set<string>(),
  used: new Set<string>(),
  fewer: new Set<string>(),
  lost: false,
};

export const swapsIn = (): boolean => served && local && !query.has("show");

function stateNow(hurried: boolean): State {
  if (!editing()) return "showing";
  return (hurried ? !resting() : midway()) ? "midway" : "clear";
}
function stateOf({ file, rev }: Page, now: State): State {
  return now === "clear" && rev !== revOf(file) && editsOn(file).length ? "both" : now;
}
const settled = ([file, { rev }]: [string, Clash]) => !editsOn(file).length || revOf(file) !== rev;

export function catchUp(news: boolean, reopen: () => void, hurried = false): void {
  comeBack = reopen;
  behind ||= news || [...clashes].some(settled);
  const waits = ACTS[stateNow(hurried)] === "wait";
  if (reopening && !waits && !unfinished()) return reopen();
  if (behind && !asking && !sending && !reading && !waiting && (news || !kept || !waits))
    asked = ask(reopen, hurried).finally(() => tell(reopen));
  tell(reopen);
}
export async function takeHeld(): Promise<"none" | "taken" | "stuck"> {
  if (!kept) return "none";
  if (!resting()) return "stuck";
  catchUp(false, comeBack, true);
  await asked;
  return "taken";
}
async function ask(reopen: () => void, hurried: boolean): Promise<void> {
  const at = nextPaint();
  asking = true;
  try {
    const { files, web, stills } = painted ?? host.drawn(),
      got = await post("api/since", { revs: seen(), files, web, stills } satisfies Seen).catch(
        () => null,
      );
    if (got?.code === 200) await take(got.body as Answer, at, reopen, hurried);
  } finally {
    asking = false;
  }
}

async function take(
  { drawn, changed, web }: Answer,
  at: number,
  reopen: () => void,
  hurried: boolean,
): Promise<void> {
  const apart = drawn.frame !== host.drawn().frame,
    listed = !same(drawn.pages, disk),
    regrouped = !same(drawn.variants, variants),
    waits = () => ACTS[stateNow(hurried)] === "wait" || !!sending || !!reading;
  kept = (changed.length > 0 || listed || regrouped || apart) && waits();
  if (kept) return;
  if (apart && !unfinished()) {
    freshen(changed.filter(({ file }) => file !== DECK_FILE).map(({ file }) => nameIn(file)));
    return reopen();
  }
  reopening = apart;
  if (listed) {
    await follow();
    if ((kept = waits())) return;
  }
  const takes = takeGroups(drawn.variants);
  hear(takes);
  for (const { file, rev, raw } of changed)
    if (takes.still.includes(file) && !(raws as Record<string, Raw>)[file])
      (Object.assign(revs, { [file]: rev }), Object.assign(raws, { [file]: raw }));
  const written = new Set(
    changed.filter(({ file, rev }) => rev !== revOf(file)).map(({ file }) => file),
  );
  const states = changed.map(page => [page, ACTS[stateOf(page, "clear")]] as const),
    torn = states.filter(([, act]) => act === "ask").map(([page]) => page);
  for (const entry of clashes)
    if (settled(entry) && revOf(entry[0]) !== entry[1].rev) tale.changed.add(nameIn(entry[0]));
  clashes.clear();
  for (const page of torn) clashes.set(page.file, { page, rev: revOf(page.file) });
  const later =
    torn.length > 0 && states.some(([{ file }, act]) => file === DECK_FILE && act === "swap");
  Object.entries(web).forEach(([path, source]) => host.lendWeb(path, source));
  if (!later) painted = { files: drawn.files, web: drawn.web, stills: drawn.stills };
  const swapped = swapIn(
    states
      .filter(([{ file }, act]) => act === "swap" && !(later && file === DECK_FILE))
      .map(([page]) => page),
    at,
  ) as Page[];
  for (const { file, quiet } of swapped) {
    const page = pageFile(file);
    if (quiet) continue;
    if (file === DECK_FILE) tale.deck = true;
    else if (page !== file) written.has(file) && tale.takes.add(nameIn(page));
    else if (tale.used.has(nameIn(page))) continue;
    else if (!tale.added.has(nameIn(file))) tale.changed.add(nameIn(file));
  }
  freshen([...tale.changed, ...tale.added, ...tale.takes, ...tale.used]);
  behind = false;
  tellTale();
}
export function ownWeb({ path, sha }: { readonly path: string; readonly sha: string }): void {
  const { files, web, stills } = painted ?? host.drawn();
  painted = { files: { ...files, [path]: sha }, web, stills };
}
export function hear({ made, used, gone, lost }: Takes): void {
  made.forEach(page => tale.takes.add(nameIn(page)));
  used.forEach(page => tale.used.add(nameIn(page)));
  gone.forEach(page => tale.fewer.add(nameIn(page)));
  tale.lost ||= lost;
}
export function tellLost(): void {
  if (!asking) tellTale();
}
export function listing(was: readonly string[], now: readonly string[]): void {
  now.filter(name => !was.includes(name)).forEach(name => tale.added.add(name));
  tale.gone += was.filter(name => !now.includes(name)).length;
  tale.moved ||= !same(
    was.filter(name => now.includes(name)),
    now.filter(name => was.includes(name)),
  );
}

const numbered = (names: Iterable<string>) =>
  [...names]
    .map(name => host.pages().indexOf(name) + 1)
    .filter(Boolean)
    .sort((a, b) => a - b);
function pagesSaid(numbers: readonly number[]): readonly [zh: string, en: string] {
  return numbers.length > 8
    ? [` ${numbers.length} 页`, `${numbers.length} slides`]
    : [
        `第 ${numbers.join("、")} 页`,
        `slide${numbers.length > 1 ? "s" : ""} ${numbers.join(", ")}`,
      ];
}
function tellTale(): void {
  if (!editing() || document.hidden) return;
  const { changed, added, gone, moved, deck, lost } = tale,
    [touched, made, takes, used, fewer] = [changed, added, tale.takes, tale.used, tale.fewer].map(
      numbered,
    ) as [number[], number[], number[], number[], number[]];
  tale = {
    changed: new Set(),
    added: new Set(),
    gone: 0,
    moved: false,
    deck: false,
    takes: new Set(),
    used: new Set(),
    fewer: new Set(),
    lost: false,
  };
  const did = [
    ...(touched.length
      ? [t(`改了${pagesSaid(touched)[0]}`, `changed ${pagesSaid(touched)[1]}`)]
      : []),
    ...(made.length ? [t(`加了${pagesSaid(made)[0]}`, `added ${pagesSaid(made)[1]}`)] : []),
    ...(used.length
      ? [t(`换了${pagesSaid(used)[0]}用的方案`, `switched the variant of ${pagesSaid(used)[1]}`)]
      : []),
    ...(takes.length
      ? [t(`写了${pagesSaid(takes)[0]}的方案`, `wrote variants of ${pagesSaid(takes)[1]}`)]
      : []),
    ...(fewer.length
      ? [
          t(
            `删了${pagesSaid(fewer)[0]}的方案${lost ? "，你在那上面没保存的改动也没了" : ""}`,
            `removed variants of ${pagesSaid(fewer)[1]}`,
          ),
        ]
      : []),
    ...(gone
      ? [
          t(
            `删了 ${gone} 页${lost && !fewer.length ? "，你在那上面没保存的改动也没了" : ""}`,
            `removed ${gone} slide${gone > 1 ? "s" : ""}`,
          ),
        ]
      : []),
    ...(moved ? [t("调了页的顺序", "reordered the slides")] : []),
    ...(deck ? [t("改了整份稿共用的样式", "changed the shared design")] : []),
  ];
  if (!did.length) return;
  markCur();
  const names = host.pages(),
    here = host.current().index + 1,
    to = [...touched, ...made, ...used, ...takes].find(number => inMaster() || number !== here);
  const jump = () => {
    const section = host.list().find(node => node.dataset.page === names[to! - 1]);
    if (section) showAt({ file: section.dataset.file! }, host.current().lang);
  };
  say(
    t(`外面${did.join("，")}`, `Outside this page: ${did.join(", ")}`),
    to === undefined ? undefined : [t(`去第 ${to} 页`, `Go to slide ${to}`), jump],
  );
}

function tell(reopen: () => void): void {
  const [torn] = clashes.values();
  if (torn && editing() && (!inMaster() || torn.page.file === DECK_FILE)) {
    const { file } = torn.page,
      said = t(
        `${whereIs(file)}你改了还没保存，外面也改了`,
        `${whereIs(file)}: you have unsaved changes and it also changed outside`,
      );
    return tellOutside({ text: said, way: [t("选留哪份", "Choose"), () => choose(reopen)] });
  }
  const waits = kept && restingInField();
  tellOutside(
    waits
      ? {
          text: t(
            "外面改过这份稿，等你停手就更新",
            "The deck changed outside. It updates when you stop",
          ),
          way: [t("现在更新", "Update now"), () => catchUp(false, reopen, true)],
        }
      : null,
  );
}
function whereIs(file: string): string {
  const number = numberOf({ file });
  return file === DECK_FILE
    ? t("母版和版式", "Master and layouts")
    : number
      ? t(`第 ${number} 页${nameAt(file, "的")}`, `Slide ${number}`)
      : t("你删掉的那一页", "The slide you deleted");
}

function choose(reopen: () => void): void {
  const [torn] = clashes.values();
  if (!torn) return;
  const { file } = torn.page,
    removed = editsOn(file).some(({ op }) => op === "page-del");
  const settle = (job: () => void) => () => {
    if (!clashes.delete(file)) return;
    job();
    swapIn([torn.page], nextPaint());
    markCur();
    behind = true;
    tell(reopen);
  };
  openClash({
    title: t(`${whereIs(file)}两边都改了`, `${whereIs(file)}: changed on both sides`),
    place: "",
    texts: [
      [t("外面改的", "Outside"), wordsIn(torn.page.raw, (raws as Record<string, Raw>)[file] ?? {})],
      [t("你改的", "Yours"), wordsOf(editsOn(file))],
    ],
    notes: [],
    ways: [
      [t("用外面的，我改的不要", "Take theirs, drop mine"), settle(() => giveUp(file))],
      removed
        ? [t("还是删掉这一页", "Delete the slide anyway"), settle(() => insist(file))]
        : [
            t("都留着，撞上的保存时再问", "Keep both, ask about overlaps when saving"),
            settle(() => {}),
          ],
    ],
  });
}
const MOST = 3;
const short = (words: readonly string[], other: string) =>
  words.length ? words.slice(0, MOST).join(" / ") + (words.length > MOST ? "……" : "") : other;
function wordsOf(edits: readonly Edit[]): string {
  if (edits.some(({ op }) => op === "page-del")) return t("删掉这一页", "Deleted the slide");
  return short(
    edits
      .filter(({ op }) => op === undefined || op === "text")
      .map(({ value }) => norm(plainOf(value)))
      .filter(Boolean),
    t(`${edits.length} 处改动`, `${edits.length} change${edits.length > 1 ? "s" : ""}`),
  );
}
function wordsIn(now: Raw, was: Raw): string {
  const old = new Set(textsIn(was));
  return short(
    textsIn(now).filter(text => !old.has(text)),
    t("位置、样式或讲稿", "Position, style or notes"),
  );
}
function textsIn(node: unknown): string[] {
  if (Array.isArray(node)) return node.flatMap(textsIn);
  if (!isObj(node)) return [];
  const block = node as Raw,
    key = block.id === undefined ? null : textKey(block),
    text = key === null ? "" : norm(plainOf(block[key]));
  return [...(text ? [text] : []), ...Object.values(block).flatMap(textsIn)];
}

export function mountOutside(): void {
  document.addEventListener("visibilitychange", () => tellTale());
}
