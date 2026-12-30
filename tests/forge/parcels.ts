import { unzipSync, zipSync } from "fflate";
import { createHash } from "node:crypto";
import {
  chmodSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { type Manifest, type Parcel, readParcel } from "../../src/forge/parcel.ts";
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

type Add = (path: string, text: string) => void;
export function altered(
  parcel: Uint8Array,
  change: (manifest: Manifest, add: Add) => void,
): Uint8Array {
  const { manifest, bytes } = readParcel(parcel),
    all = new Map(bytes);
  change(manifest, (path, text) => {
    const body = new Uint8Array(Buffer.from(text)),
      id = createHash("sha1").update(`blob ${body.length}\0`).update(body).digest("hex");
    manifest.tree[path] = id;
    all.set(id, body);
  });
  const used = new Set(Object.values(manifest.tree));
  return zipSync({
    "parcel.json": new Uint8Array(Buffer.from(JSON.stringify(manifest))),
    ...Object.fromEntries(
      [...all].flatMap(([id, body]) => (used.has(id) ? [[`files/${id}`, body]] : [])),
    ),
  });
}

export function unchecked(file: Uint8Array): Parcel {
  const { "parcel.json": listing, ...contents } = unzipSync(file);
  return {
    id: createHash("sha1").update(listing!).digest("hex"),
    manifest: JSON.parse(Buffer.from(listing!).toString()),
    bytes: new Map(
      Object.entries(contents).map(([name, body]) => [name.slice("files/".length), body]),
    ),
  };
}

export function damage(dir: string, object: string, garbage: string | null): void {
  const id = spawn(["git", "rev-parse", object], dir).out.trim(),
    at = join(dir, ".git", "objects", id.slice(0, 2), id.slice(2));
  chmodSync(at, 0o644);
  if (garbage === null) rmSync(at);
  else writeFileSync(at, garbage);
}

function gitIn(dir: string): (args: string[], input?: string) => string {
  return (args, input = "") => {
    const done = Bun.spawnSync(
      [
        "git",
        "-c",
        "user.name=t",
        "-c",
        "user.email=t@localhost",
        "-c",
        "core.quotePath=false",
        "-C",
        dir,
        ...args,
      ],
      { stdin: Buffer.from(input), stdout: "pipe", stderr: "pipe" },
    );
    if (done.exitCode !== 0) throw new Error(`git ${args.join(" ")}：${done.stderr.toString()}`);
    return done.stdout.toString().trimEnd();
  };
}

export function repoint(dir: string, ref: string, path: string, blob: string): void {
  const git = gitIn(dir);
  const swapped = (tree: string, [name, ...rest]: string[]): string => {
    const rows = git(["ls-tree", tree])
      .split("\n")
      .map(row => {
        if (!row.endsWith(`\t${name}`)) return row;
        return rest.length
          ? `040000 tree ${swapped(row.split(/[ \t]/)[2]!, rest)}\t${name}`
          : `100644 blob ${blob}\t${name}`;
      });
    return git(["mktree", "--missing"], `${rows.join("\n")}\n`);
  };
  const tree = swapped(`${ref}^{tree}`, path.split("/"));
  git(["update-ref", ref, git(["commit-tree", tree, "-m", "x"])]);
}

export const relist = (dir: string, ref: string, listing: string): void =>
  repoint(dir, ref, "parcel.json", gitIn(dir)(["hash-object", "-w", "--stdin"], listing));
