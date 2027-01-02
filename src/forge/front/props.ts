import { cellsOf, refOf } from "./address.js";
import { commandButton, marks } from "./buttons.ts";
import {
  checkLater,
  fillable,
  fillWith,
  frame,
  hoverOn,
  kindOf,
  MIN,
  origin,
  own,
  round,
  select,
  selectLocked,
} from "./canvas.js";
import { chartFacts } from "./chart.ts";
import { type CommandId, perform, usable } from "./commands.ts";
import { act, opFor, pagesOn, rawOf } from "./doc.js";
import { el, keep, norm } from "./dom.js";
import { action } from "./fields.ts";
import { lockedButton, pictureOf, swatch } from "./float.ts";
import { type Held, held, heldKey, lockedBlock, type One, pickedBlocks } from "./held.ts";
import * as host from "./host.ts";
import { icon, type IconName } from "./icons.ts";
import { loadKit } from "./kit-list.ts";
import {
  ALIGNS,
  canRound,
  DASHES,
  edgePaint,
  isLine,
  listName,
  type Look,
  lookOf,
  setLook,
  styles,
  type Trait,
} from "./looks.ts";
import { languageName, pickVersion, versionName } from "./menus.ts";
import { say } from "./notice.ts";
import { notesSection, settleNote } from "./page-notes.ts";
import { chosen, followers, layerName, layoutHere } from "./pages.js";
import { type Paint, paintOfFill, paintOfText } from "./paint.ts";
import { lastBodyRow, parasOf, paraStep, rowStep, type Step, tableRows } from "./pieces.ts";
import { readersLabel } from "./readers.ts";
import { colourNow, commit, cur, plainOf, start, textOf, wordsOf } from "./text.js";
import { transitionLabel } from "./transitions.ts";
import { inMaster, ui } from "./ui.ts";
import { settleWeb, webWords } from "./webs.ts";
import { styleSets } from "./worn.ts";

type Block = HTMLElement;
const sheet: HTMLElement = el("div", "fe-props"),
  layers: HTMLElement = el("div", "fe-layers"),
  facts: HTMLElement = el("div", "fe-facts"),
  unfolded = new Set<string>();
const tops = new Map([
  [layers, 0],
  [facts, 0],
]);
sheet.append(layers, facts);
for (const list of tops.keys())
  list.addEventListener("scroll", () => tops.set(list, list.scrollTop));
let drawnFor = "",
  drawnOn = "",
  composing = false;
export let redrawing = false;
sheet.addEventListener("compositionstart", () => void (composing = true));
sheet.addEventListener("compositionend", () => {
  composing = false;
  draw();
});

export function drawFormat(into: HTMLElement): void {
  if (sheet.parentNode !== into) into.replaceChildren(sheet);
  draw();
}
const where = () =>
  [
    host.current().name,
    host.current().lang,
    inMaster(),
    host.current().index,
    host.version()?.id,
  ].join();
const blockNow = () =>
  `${where()}|${pickedBlocks()
    .map(node => node.dataset.id)
    .join()}`;
const keyNow = () => `${where()}|${heldKey(held())}|${chosen().length}`;
export function follow(moving?: readonly number[][]): void {
  if (ui.side !== "format" || !sheet.isConnected) return;
  if (keyNow() !== drawnFor) return draw();
  const now = held();
  if (now.is === "one") showGeometry(moving?.[0] ?? frame(now.node));
}

export function draw(): void {
  if (keyNow() !== drawnFor) {
    settleNote();
    settleWeb();
  } else if (composing) return;
  const key = keyNow(),
    on = blockNow(),
    again = key === drawnFor,
    now = factsOf(held());
  redrawing = true;
  layers.replaceChildren(...layerList());
  if (on === drawnOn) refill(facts, now);
  else facts.replaceChildren(...now);
  redrawing = false;
  drawnFor = key;
  drawnOn = on;
  for (const [list, top] of tops) list.scrollTop = again || list === layers ? top : 0;
  if (!again) layers.querySelector(".fe-layer.on")?.scrollIntoView({ block: "nearest" });
  marks();
}
type Field = HTMLElement & { value: string };
const wirings = new WeakMap<Element, (field: Field) => void>();
export function wired<T extends Field>(
  field: T,
  name: string,
  value: string,
  wire: (field: T) => void,
): T {
  field.dataset.field = name;
  field.value = field.dataset.was = value;
  wire(field);
  wirings.set(field, wire as (field: Field) => void);
  return field;
}
const fieldIn = (node: Node) =>
  (node instanceof Element
    ? node.matches("[data-field]")
      ? node
      : node.querySelector("[data-field]")
    : null) as Field | null;
