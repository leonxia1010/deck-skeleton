export type Current = { readonly index: number; readonly lang: string; readonly el: HTMLElement; readonly name: string | null };
export type Anchor = { e: string | null; tag: string; text: string };
export type Box = { x: number; y: number; w: number; h: number };
export type PageNotes = Record<string, Record<string, string>>;
export type Version = { readonly id: string; readonly name: { readonly zh?: string; readonly en?: string }; readonly audience: string };
type Facts = {
  readonly id: string;
  readonly size: readonly [number, number];
  readonly langs: readonly string[];
  readonly titles: Readonly<Record<string, string>>;
  readonly versions?: readonly Version[];
  readonly anchor?: string;
  readonly compare: string | null;
  readonly compareArchive?: string;
  readonly old: readonly string[];
};
type Handles = {
  viewport: () => Box | null;
  busy: () => boolean;
  unsaved: () => number;
  ed: object;
  shell: { view: () => "edit" | "show" } & Record<string, unknown>;
};
type Borrowed = Facts & Partial<Handles> & {
  pages: string[];
  notes?: PageNotes;
  servedMtime?: number;
  insets: (() => [number, number])[];
  extraKeys?: [key: string, zh: string, en: string, before?: string][];
  current: () => Current;
  list: (lang?: string) => HTMLElement[];
  show: (index: number, lang?: string) => void;
  toast: (text: string, ms?: number) => void;
  fit: () => void;
  labels: () => void;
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
  setNotes?: (on: boolean) => void;
  noteFilter?: (html: string) => string;
};

const D = (globalThis as unknown as { DECK: Borrowed }).DECK;
const byId = (id: string) => document.getElementById(id);
const pressed = (node: HTMLElement | null) => node?.dispatchEvent(new MouseEvent("click", { cancelable: true }));

export const deck: Facts = D;
export const isPresenter = window.name === `deck-pv:${D.id}`;

export const current = () => D.current();
export const list = (lang?: string) => D.list(lang);
export const show = (index: number, lang?: string) => D.show(index, lang);
export const toast = (text: string, ms?: number) => D.toast(text, ms);
export const fit = () => D.fit();
export const fromHash = () => D.fromHash();
export const reread = (name: string | null) => D.reread(name);
export const layers = (on: boolean, index: number) => D.layers(on, index);
export const refilter = () => D.refilter?.();
export const restep = () => D.restep?.();
export const renumber = () => D.renumber?.();
export const inVersion = (section: Element) => !D.inVersion || D.inVersion(section);
export const anchorOf = (node: Element) => D.at?.(node);
export const servedMtime = () => D.servedMtime;

export const pages = (): readonly string[] => D.pages;
export const setPages = (names: string[]) => void (D.pages = names);
export const putNotes = (notes: PageNotes) => void (D.notes && Object.assign(D.notes, notes));

export function notesHere(): string {
  const { name, lang } = current(), html = D.notes?.[name ?? ""]?.[lang] ?? "";
  return D.noteFilter ? D.noteFilter(html) : html;
}
export const notesOpen = () => document.body.classList.contains("nt-open");
export const versionHasNotes = () => !document.body.classList.contains("v-nonotes");
export const canShowNotes = () => !!byId("ntb");
export const setNotes = (on: boolean) => D.setNotes?.(on);
export const pressNotes = () => pressed(byId("ntb"));
export const openPresenter = () => pressed(document.querySelector<HTMLElement>("#nt .nt-btn"));

export const overviewOpen = () => byId("ov")!.classList.contains("open");
export const toggleOverview = () => pressed(byId("ovb"));
export const switchFullscreen = () => pressed(byId("fs"));
export const switchLanguage = () => pressed(byId("lang"));
export const switchVersion = () => pressed(byId("verb"));
export const versions = (): readonly Version[] => (byId("verb") && D.versions) || [];
export const version = (): Version | null => versions().find(v => v.id === D.version?.()) ?? null;
export const setVersion = (id: string) => D.setVersion?.(id);

export function addToBar(button: HTMLElement): void {
  byId("bar")!.appendChild(button);
  D.labels();
}
export const addInset = (inset: () => [number, number]) => void D.insets.push(inset);
export const addShortcut = (key: string, zh: string, en: string, before?: string) => void (D.extraKeys ??= []).push([key, zh, en, before]);
export const hang = (handles: Partial<Handles>) => void Object.assign(D, handles);
