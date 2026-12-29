import { lockedOne, picked } from "./canvas.js";
import {
  type Chord,
  type Command,
  type CommandId,
  commandOf,
  commands,
  perform,
  type Press,
  type Scope,
} from "./commands.ts";
import { isPresenter } from "./host.ts";
import { menuOpen } from "./menu.ts";
import { modalOpen } from "./modal.ts";
import { onRail } from "./pages.js";
import { caretMoved, cur, holdsWords } from "./text.js";
import { editing, inMaster, ui, working } from "./ui.ts";

const FIELDS = "input,textarea,select,[contenteditable]";
const BUTTONS = [
  "#rv",
  ".fe-cbox",
  ".fe-pins",
  "#fe",
  "#fe-pop",
  "#fe-sub",
  "#fe-modal",
  "#fe-banner",
  "#fe-bar",
  "#fe-over",
  "#toast",
]
  .map(box => `${box} button`)
  .join();
const NATIVE = { copy: "⌘C", cut: "⌘X", paste: "⌘V" } as const;
const isTyping = (at: Element | null) =>
  (cur as { readonly el: Element } | null)?.el.contains(at) ?? false;

const IN_FRONT = { menu: "#fe-pop button,#fe-sub button", dialog: "#fe-modal button" } as const;
const inFront = () => (menuOpen() ? "menu" : modalOpen() ? "dialog" : null);

const NARROW_TO_WIDE: readonly (readonly [Scope, (at: Element | null) => boolean])[] = [
  ["top", () => true],
  ["typing", isTyping],
  ["words", at => isTyping(at) || (working() && !cur && holdsWords())],
  ["rail", () => working() && !cur && !inMaster() && onRail()],
  ["blocks", () => working() && !cur && (picked().length > 0 || lockedOne() !== null)],
  ["over", () => ui.view.at === "over"],
  ["master", inMaster],
  ["edit", editing],
  ["show", () => ui.view.at === "show" && !isPresenter],
  ["any", () => true],
];

type Found = { readonly id: CommandId; readonly usable: boolean };

function find(chords: readonly Chord[], at: Element | null, press: Press): Found | null {
  const front = inFront(),
    inField = front !== "menu" && !!at?.closest(FIELDS);
  const scopes = front
    ? [front]
    : NARROW_TO_WIDE.filter(([, active]) => active(at)).map(([scope]) => scope);
  const reaches = (chord: Chord, command: Command) =>
    !!command.keys?.includes(chord) &&
    !(command.exact && chord !== chords[0]) &&
    (!inField ||
      command.scope === "typing" ||
      (command.scope === "words" && isTyping(at)) ||
      (!!command.inFields && /⌘|Escape/.test(chord)));
  let known: CommandId | null = null;
  for (const chord of chords) {
    for (const scope of scopes) {
      for (const [id, command] of commands) {
        if (command.scope !== scope || !reaches(chord, command)) continue;
        if (!command.when || command.when(press)) return { id, usable: true };
        known ??= id;
      }
    }
  }
  return known && { id: known, usable: false };
}

function onKey(e: KeyboardEvent): void {
  if (e.isComposing || e.keyCode === 229) return;
  const at = e.target instanceof Element ? e.target : null,
    mod = e.metaKey || e.ctrlKey,
    typing = isTyping(at);
  const key =
    e.shiftKey && e.code === "Digit0" ? "0" : e.key.length === 1 ? e.key.toUpperCase() : e.key;
  const stop = (keepDefault = false) => {
    e.stopImmediatePropagation();
    if (!keepDefault) e.preventDefault();
  };
  const front = inFront();
  if (
    !mod &&
    !e.altKey &&
    (key === "Enter" || key === " ") &&
    at?.closest(front ? IN_FRONT[front] : BUTTONS)
  )
    return stop(true);
  if (typing && !front && /^(Arrow|Home|End|Page)/.test(key)) caretMoved();

  const plain = `${mod ? "⌘" : ""}${key}`,
    alt = e.altKey ? "⌥" : "";
  const chords = (
    key === "Escape" ? [key] : e.shiftKey ? [`${alt}⇧${plain}`, alt + plain] : [alt + plain]
  ) as Chord[];
  const found = find(chords, at, { key });
  if (found && commandOf(found.id).native) return;
  if (found?.usable) {
    stop();
    perform(found.id, { key });
    return;
  }
  if (front)
    return stop(
      front === "dialog" ||
        (mod
          ? !commands.some(([, { keys }]) => keys?.some(chord => chords.includes(chord)))
          : /^F\d/.test(key)),
    );
  if (ui.view.at === "show") return;
  if (mod) {
    if (found) stop();
    return;
  }
  if (typing) {
    if (key === "Tab") stop();
    return;
  }
  if (at?.closest(FIELDS)) return;
  stop(e.altKey || !(key.length === 1 || key === "Enter" || key === "Backspace"));
}

function onClip(clip: ClipboardEvent): void {
  const found = find(
    [NATIVE[clip.type as keyof typeof NATIVE]],
    clip.target instanceof Element ? clip.target : null,
    {},
  );
  if (found?.usable) perform(found.id, { clip });
}

export function mountKeys(): void {
  addEventListener("keydown", onKey, true);
  for (const kind of ["copy", "cut", "paste"] as const) document.addEventListener(kind, onClip);
}
