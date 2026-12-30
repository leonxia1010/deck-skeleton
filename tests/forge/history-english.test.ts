import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanUp, hasChrome, REPO, spawn, until } from "../harness.ts";
import { Hands, outside } from "./hands.ts";
import { rewrite } from "./service.ts";

const DECK = "deck.forge",
  CLI = join(REPO, "src", "forge", "cli.ts");
const CHART = { id: "chart" };

type Reply = { status: number; body: Record<string, any> };
type Desk = {
  readonly dir: string;
  readonly ask: (path: string, body?: unknown, method?: string) => Promise<Reply>;
  readonly edit: (page: string, op: string, more?: Record<string, unknown>) => Promise<void>;
};
type Row = readonly [did: (desk: Desk) => Promise<unknown>, chinese: string, english: string];

const did =
  (file: string, op: string, more: Record<string, unknown> = {}) =>
  ({ edit }: Desk) =>
    edit(file, op, more);
const styled = (id: string, key: string, value: unknown) =>
  did("summary", "set", { id, key, value });
const chart = (key: string, more: Record<string, unknown> = {}) =>
  did("sales", "chart", { ...CHART, key, ...more });
const pagesIn = (dir: string) =>
  readdirSync(join(dir, "pages"))
    .filter(name => name.endsWith(".forge"))
    .sort()
    .map(name => `pages/${name}`);
const fileOf = (dir: string, page: string) =>
  pagesIn(dir).find(file => file.replace(/^pages\/\d+-/, "") === `${page}.forge`)!;
const made =
  (op: string, name: string, { of, ...more }: Record<string, unknown>) =>
  ({ dir, edit }: Desk) =>
    edit(op, op, {
      file: `pages/00-${name}.forge`,
      after: fileOf(dir, "stores"),
      ...(of ? { of: fileOf(dir, of as string) } : {}),
      ...more,
    });
const added = (value: { kind: string } & Record<string, unknown>) =>
  did("summary", "add", { value, id: `new-${value.kind}` });
const swap =
  (find: string, to: string) =>
  async ({ ask, edit }: Desk) => {
    const { hits, batch, what } = (await ask("/api/find", { find, to, langs: ["en"] })).body;
    expect(hits.length).toBeGreaterThan(0);
    for (const hit of hits)
      await edit(hit.page, "text", {
        lang: "en",
        id: hit.id,
        cell: hit.cell ?? undefined,
        value: hit.value,
        batch,
        what,
      });
  };
const reworded = (what: string, look: Record<string, unknown>) =>
  did("summary", "text", {
    lang: "en",
    id: "sub",
    value: [{ text: "Three things", ...look }],
    batch: what,
    what,
  });
const pasted = (what?: string) =>
  did("summary", "paste", {
    value: {
      blocks: {
        zh: ["one", "two"].map(id => ({
          id: id + (what ? "-kit" : ""),
          rect: "",
          bbox: [1, 1, 9, 9],
        })),
        en: [null, null],
      },
    },
    ...(what ? { what } : {}),
  });
const restored =
  (page?: string) =>
  async ({ ask }: Desk) => {
    const [first] = (await ask("/api/archives")).body.timeline.toReversed(),
      { status, body } = await ask("/api/archive/restore", {
        id: first.id,
        ...(page ? { page } : {}),
      });
    expect([status, body.error]).toEqual([200, undefined]);
  };
