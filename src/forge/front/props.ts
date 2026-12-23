import { cellsOf, refOf } from "./address.js";
import { commandButton, marks } from "./buttons.ts";
import { checkLater, fillable, fillWith, frame, hoverOn, kindOf, origin, own, round, select, selectLocked } from "./canvas.js";
import { type CommandId, perform, usable } from "./commands.ts";
import { act, opFor, pagesOn, rawOf } from "./doc.js";
import { el, norm } from "./dom.js";
import { lockedButton, pictureOf, swatch } from "./float.ts";
import { type Held, held, heldKey, lockedBlock, type One, pickedBlocks } from "./held.ts";
import * as host from "./host.ts";
import { icon, type IconName } from "./icons.ts";
import { languageName, pickVersion, versionName } from "./menus.ts";
import { say } from "./notice.ts";
import { chosen, followers, layerName, layoutHere, whoName } from "./pages.js";
import { paintOfFill, paintOfText } from "./paint.ts";
import { lastBodyRow, parasOf, paraStep, rowStep, type Step, tableRows } from "./pieces.ts";
import { colourNow, commit, cur, plainOf, start, textOf, wordsOf } from "./text.js";
import { inMaster, ui } from "./ui.ts";

type Block = HTMLElement;
const sheet: HTMLElement = el("div", "fe-props"), layers: HTMLElement = el("div", "fe-layers"), facts: HTMLElement = el("div", "fe-facts"), unfolded = new Set<string>();
const tops = new Map([[layers, 0], [facts, 0]]);
sheet.append(layers, facts);
for (const list of tops.keys()) list.addEventListener("scroll", () => tops.set(list, list.scrollTop));
let drawnFor = "", redrawing = false, lately: Element | null = null;
sheet.addEventListener("focusin", (e: FocusEvent) => void (lately = e.target as Element));
sheet.addEventListener("focusout", () => setTimeout(() => sheet.contains(document.activeElement) || (lately = null), 0));

export function drawFormat(into: HTMLElement): void {
  into.append(sheet);
  draw(lately);
}
const where = () => [host.current().name, host.current().lang, inMaster(), host.current().index].join();
const keyNow = () => `${where()}|${heldKey(held())}|${chosen().length}`;
export function follow(moving?: readonly number[][]): void {
  if (ui.side !== "format" || !sheet.isConnected) return;
  if (keyNow() !== drawnFor) return draw();
  const now = held();
  if (now.is === "one") showGeometry(moving?.[0] ?? frame(now.node));
}

function draw(at = document.activeElement): void {
  const key = keyNow(), again = key === drawnFor, field = again ? fieldHeld(at) : null;
  redrawing = true;
  layers.replaceChildren(...layerList());
  facts.replaceChildren(...factsOf(held()));
  redrawing = false;
  drawnFor = key;
  for (const [list, top] of tops) list.scrollTop = again || list === layers ? top : 0;
  if (!again) layers.querySelector(".fe-layer.on")?.scrollIntoView({ block: "nearest" });
  field?.();
  marks();
}
function fieldHeld(at: Element | null): (() => void) | null {
  if (!(at instanceof HTMLInputElement) || !at.dataset.field) return null;
  const { value } = at, { field, was } = at.dataset;
  return () => {
    const fresh = facts.querySelector<HTMLInputElement>(`[data-field=${field}]`);
    fresh?.focus();
    if (fresh && value !== was) fresh.value = value;
    else fresh?.select();
  };
}

const part = (tag: string, look: string, ...inside: (Node | string)[]) => {
  const node: HTMLElement = el(tag, look);
  node.append(...inside);
  return node;
};
function section(name: string, rows: readonly Node[], corner?: Node): HTMLElement {
  return part("section", "fe-sec", part("h4", "", name, ...(corner ? [corner] : [])), ...rows);
}
const row = (label: string, ...inside: Node[]) => part("div", "fe-row", el("span", "", label), ...inside);
const said = (text: string) => el("span", "fe-value", text);
const segment = (...buttons: HTMLElement[]) => part("div", "fe-seg", ...buttons);
const field = (id: CommandId, text: string, ...before: Node[]) => {
  const button = commandButton(id, "text", text, "fe-field");
  button.prepend(...before);
  return button;
};
function choice(id: CommandId, name: string, on: boolean, run: () => void): HTMLElement {
  const button = el("button", `fe-choice${on ? " on" : ""}`, name) as HTMLButtonElement;
  button.type = "button";
  button.title = name;
  button.dataset.cmd = id;
  button.onclick = () => void (on || run());
  return button;
}
const symbol = (name: IconName, title: string, run: () => void) => {
  const button = el("button", "fe-b fe-square") as HTMLButtonElement;
  button.type = "button";
  button.title = title;
  button.append(icon(name));
  button.onmousedown = e => e.preventDefault();
  button.onclick = run;
  return button;
};