function refill(box: Element, fresh: readonly Node[]): void {
  const old = new Map([...box.children].map(node => [fieldIn(node)?.dataset.field, node])),
    next = fresh.map(node => {
      const field = fieldIn(node),
        same = field && old.get(field.dataset.field);
      return same ? renew(same, node as Element) : node;
    });
  for (const node of [...box.childNodes]) if (!next.includes(node)) node.remove();
  let at = box.firstChild;
  for (const node of next) {
    if (node === at) at = at.nextSibling;
    else box.insertBefore(node, at);
  }
}
function renew(old: Element, fresh: Element): Element {
  if (old === fieldIn(old)) renewField(old as Field, fresh as Field);
  else {
    old.className = fresh.className;
    refill(old, [...fresh.childNodes]);
  }
  return old;
}
function renewField(old: Field, fresh: Field): void {
  const here = old === document.activeElement,
    typed = here && old.value !== old.dataset.was;
  if (typed && old.matches(".fe-web-words")) return;
  old.dataset.was = fresh.dataset.was;
  wirings.get(fresh)!(old);
  if (!typed && old.value !== fresh.value) old.value = fresh.value;
  if (here && old instanceof HTMLInputElement && old.value === old.dataset.was) old.select();
}

export const part = (tag: string, look: string, ...inside: (Node | string)[]) => {
  const node: HTMLElement = el(tag, look);
  node.append(...inside);
  return node;
};
export function section(name: string, rows: readonly Node[], corner?: Node): HTMLElement {
  return part("section", "fe-sec", part("h4", "", name, ...(corner ? [corner] : [])), ...rows);
}
export const row = (label: string, ...inside: Node[]) =>
  part("div", "fe-row", el("span", "", label), ...inside);
const said = (text: string) => el("span", "fe-value", text);
export const segment = (...buttons: HTMLElement[]) => part("div", "fe-seg", ...buttons);
const field = (id: CommandId, text: string, ...before: Node[]) => {
  const button = commandButton(id, "text", text, "fe-field");
  button.prepend(...before);
  return button;
};
export function choice(
  id: CommandId | null,
  name: string,
  on: boolean,
  run: () => void,
  face?: IconName,
): HTMLElement {
  const button = el("button", `fe-choice${on ? " on" : ""}`, face ? "" : name) as HTMLButtonElement;
  if (face) button.append(icon(face));
  button.type = "button";
  button.title = name;
  if (id) button.dataset.cmd = id;
  button.onmousedown = e => e.preventDefault();
  button.onclick = () => void (on || run());
  return button;
}

const isBlock = (node: Element): node is Block =>
  node.matches(".b[data-id]") && node.getClientRects().length > 0;
const LAYER_ICONS: Readonly<Record<string, IconName>> = {
  tbox: "words",
  image: "image",
  html: "window",
  table: "table",
  chart: "chart",
  line: "minus",
};
const LAYER_NAMES: Readonly<Record<string, string>> = {
  image: "图片",
  html: "网页块",
  table: "表格",
  chart: "图表",
  line: "线",
  group: "组",
  keep: "原件",
  rect: "矩形",
};
const kidsOf = (node: Element) =>
  kindOf(node) === "group" ? [...node.children].filter(isBlock) : [];
