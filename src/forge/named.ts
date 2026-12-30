import {
  ArchiveError,
  gitBytes,
  idLength,
  isWholeId,
  onTheLine,
  whyUnavailable,
} from "../deck/archive.ts";
import {
  type Kept,
  keptOn,
  keptTimes,
  LINE,
  newest,
  timeline,
  treeNow,
  treeOf,
} from "./archive.ts";
import { REFS } from "./held.ts";
import type { Snapshot } from "./order.ts";

const NAMES = "refs/deck-named/",
  LONGEST = 30,
  TRIES = 8,
  NOT_DONE = "名字没记上，再试一次";
const PICTURE = String.raw`\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?`,
  JOINED = String.raw`${PICTURE}(?:[\u{E0020}-\u{E007E}]+\u{E007F}|(?:\u200D${PICTURE})*)`,
  UNSEEN = new RegExp(
    String.raw`(${JOINED})|(?![\p{White_Space}\p{Variation_Selector}])[\p{Cc}\p{Default_Ignorable_Code_Point}\uFFF9-\uFFFB]`,
    "gu",
  );

type Ref = { ref: string; id: string; name: string };
export type Given = { id: string; name: string; replaced?: string };
type Believed = { was: string; refusal: (called: string) => string };
export type Listed = Kept & { name?: string };

function regular(said: string): string {
  const name = said
    .toWellFormed()
    .replace(UNSEEN, "$1")
    .replace(/\p{White_Space}+/gu, " ")
    .trim()
    .normalize("NFC");
  return /[\p{L}\p{N}\p{P}\p{S}]/u.test(name) ? name : "";
}

function fitting(said: string): string {
  const name = regular(said);
  if ([...name].length > LONGEST) throw new ArchiveError(`名字太长了，${LONGEST} 个字以内`);
  return name;
}

const refOf = (name: string) => NAMES + Buffer.from(name).toString("hex");

function refsNow(root: string): Ref[] {
  const lines = gitBytes(root, ["for-each-ref", "--format=%(refname) %(objectname)", NAMES])!
    .toString()
    .split("\n")
    .filter(Boolean);
  return lines.flatMap(line => {
    const [ref, id] = line.split(" ") as [string, string],
      name = Buffer.from(ref.slice(NAMES.length), "hex").toString();
    return refOf(regular(name)) === ref ? [{ ref, id, name }] : [];
  });
}

export function refsListed(root: string): string {
  const under = [LINE, NAMES, ...Object.values(REFS)];
  try {
    return gitBytes(root, [
      "for-each-ref",
      "--format=%(refname) %(objectname)",
      ...under,
    ])!.toString();
  } catch {
    return "";
  }
}

function onLine(root: string, id: string): boolean {
  try {
    return onTheLine(root, id) === id;
  } catch (e) {
    if (!(e instanceof ArchiveError)) throw e;
    return false;
  }
}

export function wholeMinute(ts: string): string {
  const d = new Date(ts),
    two = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
}
export function minute(ts: string): string {
  const whole = wholeMinute(ts),
    year = `${new Date().getFullYear()}-`;
  return whole.startsWith(year) ? whole.slice(year.length) : whole;
}
export const keptMinute = (root: string, id: string): string => minute(keptOn(root, id));

const taken = (root: string, { id, name }: Ref) =>
  new ArchiveError(
    `已经有一份叫「${name}」的存档了，是 ${keptMinute(root, id)} 那份。换个名字，或者先把那份的名字拿掉`,
  );

const moved = (root: string, commands: string[]): boolean =>
  Bun.spawnSync(["git", "-C", root, "update-ref", "--stdin"], {
    env: process.env,
    stdin: Buffer.from(commands.join("\n") + "\n"),
    stdout: "ignore",
    stderr: "ignore",
  }).exitCode === 0;
const drop = ({ ref, id }: Ref) => `delete ${ref} ${id}`;