const isBlock = (node: Element): node is Block => node.matches(".b[data-id]") && node.getClientRects().length > 0;
const LAYER_ICONS: Readonly<Record<string, IconName>> = { tbox: "words", image: "image", table: "table", chart: "chart", line: "minus" };
const LAYER_NAMES: Readonly<Record<string, string>> = { image: "图片", table: "表格", chart: "图表", line: "线", group: "组", keep: "原件", rect: "矩形" };
const kidsOf = (node: Element) => (kindOf(node) === "group" ? [...node.children].filter(isBlock) : []);
function nameOf(node: Element): string {
  const unit = kindOf(node) === "table" ? null : node.querySelector(":scope > .tb"), read = (unit: Element) => [...unit.querySelectorAll(".p")].map(textOf).filter(Boolean).join(" ") || textOf(unit);
  if (unit?.querySelector("[data-field]") && !unit.textContent!.replace(/[‹#›\d\s]/g, "")) return "页码";
  const words = unit ? read(unit) : kidsOf(node).map(kid => kid.querySelector(".tb")).filter(kid => kid !== null).map(read).filter(Boolean).slice(0, 2).join(" ");
  return words || LAYER_NAMES[kindOf(node) ?? ""] || "形状";
}
function layerList(): Node[] {
  const page = host.current().el, blocks = [...page.children].filter(isBlock), own = blocks.filter(node => !node.hasAttribute("data-master")), under = blocks.filter(node => node.hasAttribute("data-master"));
  const layouts = [...new Set(under.map(node => node.getAttribute("data-layout")))].sort((a, b) => (a === null ? 1 : b === null ? -1 : 0));
  const locked = lockedBlock(), picks = locked ? [locked] : pickedBlocks();
  const rows = (nodes: readonly Block[]) => nodes.flatMap(node => layerRows(node, picks, false));
  return [el("h4", "", "图层"), ...rows(own), ...(inMaster() ? [] : layouts.flatMap(layout => [el("h4", "", layout === null ? "母版" : `版式「${layout}」`), ...rows(under.filter(node => node.getAttribute("data-layout") === layout))]))];
}
function layerRows(node: Block, picks: readonly Element[], inside: boolean): Node[] {
  const id = node.dataset.id!, kids = kidsOf(node), fold = `${where()}|${id}`, open = kids.length > 0 && (unfolded.has(fold) || picks.some(pick => pick !== node && node.contains(pick)));
  const locked = node.hasAttribute("data-master"), line = part("button", `fe-layer${inside ? " fe-kid" : ""}${picks.includes(node) ? " on" : ""}`, icon(LAYER_ICONS[kindOf(node) ?? ""] ?? "square"), el("span", "", nameOf(node))) as HTMLButtonElement;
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
    if (cur) commit();
    const others = pickedBlocks();
    if (locked) selectLocked(node);
    else select(!e.shiftKey ? [node] : others.includes(node) ? others.filter(other => other !== node) : [...others, node]);
  };
  line.ondblclick = () => {
    if (!locked && usable("text-edit-enter")) start(wordsOf(node));
  };
  return [line, ...(open ? kids.flatMap(kid => layerRows(kid, picks, true)) : [])];
}
export function markLayer(node: Element | null): void {
  for (const line of layers.querySelectorAll<HTMLElement>(".fe-layer")) line.classList.toggle("fe-hot", !!node && line.dataset.of === node.getAttribute("data-id"));
}

function factsOf(now: Held): Node[] {
  switch (now.is) {
    case "nothing":
      return inMaster() ? [layerFacts()] : [pageFacts(), deckFacts()];
    case "locked":
      return [notice(now.layout === null ? "这是母版里的，每一页都有" : `这是版式「${now.layout}」里的，用它的页都有`, lockedButton(now.layout))];
    case "kept":
      return [notice("这是从模板搬来的原件，只能删", commandButton("block-delete", "text", "删掉", "fe-main"))];
    case "several":
      return [arranging(), ...(fillable(now.nodes).length === now.nodes.length ? [filling(now.nodes)] : [])];
    case "one":
      return oneFacts(now);
  }
}
const notice = (text: string, button: HTMLElement) => part("div", "fe-note", el("p", "", text), button);

function layerFacts(): HTMLElement {
  const { el: layer } = host.current(), layout = layer.getAttribute("data-layer") === "layout", on: number[] = layout ? pagesOn(layer.getAttribute("data-name")) : [], all = followers(layer);
  const rows = [row("名字", said(layerName(layer))), row("在用的页", said(layout ? (on.length ? `第 ${on.join("、")} 页` : "还没有") : `${all} 页`))];
  const acts = part("div", "fe-acts", commandButton("layout-rename", "text", "改名"), commandButton("layout-duplicate", "text", "复制"), commandButton("layout-delete", "text", "删除"));
  return section(layout ? "版式" : "母版", layout ? [...rows, acts] : rows);
}
function pageFacts(): HTMLElement {
  const { index, name, el: page } = host.current(), count = chosen().length, readers = page.getAttribute("data-page-for"), layout = field("page-layout-menu", layoutHere() ?? "不用版式"), hide = commandButton("page-hide", "bare", "", "fe-switch");
  layout.append(icon("caret"));
  hide.title = count > 1 ? "放映和导出时跳过这几页" : "放映和导出时跳过这一页";
  const notes = part("div", "fe-notes");
  notes.innerHTML = host.notesHere();
  const rows = [
    ...(count > 1 ? [] : [row("名字", said(name ?? "")), row("版式", layout), row("给谁看", said(readers ? `只给${whoName(readers.split(" "))}` : "都能看"))]),
    row("隐藏", hide),
    ...(count > 1 || !host.versionHasNotes() ? [] : [row("讲稿", notes.textContent!.trim() ? notes : said("没写"))]),
  ];
  return section(count > 1 ? `这 ${count} 页` : "这一页", rows, el("em", "", `第 ${index + 1} 页，共 ${host.list().length} 页`));
}
function deckFacts(): HTMLElement {
  const { index, lang } = host.current(), { langs } = host.deck, versions = host.versions(), now = host.version();
  return section("整份稿", [
    ...(langs.length > 1 ? [row("语言", segment(...langs.map(other => choice("lang-switch", languageName(other), other === lang, () => host.show(index, other)))))] : []),
    ...(versions.length > 1 ? [row("看哪一版", segment(...versions.map(version => choice("audience-switch", versionName(version), version.id === now?.id, () => pickVersion(version.id)))))] : []),
  ]);
}

const pressable = (...ids: CommandId[]) => segment(...ids.map(id => commandButton(id, "icon")));
const arranging = () => section("排列", [row("对齐", pressable("align-left", "align-center-x", "align-right")), row("", pressable("align-top", "align-center-y", "align-bottom")), row("等距", pressable("distribute-x", "distribute-y"))]);
function filling(nodes: readonly Element[]): HTMLElement {
  const { css, label } = paintOfFill(rawOf(nodes[0]!)?.fill), custom = el("input") as HTMLInputElement, rainbow = part("label", "fe-rainbow", custom);
  custom.type = "color";
  custom.value = /^#[\da-f]{6}$/i.test(css) ? css.toLowerCase() : "#ffffff";
  custom.onchange = () => {
    if (!redrawing) fillWith(nodes, custom.value.toUpperCase());
  };
  rainbow.title = "自己挑一个颜色";
  return section("填充和外观", [row("填充", part("div", "fe-pick", field("fill-menu", label, swatch(css)), rainbow))]);
}
export function focusFill(): void {
  const custom = facts.querySelector<HTMLInputElement>(".fe-rainbow input");
  custom?.scrollIntoView({ block: "center" });
  custom?.focus();
  try {
    custom?.showPicker();
  } catch {}
}
function lettering(): HTMLElement {
  const { css, label } = paintOfText(colourNow());
  return section("文本", [row("样式", pressable("text-bold", "text-italic", "text-underline", "text-superscript")), row("颜色", field("text-color-menu", label, swatch(css)))]);
}

type Listing = { readonly name: string; readonly unit: string; readonly items: readonly unknown[]; readonly add: number; readonly step: (step: Step, at: number, more?: { value?: unknown; to?: number }) => void };
function brief(value: unknown): string {
  const cells: unknown[] | null = cellsOf(value);
  return cells ? cells.map(cell => norm(plainOf(cell))).filter(Boolean).join("，") || "空的" : norm(plainOf(value)) || "空的";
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
        symbol("up", "上移", () => (at ? step("move", at, { to: at - 1 }) : say("已经在最上面了"))),
        symbol("down", "下移", () => (at < items.length - 1 ? step("move", at, { to: at + 1 }) : say("已经在最下面了"))),
        symbol("copy", `在下面复制一${unit}`, () => step("add", at + 1, { value })),
        symbol("bin", `删掉这一${unit}`, () => step("del", at)),
      ),
    ),
  );
  return section(name, [part("div", "fe-items", ...lines)], symbol("plus", `加一${unit}`, () => step("add", add)));
}
function oneFacts({ node, kind, words, list, typing }: One): Node[] {
  const paras = words && kind !== "table" ? parasOf(node) : [];
  return [
    ...(words || typing === "cell" ? [lettering()] : []),
    ...(paras.length ? [listing({ name: list ? "列表" : "段落", unit: list ? "条" : "段", items: paras, add: paras.length, step: (step, at, more) => paraStep(node, step, at, more) })] : []),
    ...(kind === "table" ? [listing({ name: "行", unit: "行", items: tableRows(node), add: lastBodyRow(node) + 1, step: (step, at, more) => rowStep(node, step, at, more) })] : []),
    ...(kind === "image" ? [section("图片", [row("图片", field("image-replace-button", "换一张图", pictureOf(node)))])] : []),
    ...(fillable([node]).length ? [filling([node])] : []),
    geometry(node),
  ];
}

