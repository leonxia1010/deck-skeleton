import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { loadVersions, PAGE_FOR, pageName } from "./build.ts";
import { byCodePoint, words } from "./chars.ts";
import { DeckError } from "./error.ts";
import type { Json, Obj } from "./json.ts";

export class Conflict extends DeckError {
  constructor(message: string, readonly current: Json = null) {
    super(message);
  }
}

export const HIDDEN = "<!-- hidden -->";
export const WHAT: Record<string, string> = {
  hide: "隐藏", unhide: "取消隐藏", delete: "删页", reorder: "调顺序", copy: "复制页", new: "新建页", "page-for": "整页标版本",
};
const AUDIENCE_NAMES = new Map([["internal", "自己人"], ["external", "客户"]]);

export const isPageKind = (kind: Json | undefined) => typeof kind === "string" && Object.hasOwn(WHAT, kind);

export function filesNow(root: string): string[] {
  const dir = join(root, "pages");
  return existsSync(dir) ? readdirSync(dir).filter(n => n.endsWith(".html")).sort(byCodePoint) : [];
}

function read(root: string, fileName: string): string {
  return readFileSync(join(root, "pages", fileName), "utf8");
}

export function head(text: string): string {
  return text.split("<section", 1)[0]!;
}

export function hiddenOf(text: string): boolean {
  return head(text).includes(HIDDEN);
}

export function forLine(text: string): string {
  return PAGE_FOR.exec(head(text))?.[0] ?? "";
}

export function forOf(text: string): string[] | null {
  const m = PAGE_FOR.exec(head(text));
  return m ? words(m[1]!) : null;
}

export function whoName(cfg: Obj, who: readonly string[] | null): string {
  if (!who?.length) return "都给";
  const versions = [...loadVersions(cfg).values()];
  const names = who.map(a => {
    const v = versions.find(v => v.audience === a);
    return AUDIENCE_NAMES.get(a) ?? (v ? (v.name.zh as string) : a);
  });
  return "只给" + names.join("、");
}

export function still(root: string, c: Obj): boolean {
  const onDisk = new Map(filesNow(root).map(f => [pageName(f), f]));
  const kind = c.kind, page = c.page as string;
  const file = onDisk.get(page);
  if (kind === "hide" || kind === "unhide") return file !== undefined && hiddenOf(read(root, file)) === (kind === "hide");
  if (kind === "page-for") return file !== undefined && forLine(read(root, file)) === c.new;
  if (kind === "delete") return file === undefined;
  if (kind === "copy" || kind === "new") return file !== undefined && read(root, file) === c.new;
  const want = c.new as string[];
  const left = [...onDisk.keys()].filter(n => want.includes(n));
  return left.length === want.length && left.every((n, k) => n === want[k]);
}
