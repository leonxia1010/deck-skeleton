import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { CLI, commandFor, REPO, spawn, upgrade } from "../tests/harness.ts";

const MAIN_CHECKOUT = join(
  spawn(["git", "rev-parse", "--path-format=absolute", "--git-common-dir"], REPO).out.trim(),
  "..",
);
export const SAMPLES =
  [REPO, MAIN_CHECKOUT].map(dir => join(dir, "tests", "samples.local.json")).find(existsSync) ??
  join(REPO, "tests", "samples.local.json");
export const REAL_KEYS = ["sample", "round1"] as const;
export type RealKey = (typeof REAL_KEYS)[number];

export function realDecks(samplesFile: string): Partial<Record<RealKey, string>> {
  if (!existsSync(samplesFile)) return {};
  const samples = JSON.parse(readFileSync(samplesFile, "utf8")) as Record<string, unknown>;
  const out: Partial<Record<RealKey, string>> = {};
  for (const key of REAL_KEYS) {
    const value = samples[key];
    if (typeof value === "string") out[key] = value.replace(/^~(?=\/)/, homedir());
  }
  return out;
}

export function sourceAt(ref: string, under: string): string {
  if (ref === ".") return REPO;
  const commit = sh(["git", "rev-parse", "--verify", `${ref}^{commit}`], REPO).trim();
  const dir = join(under, commit);
  if (!existsSync(dir)) {
    console.error(`取出 ${ref}（${commit.slice(0, 7)}）`);
    mkdirSync(dir, { recursive: true });
    sh(["git", "archive", "-o", join(dir, "src.tar"), commit], REPO);
    sh(["tar", "-xf", "src.tar"], dir);
    sh([process.execPath, "install", "--frozen-lockfile"], dir);
  }
  return dir;
}

export type KeptForge = { key: RealKey; presenter: boolean; name: string; path: string };

export function keptForges(work: string, samples: string): KeptForge[] {
  const decks = realDecks(samples);
  const found: KeptForge[] = [];
  for (const key of REAL_KEYS) {
    const source = decks[key];
    if (!source) continue;
    const deck = join(work, key, basename(source));
    mkdirSync(join(work, key));
    copyDeck(source, deck);
    const upgraded = upgrade(deck);
    if (upgraded.code !== 0) throw new Error(`${key} 升级失败：${upgraded.err || upgraded.out}`);
    for (const presenter of [false, true]) {
      const flags = presenter ? ["--presenter"] : [];
      const done = spawn(commandFor(CLI, "pptx", ["--keep", ...flags]), deck, {
        ...process.env,
        TMPDIR: work,
      });
      const kept = /中间文件在 (.+)$/m.exec(done.out)?.[1];
      if (done.code !== 0 || !kept)
        throw new Error(`${key} 转 PPT${flags.join(" ")} 失败：${done.err || done.out}`);
      for (const name of readdirSync(kept)
        .filter(n => n.endsWith(".forge"))
        .sort()) {
        const path = join(work, `${key}${flags.join("")}-${name}`);
        copyFileSync(join(kept, name), path);
        found.push({ key, presenter, name, path });
      }
    }
  }
  return found;
}

export function sh(cmd: string[], cwd: string, env?: Record<string, string | undefined>): string {
  const done = spawn(cmd, cwd, env);
  if (done.code !== 0)
    throw new Error(`${cmd.join(" ")} 失败，退出码 ${done.code}\n${done.err || done.out}`);
  return done.out;
}

export function copyDeck(from: string, to: string): void {
  sh(["cp", "-Rp", from, to], REPO);
}

function addSkeleton(deck: string): void {
  cpSync(join(REPO, "skill", "skeleton"), join(deck, "skeleton"), {
    recursive: true,
    filter: src => !src.endsWith(".DS_Store"),
  });
  writeFileSync(join(deck, "skeleton", "VERSION"), "dev\n");
}

export function commitAll(deck: string, message: string): void {
  writeFileSync(join(deck, ".gitignore"), ".DS_Store\n");
  sh(["git", "init", "-q"], deck);
  sh(["git", "add", "-A"], deck);
  sh(
    [
      "git",
      "-c",
      "user.name=golden",
      "-c",
      "user.email=golden@localhost",
      "commit",
      "-q",
      "-m",
      message,
    ],
    deck,
  );
}

export function deckFromTemplate(deck: string, settings: Record<string, unknown> = {}): void {
  mkdirSync(deck, { recursive: true });
  cpSync(join(REPO, "skill", "template"), deck, {
    recursive: true,
    filter: src => !src.endsWith(".DS_Store"),
  });
  const cfgPath = join(deck, "deck.json");
  writeFileSync(
    cfgPath,
    JSON.stringify({ ...JSON.parse(readFileSync(cfgPath, "utf8")), ...settings }, null, 2) + "\n",
  );
  addSkeleton(deck);
}

export function stopResidents(under: string): number {
  const lines = sh(["ps", "-axo", "pid=,command="], REPO).split("\n");
  const ours = lines
    .map(l => /^\s*(\d+)\s+\S*officecli __resident-serve__ (.*)$/.exec(l))
    .filter(m => m && m[2]!.startsWith(under));
  ours.forEach(m => process.kill(Number(m![1]), "SIGTERM"));
  return ours.length;
}

export function median(xs: number[]): number {
  return [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
}