function nameOf(node: Element): string {
  const unit = kindOf(node) === "table" ? null : node.querySelector(":scope > .tb"),
    read = (unit: Element) =>
      [...unit.querySelectorAll(".p")].map(textOf).filter(Boolean).join(" ") || textOf(unit);
  if (unit?.querySelector("[data-field]") && !unit.textContent!.replace(/[‹#›\d\s]/g, ""))
    return "页码";
  const words = unit
    ? read(unit)
    : kidsOf(node)
        .map(kid => kid.querySelector(".tb"))
        .filter(kid => kid !== null)
        .map(read)
        .filter(Boolean)
        .slice(0, 2)
        .join(" ");
  return words || LAYER_NAMES[kindOf(node) ?? ""] || "形状";
}
function layerList(): Node[] {
  const page = host.current().el,
    blocks = [...page.children].filter(isBlock),
    own = blocks.filter(node => !node.hasAttribute("data-master")),
    under = blocks.filter(node => node.hasAttribute("data-master"));
  const layouts = [...new Set(under.map(node => node.getAttribute("data-layout")))].sort((a, b) =>
    a === null ? 1 : b === null ? -1 : 0,
  );
  const locked = lockedBlock(),
    picks = locked ? [locked] : pickedBlocks();
  const rows = (nodes: readonly Block[]) => nodes.flatMap(node => layerRows(node, picks, false));
  return [
    el("h4", "", "图层"),
    ...rows(own),
    ...(inMaster()
      ? []
      : layouts.flatMap(layout => [
          el("h4", "", layout === null ? "母版" : `版式「${layout}」`),
          ...rows(under.filter(node => node.getAttribute("data-layout") === layout)),
        ])),
  ];
}
function layerRows(node: Block, picks: readonly Element[], inside: boolean): Node[] {
  const id = node.dataset.id!,
    kids = kidsOf(node),
    fold = `${where()}|${id}`,
    open =
      kids.length > 0 &&
      (unfolded.has(fold) || picks.some(pick => pick !== node && node.contains(pick)));
  const locked = node.hasAttribute("data-master"),
    line = part(
      "button",
      `fe-layer${inside ? " fe-kid" : ""}${picks.includes(node) ? " on" : ""}`,
      icon(LAYER_ICONS[kindOf(node) ?? ""] ?? "square"),
      el("span", "", nameOf(node)),
    ) as HTMLButtonElement;
  line.type = "button";
  line.dataset.of = id;
  if (kids.length) {
    const turn = part("i", `fe-fold${open ? " open" : ""}`, icon("caret"));
    turn.onclick = e => {
      e.stopPropagation();
      if (!unfolded.delete(fold)) unfolded.add(fold);
      draw();
    };
    line.append(turn);
  }
  if (locked) line.append(icon("lock"));
  line.onmousedown = e => e.preventDefault();
  line.onmouseenter = () => hoverOn(node);
  line.onmouseleave = () => hoverOn(null);
  line.onclick = e => {
    commit();
    const others = pickedBlocks();
    if (locked) selectLocked(node);
    else
      select(
        !e.shiftKey
          ? [node]
          : others.includes(node)
            ? others.filter(other => other !== node)
            : [...others, node],
      );
  };
  line.ondblclick = () => {
    if (!locked && usable("text-edit-enter")) start(wordsOf(node));
  };
  return [line, ...(open ? kids.flatMap(kid => layerRows(kid, picks, true)) : [])];
}
export function markLayer(node: Element | null): void {
  for (const line of layers.querySelectorAll<HTMLElement>(".fe-layer"))
    line.classList.toggle("fe-hot", !!node && line.dataset.of === node.getAttribute("data-id"));
}

function factsOf(now: Held): Node[] {
  switch (now.is) {
    case "nothing":
      return inMaster()
        ? [layerFacts()]
        : [
            pageFacts(),
            ...(chosen().length > 1 || !host.versionHasNotes() ? [] : [notesSection()]),
            deckFacts(),
          ];
    case "locked":
      return [
        notice(
          now.layout === null
            ? "这是母版里的，每一页都有"
            : `这是版式「${now.layout}」里的，用它的页都有`,
          lockedButton(now.layout),
        ),
      ];
    case "kept":
      return [
        notice(
          "这是从模板搬来的原件，只能删",
          commandButton("block-delete", "text", "删掉", "fe-main"),
        ),
      ];
    case "several":
      return [
        arranging(),
        ...(fillable(now.nodes).length === now.nodes.length ? [filling(now.nodes)] : []),
        marking(),
      ];
    case "one":
      return oneFacts(now);
  }
}
const readers = () => field("audience-mark", readersLabel(), icon("eye"));
const marking = () => section("给谁看", [], readers());
const notice = (text: string, button: HTMLElement) =>
  part("div", "fe-note", el("p", "", text), button);

function layerFacts(): HTMLElement {
  const { el: layer } = host.current(),
    layout = layer.getAttribute("data-layer") === "layout",
    on: number[] = layout ? pagesOn(layer.getAttribute("data-name")) : [],
    all = followers(layer);
  const rows = [
    row("名字", said(layerName(layer))),
    row("在用的页", said(layout ? (on.length ? `第 ${on.join("、")} 页` : "还没有") : `${all} 页`)),
  ];
  const acts = part(
    "div",
    "fe-acts",
    commandButton("layout-rename", "text", "改名"),
    commandButton("layout-duplicate", "text", "复制"),
    commandButton("layout-delete", "text", "删除"),
  );
  return section(layout ? "版式" : "母版", layout ? [...rows, acts] : rows);
}
function pageFacts(): HTMLElement {
  const { index, name } = host.current(),
    count = chosen().length,
    layout = field("page-layout-menu", layoutHere() ?? "不用版式"),
    hide = commandButton("page-hide", "bare", "", "fe-switch");
  layout.append(icon("caret"));
  hide.title = count > 1 ? "放映和导出时跳过这几页" : "放映和导出时跳过这一页";
  const rows = [
    ...(count > 1 ? [] : [row("名字", said(name ?? "")), row("版式", layout)]),
    row("切换", field("page-transition-menu", transitionLabel())),
    row("给谁看", readers()),
    row("隐藏", hide),
  ];
  return section(
    count > 1 ? `这 ${count} 页` : "这一页",
    rows,
    el("em", "", `第 ${index + 1} 页，共 ${host.list().length} 页`),
  );
}
function styleSet(button: HTMLElement, colour: string): HTMLElement {
  button.prepend(swatch(colour));
  return button;
}
function deckFacts(): HTMLElement {
  const { index, lang } = host.current(),
    { langs } = host.deck,
    versions = host.versions(),
    now = host.version(),
    sets = styleSets();
  return section("整份稿", [
    ...(langs.length > 1
      ? [
          row(
            "语言",
            segment(
              ...langs.map(other =>
                choice("lang-switch", languageName(other), other === lang, () =>
                  host.show(index, other),
                ),
              ),
            ),
          ),
        ]
      : []),
    ...(versions.length > 1
      ? [
          row(
            "看哪一版",
            segment(
              ...versions.map(version =>
                choice("audience-switch", versionName(version), version.id === now?.id, () =>
                  pickVersion(version.id),
                ),
              ),
            ),
          ),
        ]
      : []),
    ...(sets.length
      ? [
          row(
            "风格",
            segment(
              ...sets.map(({ title, colors, on, put }) =>
                styleSet(choice(null, title, on, put), colors.accent1!),
              ),
            ),
          ),
        ]
      : []),
  ]);
}

const pressable = (...ids: CommandId[]) => segment(...ids.map(id => commandButton(id, "icon")));
const arranging = () =>
  section("排列", [
    row("对齐", pressable("align-left", "align-center-x", "align-right")),
    row("", pressable("align-top", "align-center-y", "align-bottom")),
    row("等距", pressable("distribute-x", "distribute-y")),
  ]);
function colourPick(
  id: CommandId,
  { css, label }: Paint,
  set: (colour: string) => void,
): HTMLElement {
  const custom = el("input") as HTMLInputElement,
    rainbow = part("label", "fe-rainbow", custom);
  custom.type = "color";
  custom.value = /^#[\da-f]{6}$/i.test(css) ? css.toLowerCase() : "#ffffff";
  custom.onchange = () => {
    if (!redrawing) set(custom.value.toUpperCase());
  };
  rainbow.title = "自己挑一个颜色";
  return part("div", "fe-pick", field(id, label, swatch(css)), rainbow);
}
const filling = (nodes: readonly Element[], ...rows: Node[]) =>
  section("填充和外观", [
    row(
      "填充",
      colourPick("fill-menu", paintOfFill(rawOf(nodes[0]!)?.fill), colour =>
        fillWith(nodes, colour),
      ),
    ),
    ...rows,
  ]);
function numbered(
  node: Element,
  label: string,
  key: Trait,
  now: number | undefined,
  range: Range = {},
): HTMLElement {
  return row(
    label,
    number(key, label, now, value => setLook(node, key, value), { digits: 2, ...range }),
  );
}
const cornering = (node: Element, { radius }: Look) =>
  canRound(node) ? [numbered(node, "圆角", "corner_radius", radius, { least: 0 })] : [];
const fading = (node: Element, { opacity }: Look) =>
  row(
    "透明度",
    number("opacity", "透明度", opacity * 100, value => setLook(node, "opacity", value / 100), {
      least: 0,
      most: 100,
      unit: "%",
      digits: 0,
    }),
  );
const edging = (node: Element, { stroke, width, dash }: Look) => [
  row(
    isLine(node) ? "颜色" : "边线",
    colourPick("stroke-menu", edgePaint(stroke), colour => setLook(node, "stroke", colour)),
  ),
  numbered(node, "粗细", "line_width", width, { least: 0.1, most: 1584 }),
  row(
    "虚实",
    segment(
      ...DASHES.map(([value, face, name]) =>
        choice(null, name, dash === value, () => setLook(node, "dash", value), face),
      ),
    ),
  ),
];
export function focusFill(): void {
  const custom = facts.querySelector<HTMLInputElement>(".fe-rainbow input");
  custom?.scrollIntoView({ block: "center" });
  custom?.focus();
  try {
    custom?.showPicker();
  } catch {}
}
function lettering(
  node: Element,
  { style, size, align, spacing, list }: Look,
  words: boolean,
  cell: boolean,
): HTMLElement {
  const { css, label } = paintOfText(colourNow()),
    fixed = typeof spacing === "string";
  const marked = words
    ? [
        row("样式", pressable("text-bold", "text-italic", "text-underline", "text-superscript")),
        row("颜色", field("text-color-menu", label, swatch(css))),
      ]
    : [];
  if (cell) return section("文本", marked);
  return section("文本", [
    ...(Object.keys(styles()).length
      ? [row("文本样式", field("text-style-menu", style ?? (style === null ? "没用样式" : "")))]
      : []),
    numbered(node, "字号", "font_size", size, SIZES),
    ...marked,
    row(
      "对齐",
      segment(
        ...ALIGNS.map(([value, face, name]) =>
          choice(
            "text-align-menu",
            name,
            align === value,
            () => setLook(node, "alignment", value),
            face,
          ),
        ),
      ),
    ),
    row(
      "行距",
      number(
        "line_spacing",
        "行距",
        fixed ? parseFloat(spacing) : spacing,
        value => setLook(node, "line_spacing", fixed ? `${value}pt` : value),
        { digits: 2, ...(fixed ? { least: 1 } : { least: 0.1, most: 100, unit: "倍", step: 0.1 }) },
      ),
    ),
    row("列表", field("text-list-menu", listName(list))),
  ]);
}
const SIZES: Range = { least: 1, most: 4000 };

type Listing = {
  readonly name: string;
  readonly unit: string;
  readonly items: readonly unknown[];
  readonly add: number;
  readonly step: (step: Step, at: number, more?: { value?: unknown; to?: number }) => void;
};
function brief(value: unknown): string {
  const cells: unknown[] | null = cellsOf(value);
  return cells
    ? cells
        .map(cell => norm(plainOf(cell)))
        .filter(Boolean)
        .join("，") || "空的"
    : norm(plainOf(value)) || "空的";
}
function listing({ name, unit, items, add, step }: Listing): HTMLElement {
  const lines = items.map((value, at) =>
    part(
      "div",
      "fe-item",
      el("i", "", `${at + 1}`),
      el("span", "", brief(value)),
      part(
        "span",
        "fe-steps",
        keep(
          action(
            icon("up"),
            () => (at ? step("move", at, { to: at - 1 }) : say("已经在最上面了")),
            "上移",
            "fe-square",
          ),
        ),
        keep(
          action(
            icon("down"),
            () =>
              at < items.length - 1 ? step("move", at, { to: at + 1 }) : say("已经在最下面了"),
            "下移",
            "fe-square",
          ),
        ),
        keep(
          action(
            icon("copy"),
            () => step("add", at + 1, { value }),
            `在下面复制一${unit}`,
            "fe-square",
          ),
        ),
        keep(action(icon("bin"), () => step("del", at), `删掉这一${unit}`, "fe-square")),
      ),
    ),
  );
  return section(
    name,
    [part("div", "fe-items", ...lines)],
    keep(action(icon("plus"), () => step("add", add), `加一${unit}`, "fe-square")),
  );
}
function running(node: Block): HTMLElement {
  const { html = "", poster } = (rawOf(node) ?? {}) as { html?: string; poster?: string },
    file = said(html.slice(html.lastIndexOf("/") + 1)),
    drawn = node.querySelector("img") !== null;
  const still = field(
    "image-replace-button",
    poster ? "自己挑的" : drawn ? "自动截的" : "挑一张图",
    ...(drawn ? [pictureOf(node)] : []),
  );
  file.title = html;
  still.title = "放映以外的地方，用这张图代替网页。点这里换一张";
  return section("网页块", [
    row("网页", file),
    row(
      "静止图",
      poster ? part("div", "fe-pick", still, commandButton("web-still-remove", "icon")) : still,
    ),
    ...(poster || drawn
      ? []
      : [el("p", "fe-remark", "存好后自动截一张。截不成，PPTX 和 PDF 里是一个虚线框")]),
    ...webWords(node, poster !== undefined),
  ]);
}
function oneFacts({ node, kind, words, list, typing }: One): Node[] {
  const paras = words && kind !== "table" ? parasOf(node) : [],
    look = lookOf(node),
    written = kind !== "table" && (words || kind === "words");
  return [
    ...(written || typing === "cell"
      ? [lettering(node, look, !!words || typing === "cell", typing === "cell")]
      : []),
    ...(paras.length
      ? [
          listing({
            name: list ? "列表" : "段落",
            unit: list ? "条" : "段",
            items: paras,
            add: paras.length,
            step: (step, at, more) => paraStep(node, step, at, more),
          }),
        ]
      : []),
    ...(kind === "table"
      ? [
          section("表格", [numbered(node, "字号", "font_size", look.size, SIZES)]),
          listing({
            name: "行",
            unit: "行",
            items: tableRows(node),
            add: lastBodyRow(node) + 1,
            step: (step, at, more) => rowStep(node, step, at, more),
          }),
        ]
      : []),
    ...(kind === "image"
      ? [
          section("图片", [
            row("图片", field("image-replace-button", "换一张图", pictureOf(node))),
            ...cornering(node, look),
            fading(node, look),
          ]),
        ]
      : []),
    ...(kindOf(node) === "html" ? [running(node)] : []),
    ...(kindOf(node) === "chart" ? chartFacts(node) : []),
    ...(isLine(node) ? [section("线", [...edging(node, look), fading(node, look)])] : []),
    ...(fillable([node]).length
      ? [filling([node], ...cornering(node, look), fading(node, look), ...edging(node, look))]
      : []),
    geometry(node),
    marking(),
  ];
}

const SIDES = [
  ["x", "横"],
  ["y", "竖"],
  ["w", "宽"],
  ["h", "高"],
] as const;
const shown = (value: number, digits = 1) => `${Math.round(value * 10 ** digits) / 10 ** digits}`;
function geometry(node: Block): HTMLElement {
  const box: number[] = frame(node) ?? [0, 0, 0, 0],
    inputs = SIDES.map(([name, label], side) => {
      const field = number(name, label, box[side]!, value => resize(node, side, value), {
        least: side < 2 ? -Infinity : isLine(node) && box[5 - side]! > 0 ? 0 : MIN,
      });
      field.prepend(el("em", "", label));
      return field;
    });
  return section("位置和大小", [
    row("位置", part("div", "fe-two", inputs[0]!, inputs[1]!)),
    row("大小", part("div", "fe-two", inputs[2]!, inputs[3]!)),
  ]);
}
function resize(node: Block, side: number, value: number): void {
  const to = own(node);
  to[side] = value - (side < 2 ? origin(node)[side]! : 0);
  if (act([opFor(node, "bbox", { value: round(to) })])) checkLater([refOf(node)]);
  else draw();
}
type Range = {
  readonly least?: number;
  readonly most?: number;
  readonly unit?: string;
  readonly step?: number;
  readonly digits?: number;
};
function number(
  name: string,
  label: string,
  now: number | undefined,
  set: (value: number) => void,
  { least = -Infinity, most = Infinity, unit = "磅", step = 1, digits = 1 }: Range,
): HTMLElement {
  const input = wired(
    el("input") as HTMLInputElement,
    name,
    now === undefined ? "" : shown(now, digits),
    input => {
      const put = (value: number) => {
        if (!Number.isFinite(value) || value < least || value > most)
          input.value = input.dataset.was!;
        else if (input.dataset.was === "" || value !== +input.dataset.was!) set(value);
      };
      input.onfocus = () => input.select();
      input.onchange = () => {
        if (!redrawing) put(input.value.trim() === "" ? NaN : +input.value);
      };
      input.onkeydown = e => {
        if (e.key === "Enter") return input.blur();
        if (undoneFrom(input, e)) return;
        const by = { ArrowUp: 1, ArrowDown: -1 }[e.key];
        if (!by) return;
        e.preventDefault();
        if (input.value.trim() === "" || !Number.isFinite(+input.value)) return;
        const next = +shown(+input.value + by * step * (e.shiftKey ? 10 : 1), digits);
        input.value = `${next}`;
        put(next);
      };
    },
  );
  input.inputMode = "decimal";
  input.setAttribute("aria-label", `${label}（${unit}）`);
  return part("label", "fe-field", input, el("em", "", unit));
}
export function undoneFrom(field: Field, e: KeyboardEvent): boolean {
  if (!/^z$/i.test(e.key) || !(e.metaKey || e.ctrlKey) || field.value !== field.dataset.was)
    return false;
  e.preventDefault();
  perform(e.shiftKey ? "redo" : "undo");
  return true;
}
export function leaveField(field: HTMLElement): void {
  if (field.matches("input,.fe-web-words") && field.dataset.was !== undefined)
    (field as Field).value = field.dataset.was;
  field.blur();
}
function showGeometry(box: readonly number[] | null): void {
  SIDES.forEach(([name], side) => {
    const input = facts.querySelector<HTMLInputElement>(`[data-field=${name}]`);
    if (box && input && input !== document.activeElement)
      input.value = input.dataset.was = shown(box[side]!);
  });
}

export function mountProps(): void {
  void loadKit().then(() => ui.side === "format" && sheet.isConnected && draw());
  document.addEventListener(
    "deck:dirty",
    () => ui.side === "format" && sheet.isConnected && draw(),
  );
  document.addEventListener(
    "selectionchange",
    () => cur && ui.side === "format" && sheet.isConnected && showColour(),
  );
}
function showColour(): void {
  const button = facts.querySelector<HTMLElement>("[data-cmd=text-color-menu]"),
    { css, label } = paintOfText(colourNow());
  if (!button) return;
  button.querySelector<HTMLElement>(".fe-dot")!.style.background = css;
  button.querySelector(".fe-face")!.textContent = label;
}
