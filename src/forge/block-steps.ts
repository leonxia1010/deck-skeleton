import { existsSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { strays } from "../deck/assets.ts";
import { langName } from "../deck/build.ts";
import { BadRequest, Conflict } from "../deck/error.ts";
import { pageName } from "../deck/names.ts";
import { storedImage, strictBase64 } from "../deck/store.ts";
import { blockType } from "../pptx/schema.ts";
import { SHAPES } from "../pptx/shape-kinds.ts";
import {
  audiences,
  noteAudiences,
  readerNames,
  readersOf,
  type Version,
  versionList,
  whyNotFor,
} from "./audience.ts";
import {
  blockIn,
  blocksOf,
  type Doc,
  find,
  label,
  layoutThere,
  placeOf,
  type Where,
} from "./book.ts";
import { chartAfter, type ChartEdit, chartIn, twinOf, whyNotChart } from "./chart-edit.ts";
import { configOf, DECK_FILE, type Json, type Raw } from "./deck.ts";
import { type Frame, frameOf, isFrame, lineTo, reframe } from "./frame.ts";
import { type Change, HIDES, type Op, type Recorded, SHARING } from "./history.ts";
import { LOOKS } from "./kit.ts";
import { dressedIn } from "./kitfit.ts";
import { type New, newBlock } from "./newblock.ts";
import { type Pasted, piecesFor, whyNotPaste } from "./paste.ts";
import { neighbours, type Step } from "./patch.ts";
import { rowIn, rowOut, spansIn, tearsSpan } from "./rows.ts";
import { sectionName } from "./sections.ts";
import { isRaw, same } from "./shape.ts";
import { onDisk } from "./shelf.ts";
import { STYLES } from "./style.ts";
import { isTransition, TRANSITION_NAMES } from "./transition.ts";
import { blockFaults, posterFault } from "./uses.ts";
import { pageOf, variantFile, variantIn } from "./variants.ts";

export type Cell = [row: number, column: number];
export type Edit = Where & {
  rev: string;
  lang: string;
  id: string;
  ids?: string[];
  op: Op;
  key?: string;
  value?: Json;
  at?: number;
  to?: number;
  cell?: Cell;
  src?: string;
  data?: string;
  name?: string;
  by: string;
  join?: string;
  batch?: string;
  what?: string;
  revs?: Record<string, string>;
  pages?: string[];
  after?: string;
  of?: string;
  kit?: string;
  moved?: string[];
  under?: string;
  n?: number;
  note?: string;
  added?: string;
  html?: string;
  was?: string;
  seen?: string[][];
};

const ROW_VERB: Partial<Record<Op, string>> = {
  "row-add": "加",
  "row-del": "删",
  "row-move": "挪",
};

const ownFirst = (doc: Doc, lang: string): string[] => [lang, ...doc.langs.filter(l => l !== lang)];

function blockPerLang(doc: Doc, { lang: own, id }: Edit): { lang: string; block: Raw }[] {
  return ownFirst(doc, own).flatMap(lang => {
    const block = blockIn(doc, lang, id);
    return block ? [{ lang, block }] : [];
  });
}

function keyStep(lang: string, block: Raw, key: string, value: Json): Step {
  return key in block ? { lang, key, old: block[key]!, new: value } : { lang, key, new: value };
}

export function turnStep(lang: string, node: Raw, key: string, value: Json | undefined): Step {
  if (value !== undefined) return keyStep(lang, node, key, value);
  const keys = Object.keys(node);
  return { lang, key, prev: keys[keys.indexOf(key) - 1] ?? null, old: node[key]! };
}

function synced(doc: Doc, edit: Edit, block: Raw, key: string, value: Json): Step[] {
  return blockPerLang(doc, edit)
    .filter(twin => same(twin.block[key], block[key]))
    .map(twin => keyStep(twin.lang, twin.block, key, value));
}

function pictureSteps(doc: Doc, edit: Edit, block: Raw, src: string): Step[] {
  return synced(doc, edit, block, "image", src).flatMap(step => {
    const turned = blockIn(doc, step.lang, edit.id)!;
    return [
      step,
      ...("vector" in turned && !same(turned.image, src)
        ? [turnStep(step.lang, turned, "vector", undefined)]
        : []),
    ];
  });
}

function styleSteps(doc: Doc, edit: Edit, block: Raw, deck: Raw): Step[] {
  const { what, on, read, write } = STYLES[edit.key!]!,
    value = edit.value!,
    kind = blockType(block);
  if (!on.some(k => k === kind)) throw new Conflict(`块 ${edit.id} 不能${what}`);
  if (kind === "line" && value === null)
    throw new Conflict("线不能没有颜色。要去掉整条线，用 delete");
  const styles = isRaw(deck.styles) ? deck.styles : {},
    now = read(block, styles);
  return blockPerLang(doc, edit).flatMap(({ lang, block: twin }) => {
    if (blockType(twin) !== kind || read(twin, styles) !== now) return [];
    return Object.entries(write(twin, value, styles)).map(([key, to]) =>
      keyStep(lang, twin, key, to),
    );
  });
}

function frameSteps(doc: Doc, edit: Edit, block: Raw, to: Frame): Step[] {
  const from = frameOf(block);
  if (!from) throw new Conflict(`块 ${edit.id} 没有能算出来的位置，挪不了`);
  return blockPerLang(doc, edit).flatMap(({ lang, block: twin }) => {
    if (!same(frameOf(twin), from)) return [];
    return Object.entries(reframe(twin, from, to)).map(([key, value]) =>
      keyStep(lang, twin, key, value),
    );
  });
}

function textKey(block: Raw): string {
  if ("tbox" in block) return "tbox";
  if ("preset" in block) return "text";
  const shape = SHAPES.find(k => k in block);
  if (!shape) throw new Conflict(`块 ${block.id} 不是字也不是形状，没有字能改`);
  return shape;
}

function isText(v: Json | undefined): boolean {
  if (typeof v === "string") return true;
  if (Array.isArray(v)) return v.length > 0 && v.every(p => typeof p === "string" || isRaw(p));
  return isRaw(v) && (Array.isArray(v.runs) || typeof v.text === "string");
}

function paras(v: Json | undefined): Json[] {
  if (Array.isArray(v)) return v;
  if (typeof v === "string") return v.split("\n").map(text => ({ text }));
  return v === undefined ? [] : [v];
}

function slot(edit: Edit, size: number, adding: boolean, key: "at" | "to" = "at"): number {
  const at = edit[key];
  const top = adding ? size : size - 1;
  if (typeof at !== "number" || !Number.isInteger(at) || at < 0 || at > top)
    throw new BadRequest(`${key} 要写 0 到 ${top} 的整数`);
  return at;
}

function moved<T>(list: readonly T[], at: number, to: number): T[] {
  const out = [...list];
  out.splice(to, 0, out.splice(at, 1)[0]!);
  return out;
}

function blankLike(like: Json | undefined, empty: (r: Raw) => Raw): Json {
  return isRaw(like) ? empty(like) : { text: "" };
}

function paraSteps(edit: Edit, block: Raw, adding: boolean): Step[] {
  const key = textKey(block);
  const list = paras(block[key]);
  const at = slot(edit, list.length, adding);
  if (edit.op === "para-move")
    return [keyStep(edit.lang, block, key, moved(list, at, slot(edit, list.length, false, "to")))];
  const next = [...list];
  if (adding) {
    const value =
      edit.value ??
      blankLike(list[Math.max(at - 1, 0)], ({ text: _t, runs: _r, ...rest }) => ({
        ...rest,
        text: "",
      }));
    if (!isText(value) || Array.isArray(value))
      throw new BadRequest('value 要写一段：一串字，或 {"text": …}、{"runs": […]}');
    next.splice(at, 0, typeof value === "string" ? { text: value } : value);
  } else {
    if (list.length === 1) throw new Conflict("只剩一段了。要删整块，用 delete");
    next.splice(at, 1);
  }
  return [keyStep(edit.lang, block, key, next)];
}

function spansFor(edit: Edit, rows: Json[]): NonNullable<ReturnType<typeof spansIn>> {
  const spans = spansIn(rows);
  if (!spans)
    throw new Conflict(
      `块 ${edit.id} 的表格里，合并的格和被它盖住的格对不上，没${ROW_VERB[edit.op]}。先让 AI 把合并的格改好`,
    );
  return spans;
}

function tableSteps(edit: Edit, lang: string, block: Raw, at: number, adding: boolean): Step[] {
  const rows = block.table as Json[],
    spans = spansFor(edit, rows);
  const heights =
    Array.isArray(block.row_heights) && block.row_heights.length === rows.length
      ? (block.row_heights as number[])
      : null;
  const like = Math.max(at - (adding ? 1 : 0), 0);
  const nextHeights = heights && [...heights];
  let nextRows: Json[],
    grow = 0;
  if (adding) {
    const was = rows[like],
      given = lang === edit.lang ? edit.value : undefined;
    const value =
      given ??
      (Array.isArray(was)
        ? was.map(() => "")
        : isRaw(was)
          ? { ...was, tr: Array.isArray(was.tr) ? was.tr.map(() => "") : [] }
          : { tr: [] });
    if (!Array.isArray(value) && !(isRaw(value) && Array.isArray(value.tr)))
      throw new BadRequest('value 要写一行：["…", "…"] 或 {"tr": ["…", "…"]}');
    nextRows = rowIn(rows, at, value, spans);
    if (spans.length) spansFor(edit, nextRows);
    if (nextHeights) nextHeights.splice(at, 0, (grow = heights![like]!));
  } else {
    nextRows = rowOut(rows, at, spans);
    if (nextHeights) grow = -nextHeights.splice(at, 1)[0]!;
  }
  const steps = [keyStep(lang, block, "table", nextRows)];
  if (!nextHeights) return steps;
  steps.push(keyStep(lang, block, "row_heights", nextHeights));
  const box = block.bbox;
  if (Array.isArray(box) && typeof box[3] === "number")
    steps.push(keyStep(lang, block, "bbox", [...box.slice(0, 3), box[3] + grow]));
  return steps;
}

function rowMove(edit: Edit, lang: string, block: Raw, at: number, to: number): Step[] {
  const rows = block.table as Json[];
  if (tearsSpan(at, to, spansFor(edit, rows)))
    throw new Conflict("这样挪会把上下合并的格拆开，没挪。先让 AI 把那一格拆成不合并的，再挪");
  const heights =
    Array.isArray(block.row_heights) && block.row_heights.length === rows.length
      ? (block.row_heights as Json[])
      : null;
  return [
    keyStep(lang, block, "table", moved(rows, at, to)),
    ...(heights ? [keyStep(lang, block, "row_heights", moved(heights, at, to))] : []),
  ];
}

function rowSteps(doc: Doc, edit: Edit, adding: boolean): Step[] {
  const tables = blockPerLang(doc, edit).map(({ lang, block }) => {
    if (!Array.isArray(block.table))
      throw new Conflict(`${label(doc.part, lang, edit.id)} 不是表格`);
    return { lang, block, size: block.table.length };
  });
  const size = tables[0]!.size;
  if (tables.some(t => t.size !== size))
    throw new Conflict(
      `块 ${edit.id} 的表格行数两种语言不一样（${tables.map(t => `${t.lang} ${t.size} 行`).join("、")}），没${ROW_VERB[edit.op]}。先把两边改成一样多的行`,
    );
  const at = slot(edit, size, adding);
  if (edit.op === "row-move") {
    const to = slot(edit, size, false, "to");
    return tables.flatMap(t => rowMove(edit, t.lang, t.block, at, to));
  }
  if (!adding && size === 1) throw new Conflict("只剩一行了。要删整个表格，用 delete");
  return tables.flatMap(t => tableSteps(edit, t.lang, t.block, at, adding));
}

function chartSteps(doc: Doc, edit: Edit, block: Raw): Step[] {
  const change = edit as unknown as ChartEdit,
    mine = chartIn(block);
  if (!("chart" in block)) throw new Conflict(`块 ${edit.id} 不是图表`);
  refuse([whyNotChart(mine, change)].filter(why => why !== null));
  const charts = blockPerLang(doc, edit).flatMap(({ lang, block: twin }) => {
    const chart = chartIn(twin),
      how = twin === block ? "follows" : twinOf(change, mine!, chart);
    if (how === "torn")
      throw new Conflict(
        `块 ${edit.id} 的图表在 ${edit.lang} 和 ${lang} 里，类别或几组数不一样多，没改。先让 AI 把两边改成一样多`,
      );
    if (how === "apart") return [];
    refuse([whyNotChart(chart, change)].flatMap(why => (why === null ? [] : [`${lang}：${why}`])));
    return [{ lang, twin, chart: chart! }];
  });
  return charts.map(({ lang, twin, chart }) =>
    keyStep(lang, twin, "chart", chartAfter(chart, change, lang)),
  );
}

function isCell(v: Json | undefined): boolean {
  return (
    typeof v === "string" || (isRaw(v) && (Array.isArray(v.runs) || typeof v.text === "string"))
  );
}

function cellSteps(edit: Edit, block: Raw): Step[] {
  const rows = block.table;
  if (!Array.isArray(rows)) throw new Conflict(`块 ${edit.id} 不是表格`);
  const [r, c] = edit.cell!;
  const row = rows[r];
  const cells = Array.isArray(row) ? row : isRaw(row) && Array.isArray(row.tr) ? row.tr : null;
  if (!cells || c >= cells.length)
    throw new BadRequest(`块 ${edit.id} 没有第 ${r + 1} 行第 ${c + 1} 格`);
  if (!isCell(edit.value))
    throw new BadRequest('value 要写一格：一串字，或 {"text": …}、{"runs": […]}');
  const next = cells.map((x, k) => (k === c ? edit.value! : x));
  return [
    keyStep(
      edit.lang,
      block,
      "table",
      rows.map((x, k) => (k !== r ? x : Array.isArray(x) ? next : { ...(x as Raw), tr: next })),
    ),
  ];
}

export function storeData(
  root: string,
  data: string,
  name: string | undefined,
  old: Json | undefined,
): string {
  const comma = data.indexOf(",");
  const bytes = comma >= 0 ? strictBase64(data.slice(comma + 1)) : null;
  const head = data.slice(0, Math.max(comma, 0));
  if (!head.startsWith("data:image/") || !bytes?.length)
    throw new BadRequest("data 要写图片的 data: 网址，如 data:image/png;base64,…");
  return storedImage(
    root,
    typeof old === "string" ? old : "",
    name ?? "image.png",
    head.slice(5).split(";")[0]!,
    bytes,
  );
}

function insideSrc(root: string, src: string | undefined): string {
  if (typeof src !== "string" || !src || isAbsolute(src) || src.split(/[/\\]/).includes(".."))
    throw new BadRequest("换图要写 src（稿子目录里的路径，如 assets/x.png）或 data");
  if (!existsSync(join(root, src)) || strays(root, src))
    throw new Conflict(`${src} 不在稿子目录里`);
  return src;
}

function imageSrc(root: string, edit: Edit, old: Json | undefined): string {
  return typeof edit.data === "string"
    ? storeData(root, edit.data, edit.name, old)
    : insideSrc(root, edit.src);
}

export function refuse(faults: readonly string[]): void {
  if (faults.length) throw new Conflict(faults.join("；"));
}

function posterSteps(root: string, doc: Doc, edit: Edit, block: Raw): Step[] {
  const poster = edit.value === null ? undefined : imageSrc(root, edit, block.poster ?? block.html);
  refuse([posterFault(onDisk(root), poster)].filter(why => why !== null));
  if (same(block.poster, poster)) return [];
  return blockPerLang(doc, edit)
    .filter(twin => same(twin.block.html, block.html) && same(twin.block.poster, block.poster))
    .map(twin => turnStep(twin.lang, twin.block, "poster", poster));
}

function listsFor(doc: Doc, here: string): { lang: string; list: Raw[] }[] {
  const lists = ownFirst(doc, here).map(lang => ({
    lang,
    list: blocksOf(doc.raw, doc.part, lang),
  }));
  const missing = lists.find(
    ({ lang, list }) =>
      !list && (lang === here || doc.part.kind !== "page" || isRaw(doc.raw[lang])),
  );
  if (missing)
    throw new Conflict(
      `${placeOf(doc.part)} 里没有 ${missing.lang} 的块列表，加不了。先让 AI 补上`,
    );
  return lists.flatMap(({ lang, list }) => (list ? [{ lang, list }] : []));
}

function addSteps(root: string, deck: Raw, doc: Doc, edit: Edit): Step[] {
  const lists = listsFor(doc, edit.lang);
  const v = edit.value as New;
  if (v.src !== undefined) insideSrc(root, v.src);
  const block = newBlock(root, edit.id, v, deck, lists[0]!.list);
  if (block.html !== undefined) refuse(blockFaults(onDisk(root), block));
  return lists.map(({ lang, list }) => ({
    lang,
    at: list.length,
    ...neighbours([...list, block], list.length),
    new: structuredClone(block),
  }));
}

function pasteSteps(root: string, deck: Raw, doc: Doc, edit: Edit): Step[] {
  const lists = listsFor(doc, edit.lang),
    page = doc.part.kind === "page" ? doc.raw : null;
  const pieces = piecesFor(
    edit.value as Pasted,
    edit.ids!,
    lists.map(x => x.lang),
    edit.lang,
    page !== null,
  );
  const why = whyNotPaste(
    { root, deck, page, langs: doc.langs, versions: versionsOf(root, doc.langs) },
    pieces,
  );
  if (why) throw new Conflict(why);
  return lists.flatMap(({ lang, list }) => {
    const all = [...list, ...pieces[lang]!];
    return pieces[lang]!.map((block, k) => ({
      lang,
      at: list.length + k,
      ...neighbours(all, list.length + k),
      new: block,
    }));
  });
}

export function copiedFrom({ op, value, ids }: Edit): Change["copied"] {
  const { of, ...given } = (op === "paste" ? value : {}) as Pasted,
    blocks = Object.entries(given.blocks ?? {});
  if (!of?.some(Boolean)) return undefined;
  const origins = of.map((from, k) => {
    if (!from) return null;
    const { n, was, file, ...rest } = from;
    return {
      ...rest,
      file: n === undefined ? file : variantFile(pageName(file), n),
      ...(was && blocks.some(([lang, list]) => !same(was[lang] ?? null, list[k]!)) ? { was } : {}),
    };
  });
  return { value: { ...given, of: origins }, ids: ids! };
}

function stepsOf(root: string, doc: Doc, edit: Edit, block: Raw, deck: Raw): Step[] {
  switch (edit.op) {
    case "text":
      if (edit.cell) return cellSteps(edit, block);
      if (!isText(edit.value))
        throw new BadRequest('value 要写字：一串字、{"runs": […]}，或段的列表 […]');
      return [keyStep(edit.lang, block, textKey(block), edit.value!)];
    case "bbox": {
      const v = edit.value;
      if (!isFrame(v)) throw new BadRequest("value 要写 [左, 上, 宽, 高]，单位 pt，宽高不能是负数");
      return frameSteps(doc, edit, block, v);
    }
    case "line": {
      const v = edit.value;
      if (
        !Array.isArray(v) ||
        v.length !== 4 ||
        !v.every(n => typeof n === "number" && Number.isFinite(n))
      )
        throw new BadRequest("value 要写线的两头 [x1, y1, x2, y2]，单位 pt");
      if (typeof block.line !== "string") throw new Conflict(`块 ${edit.id} 不是线`);
      return blockPerLang(doc, edit)
        .filter(
          twin => same(twin.block.line, block.line) && same(frameOf(twin.block), frameOf(block)),
        )
        .flatMap(twin =>
          Object.entries(lineTo(twin.block, v as number[])).map(([key, value]) =>
            keyStep(twin.lang, twin.block, key, value),
          ),
        );
    }
    case "fill":
      if (edit.value !== null && (typeof edit.value !== "string" || !edit.value))
        throw new BadRequest('value 要写颜色，如 "#accent1"；不填色写 null');
      if (edit.value === null && (block.fill ?? "none") === "none") return [];
      return synced(doc, edit, block, "fill", edit.value ?? "none");
    case "set":
      return styleSteps(doc, edit, block, deck);
    case "image":
      if ("html" in block) return posterSteps(root, doc, edit, block);
      if (!("image" in block)) throw new Conflict(`块 ${edit.id} 不是图片`);
      return pictureSteps(doc, edit, block, imageSrc(root, edit, block.image));
    case "delete":
      return ownFirst(doc, edit.lang).flatMap(lang => {
        const spot = find(blocksOf(doc.raw, doc.part, lang), edit.id);
        if (!spot) return [];
        return [
          {
            lang,
            at: spot.k,
            ...neighbours(spot.list, spot.k),
            ...(spot.in === undefined ? {} : { in: spot.in }),
            old: spot.list[spot.k]!,
          },
        ];
      });
    case "para-add":
    case "para-del":
    case "para-move":
      return paraSteps(edit, block, edit.op === "para-add");
    case "row-add":
    case "row-del":
    case "row-move":
      return rowSteps(doc, edit, edit.op === "row-add");
    case "chart":
      return chartSteps(doc, edit, block);
    case "add":
    case "paste":
    case "layout":
    case "transition":
    case "rename":
    case "layout-add":
    case "layout-copy":
    case "layout-del":
    case "page-add":
    case "page-copy":
    case "page-del":
    case "page-order":
    case "page-hide":
    case "page-show":
    case "page-section":
    case "for":
    case "page-for":
    case "notes":
    case "look":
    case "variant-add":
    case "variant-use":
    case "variant-del":
    case "variant-note":
    case "variant-order":
    case "web-text":
    case "web-source":
      throw new BadRequest("加块、版式、风格、方案、网页和整页不按现有的块改");
  }
}

function layoutSteps(deck: Raw, doc: Doc, edit: Edit): Step[] {
  if (doc.part.kind !== "page") throw new BadRequest(`换版式要写在页面文件上，不是 ${DECK_FILE}`);
  const v = edit.value;
  if (v !== null && (typeof v !== "string" || !v))
    throw new BadRequest("value 要写版式的名字；不用版式写 null");
  if (v !== null) layoutThere(deck, v);
  const old = doc.raw.layout ?? null;
  if (same(old, v)) return [];
  return [turnStep("", doc.raw, "layout", v ?? undefined)];
}

function transitionSteps(doc: Doc, edit: Edit): Step[] {
  if (doc.part.kind !== "page") throw new BadRequest(`改切换要写在页面文件上，不是 ${DECK_FILE}`);
  const v = edit.value;
  if (v !== null && !isTransition(v))
    throw new BadRequest(
      `value 要写切换的名字：${Object.keys(TRANSITION_NAMES).join("、")}；跟整份稿写 null`,
    );
  if (same(doc.raw.transition ?? null, v)) return [];
  return [turnStep("", doc.raw, "transition", v ?? undefined)];
}

export const lookNamed = (name: Json | undefined) => LOOKS.find(look => look.name === name);

function lookSteps(doc: Doc, edit: Edit): Step[] {
  const { theme, styles } = dressedIn(doc.raw, lookNamed(edit.value)!),
    was = isRaw(doc.raw.theme) ? doc.raw.theme : {};
  const worn = {
    theme: { ...was, colors: { ...(isRaw(was.colors) ? was.colors : {}), ...theme.colors } },
    styles: { ...(isRaw(doc.raw.styles) ? doc.raw.styles : {}), ...styles },
  };
  return Object.entries(worn).flatMap(([key, value]) =>
    same(doc.raw[key] ?? {}, value) ? [] : [keyStep("", doc.raw, key, value)],
  );
}

function hideSteps(doc: Doc, e: Edit): Step[] {
  const on = e.op === "page-hide";
  if (doc.part.kind !== "page") throw new BadRequest(`隐藏要写在页面文件上，不是 ${DECK_FILE}`);
  if ((doc.raw.hidden === true) === on) return [];
  return [turnStep("", doc.raw, "hidden", on ? true : undefined)];
}

function sectionSteps(doc: Doc, e: Edit): Step[] {
  if (doc.part.kind !== "page") throw new BadRequest(`改节要写在页面文件上，不是 ${DECK_FILE}`);
  if (e.value !== null && typeof e.value !== "string")
    throw new BadRequest("value 要写节的名字；删掉这一节写 null，页都留着");
  const name = sectionName(e.value);
  if (e.value !== null && name === null) throw new Conflict("节的名字是空的，写一个名字");
  return same(doc.raw.section ?? null, name)
    ? []
    : [turnStep("", doc.raw, "section", name ?? undefined)];
}

export function versionsOf(root: string, langs: string[]): Version[] {
  return versionList(configOf(root, langs).versions);
}

function forStep(lang: string, node: Raw, who: Json): Step[] {
  return same(readersOf(node.for) as Json, who)
    ? []
    : [turnStep(lang, node, "for", who ?? undefined)];
}

function markSteps(root: string, doc: Doc, e: Edit): Step[] {
  const versions = versionsOf(root, doc.langs),
    who = e.value as string[] | null;
  if (doc.part.kind !== "page") throw new Conflict("母版里的东西不分版本，每一版都一样");
  if (who?.some(a => !audiences(versions).includes(a)))
    throw new Conflict("不认识这一类人，按 deck.json 里的版本写");
  const why = whyNotFor({
    page: doc.raw,
    langs: doc.langs,
    id: e.op === "for" ? e.id : null,
    who,
    versions,
    place: `${pageOf(doc.file)} 这一页`,
    langName,
  });
  if (why) throw new Conflict(why);
  if (e.op === "page-for") return forStep("", doc.raw, who);
  return blockPerLang(doc, e).flatMap(({ lang, block }) => forStep(lang, block, who));
}

export const notesIn = (raw: Raw, lang: string): Raw[] =>
  isRaw(raw[lang]) && Array.isArray(raw[lang].notes) ? (raw[lang].notes as Raw[]) : [];

export function pagePart(
  op: Recorded,
  lang: string,
): { name: string; read: (raw: Raw) => Json | undefined } {
  if (HIDES.includes(op)) return { name: "隐藏", read: raw => raw.hidden };
  if (op === "page-section") return { name: "节", read: raw => raw.section };
  if (op === "transition") return { name: "切换", read: raw => raw.transition };
  if (op === "page-for") return { name: "「给谁看」", read: raw => raw.for };
  if (op === "notes") return { name: "讲稿", read: raw => notesIn(raw, lang) };
  if (op === "look")
    return { name: "主题色和文字样式", read: raw => [raw.theme ?? null, raw.styles ?? null] };
  return { name: "版式", read: raw => raw.layout };
}

function noteSteps(root: string, doc: Doc, e: Edit): Step[] {
  const side = doc.raw[e.lang],
    next = e.value as Raw[];
  if (!isRaw(side)) throw new Conflict(`${doc.file} 没有${langName(e.lang)}，先让 AI 补上`);
  const now = notesIn(doc.raw, e.lang),
    was = new Set(now.flatMap(n => readersOf(n.for) ?? [])),
    versions = versionsOf(root, doc.langs),
    known = noteAudiences(versions);
  const lost = next
    .flatMap(n => readersOf(n.for) ?? [])
    .find(a => !was.has(a) && !known.includes(a));
  if (lost !== undefined)
    throw new Conflict(
      `没有哪个版本带着只给${readerNames(versions, [lost])}看的讲稿，标了哪个版本都看不到`,
    );
  if (same(now, next)) return [];
  return [turnStep(e.lang, side, "notes", next.length ? next : undefined)];
}

export function allThere(doc: Doc): void {
  const missing = doc.raw.hidden === true ? undefined : doc.langs.find(l => !isRaw(doc.raw[l]));
  if (missing !== undefined)
    throw new Conflict(
      `这一页没有${langName(missing)}，取消隐藏以后整份稿子拼不出来，先让 AI 补上`,
    );
}

export function stepsFor(root: string, doc: Doc, e: Edit, deck: Raw): Step[] {
  if (SHARING.includes(e.op) && variantIn(doc.file))
    throw new BadRequest("隐藏、节、切换、整页给谁看，一页的几个方案共用，file 要写页面文件");
  if (e.op === "layout") return layoutSteps(deck, doc, e);
  if (e.op === "transition") return transitionSteps(doc, e);
  if (e.op === "look") return lookSteps(doc, e);
  if (HIDES.includes(e.op)) return hideSteps(doc, e);
  if (e.op === "page-section") return sectionSteps(doc, e);
  if (e.op === "page-for") return markSteps(root, doc, e);
  if (!doc.langs.includes(e.lang)) throw new BadRequest(`lang 只能是 ${doc.langs.join("、")}`);
  if (e.op === "add") return addSteps(root, deck, doc, e);
  if (e.op === "paste") return pasteSteps(root, deck, doc, e);
  if (e.op === "notes") return noteSteps(root, doc, e);
  const block = blockIn(doc, e.lang, e.id);
  if (!block)
    throw new Conflict(`${label(doc.part, e.lang, e.id)} 不在了，等页面换上新内容再改`, doc.rev);
  if (block.keep !== undefined && e.op !== "delete")
    throw new Conflict("这是原件（模板里搬不过来的东西），只能删，不能挪、不能改");
  if (e.op === "for") return markSteps(root, doc, e);
  return stepsOf(root, doc, e, block, deck).filter(s => s.key === undefined || !same(s.old, s.new));
}
