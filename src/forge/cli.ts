import { existsSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { parseArgs, type ParseArgsConfig } from "node:util";
import { isMainThread, workerData } from "node:worker_threads";
import { oneShot } from "../deck/archive.ts";
import { DeckError, UsageError } from "../deck/error.ts";
import { answerSubsets, subsetInHelper } from "../deck/fonts.ts";
import { textAt } from "../deck/read.ts";
import { build, stampIds, web } from "./build.ts";
import { check } from "./check.ts";
import { type Deck, DECK_FILE, deckFiles, loadDeck, save } from "./deck.ts";
import { answerExport, failure } from "./export.ts";
import { cutOf } from "./flatten.ts";
import { formatForge } from "./format.ts";
import { importTemplate, requireImported, slimDeck } from "./import.ts";
import { COMPONENTS, LOOKS, SAMPLES } from "./kit.ts";
import { dressedIn, piecesFrom } from "./kitfit.ts";
import { keptMinute, listedNames, nameNow } from "./named.ts";
import { KEPT_AT_NAMING } from "./naming.ts";
import { create, upgrade } from "./newdeck.ts";
import { notNow } from "./order.ts";
import { pack } from "./pack.ts";
import { newPage, photoFor } from "./pages.ts";
import { Past } from "./past.ts";
import { pdf } from "./pdf.ts";
import { Pictures } from "./pictures.ts";
import { pptx } from "./pptx.ts";
import { reviewPage } from "./reviewpage.ts";
import { requireCut, sentFrom } from "./sent.ts";
import { serve } from "./serve.ts";
import { taking } from "./taking.ts";
import { variant } from "./variant.ts";
import { variantFiles } from "./variants.ts";
import { reply, selfIn, wait } from "./wait.ts";

const MIN_BUN = "1.4.5";
const USAGE = `用法：bun skeleton/cli.js <命令>
  --version                         骨架版本
  new <稿子目录> [--title 标题] [--langs zh,en] [--from 原稿.pptx]
  new <稿子目录> --from 同事给的.deck  打开同事打包的稿子，得到一份能接着改的拷贝
  new <稿子目录> --from HTML版稿子的文件夹 [--json]
                                    把 HTML 版骨架做的稿子转过来：长得一样、动得一样，能改的都变成块；老稿子不动
  upgrade <稿子目录>
  build [--final | --version 版本] [--with-notes]
  build --at 存档 (--final | --version 版本) [--with-notes]
  build --review [--version 版本] [--with-notes] [--by 名字]
                                    导出能写批注的网页：发给只有浏览器的人，他写好发回一个文件，用 take 收
  serve [--port 端口] [--lan]
  pptx [--at 存档] [--lang 语言] [--version 版本] [--with-notes] [-o 输出.pptx] [--asset-dir 目录]...
  pdf [--at 存档] [--lang 语言] [--version 版本] [-o 输出.pdf] [--keep]
  check [--lang 语言]
  pack [--by 名字] [-o 文件.deck]     把整份稿子打包给同事：讲稿、对内的页和批注都在里面，只给自己人
  pack --back [--by 名字] [-o 文件.deck]
                                    这份稿子是同事打包过来的：只把改了的和新写的批注打包，发回给他
  take <文件.deck>                  看同事发回了什么：哪几样改了、哪几样两边都改了；只看不收
  take <文件.deck> <哪几样…> [--theirs | --mine] [--with-scripts] [--by 名字]
                                    收下写明的几样：照清单每行开头那个词写，页是页名，还有 主题、版式/标题页、顺序 这些；all 是对方一个人改的和加的页；--theirs 用对方的，--mine 留我的
  take <文件.deck，或本机另一份稿子的目录> [<页…> [--after 页]] [--with-scripts] [--by 名字]
                                    别的稿子的页：不写页就列出有哪几页，写明了就拿过来，放在 --after 那一页后面，不写放在最后；那个目录里什么都不动
  take <批注文件.deck>              收只有浏览器的人发回的批注，都放在留言里
  take                              列出收到过、还有没定的那几份
  import-template <模板.pptx> [--replace]
  slim-template [--replace]         去掉稿子里那份模板文件中转 PPTX 用不到的东西：先说能省多少，加 --replace 才去掉
  kit [名字]                        现成的样页、组件、风格：不写名字列出全部，写名字打印那一个怎么写
  variant <页>                      看这一页有几个方案，正在用哪个；页写页名或第几页
  variant add <页> [--from 方案几] [--note 一句话]   照正在用的（或写明的那一个）加一个方案，打印新文件的路径；--note 写它和原来的差在哪，网页上显示在这个方案下面
  variant use <页> <方案几>          换成用这个方案
  variant delete <页> <方案几>       删掉一个没在用的方案
  variant note <页> <方案几> <一句话>  改这个方案的说明；去掉说明写 ""
  variant move <页> <方案几> <第几个>  把这个方案挪到第几个，只改网页上排的顺序，方案的号不变
  name <名字>                       给现在的样子起个名字，在网页的改动历史里找得到
  name -- <名字>                    名字以 - 开头时这样写
  name --list                       列出起了名的存档：时间、名字、id
  fmt
  wait --by 名字                    等网页上交给 AI 的下一句话，来了就打印出来
  reply <编号> '怎么改的' [--by 名字] [--failed]
--at 导出以前的一份存档，现在的稿子不动。写它的名字或完整的 id；名字里有空格用引号括起来，以 - 开头写成 --at=-名字
--with-notes 给不带讲稿的版本加上讲稿，不写 --version 就是对外版。文件名加 -with-notes，只给自己人；和 --review 一起写，对方就看得到讲稿
take 在稿子目录里跑，后面不能写稿子目录
build、serve、pptx、pdf、check、pack、import-template、slim-template、kit、variant、name、fmt、wait、reply 在稿子目录里跑；也可以在命令后面写稿子目录`;

const print = (line: string) => console.log(line);
type Options = NonNullable<ParseArgsConfig["options"]>;
const NOTES_OPTION = { "with-notes": { type: "boolean", default: false } } as const;
const AT_OPTION = { at: { type: "string" } } as const;
const NO_PRESENTER: Record<string, string> = {
  build: "没有 --presenter 了，要页面和对外版一样、带讲稿的网页，用 build --with-notes",
  pptx: "没有 --presenter 了，要页面和对外版一样、讲稿放在备注里的 PPT，用 pptx --with-notes",
  pdf: "没有 --presenter 了，PDF 里不带讲稿，要对外版的 PDF 直接用 pdf",
};

function args<O extends Options>(argv: string[], options: O) {
  return parseArgs({ args: argv, allowPositionals: true, options });
}

function skillRoot(): string {
  const skill =
    basename(import.meta.dir) === "skeleton"
      ? dirname(import.meta.dir)
      : join(import.meta.dir, "..", "..", "skill-forge");
  if (!existsSync(join(skill, "template")))
    throw new DeckError(
      `新建、升级要用技能目录里的 cli.js。${skill} 不是技能目录（没有 template/）`,
    );
  return skill;
}

function deckRoot(positionals: string[]): string {
  if (positionals.length > 1) throw new UsageError(`${USAGE}\n只能给一个稿子目录`);
  if (positionals.length) return realpathSync(positionals[0]!);
  if (basename(import.meta.dir) !== "skeleton") return realpathSync(process.cwd());
  const deck = dirname(import.meta.dir);
  if (existsSync(join(deck, "template")))
    throw new DeckError(
      "技能目录里的 cli.js 只管新建和升级。别的命令用稿子里的：bun <稿子目录>/skeleton/cli.js",
    );
  return realpathSync(deck);
}

function version(): string {
  for (const dir of [import.meta.dir, dirname(import.meta.dir)]) {
    const file = join(dir, "VERSION");
    if (existsSync(file)) return textAt(file).trim();
  }
  return "dev";
}

function opened(positionals: string[]): Deck {
  const deck = loadDeck(deckRoot(positionals));
  requireImported(deck);
  stampIds(deck, print);
  return deck;
}

type State = { at?: string | undefined; version: string; lang?: string | undefined };

async function exporting(
  positionals: string[],
  { at, version, lang }: State,
  make: (deck: Deck) => Promise<unknown>,
): Promise<void> {
  if (at === undefined) return void (await make(opened(positionals)));
  if (positionals.length && !isFolder(positionals.at(-1)!))
    throw new UsageError(`${USAGE}\n存档的名字里有空格就用引号括起来`);
  const root = deckRoot(positionals),
    past = new Past(root);
  try {
    const sent = await sentFrom(past, root, at);
    requireCut(sent, version, lang);
    print(notNow(sent.at));
    for (const note of sent.notes) print(`注意，${note}`);
    await make(sent.deck);
  } finally {
    past.close();
  }
}

function langsOf(deck: Deck, lang: string | undefined, output: string | undefined): string[] {
  const langs = lang ? [lang] : deck.langs;
  if (output !== undefined && langs.length > 1)
    throw new DeckError("-o 只能和 --lang 一起用：一种语言一个文件");
  return langs;
}

function fmt(argv: string[]): void {
  const deck = loadDeck(deckRoot(args(argv, {}).positionals));
  const changed = [
    ...save(deck, deckFiles(deck)),
    ...variantFiles(deck.root).flatMap(file =>
      save(loadDeck(deck.root, true, new Map(), [basename(file)]), [file]),
    ),
  ];
  for (const file of changed) console.log(`整理好了：${file}`);
  if (!changed.length) console.log("都是整理好的，没有改文件");
}

function kit(argv: string[]): void {
  const [wanted, ...rest] = args(argv, {}).positionals;
  if (wanted === undefined) {
    for (const [what, all] of [
      ["样页：一整页，存成 pages/ 里的一个新文件", SAMPLES],
      ["组件：一组东西，把它的块抄进页面的 blocks", COMPONENTS],
      ["风格：一套颜色，抄进 deck.forge 的 theme.colors 和 styles", LOOKS],
    ] as const) {
      console.log(what);
      for (const { name, title } of all) console.log(`  ${name.padEnd(14)}${title.zh}`);
    }
    console.log("看某一个怎么写：kit 名字，如 kit columns 或 kit 三栏");
    return;
  }
  const called = <T extends { name: string; title: { zh: string } }>(all: readonly T[]) =>
    all.find(x => x.name === wanted || x.title.zh === wanted);
  const sample = called(SAMPLES),
    component = called(COMPONENTS),
    look = called(LOOKS);
  if (!sample && !component && !look)
    throw new DeckError(`没有叫「${wanted}」的样页、组件或风格。跑 kit 不写名字，看有哪些`);
  const root = deckRoot(rest),
    deck = loadDeck(root, true, new Map(), []).raw;
  const photo = photoFor(root, sample?.name)?.src;
  const pieces =
    component &&
    Object.fromEntries(
      Object.entries(piecesFrom(deck, component)).map(([lang, blocks]) => [lang, { blocks }]),
    );
  process.stdout.write(
    formatForge(
      sample ? newPage(deck, null, sample.name, photo) : (pieces ?? dressedIn(deck, look!)),
    ),
  );
  if (photo) console.error(`占位的图存成了 ${photo}，等着换成自己的图`);
}

const isFolder = (path: string) => existsSync(path) && statSync(path).isDirectory();

const parserSaid = (e: unknown): e is TypeError =>
  e instanceof TypeError && "code" in e && String(e.code).startsWith("ERR_PARSE_ARGS");

function nameArgs(argv: string[]) {
  try {
    return args(argv, { list: { type: "boolean", default: false } });
  } catch (e) {
    if (!parserSaid(e)) throw e;
    throw new UsageError(`${USAGE}\n名字以 - 开头时，在前面加上 --：name -- -final`);
  }
}

async function name(argv: string[]): Promise<void> {
  const { values, positionals } = nameArgs(argv);
  if (values.list) {
    const lines = listedNames(deckRoot(positionals));
    return print(lines.length ? lines.join("\n") : "还没有起过名字的存档");
  }
  const [said, folder, ...more] = positionals;
  if (said === undefined || (folder === undefined && existsSync(join(said, DECK_FILE))))
    throw new UsageError(USAGE);
  if (more.length || (folder !== undefined && !isFolder(folder)))
    throw new UsageError(`${USAGE}\n名字里有空格就用引号括起来`);
  const root = deckRoot(folder === undefined ? [] : [folder]);
  const quietly = async () => {
    try {
      await build(root, () => {}, KEPT_AT_NAMING);
      return null;
    } catch (e) {
      const said = failure(e);
      if (said === null) throw e;
      return said;
    }
  };
  const done = await nameNow(root, said, quietly, "在网页的改动历史里点「改名」");
  print(`记下了：「${done.name}」，是 ${keptMinute(root, done.id)} 的存档，id 是 ${done.id}`);
}

async function run(command: string | undefined, rest: string[]): Promise<number> {
  if (command !== undefined && Object.hasOwn(NO_PRESENTER, command) && rest.includes("--presenter"))
    throw new UsageError(NO_PRESENTER[command]!);
  if (command === "--version") console.log(version());
  else if (command === "new") await create(skillRoot(), rest);
  else if (command === "upgrade") await upgrade(skillRoot(), rest);
  else if (command === "build") {
    const { values, positionals } = args(rest, {
      version: { type: "string" },
      ...AT_OPTION,
      ...NOTES_OPTION,
      final: { type: "boolean", default: false },
      review: { type: "boolean", default: false },
      by: { type: "string" },
    });
    if (values.review && values.at !== undefined)
      throw new UsageError(`${USAGE}\n--review 导出的是现在的样子，不和 --at 一起写`);
    if (values.by !== undefined && !values.review)
      throw new UsageError(`${USAGE}\n--by 和 --review 一起写`);
    if (values.at !== undefined && !values.final && !values.version)
      throw new UsageError(
        `${USAGE}\n拼存档要写明拼哪一种：--final 是对外版，--version 版本 是别的版本`,
      );
    const withNotes = values["with-notes"]!,
      vid = values.version || (values.final || values.review || withNotes ? "external" : null);
    if (vid === null) await build(deckRoot(positionals));
    else if (values.review) {
      const deck = loadDeck(deckRoot(positionals));
      requireImported(deck);
      const { told } = await reviewPage(deck, cutOf(deck, { vid, withNotes }), values.by, print);
      print(told!);
    } else
      await exporting(positionals, { at: values.at, version: vid }, deck =>
        web(deck, cutOf(deck, { vid, withNotes }), print),
      );
  } else if (command === "serve") {
    const { values, positionals } = args(rest, {
      port: { type: "string" },
      lan: { type: "boolean", default: false },
    });
    const port = Number(values.port ?? 8765);
    if (!Number.isInteger(port) || port <= 0)
      throw new UsageError(`${USAGE}\n--port 要写端口号，如 --port 9000`);
    await serve(deckRoot(positionals), port, values.lan!);
  } else if (command === "pptx") {
    const { values, positionals } = args(rest, {
      version: { type: "string" },
      ...AT_OPTION,
      ...NOTES_OPTION,
      lang: { type: "string" },
      output: { type: "string", short: "o" },
      "asset-dir": { type: "string", multiple: true, default: [] },
    });
    const version = values.version || "external";
    await exporting(positionals, { at: values.at, version, lang: values.lang }, deck =>
      pptx(
        deck,
        cutOf(deck, { vid: version, withNotes: values["with-notes"]! }),
        langsOf(deck, values.lang, values.output),
        print,
        values.output,
        values["asset-dir"] as string[],
      ),
    );
  } else if (command === "pdf") {
    const { values, positionals } = args(rest, {
      version: { type: "string" },
      ...AT_OPTION,
      lang: { type: "string" },
      output: { type: "string", short: "o" },
      keep: { type: "boolean", default: false },
    });
    const version = values.version || "external";
    await exporting(positionals, { at: values.at, version, lang: values.lang }, deck =>
      pdf(
        deck,
        cutOf(deck, { vid: version }),
        langsOf(deck, values.lang, values.output),
        print,
        values.output,
        values.keep!,
      ),
    );
  } else if (command === "check") {
    const { values, positionals } = args(rest, { lang: { type: "string" } });
    await check(deckRoot(positionals), values.lang ?? null);
  } else if (command === "pack") {
    const { values, positionals } = args(rest, {
      by: { type: "string", default: "" },
      back: { type: "boolean", default: false },
      output: { type: "string", short: "o" },
    });
    if (values.output !== undefined && !/[^/]\.deck$/i.test(values.output))
      throw new UsageError(`${USAGE}\n-o 要写成 .deck 结尾的文件名，如 -o 给小王.deck`);
    const made = await pack(
      deckRoot(positionals),
      { by: values.by!, output: values.output, back: values.back! },
      print,
    );
    print(made.told);
  } else if (command === "take") {
    const { values, positionals } = args(rest, {
      by: { type: "string" },
      theirs: { type: "boolean", default: false },
      mine: { type: "boolean", default: false },
      "with-scripts": { type: "boolean", default: false },
      after: { type: "string" },
    });
    const [file, ...what] = positionals,
      sided = values.theirs! || values.mine!,
      wrong = (why: string) => new UsageError(`${USAGE}\n${why}`);
    if (values.theirs && values.mine) throw wrong("--theirs 用对方的，--mine 留我的，只能写一个");
    if (file !== undefined && !/\.deck$/i.test(file) && !isFolder(file))
      throw /[\\/]/.test(file)
        ? new DeckError(`找不到 ${file}。take 后面写同事发回的 .deck 文件，或本机另一份稿子的目录`)
        : wrong(
            "take 后面先写同事发回的文件，或本机另一份稿子的目录，如 take 开店计划-小王改的.deck summary",
          );
    if (values.after !== undefined && !what.length)
      throw wrong("--after 要写明是哪几页，如 take 文件.deck pricing --after summary");
    if (sided && !what.length)
      throw wrong("--theirs、--mine 要写明是哪几样，如 take 文件.deck summary --mine");
    if (what.includes("all") && (sided || what.length > 1))
      throw wrong("all 只收对方一个人改的和加的页，不和别的页名、--theirs、--mine 一起写");
    await taking(
      deckRoot([]),
      file,
      what,
      {
        side: values.theirs ? "theirs" : values.mine ? "mine" : undefined,
        scripts: values["with-scripts"]!,
        by: values.by,
        after: values.after,
      },
      print,
    );
  } else if (command === "import-template") {
    const { values, positionals } = args(rest, { replace: { type: "boolean", default: false } });
    if (!positionals.length)
      throw new UsageError(
        `${USAGE}\nimport-template 要写模板文件，如 import-template assets/tpl/模板.pptx`,
      );
    const root = deckRoot(positionals.slice(1)),
      pictures = new Pictures(root),
      done = await importTemplate(root, positionals[0]!, values.replace!, pictures);
    for (const line of pictures.left()) print(line);
    await done.compare();
  } else if (command === "slim-template") {
    const { values, positionals } = args(rest, { replace: { type: "boolean", default: false } });
    slimDeck(deckRoot(positionals), values.replace!);
  } else if (command === "kit") kit(rest);
  else if (command === "variant") {
    const { values, positionals } = args(rest, {
      from: { type: "string" },
      by: { type: "string" },
      note: { type: "string" },
    });
    const [verb, ...given] = ["add", "use", "delete", "note", "move"].includes(positionals[0] ?? "")
        ? positionals
        : ["list", ...positionals],
      takes = verb === "note" || verb === "move" ? 3 : verb === "use" || verb === "delete" ? 2 : 1;
    if (given.length < takes)
      throw new UsageError(
        `${USAGE}\nvariant ${verb === "list" ? "" : `${verb} `}要写${verb === "move" ? "哪一页、方案几、挪到第几个，如 variant move 3 2 1" : takes === 3 ? '哪一页、方案几和那句说明，如 variant note 3 2 "标题改成问句"；去掉说明写 ""' : takes === 2 ? "哪一页和方案几，如 variant " + verb + " 3 2" : "哪一页，如 variant 3 或 variant add 3"}`,
      );
    variant(
      deckRoot(given.slice(takes)),
      verb as "list" | "add" | "use" | "delete" | "note" | "move",
      given[0]!,
      verb === "add" ? values.from : given[1],
      values.by ?? "",
      print,
      verb === "move" ? { to: given[2] } : { note: verb === "note" ? given[2] : values.note },
    );
  } else if (command === "name") await name(rest);
  else if (command === "fmt") fmt(rest);
  else if (command === "wait") {
    const { values, positionals } = args(rest, { by: { type: "string" } });
    const by = values.by?.replace(/\s+/g, " ").trim();
    if (!by) throw new UsageError(`${USAGE}\nwait 要写你是谁，如 wait --by Codex`);
    await wait(deckRoot(positionals), by, selfIn(positionals[0]));
  } else if (command === "reply") {
    const { values, positionals } = args(rest, {
      by: { type: "string" },
      failed: { type: "boolean", default: false },
    });
    const [id, said, ...deck] = positionals;
    if (!id || !said?.trim())
      throw new UsageError(`${USAGE}\nreply 要写编号和一两句话，如 reply a1b2c3 '标题缩成一行了'`);
    reply(deckRoot(deck), id, said.trim(), values.by, values.failed!, selfIn(deck[0]));
  } else {
    console.error(USAGE);
    return 2;
  }
  return 0;
}

export async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  try {
    return await run(command, rest);
  } catch (e) {
    if (parserSaid(e)) {
      console.error(`${USAGE}\n${e.message}`);
      return 2;
    }
    const msg = failure(e);
    if (msg === null) throw e;
    console.error(msg);
    return e instanceof UsageError ? 2 : 1;
  }
}

if (!isMainThread) await (workerData ? answerExport() : answerSubsets());
else if (import.meta.main) {
  subsetInHelper(import.meta.path);
  if (!Bun.semver.satisfies(Bun.version, `>=${MIN_BUN}`)) {
    console.error(
      `Bun 版本太旧：现在是 ${Bun.version}，要 ${MIN_BUN} 或更新。升级：brew upgrade bun`,
    );
    process.exit(1);
  }
  const argv = process.argv.slice(2);
  if (argv[0] !== "serve" && argv[0] !== "wait") oneShot();
  process.exitCode = await main(argv);
}