function settle(root: string, id: string, name: string, believed?: Believed): string {
  let wrote = false;
  for (let tries = 0; tries < TRIES; tries++) {
    Bun.sleepSync(Math.random() * 20 * tries);
    const all = refsNow(root),
      here = all.filter(r => r.id === id),
      mine = here.find(r => r.name === name),
      others = here.filter(r => r !== mine),
      held = all.find(r => r.name === name && r !== mine),
      called = here[0]?.name ?? "";
    if ((mine || !name) && !others.length) return "";
    if (wrote && !mine && !(believed && called)) return "";
    if (believed && wrote && mine) {
      wrote = !moved(root, [drop(mine)]);
      continue;
    }
    if (believed && called !== believed.was && called !== name)
      throw new ArchiveError(believed.refusal(called));
    if (held && onLine(root, held.id)) throw taken(root, held);
    const ref = refOf(name),
      put = mine
        ? `verify ${ref} ${id}`
        : held
          ? `update ${ref} ${id} ${held.id}`
          : `create ${ref} ${id}`;
    const done = moved(root, [...(name ? [put] : []), ...others.map(drop)]);
    if (done && others.length) return others.map(r => r.name).join("、");
    wrote = done;
  }
  throw new ArchiveError(NOT_DONE);
}

function plainly<T>(job: () => T): T {
  try {
    return job();
  } catch (e) {
    throw e instanceof ArchiveError && e.message.startsWith("git ")
      ? new ArchiveError(NOT_DONE)
      : e;
  }
}

function available(root: string): void {
  const why = whyUnavailable(root);
  if (why) throw new ArchiveError(why);
}

const changed = (called: string) =>
  called
    ? `这份存档刚被叫成「${called}」了，名字没换。要换就再改一次`
    : "这份存档的名字刚被拿掉了，名字没动。要起名就再点一次";

export function nameKept(root: string, id: string, said: string, was?: string): Given {
  available(root);
  const name = fitting(said),
    believed = was === undefined ? undefined : { was, refusal: changed },
    replaced = plainly(() => settle(root, onTheLine(root, id), name, believed));
  return { id, name, ...(replaced && { replaced }) };
}

function present(root: string): string | null {
  try {
    const id = newest(root);
    return id !== null && treeOf(root, id) === treeNow(root) ? id : null;
  } catch (e) {
    if (!(e instanceof ArchiveError)) throw e;
    return null;
  }
}

export async function nameNow(
  root: string,
  said: string,
  build: () => Promise<string | null>,
  rename: string,
): Promise<Given> {
  available(root);
  const name = fitting(said);
  if (!name) throw new ArchiveError("名字是空的，写几个字");
  plainly(() => {
    const held = refsNow(root).find(r => r.name === name);
    if (held && held.id !== newest(root) && onLine(root, held.id)) throw taken(root, held);
  });
  const broken = await build();
  if (broken !== null) throw new ArchiveError(`没记下：稿子现在拼不出来，先改好再起名。${broken}`);
  const id = present(root);
  if (id === null) throw new ArchiveError("没记下：这一份存档没留上，再试一次");
  plainly(() =>
    settle(root, id, name, {
      was: "",
      refusal: called => `现在的样子已经叫「${called}」了，稿子没再改过。要换名字，${rename}`,
    }),
  );
  return { id, name };
}

const namesNow = (root: string): Map<string, string> =>
  new Map(
    refsNow(root)
      .reverse()
      .map(({ id, name }) => [id, name]),
  );

export function snapshotsOf(root: string): Snapshot[] {
  const names = namesNow(root);
  return keptTimes(root).map(([id, ts]) => {
    const name = names.get(id);
    return { id, ...(name !== undefined && { name }), ts, when: minute(ts) };
  });
}

export function listed(root: string): Listed[] {
  const names = namesNow(root);
  return timeline(root).map(kept => {
    const name = names.get(kept.id);
    return name === undefined ? kept : { ...kept, name };
  });
}

export function listedNames(root: string): string[] {
  available(root);
  return listed(root).flatMap(({ id, ts, name }) =>
    name === undefined ? [] : [`${minute(ts)} 「${name}」 ${id}`],
  );
}

export function snapshotOf(root: string, said: string): Snapshot {
  available(root);
  const name = regular(said),
    all = refsNow(root),
    held = all.find(r => r.name === name && onLine(root, r.id));
  if (!held && !isWholeId(root, said)) {
    const names = listedNames(root);
    throw new ArchiveError(
      names.length
        ? `没有叫「${name}」的存档。起了名的有：\n${names.join("\n")}`
        : `没有叫「${name}」的存档，这份稿子的存档都还没起名。也可以写存档的 id，要写全 ${idLength(root)} 位`,
    );
  }
  const id = held?.id ?? onTheLine(root, said),
    own = all.find(r => r.id === id)?.name,
    ts = keptOn(root, id);
  return { id, ...(own !== undefined && { name: own }), ts, when: minute(ts) };
}
