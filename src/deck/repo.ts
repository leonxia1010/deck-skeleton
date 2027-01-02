import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DeckError } from "./error.ts";

export function run(args: string[], cwd: string, env = process.env): void {
  const done = Bun.spawnSync(args, { cwd, env, stdout: "inherit", stderr: "inherit" });
  if (done.exitCode !== 0) throw new DeckError(`${args.join(" ")} 失败，退出码 ${done.exitCode}`);
}

export const knowsWhoCommits = (deck: string): boolean =>
  ["GIT_AUTHOR_IDENT", "GIT_COMMITTER_IDENT"].every(
    who => Bun.spawnSync(["git", "var", who], { cwd: deck, stderr: "ignore" }).exitCode === 0,
  );

export const makeRepo = (deck: string): void =>
  run(["git", "init", "-q"], deck, { ...process.env, GIT_DEFAULT_HASH: "sha1" });

export function askWhoCommits(deck: string): void {
  const made = mkdirSync(deck, { recursive: true }) ?? join(deck, ".git");
  try {
    makeRepo(deck);
    if (!knowsWhoCommits(deck))
      throw new DeckError(
        'git 还不知道你的名字和邮箱，新稿子的第一次提交做不成，所以没有建。先跑下面两条，把引号里的换成你自己的，再新建一次：\n  git config --global user.name "名字"\n  git config --global user.email "邮箱"',
      );
  } finally {
    rmSync(made, { recursive: true, force: true });
  }
}