async function undoneAi({ dir, ask }: Desk): Promise<void> {
  const msgs = [{ by: "", ts: new Date(0).toISOString(), text: "Shorter title" }],
    mark = {
      id: "m1",
      kind: "el",
      lang: "en",
      quote: "",
      at: { e: "title", tag: "div", text: "" },
    };
  const { rev } = (await ask("/api/review")).body,
    pages = { summary: { marks: [{ ...mark, msgs }] } },
    state = { v: 2, deck: "", all: [], choices: {}, pages };
  expect((await ask("/api/review", { state, md: "# 批注\n", rev }, "PUT")).status).toBe(200);
  const { id } = (await ask("/api/ask", { id: "m1", msgs })).body.ask,
    cli = (...args: string[]) =>
      expect(spawn([process.execPath, CLI, ...args, dir], dir).code).toBe(0);
  cli("wait", "--by", "Codex");
  outside(dir, fileOf(dir, "summary").slice(6, -6), raw => {
    raw.en.blocks.find((b: { id: string }) => b.id === "title").tbox = "Twelve stores";
  });
  cli("reply", id, "done");
  expect((await ask("/api/undo", { ask: id, by: "Zoe" })).status).toBe(200);
}
const SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><rect width="9" height="9"/></svg>\n';
const sheet = { id: "old", rect: "", bbox: [1, 1, 9, 9] };
function prepared(dir: string): void {
  spawn(["git", "init", "-q"], dir);
  mkdirSync(join(dir, "assets", "web"), { recursive: true });
  writeFileSync(join(dir, "assets", "other.svg"), SVG);
  writeFileSync(join(dir, "assets", "web", "clock.html"), "<p>12:00</p>\n");
  rewrite(dir, DECK, raw => void (raw.layouts = { Inner: { zh: [sheet], en: [sheet] } }));
  rewrite(dir, fileOf(dir, "summary"), raw =>
    ["zh", "en"].forEach(lang =>
      raw[lang].blocks.push(
        { id: "rule", line: "0,0->200,0", bbox: [1, 1, 200, 0] },
        {
          id: "web",
          html: "assets/web/clock.html",
          bbox: [800, 400, 90, 60],
          poster: "assets/other.svg",
        },
      ),
    ),
  );
  expect(spawn([process.execPath, CLI, "build", dir], dir).code).toBe(0);
}
const reordered =
  (page: string, to: number) =>
  ({ dir, edit }: Desk) => {
    const list = pagesIn(dir),
      moved = fileOf(dir, page),
      rest = list.filter(file => file !== moved);
    return edit(page, "page-order", {
      moved: [moved],
      value: [...rest.slice(0, to), moved, ...rest.slice(to)],
    });
  };

