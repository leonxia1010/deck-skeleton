import {
  accessSync,
  chmodSync,
  constants,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname } from "node:path";
import { followed } from "./assets.ts";
import { DeckError } from "./error.ts";

export type Output = { readonly path: string; readonly given: boolean };
type Spot = {
  readonly at: string;
  readonly folder: string;
  readonly missing: readonly string[];
  readonly mode: number | undefined;
};

const DANGLING = "dangling link";
const NO_RIGHT = ["没有写权限", "把这个文件和它所在的文件夹改成可以写"] as const;
const FILE_ABOVE = ["上级路径里有一段是文件", "把那个文件改名或挪走"] as const;
const PROBLEMS: Readonly<Record<string, readonly [why: string, cure: string]>> = {
  EISDIR: ["这是一个文件夹", "把它改名或挪走"],
  EACCES: NO_RIGHT,
  EPERM: NO_RIGHT,
  EROFS: ["那里只能读不能写", "把稿子拷到能写的地方"],
  ENOTDIR: FILE_ABOVE,
  EEXIST: FILE_ABOVE,
  ENOSPC: ["磁盘满了", "腾出一些空间"],
  ENAMETOOLONG: ["名字太长", "把稿子文件夹的名字或 deck.json 里的 output 改短"],
  ELOOP: ["链接绕成了一圈", "把那个链接删掉或改对"],
  [DANGLING]: ["上级路径里有一段是断了的链接", "把那个链接删掉或改对"],
};
const NAME_KEPT = 60;

export const outputOf = (given: string | undefined, own: string): Output => ({
  path: given ?? own,
  given: given !== undefined,
});

function saying<T>({ path, given }: Output, job: () => T): T {
  try {
    return job();
  } catch (e) {
    const { code } = e as NodeJS.ErrnoException;
    if (code === undefined) throw e;
    const [why, cure] = PROBLEMS[code] ?? [`出错了（${code}）`, "看看稿子文件夹还能不能写"];
    throw new DeckError(
      `写不了 ${path}：${why}${given ? "，换一个输出路径" : `。${cure}，再试一次`}`,
    );
  }
}

function quietly(job: () => void): void {
  try {
    job();
  } catch {}
}

export function running(pid: number): boolean {
  try {
    return process.kill(pid, 0);
  } catch (e) {
    return (e as NodeJS.ErrnoException).code !== "ESRCH";
  }
}

function sweep(folder: string, mark: string): void {
  for (const name of readdirSync(folder)) {
    const pid = name.startsWith(mark) && /^(\d+)\.tmp$/.exec(name.slice(mark.length))?.[1];
    if (pid && !running(Number(pid))) rmSync(`${folder}/${name}`, { force: true });
  }
}

function spotFor({ path, given }: Output): Spot | null {
  if (!path) throw new DeckError("-o 后面要写一个文件名");
  const link = lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink(),
    found = link && !given ? undefined : statSync(path, { throwIfNoEntry: false }),
    end = found || !given ? path : followed(path);
  if (end === null) throw Object.assign(new Error(path), { code: "ELOOP" });
  if (found?.isDirectory() || end.endsWith("/"))
    throw Object.assign(new Error(path), { code: "EISDIR" });
  if (found) accessSync(path, constants.W_OK);
  if (found && !found.isFile()) return null;
  const at = found ? realpathSync.native(path) : end,
    folder = dirname(at),
    missing: string[] = [];
  let above = folder;
  while (!existsSync(above)) {
    if (lstatSync(above, { throwIfNoEntry: false }))
      throw Object.assign(new Error(above), { code: DANGLING });
    missing.push(above);
    above = dirname(above);
  }
  accessSync(above, constants.W_OK | constants.X_OK);
  return { at, folder, missing, mode: found && found.mode & 0o777 };
}

export function checkOutput(output: Output): void {
  saying(output, () => spotFor(output));
}

export function writeOutput(output: Output, bytes: string | Uint8Array): void {
  saying(output, () => {
    const spot = spotFor(output);
    if (!spot) return writeFileSync(output.path, bytes);
    const { at, folder, missing, mode } = spot;
    const mark = `.${[...basename(at)].slice(0, NAME_KEPT).join("")}.`,
      temp = `${folder}/${mark}${process.pid}.tmp`;
    try {
      mkdirSync(folder, { recursive: true });
      quietly(() => sweep(folder, mark));
      writeFileSync(temp, bytes);
      if (mode !== undefined) chmodSync(temp, mode);
      renameSync(temp, at);
    } catch (e) {
      quietly(() => rmSync(temp, { force: true }));
      for (const made of missing) quietly(() => rmdirSync(made));
      throw e;
    }
  });
}
