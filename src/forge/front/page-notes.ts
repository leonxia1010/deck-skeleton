import { noteAudiences, readersOf, type Readers } from "../audience.ts";
import { whereOf } from "./address.js";
import { refresh } from "./chrome.ts";
import { act, notesNow } from "./doc.js";
import { el, keep, without } from "./dom.js";
import { action } from "./fields.ts";
import * as host from "./host.ts";
import { icon } from "./icons.ts";
import { openMenu } from "./menu.ts";
import { modalOpen } from "./modal.ts";
import { draw, part, redrawing, section, undoneFrom, wired } from "./props.ts";
import { readerChoices, words } from "./readers.ts";

type Note = { readonly text: string; readonly for?: string[] };
type Place = { readonly file: string; readonly lang: string };
let adding = "";

const keyOf = ({ file, lang }: Place) => `${file}|${lang}`;
const listOf = ({ file, lang }: Place): Note[] => notesNow(file, lang);
const put = ({ file, lang }: Place, value: readonly Note[]) =>
  act([{ file, lang, op: "notes", value }]);
const typingIn = () => {
  const at = document.activeElement;
  return at instanceof HTMLTextAreaElement && at.dataset.note !== undefined ? at : null;
};
export function noteTyped(): boolean {
  const area = typingIn();
  return area !== null && area.value.trim() !== area.dataset.was!.trim();
}
export function settleNote(keep = true): number | null {
  const area = typingIn();
  if (!area) return null;
  const gone = keep && area.dataset.was && !area.value.trim() ? +area.dataset.note! : null;
  if (!keep) area.value = area.dataset.was!;
  area.blur();
  return gone;
}
export function keepNote(run: () => void): void {
  const area = typingIn(),
    from = area?.selectionStart ?? 0,
    to = area?.selectionEnd ?? 0;
  run();
  if (!area?.isConnected || modalOpen()) return;
  area.focus();
  area.setSelectionRange(from, to);
}
function settledAt(at: number): number | null {
  const gone = settleNote();
  return gone === null || at < gone ? at : at > gone ? at - 1 : null;
}

function write(place: Place, at: number, typed: string): void {
  const list = listOf(place),
    now = list[at],
    text = typed.trim();
  if (!now) {
    const wasAdding = adding;
    adding = "";
    if (text) put(place, [...list, { text }]);
    else if (wasAdding) draw();
  } else if (!text) put(place, list.toSpliced(at, 1));
  else if (text !== now.text.trim()) put(place, list.with(at, { ...now, text }));
}
function drop(place: Place, at: number): void {
  if (typingIn()?.dataset.note === `${at}`) settleNote(false);
  const now = settledAt(at);
  if (now !== null) put(place, listOf(place).toSpliced(now, 1));
}
function mark(place: Place, at: number, who: Readers): void {
  const now = settledAt(at),
    list = listOf(place),
    note = now === null ? undefined : list[now];
  if (note)
    put(
      place,
      list.with(now!, { ...(without(note, ["for"]) as Note), ...(who ? { for: [...who] } : {}) }),
    );
}
function add(place: Place): void {
  settleNote();
  adding = keyOf(place);
  draw();
  document.querySelector<HTMLElement>("#rv .fe-note-card:last-child textarea")?.focus();
}

function card(place: Place, note: Note | undefined, at: number): HTMLElement {
  const who = readersOf(note?.for),
    area = wired(
      el("textarea", "fe-note-words") as HTMLTextAreaElement,
      `note-${at}`,
      note?.text ?? "",
      area => {
        area.oninput = () => refresh();
        area.onkeydown = e => void undoneFrom(area, e);
        area.onblur = () => {
          if (!redrawing) write(place, at, area.value);
        };
      },
    );
  area.rows = 1;
  area.dataset.note = `${at}`;
  area.placeholder = "这一页要讲的话";
  if (!note) return part("div", "fe-note-card", area);
  const readers: HTMLButtonElement = keep(
    action(
      icon("eye"),
      button =>
        openMenu(
          button,
          readerChoices(undefined, noteAudiences(host.versions()), who, next =>
            mark(place, at, next),
          ),
        ),
      "这一条给谁看",
      "fe-note-for",
    ),
  );
  readers.append(el("span", "fe-face", words(who)), icon("caret"));
  return part(
    "div",
    "fe-note-card",
    area,
    part(
      "div",
      "fe-note-foot",
      readers,
      keep(action(icon("bin"), () => drop(place, at), "删掉这一条", "fe-square")),
    ),
  );
}
export function notesSection(): HTMLElement {
  const { el: page, lang } = host.current(),
    place: Place = { file: whereOf(page).file, lang },
    list = listOf(place);
  const drafts = !list.length || adding === keyOf(place) ? [undefined] : [];
  return section(
    "讲稿",
    [part("div", "fe-note-list", ...[...list, ...drafts].map((note, at) => card(place, note, at)))],
    keep(action(icon("plus"), () => add(place), "加一条", "fe-square")),
  );
}