const ROWS: readonly Row[] = [
  [
    did("summary", "text", { id: "sub", value: "Three things" }),
    "今天要定的三件事 / Three things | 第 2 页，中文",
    "今天要定的三件事 / Three things | Slide 2, Chinese",
  ],
  [
    did("summary", "bbox", { id: "sub", value: [60, 92, 800, 30] }),
    "改大小　块 sub | 第 2 页，中文",
    "Resized: block sub | Slide 2, Chinese",
  ],
  [
    did("summary", "bbox", { id: "sub", value: [70, 92, 800, 30] }),
    "挪位置　块 sub | 第 2 页，中文",
    "Moved: block sub | Slide 2, Chinese",
  ],
  [
    did("summary", "line", { id: "rule", value: [1, 1, 301, 1] }),
    "改线　块 rule | 第 2 页，中文",
    "Changed the line: block rule | Slide 2, Chinese",
  ],
  [
    did("summary", "fill", { id: "c1", value: "#accent2" }),
    "改填充　块 c1 | 第 2 页，中文",
    "Changed the fill: block c1 | Slide 2, Chinese",
  ],
  [
    styled("title", "font_size", 28),
    "改字号　块 title | 第 2 页，中文",
    "Changed the text size: block title | Slide 2, Chinese",
  ],
  [
    styled("title", "alignment", "center"),
    "改对齐　块 title | 第 2 页，中文",
    "Changed the alignment: block title | Slide 2, Chinese",
  ],
  [
    styled("title", "line_spacing", 1.5),
    "改行距　块 title | 第 2 页，中文",
    "Changed the line spacing: block title | Slide 2, Chinese",
  ],
  [
    styled("c1", "corner_radius", 6),
    "改圆角　块 c1 | 第 2 页，中文",
    "Changed the corner radius: block c1 | Slide 2, Chinese",
  ],
  [
    styled("c1", "opacity", 0.5),
    "改透明度　块 c1 | 第 2 页，中文",
    "Changed the opacity: block c1 | Slide 2, Chinese",
  ],
  [
    styled("c1", "stroke", "#accent1"),
    "改边线颜色　块 c1 | 第 2 页，中文",
    "Changed the outline colour: block c1 | Slide 2, Chinese",
  ],
  [
    styled("c1", "line_width", 3),
    "改边线粗细　块 c1 | 第 2 页，中文",
    "Changed the outline width: block c1 | Slide 2, Chinese",
  ],
  [
    styled("c1", "dash", "dashed"),
    "改虚实　块 c1 | 第 2 页，中文",
    "Changed the outline dash: block c1 | Slide 2, Chinese",
  ],
  [
    added({ kind: "tbox" }),
    "加文字框　块 new-tbox | 第 2 页，中文",
    "Added a text box: block new-tbox | Slide 2, Chinese",
  ],
  [
    added({ kind: "line" }),
    "加线　块 new-line | 第 2 页，中文",
    "Added a line: block new-line | Slide 2, Chinese",
  ],
  [
    added({ kind: "table" }),
    "加表格　块 new-table | 第 2 页，中文",
    "Added a table: block new-table | Slide 2, Chinese",
  ],
  [
    added({ kind: "image", src: "assets/logo.svg" }),
    "加图片　块 new-image | 第 2 页，中文",
    "Added a picture: block new-image | Slide 2, Chinese",
  ],
  [
    added({ kind: "html", html: "assets/web/clock.html" }),
    "加网页块　块 new-html | 第 2 页，中文",
    "Added a web block: block new-html | Slide 2, Chinese",
  ],
  [
    added({ kind: "circle" }),
    "加形状　块 new-circle | 第 2 页，中文",
    "Added a shape: block new-circle | Slide 2, Chinese",
  ],
  [
    did("summary", "image", { id: "web", src: "assets/logo.svg" }),
    "换静止图　块 web | 第 2 页，中文",
    "Replaced the still picture: block web | Slide 2, Chinese",
  ],
  [
    did("summary", "image", { id: "web", value: null }),
    "去掉静止图　块 web | 第 2 页，中文",
    "Removed the still picture: block web | Slide 2, Chinese",
  ],
  [
    did("cover", "image", { id: "mark", src: "assets/other.svg" }),
    "换图　块 mark | 第 1 页，中文",
    "Replaced the picture: block mark | Slide 1, Chinese",
  ],
  [
    pasted(),
    "粘贴 2 样　块 one、two | 第 2 页，中文",
    "Pasted 2: block one, two | Slide 2, Chinese",
  ],
  [
    pasted("加组件「文字盒」"),
    "加组件「文字盒」　块 one-kit、two-kit | 第 2 页，中文",
    "Added the component “Text box”: block one-kit, two-kit | Slide 2, Chinese",
  ],
  [
    did("summary", "delete", { id: "c3-bar" }),
    "删一样　块 c3-bar | 第 2 页，中文",
    "Deleted: block c3-bar | Slide 2, Chinese",
  ],
  [
    did("summary", "para-add", { id: "title", at: 1, value: "Second" }),
    "2027 年开 12 家店，重心放在华东 / 2027 年开 12 家店，重心放在华东 Second | 第 2 页，中文，加一段",
    "2027 年开 12 家店，重心放在华东 / 2027 年开 12 家店，重心放在华东 Second | Slide 2, Chinese, Added a paragraph",
  ],
  [
    did("summary", "para-move", { id: "title", at: 0, to: 1 }),
    "2027 年开 12 家店，重心放在华东 Second / Second 2027 年开 12 家店，重心放在华东 | 第 2 页，中文，挪一段",
    "2027 年开 12 家店，重心放在华东 Second / Second 2027 年开 12 家店，重心放在华东 | Slide 2, Chinese, Moved a paragraph",
  ],
  [
    did("summary", "para-del", { id: "title", at: 0 }),
    "Second 2027 年开 12 家店，重心放在华东 / 2027 年开 12 家店，重心放在华东 | 第 2 页，中文，删一段",
    "Second 2027 年开 12 家店，重心放在华东 / 2027 年开 12 家店，重心放在华东 | Slide 2, Chinese, Deleted a paragraph",
  ],
  [
    did("stores", "row-add", { id: "stores", at: 2, value: ["Chengdu", "3", "", ""] }),
    "加一行　块 stores | 第 3 页，中文",
    "Added a row: block stores | Slide 3, Chinese",
  ],
  [
    did("stores", "row-move", { id: "stores", at: 1, to: 3 }),
    "挪一行　块 stores | 第 3 页，中文",
    "Moved a row: block stores | Slide 3, Chinese",
  ],
  [
    did("stores", "row-del", { id: "stores", at: 3 }),
    "删一行　块 stores | 第 3 页，中文",
    "Deleted a row: block stores | Slide 3, Chinese",
  ],
  [
    did("summary", "for", { id: "c1", value: ["internal"] }),
    "只给对内看　块 c1 | 第 2 页，中文",
    "Only for Internal: block c1 | Slide 2, Chinese",
  ],
  [
    did("summary", "for", { id: "c1", value: null }),
    "都能看　块 c1 | 第 2 页，中文",
    "For everyone: block c1 | Slide 2, Chinese",
  ],
  [
    did("next", "page-for", { value: ["external"] }),
    "只给对外看　整页 | 第 5 页",
    "Only for External: the whole slide | Slide 5",
  ],
  [
    did("summary", "notes", { lang: "en", value: [{ text: "Say it first." }] }),
    "Lead with the answer: 12 stores next year, eight in East China. Payback is an estimate. If asked, it uses 2026 figures. / Say it first. | 第 2 页，EN，改讲稿",
    "Lead with the answer: 12 stores next year, eight in East China. Payback is an estimate. If asked, it uses 2026 figures. / Say it first. | Slide 2, EN, Edited the notes",
  ],
  [
    did("summary", "notes", { lang: "en", value: [{ text: "Say it first.", for: ["internal"] }] }),
    "只给对内看　讲稿「Say it first.」 | 第 2 页，EN",
    "Only for Internal: notes “Say it first.” | Slide 2, EN",
  ],
  [swap("Mall", "Arcade"), "把「Mall」换成「Arcade」 | 2 处", "“Mall” → “Arcade” | 2 places"],
  [swap("Shenzhen", ""), "把「Shenzhen」删掉 | 4 处", "Removed “Shenzhen” | 4 places"],
  [
    reworded("改成圆点列表", { list: "ul" }),
    "改成圆点列表 | 1 处",
    "Made a bulleted list | 1 place",
  ],
  [
    reworded("改成数字列表", { list: "ol" }),
    "改成数字列表 | 1 处",
    "Made a numbered list | 1 place",
  ],
  [reworded("不用列表", {}), "不用列表 | 1 处", "Removed the list | 1 place"],
  [
    reworded("换成样式「small」", { st: "@small" }),
    "换成样式「small」 | 1 处",
    "Applied the text style “small” | 1 place",
  ],
  [reworded("手写的一句", { st: "@body" }), "手写的一句 | 1 处", "手写的一句 | 1 place"],
  [
    chart("cell", { cell: [1, 1], value: 12 }),
    "「一季度」的「2026 年」从 8.2 改成 12　块 chart | 第 4 页，中文",
    "Changed “一季度”, “2026 年” from 8.2 to 12: block chart | Slide 4, Chinese",
  ],
  [
    chart("cell", { cell: [2, 1], value: null }),
    "「二季度」的「2026 年」从 9.1 改成 空　块 chart | 第 4 页，中文",
    "Changed “二季度”, “2026 年” from 9.1 to empty: block chart | Slide 4, Chinese",
  ],
  [
    chart("cell", { cell: [0, 1], value: "Plan" }),
    "「2026 年」这组数改名「Plan」　块 chart | 第 4 页，中文",
    "Renamed the series “2026 年” to “Plan”: block chart | Slide 4, Chinese",
  ],
  [
    chart("cell", { cell: [1, 0], value: "Q1" }),
    "类别「一季度」改名「Q1」　块 chart | 第 4 页，中文",
    "Renamed the category “一季度” to “Q1”: block chart | Slide 4, Chinese",
  ],
  [
    chart("labels", { value: true }),
    "标出数　块 chart | 第 4 页，中文",
    "Showed the values: block chart | Slide 4, Chinese",
  ],
  [
    chart("labels", { value: false }),
    "不标数　块 chart | 第 4 页，中文",
    "Hid the values: block chart | Slide 4, Chinese",
  ],
  [
    chart("axis", { edge: "min", value: 5 }),
    "刻度的最小值从自动改成 5　块 chart | 第 4 页，中文",
    "Changed the axis minimum from auto to 5: block chart | Slide 4, Chinese",
  ],
  [
    chart("axis", { edge: "max", value: 90 }),
    "刻度的最大值从自动改成 90　块 chart | 第 4 页，中文",
    "Changed the axis maximum from auto to 90: block chart | Slide 4, Chinese",
  ],
  [
    chart("unit", { value: "%" }),
    "单位改成「%」　块 chart | 第 4 页，中文",
    "Set the unit to “%”: block chart | Slide 4, Chinese",
  ],
  [
    chart("unit", { value: "" }),
    "去掉单位　块 chart | 第 4 页，中文",
    "Removed the unit: block chart | Slide 4, Chinese",
  ],
  [
    chart("category-add"),
    "加类别「类别 5」　块 chart | 第 4 页，中文",
    "Added the category “类别 5”: block chart | Slide 4, Chinese",
  ],
  [
    chart("category-del", { at: 2 }),
    "删掉类别「二季度」　块 chart | 第 4 页，中文",
    "Deleted the category “二季度”: block chart | Slide 4, Chinese",
  ],
  [
    chart("series-add"),
    "加一组数「第 3 组」　块 chart | 第 4 页，中文",
    "Added the series “第 3 组”: block chart | Slide 4, Chinese",
  ],
  [
    chart("series-del", { at: 2 }),
    "删掉「2027 年计划」这组数　块 chart | 第 4 页，中文",
    "Deleted the series “2027 年计划”: block chart | Slide 4, Chinese",
  ],
  [
    chart("type", { value: "line" }),
    "换成折线图　块 chart | 第 4 页，中文",
    "Switched to a line chart: block chart | Slide 4, Chinese",
  ],
  [
    chart("type", { value: "pie" }),
    "换成饼图　块 chart | 第 4 页，中文",
    "Switched to a pie chart: block chart | Slide 4, Chinese",
  ],
  [
    chart("type", { value: "bar" }),
    "换成柱状图　块 chart | 第 4 页，中文",
    "Switched to a bar chart: block chart | Slide 4, Chinese",
  ],
  [
    did("sales", "layout", { value: "Inner" }),
    "换版式　「无」→「Body」 | 第 4 页",
    "Changed the layout: “None” → “Body” | Slide 4",
  ],
  [
    did("sales", "layout", { value: null }),
    "换版式　「Body」→「无」 | 第 4 页",
    "Changed the layout: “Body” → “None” | Slide 4",
  ],
  [
    did("sales", "transition", { value: "push" }),
    "改切换　「跟整份稿」→「推入」 | 第 4 页",
    "Changed the transition: “Same as the deck” → “Push” | Slide 4",
  ],
  [
    did("sales", "transition", { value: null }),
    "改切换　「推入」→「跟整份稿」 | 第 4 页",
    "Changed the transition: “Push” → “Same as the deck” | Slide 4",
  ],
  [
    did(DECK, "bbox", { id: "foot", value: [60, 504, 400, 18] }),
    "挪位置　块 foot | 母版，中文",
    "Moved: block foot | Master, Chinese",
  ],
  [
    did(DECK, "bbox", { layout: "Inner", id: "old", value: [2, 2, 9, 9] }),
    "挪位置　块 old | 版式 Body，中文",
    "Moved: block old | Layout Body, Chinese",
  ],
  [
    did(DECK, "rename", { layout: "Inner", value: "Body" }),
    "版式改名　「Inner」→「Body」 | 版式 Body",
    "Renamed the layout: “Inner” → “Body” | Layout Body",
  ],
  [
    did(DECK, "layout-add", { layout: "Body", value: "Back" }),
    "新建版式　「Back」 | 版式 Back",
    "Added a layout: “Back” | Layout Back",
  ],
  [
    did(DECK, "layout-copy", { layout: "Body", value: "Body 2" }),
    "复制版式　「Body」→「Body 2」 | 版式 Body 2",
    "Duplicated a layout: “Body” → “Body 2” | Layout Body 2",
  ],
  [
    did(DECK, "layout-del", { layout: "Body 2" }),
    "删除版式　「Body 2」 | 版式 Body 2",
    "Deleted a layout: “Body 2” | Layout Body 2",
  ],
  [
    did(DECK, "look", { value: "navy" }),
    "换成「深蓝」风格　主题色和文字样式的颜色 | 整份稿子",
    "Switched to the “Navy” look: theme colours and text style colours | Whole deck",
  ],
  [
    did("sales", "page-section", { value: "Numbers" }),
    "新建节　从这一页开始「Numbers」 | 第 4 页",
    "Added a section: starts “Numbers” here | Slide 4",
  ],
  [
    did("sales", "page-section", { value: "Figures" }),
    "节改名　「Numbers」→「Figures」 | 第 4 页",
    "Renamed a section: “Numbers” → “Figures” | Slide 4",
  ],
  [
    did("sales", "page-section", { value: null }),
    "删节　「Figures」，页都留着 | 第 4 页",
    "Removed a section: “Figures”, its slides stay | Slide 4",
  ],
  [
    reordered("sales", 1),
    "调顺序　调了顺序：挪了 sales | 第 4 页",
    "Reordered the slides: moved sales | Slide 4",
  ],
  [did("cover", "page-hide"), "隐藏　隐藏这一页 | 第 1 页", "Hid a slide: this slide | Slide 1"],
  [
    did("cover", "page-show"),
    "取消隐藏　取消隐藏 | 第 1 页",
    "Unhid a slide: this slide | Slide 1",
  ],
  [
    made("page-add", "blank", { value: null }),
    "新建页　新建空白页 | 删掉的页",
    "Added a slide: blank | Deleted slide",
  ],
  [
    made("page-add", "agenda", { value: null, kit: "agenda" }),
    "新建页　照样页「目录」新建 | 删掉的页",
    "Added a slide: from the sample “Agenda” | Deleted slide",
  ],
  [
    made("page-copy", "again", { of: "next" }),
    "复制页　照 next 复制 | 删掉的页",
    "Duplicated a slide: from next | Deleted slide",
  ],
  [did("next", "page-del"), "删页　删掉这一页 | 第 5 页", "Deleted a slide: this slide | Slide 5"],
  [
    did("stores", "variant-add"),
    "加方案　方案 2，照方案 1 加的 | 第 3 页",
    "Added a variant: variant 2, from variant 1 | Slide 3",
  ],
  [
    did("stores", "variant-use", { n: 2 }),
    "换方案　方案 1 → 方案 2 | 第 3 页",
    "Switched the variant: variant 1 → variant 2 | Slide 3",
  ],
  [
    did("stores", "variant-del", { n: 1 }),
    "删方案　方案 1 | 第 3 页",
    "Deleted a variant: variant 1 | Slide 3",
  ],
  [
    undoneAi,
    "撤销 Codex 的改动　「Shorter title」 | 第 2 页",
    "Undid Codex’s changes: “Shorter title” | Slide 2",
  ],
  [
    restored("stores"),
    "退回一页　到 几点 的存档 | 第 3 页",
    "Restored one slide: to the snapshot of 几点 | Slide 3",
  ],
  [
    restored(),
    "整份退回　到 几点 的存档 | 整份稿子",
    "Restored the whole deck: to the snapshot of 几点 | Whole deck",
  ],
];