const SIDES = [["x", "横"], ["y", "竖"], ["w", "宽"], ["h", "高"]] as const;
const shown = (value: number) => `${Math.round(value * 10) / 10}`;
function geometry(node: Block): HTMLElement {
  const box: number[] = frame(node) ?? [0, 0, 0, 0], inputs = SIDES.map(([name, label], side) => number(name, label, box[side]!, value => resize(node, side, value)));
  return section("位置和大小", [row("位置", part("div", "fe-two", inputs[0]!, inputs[1]!)), row("大小", part("div", "fe-two", inputs[2]!, inputs[3]!))]);
}
function resize(node: Block, side: number, value: number): void {
  const to = own(node);
  to[side] = value - (side < 2 ? origin(node)[side]! : 0);
  act([opFor(node, "bbox", { value: round(to) })]);
  checkLater([refOf(node)]);
}
function number(name: string, label: string, now: number, set: (value: number) => void): HTMLElement {
  const input = el("input") as HTMLInputElement, least = name === "w" || name === "h" ? 0 : -Infinity;
  const put = (value: number) => {
    if (!Number.isFinite(value) || value < least) input.value = input.dataset.was!;
    else if (value !== +input.dataset.was!) set(value);
  };
  input.inputMode = "decimal";
  input.dataset.field = name;
  input.value = input.dataset.was = shown(now);
  input.setAttribute("aria-label", `${label}（磅）`);
  input.onfocus = () => input.select();
  input.onchange = () => {
    if (!redrawing) put(input.value.trim() === "" ? NaN : +input.value);
  };
  input.onkeydown = e => {
    if (e.key === "Enter") {
      put(input.value.trim() === "" ? NaN : +input.value);
      return (document.activeElement as HTMLElement).blur();
    }
    if (/^z$/i.test(e.key) && (e.metaKey || e.ctrlKey) && input.value === input.dataset.was) {
      e.preventDefault();
      return perform(e.shiftKey ? "redo" : "undo");
    }
    const by = { ArrowUp: 1, ArrowDown: -1 }[e.key];
    if (!by) return;
    e.preventDefault();
    const next = +shown((+input.value || 0) + by * (e.shiftKey ? 10 : 1));
    input.value = `${next}`;
    put(next);
  };
  return part("label", "fe-field", el("em", "", label), input, el("em", "", "磅"));
}
export function leaveField(field: HTMLElement): void {
  if (field instanceof HTMLInputElement && field.dataset.was !== undefined) field.value = field.dataset.was;
  field.blur();
}
function showGeometry(box: readonly number[] | null): void {
  SIDES.forEach(([name], side) => {
    const input = facts.querySelector<HTMLInputElement>(`[data-field=${name}]`);
    if (box && input && input !== document.activeElement) input.value = input.dataset.was = shown(box[side]!);
  });
}

export function mountProps(): void {
  document.addEventListener("deck:dirty", () => ui.side === "format" && sheet.isConnected && draw());
  document.addEventListener("selectionchange", () => cur && ui.side === "format" && sheet.isConnected && showColour());
}
function showColour(): void {
  const button = facts.querySelector<HTMLElement>("[data-cmd=text-color-menu]"), { css, label } = paintOfText(colourNow());
  if (!button) return;
  button.querySelector<HTMLElement>(".fe-dot")!.style.background = css;
  button.querySelector(".fe-face")!.textContent = label;
}
