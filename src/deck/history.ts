import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ArchiveError, gitBytes, whyUnavailable } from "./archive.ts";

export const DECK_IGNORES = ["/*.html", "!/master.html"];
export const FORGE_IGNORES = ["/*.html"];
const PACKING = ["-c", "pack.threads=1", "-c", "pack.windowMemory=160m", "-c", "pack.deltaCacheSize=64m"];
const WORTH_PACKING_KIB = 10 * 1024;

export const newIgnoreFile = (ignores: readonly string[]): string => [".DS_Store", ...ignores, ""].join("\n");

function missingFrom(text: string, ignores: readonly string[]): readonly string[] {
  const lines = text.split(/\r?\n/).map(line => line.trimEnd());
  let at = -1;
  const first = ignores.findIndex(line => (at = lines.indexOf(line, at + 1)) < 0);
  return first < 0 ? [] : ignores.slice(first);
}

function ignorePages(deck: string, ignores: readonly string[]): void {
  const path = join(deck, ".gitignore"), text = existsSync(path) ? readFileSync(path, "utf8") : "", missing = missingFrom(text, ignores);
  if (!missing.length) return;
  writeFileSync(path, [text + (text && !text.endsWith("\n") ? "\n" : ""), ...missing.map(line => `${line}\n`)].join(""));
  console.log(`稿子的 .gitignore 里加了 ${missing.join(" 和 ")}，拼好的网页以后不记进 git`);
}

function untrackPages(deck: string, ignores: readonly string[]): void {
  const spared = ignores.filter(line => line.startsWith("!")).flatMap(line => ["-x", line]);
  const listed = gitBytes(deck, ["ls-files", "-z", "-c", "-i", "--exclude-standard", ...spared, "--", ":(glob)*.html"])!.toString();
  const pages = [...new Set(listed.split("\0").filter(Boolean))];
  if (!pages.length) return;
  gitBytes(deck, ["--literal-pathspecs", "rm", "--cached", "-f", "-q", "--", ...pages]);
  console.log(`不再记进 git 的网页：${pages.join("、")}。文件都还在稿子目录里`);
}

function sizes(deck: string): { loose: number; all: number } {
  const said = gitBytes(deck, ["count-objects", "-v"])!.toString(), kib = (what: string) => Number(new RegExp(`^${what}: (\\d+)$`, "m").exec(said)![1]);
  return { loose: kib("size"), all: kib("size") + kib("size-pack") };
}

function packOnce(deck: string): void {
  const before = sizes(deck), mb = (kib: number) => `${(kib / 1024).toFixed(1)} MB`;
  if (before.loose < WORTH_PACKING_KIB) return;
  console.log("正在压紧这份稿子的 git 历史，稿子大的要一两分钟");
  try {
    gitBytes(deck, [...PACKING, "repack", "-a", "-d", "-k", "-q"]);
  } catch (e) {
    if (!(e instanceof ArchiveError)) throw e;
    return console.log(`没压成，历史和原来一样，不影响这次升级，下次升级会再试。原因：${e.message}`);
  }
  console.log(`压紧了：${mb(before.all)} → ${mb(sizes(deck).all)}，以前的提交和存档都在`);
}

export function leavePagesOut(deck: string, ignores: readonly string[]): void {
  if (whyUnavailable(deck)) return;
  ignorePages(deck, ignores);
  untrackPages(deck, ignores);
  packOnce(deck);
}