const LINES = `[...document.querySelectorAll('#rv .fe-changes > .fe-change')].reverse().map(row =>
  [...row.querySelectorAll('.fe-words > *')].map(n => n.textContent).join(' / ') + ' | ' + row.querySelector('.fe-at > span').textContent)`;

function deskOf(dir: string, base: string): Desk {
  const ask: Desk["ask"] = async (path, body, method = body === undefined ? "GET" : "POST") => {
    const res = await fetch(new URL(path, base), { method, body: JSON.stringify(body) });
    return { status: res.status, body: (await res.json()) as Record<string, any> };
  };
  const edit: Desk["edit"] = async (page, op, more = {}) => {
    const file =
        page === DECK ? DECK : page.includes("~") ? `pages/${page}.forge` : fileOf(dir, page),
      { revs } = (await ask("/api/edit")).body;
    const { status, body } = await ask("/api/edit", {
      file,
      rev: revs[(more.of as string) ?? file],
      lang: "zh",
      op,
      ...(op.startsWith("page-") ? { pages: pagesIn(dir) } : {}),
      ...more,
    });
    expect([page, op, more, status, body.error]).toEqual([page, op, more, 200, undefined]);
  };
  return { dir, ask, edit };
}

describe.skipIf(!hasChrome())("改动历史的每一行（真浏览器）", () => {
  let hands: Hands;
  beforeAll(async () => {
    hands = await Hands.open();
  });
  afterAll(async () => {
    await hands?.close();
    cleanUp();
  });
  const readIn = async (lang: string, rows: number): Promise<string[]> => {
    await hands.run(`window.DECK.show(0, ${JSON.stringify(lang)})`);
    await hands.ui.openPanel("history");
    const lines = (): Promise<string[]> => hands.run(LINES);
    await until("一行一行都列出来", async () => (await lines()).length === rows);
    return (await lines()).map(line => line.replace(/\d{4}-\d\d-\d\d \d\d:\d\d/, "几点"));
  };

  test("每一种改动都存一条：中文页照旧，英文页整行是英文，人写的名字和字照原样", () =>
    hands.withDeck(async (dir, base) => {
      const desk = deskOf(dir, base);
      for (const [act] of ROWS) await act(desk);
      await hands.load(base);
      expect(await readIn("zh", ROWS.length)).toEqual(ROWS.map(([, chinese]) => chinese));
      expect(await readIn("en", ROWS.length)).toEqual(ROWS.map(([, , english]) => english));
    }, prepared));

  test("改的是没在用的方案：中文页写第几页的方案几，英文页也写；那个方案删了，两边都写删掉的页", () =>
    hands.withDeck(async (dir, base) => {
      const desk = deskOf(dir, base),
        rows = async (lang: string) => (await readIn(lang, 2)).map(line => line.split(" | ")[1]);
      await did("stores", "variant-add")(desk);
      await desk.edit("stores~2", "text", { id: "sub", value: "只改方案 2" });
      await hands.load(base);
      expect(await rows("zh")).toEqual(["第 3 页", "第 3 页的方案 2，中文"]);
      expect(await rows("en")).toEqual(["Slide 3", "Slide 3, variant 2, Chinese"]);
      await did("stores", "variant-del", { n: 2 })(desk);
      await hands.load(base);
      const after = async (lang: string) => (await readIn(lang, 3))[1]!.split(" | ")[1];
      expect([await after("zh"), await after("en")]).toEqual([
        "删掉的页，中文",
        "Deleted slide, Chinese",
      ]);
    }));

  test("只改了一种语言、等着同步的那一行，英文页也说英文", () =>
    hands.withDeck(async (dir, base) => {
      await did("summary", "text", { id: "sub", value: "Three things" })(deskOf(dir, base));
      await hands.load(base);
      await readIn("en", 1);
      expect(await hands.run(`document.querySelector('#rv .fe-waiting').textContent`)).toBe(
        "Only Chinese changed, to sync",
      );
    }));
});
