import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { builtConfig, cleanUp, type Done, REPO, spawn, tempDir } from "../harness.ts";
import { Desk } from "./desks.ts";
import { CLI, PARCEL, put, TITLE } from "./parcels.ts";
import { type Block, rewrite } from "./service.ts";

afterAll(cleanUp);

const SKILL = join(REPO, "skill-forge"),
  OTHER = "华东方案",
  BACK = `${TITLE}-小王改的.deck`,
  NOTED = `${TITLE}-王总的批注.deck`,
  NOW = { ...process.env, CLAUDE_SKILL_DIR: SKILL, CHROME: "/usr/bin/false" };

const read = (file: string) => readFileSync(join(SKILL, file), "utf8");
const guide = () => read("references/forge-handoff.md");
const chapter = () =>
  read("SKILL.md")
    .split(/^## /m)
    .find(part => part.startsWith("几个人一起做")) ?? "";
const anywhere = (line: string) =>
  line.trim().replace("${CLAUDE_SKILL_DIR}", SKILL).replace("<技能目录>", SKILL);
const fenced = (text: string) => [...text.matchAll(/^( *)```(sh|text)\n([\s\S]*?)^\1```$/gm)];
const commandsIn = (text: string) =>
  fenced(text)
    .filter(([, , kind]) => kind === "sh")
    .flatMap(([, , , body]) => body!.trim().split("\n").map(anywhere));

type Shown = { at: string; command: string; output: string };
function shownIn(text: string): Shown[] {
  return text
    .split(/^## /m)
    .slice(1)
    .flatMap(part => {
      const at = part.slice(0, part.indexOf("\n")),
        blocks = fenced(part).map(([, , kind, body]) => ({ kind, body: body! }));
      return blocks.flatMap(({ kind, body }, k) =>
        kind === "sh"
          ? [{ at, command: anywhere(body), output: blocks[k + 1]?.body.trimEnd() ?? "" }]
          : [],
      );
    });
}

const steady = (text: string, up: string) =>
  text
    .trimEnd()
    .replaceAll(up, "<目录>")
    .replace(/\d\d-\d\d \d\d:\d\d/g, "<时间>")
    .replace(/\d+ KB/g, "<大小>")
    .replace(/骨架 (dev|v[\d.]+)/g, "骨架 <版本>");

const thread = (id: string, by: string, text: string): Block => ({
  id,
  kind: "page",
  lang: "zh",
  quote: "",
  to: "people",
  msgs: [{ by, ts: "2026-12-29T02:00:00.000Z", text }],
});
const talk = (pages: Record<string, Block[]>): Block => ({
  v: 2,
  deck: "",
  all: [],
  choices: {},
  pages: Object.fromEntries(Object.entries(pages).map(([page, marks]) => [page, { marks }])),
});
const SALES = "pages/04-sales.forge";

function stage() {
  const up = tempDir("forge-handoff-text-"),
    [lis, wangs] = ["小李", "小王"].map(name => join(up, name)) as [string, string];
  for (const dir of [lis, wangs]) mkdirSync(dir);
  const made = (name: string, ...more: string[]) => {
    const args = [process.execPath, join(SKILL, "skeleton", "cli.js"), "new", name, ...more];
    const done = spawn(args, lis, NOW);
    expect({ code: done.code, err: done.err }).toEqual({ code: 0, err: "" });
    return new Desk(join(lis, name), "小李");
  };
  const li = made(TITLE),
    other = made(OTHER, "--langs", "zh"),
    wang = new Desk(join(wangs, TITLE), "小王"),
    places: Record<string, string> = {
      打包给同事: li.dir,
      打开同事打包的稿子: wangs,
      只发回改动: wang.dir,
      收同事发回的: li.dir,
      让只有浏览器的人写批注: li.dir,
      从别的稿子拿几页: li.dir,
    };
  other.drops(
    ...["02-summary", "04-sales", "05-next", "06-decide", "08-targets"].map(
      name => `pages/${name}.forge`,
    ),
  );
  rewrite(other.dir, "pages/07-payback.forge", raw => void (raw.zh.title = "华东回本测算"));
  const meanwhile: Record<string, () => void> = {
    打开同事打包的稿子: () => copyFileSync(join(li.dir, PARCEL), join(wangs, PARCEL)),
    只发回改动: () => {
      wang.writes("pages/02-summary.forge", "2027 年开 10 家店");
      wang.writes(SALES, "小王写的销售额");
      li.writes(SALES, "小李写的销售额");
      wang.adds("pages/09-appendix.forge", "附录");
      wang.drops("pages/05-next.forge");
      wang.deck(raw => void (raw.theme.colors.accent1 = "#1F4E79"));
      put(wang.dir, "assets/web/targets.js", `${wang.text("assets/web/targets.js")}\n;\n`);
      put(
        wang.dir,
        "review/comments.json",
        JSON.stringify(
          talk({
            summary: [thread("a1", "小王", "这个数对吗")],
            stores: [thread("a2", "小王", "少一家店")],
          }),
        ),
      );
    },
    收同事发回的: () => copyFileSync(join(wang.dir, BACK), join(li.dir, BACK)),
    [`take ${NOTED}`]: () => {
      const { base, by, title, skeleton } = builtConfig(li.text(`${TITLE}-写批注.html`))
        .review as Record<string, string>;
      writeFileSync(
        join(li.dir, NOTED),
        JSON.stringify({
          header: {
            v: 1,
            kind: "comments",
            ts: "2026-12-29T03:00:00.000Z",
            by: "王总",
            title,
            skeleton,
            base,
            baseBy: by,
            after: [],
          },
          tree: {},
          comments: talk({ summary: [thread("b1", "王总", "数字再核一遍")] }),
        }),
      );
    },
    从别的稿子拿几页: () => {
      const packed = `${OTHER}-给同事.deck`;
      new Desk(other.dir, "小陈").does("pack", "--by", "小陈");
      copyFileSync(join(other.dir, packed), join(li.dir, packed));
    },
  };
  return { up, li, places, meanwhile };
}

describe("「几个人一起做」里写的命令照着跑，打印的和写的一样", () => {
  type Ran = Shown & { done: Done; moved: boolean };
  let ran: Ran[] = [],
    up = "",
    home = "";
  beforeAll(() => {
    const { up: at, li, places, meanwhile } = stage();
    up = at;
    home = li.dir;
    const happened = new Set<string>(),
      happen = (what: string) => {
        if (!happened.has(what)) meanwhile[what]?.();
        happened.add(what);
      };
    ran = shownIn(guide()).map(shown => {
      happen(shown.at);
      happen(shown.command.replace(/^.*cli\.js /, ""));
      const before = JSON.stringify(li.kept()),
        done = spawn(["/bin/sh", "-c", shown.command], places[shown.at]!, NOW);
      return { ...shown, done, moved: JSON.stringify(li.kept()) !== before };
    });
  });

  test("参考文字里的每条命令，按顺序在 new 出来的稿子上跑", () => {
    expect(ran.length).toBeGreaterThan(0);
    expect(
      ran.map(({ command, done }) => ({ command, output: steady(done.out + done.err, up) })),
    ).toEqual(ran.map(({ command, output }) => ({ command, output: steady(output, up) })));
  });

  test("没收的那几条，稿子、改动历史和 git 里的记录都没动", () => {
    const refused = ran.filter(({ done }) => done.code !== 0);
    expect(refused.map(({ command, moved }) => ({ command, moved }))).toEqual(
      refused.map(({ command }) => ({ command, moved: false })),
    );
    expect(refused.map(({ done }) => [done.code, done.out])).toEqual(refused.map(() => [1, ""]));
    expect(refused.length).toBe(2);
  });

  test("打包出来的、收到的 .deck 文件都在稿子目录里，不出现在它的 git status 里", () => {
    expect(readdirSync(home).filter(name => name.endsWith(".deck")).length).toBeGreaterThan(2);
    expect(spawn(["git", "status", "--porcelain", "--", "*.deck"], home).out).toBe("");
  });

  test("技能正文里的命令都在这一串里，先后也一样", () => {
    const said = commandsIn(chapter()),
      all = ran.map(({ command }) => command);
    expect(said.length).toBeGreaterThan(0);
    expect(said).toEqual(all.filter(command => said.includes(command)));
  });
});

test("用法说明和技能里写的，命令和参数一样多", () => {
  const usage = spawn([process.execPath, CLI], REPO).err.split("\n"),
    told = `${chapter()}\n${guide()}`,
    options = (lines: string[]) =>
      [...new Set(lines.flatMap(line => line.match(/(?<=[\s[（])--?[a-z][a-z-]*/g) ?? []))].sort();
  const calls = [...told.matchAll(/`([^`\n]+)`|^ *(bun .+)$/gm)].map(([, code, line]) =>
    (code ?? line!).replace(/^bun \S*cli\.js /, ""),
  );
  expect(usage.find(line => line.includes("本机另一份稿子的目录"))).toContain(
    "[<页…> [--after 页]]",
  );
  for (const kind of [/^pack\b/, /^take\b/, /^build --review\b/, /^new .*\.deck/]) {
    const listed = usage.map(line => line.trim()).filter(line => kind.test(line));
    expect(listed.length, String(kind)).toBeGreaterThan(0);
    expect({ kind, options: options(calls.filter(call => kind.test(call))) }).toEqual({
      kind,
      options: options(listed.map(line => line.split(/\s{2,}/)[0]!)),
    });
  }
});
