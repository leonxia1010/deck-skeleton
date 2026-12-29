import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { copyDemo, type Done, REPO, spawn, tempDir } from "../harness.ts";
import { rewrite } from "./service.ts";

export const CLI = join(REPO, "src", "forge", "cli.ts"),
  TITLE = "开店计划",
  PARCEL = `${TITLE}-给同事.deck`,
  GIVEN = "refs/deck-given/";

export type Env = Record<string, string | undefined>;

export function deckIn(up: string, prepare: (dir: string) => void = () => {}): string {
  const dir = join(up, TITLE);
  mkdirSync(dir);
  copyDemo(dir);
  prepare(dir);
  return dir;
}
export const deck = (prepare?: (dir: string) => void) => deckIn(tempDir("forge-pack-"), prepare);
export const run = (dir: string, args: string[], env: Env = {}): Done =>
  spawn([process.execPath, CLI, ...args], dir, { ...process.env, ...env });

export const cramped = (dir: string, args: string[], blocks: number): Done =>
  spawn(
    ["/bin/sh", "-c", `ulimit -f ${blocks}; exec "$@"`, "sh", process.execPath, CLI, ...args],
    dir,
    process.env,
  );
export const bulky = (dir: string): void => {
  for (let k = 0; k < 12; k++)
    put(dir, `assets/大图-${k}.bin`, crypto.getRandomValues(new Uint8Array(15_000)));
};

export function put(dir: string, file: string, body: string | Uint8Array): void {
  mkdirSync(dirname(join(dir, file)), { recursive: true });
  writeFileSync(join(dir, file), body);
}
export const picture = (dir: string, page: string, path: string) =>
  rewrite(
    dir,
    page,
    raw => void raw.zh.blocks.push({ id: "photo", image: path, bbox: [0, 0, 9, 9] }),
  );

export function files(dir: string, inside = ""): Record<string, string> {
  return Object.fromEntries(
    readdirSync(join(dir, inside))
      .filter(name => name !== ".git")
      .sort()
      .flatMap(name => {
        const file = join(inside, name);
        return statSync(join(dir, file)).isDirectory()
          ? Object.entries(files(dir, file))
          : [[file, readFileSync(join(dir, file), "base64")]];
      }),
  );
}
export const sources = (dir: string): Record<string, string> =>
  Object.fromEntries(
    Object.entries(files(dir)).filter(([path]) => /^(pages\/|assets\/|deck\.)/.test(path)),
  );
export const refs = (dir: string, under = GIVEN): string[] =>
  spawn(["git", "for-each-ref", "--format=%(refname)", under], dir).out.split("\n").filter(Boolean);

export function globally(settings: string): Env {
  const file = join(tempDir("forge-git-"), "gitconfig");
  writeFileSync(file, settings);
  return { GIT_CONFIG_GLOBAL: file };
}
