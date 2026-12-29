import { audiences, type Readers, readersOf, readerWords, whyNotFor } from "../audience.ts";
import type { Raw } from "../deck.ts";
import { refOf } from "./address.js";
import { select } from "./canvas.js";
import type { CommandId } from "./commands.ts";
import { act, indexIn, opFor, pagesNow, rawOf, raws, work } from "./doc.js";
import { same } from "./dom.js";
import { held } from "./held.ts";
import * as host from "./host.ts";
import { type Choice, openMenu, type Spot } from "./menu.ts";
import { versionName } from "./menus.ts";
import { say } from "./notice.ts";
import { chosen, langName, layOut } from "./pages.js";
import { inMaster } from "./ui.ts";

type Raws = Readonly<Record<string, Raw | null>>;
type Page = { readonly file: string; for: Readers };
type Goal = { readonly pages: readonly string[] } | { readonly blocks: readonly HTMLElement[] };
const EVERYONE = "都能看";
export const MIXED = "各不一样";

export const words = (who: Readers) => readerWords(host.versions(), who);
function goal(): Goal {
  const now = held();
  return now.is === "nothing" || now.is === "locked"
    ? { pages: chosen() }
    : { blocks: now.is === "several" ? now.nodes : [now.node] };
}
function readersAt(at: Goal): Readers | undefined {
  const list: Page[] = pagesNow(),
    all: Readers[] =
      "pages" in at
        ? at.pages.map(file => list[indexIn(list, file)]!.for)
        : at.blocks.map(node => readersOf(rawOf(node)?.for));
  return all.every(who => same(who, all[0])) ? (all[0] ?? null) : undefined;
}
export function readersLabel(): string {
  const now = readersAt(goal());
  return now === undefined ? MIXED : words(now);
}

const hereSees = (who: Readers) =>
  who === null || who.includes(host.version()?.audience ?? who[0]!);
const seenIn = (who: readonly string[]) =>
  `按 V 切到${host
    .versions()
    .filter(version => who.includes(version.audience))
    .map(versionName)
    .join("、")}能看到`;
export function sayUnseen(nodes: readonly Element[]): void {
  const hidden = nodes.flatMap(node => {
    const who = readersOf(rawOf(node)?.for);
    return who && !hereSees(who) ? [who] : [];
  });
  if (hidden.length)
    say(
      `粘上了，${hidden.length < nodes.length ? `有 ${hidden.length} 样` : ""}现在看的这个版本不显示，${seenIn(hidden.flat())}`,
    );
}
const done = (what: string, who: Readers, gone: string) =>
  `${what}${words(who)}，${who && !hereSees(who) ? `${gone}${seenIn(who)}` : "⌘Z 能撤销"}`;
const whyNot = (file: string, id: string | null, who: Readers) => {
  const list: Page[] = pagesNow(),
    at = indexIn(list, file),
    page = {
      ...((work as Raws)[file] ?? (raws as Raws)[file]),
      for: list[at]!.for as string[] | null,
    };
  return whyNotFor({
    page,
    langs: host.deck.langs,
    id,
    who,
    versions: host.versions(),
    place: `第 ${at + 1} 页`,
    langName,
  });
};

function mark(at: Goal, who: Readers): void {
  if ("pages" in at) return markPages(at.pages, who);
  if (inMaster()) return say("母版里的东西不分版本，每一版都一样");
  const refs = at.blocks.map(node => refOf(node) as { file: string; id: string }),
    why = refs.map(({ file, id }) => whyNot(file, id, who)).find(said => said !== null);
  if (why) return say(why);
  act(
    at.blocks
      .filter(node => !same(readersOf(rawOf(node)?.for), who))
      .map(node => opFor(node, "for", { value: who })),
  );
  if (!hereSees(who)) select(null);
  say(done("已标成", who, ""));
}
function markPages(files: readonly string[], who: Readers): void {
  const list: Page[] = pagesNow(),
    why = files.map(file => whyNot(file, null, who)).find(said => said !== null);
  if (why) return say(why);
  const turning = files.filter(file => !same(list[indexIn(list, file)]!.for, who));
  for (const file of turning) list[indexIn(list, file)]!.for = who;
  layOut(
    list,
    turning.map(file => ({ file, op: "page-for", value: who })),
    done("整页标成", who, "在这一版里变灰，"),
  );
}

export const readerChoices = (
  id: CommandId | undefined,
  known: readonly string[],
  now: Readers | undefined,
  run: (who: Readers) => void,
): Choice[] =>
  [null, ...known.map(one => [one])].map(who => {
    const on = now !== undefined && same(now, who);
    return {
      ...(id ? { id } : {}),
      label: who ? words(who) : EVERYONE,
      ticked: on,
      on,
      run: () => on || run(who),
    };
  });
const choicesFor = (at: Goal) =>
  readerChoices("audience-mark", audiences(host.versions()), readersAt(at), who => mark(at, who));
export const readersMenu = (at: Spot) => openMenu(at, choicesFor(goal()));
export const pageReaders = () => choicesFor({ pages: chosen() });
