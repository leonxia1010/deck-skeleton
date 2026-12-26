import type { Raw } from "../deck.ts";
import { DECK_FILE } from "./address.js";
import { act, deckNow } from "./doc.js";
import { el, get } from "./dom.js";

type StyleSet = { readonly name: string; readonly title: string; readonly colors: Readonly<Record<string, string>> };

const sheet: HTMLElement = el("style");
let sets: readonly StyleSet[] = [];

export function wear(colours: string): void {
  sheet.textContent = `.slide{${colours}}`;
  document.head.append(sheet);
}
export async function loadStyleSets(): Promise<void> {
  const got = await get("api/kit").catch(() => null);
  sets = got?.code === 200 ? got.body.looks : [];
}
const plain = (colour: unknown) => String(colour).replace(/^#/, "").toUpperCase();
export function styleSets(): readonly (StyleSet & { readonly on: boolean; readonly put: () => void })[] {
  const now = ((deckNow() as Raw).theme as Raw | undefined)?.colors as Raw | undefined;
  return sets.map(set => ({
    ...set,
    on: Object.entries(set.colors).every(([name, colour]) => plain(now?.[name]) === plain(colour)),
    put: () => act([{ file: DECK_FILE, op: "look", value: set.name }]),
  }));
}
