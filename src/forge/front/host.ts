import type { ReviewMark } from "../build.ts";
import type { Drawn } from "../drawn.ts";
import type { Quiet, Start } from "../web/live.ts";
import type { Effects } from "../webblock.ts";

export type Current = {
  readonly index: number;
  readonly lang: string;
  readonly el: HTMLElement;
  readonly name: string | null;
};
export type Anchor = { e: string | null; tag: string; text: string };
export type Box = { x: number; y: number; w: number; h: number };
export type PageNotes = Record<string, Record<string, string>>;
export type Version = {
  readonly id: string;
  readonly name: { readonly zh?: string; readonly en?: string };
  readonly audience: string;
  readonly notes: string | false;
};
type Facts = {
  readonly id: string;
  readonly size: readonly [number, number];
  readonly langs: readonly string[];
  readonly titles: Readonly<Record<string, string>>;
  readonly versions?: readonly Version[];
  readonly sections?: readonly { readonly name: string; readonly pages: readonly string[] }[];
  readonly anchor?: string;
  readonly old: readonly string[];
  readonly review?: ReviewMark;
};
type Handles = {
  viewport: () => Box | null;
  busy: () => boolean;
  unsaved: () => number;
  ed: object;
  shell: { view: () => "edit" | "show" } & Record<string, unknown>;
};
type Borrowed = Facts &
  Partial<Handles> & {
    pages: string[];
    notes?: PageNotes;
    web?: Record<string, string>;
    dress?: Start;
    servedMtime?: string;
    drawn: Drawn;
    current: () => Current;
    list: (lang?: string) => HTMLElement[];
    show: (index: number, lang?: string) => void;
    apart: <T extends Element>(piece: T) => T;
    go: (by: 1 | -1) => void;
    toast: (text: string, ms?: number) => void;
    fit: () => void;
    fromHash: () => void;
    reread: (name: string | null) => void;
    layers: (on: boolean, index: number) => void;
    at?: (node: Element) => Anchor;
    version?: () => string | null;
    setVersion?: (id: string) => void;
    inVersion?: (section: Element) => boolean;
    renumber?: () => void;
    refilter?: () => void;
    restep?: () => void;
    setStep?: (n: number) => void;
    setNotes?: (on: boolean) => void;
    hush: (why: Quiet, on: boolean) => void;
    stillOf?: (node: Element) => Element;
  };

const D = (globalThis as unknown as { DECK: Borrowed }).DECK;
const byId = (id: string) => document.getElementById(id);
const pressed = (node: HTMLElement | null) =>
  node?.dispatchEvent(new MouseEvent("click", { cancelable: true }));

export const deck: Facts = D;
export const isPresenter = window.name === `deck-pv:${D.id}`;

export const current = () => D.current();
export const apart = <T extends Element>(piece: T): T => D.apart(piece);
export const lendWeb = (html: string, source: string) => void ((D.web ??= {})[html] = source);
export function lendEffects({ files, run }: Effects): void {
  for (const [path, source] of Object.entries(files)) lendWeb(path, source);
  if (!D.dress) new Function(run)();
}
export const hasWeb = (html: string) => !!D.web?.[html];
export const list = (lang?: string) => D.list(lang);
export const show = (index: number, lang?: string) => D.show(index, lang);
export const turn = (by: 1 | -1) => D.go(by);
export const toast = (text: string, ms?: number) => D.toast(text, ms);
export const fit = () => D.fit();
export const fromHash = () => D.fromHash();
export const reread = (name: string | null) => D.reread(name);
export const layers = (on: boolean, index: number) => D.layers(on, index);
export const refilter = () => D.refilter?.();
export const restep = () => D.restep?.();
export const showAllSteps = () => D.setStep?.(Infinity);
export const renumber = () => D.renumber?.();
export const inVersion = (section: Element) => !D.inVersion || D.inVersion(section);
export const anchorOf = (node: Element) => D.at?.(node);
export const hush = (why: Quiet, on: boolean) => D.hush(why, on);
export const stillOf = (node: Element) => D.stillOf?.(node) ?? node;
export const servedMtime = () => D.servedMtime;
export const drawn = () => D.drawn;

export const pages = (): readonly string[] => D.pages;
export const pageNumber = (name: string): number => D.pages.indexOf(name) + 1;
export const pageNumbers = (names: Iterable<string>): number[] =>
  [...names]
    .map(pageNumber)
    .filter(Boolean)
    .sort((a, b) => a - b);
export const indexOfPage = (name: string | null, lang?: string): number =>
  list(lang).findIndex(section => section.dataset.page === name);
export function showNamed(name: string | null, lang = current().lang): boolean {
  const at = indexOfPage(name, lang),
    now = current();
  if (at >= 0 && (at !== now.index || lang !== now.lang)) show(at, lang);
  return at >= 0;
}
export const setPages = (names: string[]) => void (D.pages = names);
export const putNotes = (names: readonly string[], notes: PageNotes) =>
  void (
    D.notes && Object.assign(D.notes, Object.fromEntries(names.map(name => [name, {}])), notes)
  );

export const notesOpen = () => document.body.classList.contains("nt-open");
export const versionHasNotes = () => !document.body.classList.contains("v-nonotes");
export const canShowNotes = () => !!byId("ntb");
export const setNotes = (on: boolean) => D.setNotes?.(on);
export const pressNotes = () => pressed(byId("ntb"));
export const openPresenter = () => pressed(document.querySelector<HTMLElement>("#nt .nt-btn"));

export const versions = (): readonly Version[] => (byId("verb") && D.versions) || [];
const shownTo = (marked: string | null, who: string) =>
  marked === null || marked.split(" ").includes(who);
function toldTo(who: string, html = ""): string[] {
  const holder = document.createElement("template");
  holder.innerHTML = html;
  return [...holder.content.children]
    .filter(note => shownTo(note.getAttribute("data-for"), who))
    .map(note => note.innerHTML);
}
function contentsFor({ audience, notes }: Version): string {
  const pages = [
    ...document.querySelectorAll<HTMLElement>(
      "#stage .slide:not(.old):not([data-layer]):not([data-hidden])",
    ),
  ].filter(page => shownTo(page.getAttribute("data-page-for"), audience));
  return JSON.stringify(
    pages.map(page => [
      page.dataset.page,
      [...page.querySelectorAll("[data-for]")].map(node =>
        shownTo(node.getAttribute("data-for"), audience),
      ),
      notes === false ? [] : toldTo(notes, D.notes?.[page.dataset.page!]?.[page.lang]),
    ]),
  );
}
export function alike(version: Version): readonly Version[] {
  const contents = contentsFor(version);
  return versions().filter(other => contentsFor(other) === contents);
}
export const versionsHere = (): readonly Version[] =>
  document.body.classList.contains("sh")
    ? versions()
    : versions().filter(version => alike(version)[0] === version);
export const version = (): Version | null => versions().find(v => v.id === D.version?.()) ?? null;
export const versionShown = (): Version => D.versions!.find(v => v.id === D.version!())!;
export const setVersion = (id: string) => D.setVersion?.(id);

export function whenReady(run: () => void): void {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", run);
  else run();
}

export const opened = () => document.documentElement.classList.remove("fe-opening");

export const hang = (handles: Partial<Handles>) => void Object.assign(D, handles);
