import type { Raw } from "../deck.ts";
import { DECK_FILE } from "./address.js";
import { act, deckNow } from "./doc.js";
import { el } from "./dom.js";
import { looks, type StyleSet } from "./kit-list.ts";

const sheet: HTMLElement = el("style");

export function wear(colours: string): void {
  sheet.textContent = `.slide{${colours}}`;
  document.head.append(sheet);
}
const plain = (colour: unknown) => String(colour).replace(/^#/, "").toUpperCase();
export function styleSets(): readonly (StyleSet & {
  readonly on: boolean;
  readonly put: () => void;
})[] {
  const now = ((deckNow() as Raw).theme as Raw | undefined)?.colors as Raw | undefined;
  return looks.map(set => ({
    ...set,
    on: Object.entries(set.colors).every(([name, colour]) => plain(now?.[name]) === plain(colour)),
    put: () => act([{ file: DECK_FILE, op: "look", value: set.name }]),
  }));
}
