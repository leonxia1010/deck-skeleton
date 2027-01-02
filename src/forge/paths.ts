import { CONFIG_FILE, DECK_FILE } from "./deck.ts";
import { isRecord, variantIn } from "./variants.ts";

export type Texts = Record<string, string>;

export const isText = (path: string) =>
  path === DECK_FILE || path === CONFIG_FILE || isPage(path) || isAside(path);

const isForge = (path: string) => /^pages\/[^/]+\.forge$/.test(path);
export const isPage = (path: string) => isForge(path) && variantIn(path) === null;

export const isAside = (path: string) =>
  (isForge(path) && !isPage(path)) || (path.startsWith("pages/") && isRecord(path));

export const underPages = (path: string) => path.startsWith("pages/");

export const staysInside = (path: string): boolean =>
  path.split("/").every(name => !["", ".", "..", ".git"].includes(name.toLowerCase()));
