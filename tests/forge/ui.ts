const js = (value: unknown) => JSON.stringify(value);
const one = (css: string) => `document.querySelector(${js(css)})`;
const all = (css: string) => `[...document.querySelectorAll(${js(css)})]`;
const bodyHas = (name: string) => `document.body.classList.contains(${js(name)})`;
const named = (list: string, label: string) => `${list}.find(b => b.textContent === ${js(label)})`;
const centreOf = (node: string) => `(() => { const r = ${node}.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`;
const inside = (node: string, box: string) => `(() => { const a = ${node}.getBoundingClientRect(), b = ${box}.getBoundingClientRect(); return a.top >= b.top - 1 && a.bottom <= b.bottom + 1; })()`;

const RAIL = all("#fe-rail .fe-th");
const CURRENT_THUMB = one("#fe-rail .fe-th.cur");
const MENU = all("#fe-pop.open .fe-mi");
const DIALOG = all("#fe-modal.open .fe-new-page > button");
const CLASH = all("#ed-box button");
const MARKS = all("#rv .rv-mark");

export function midReload(error: Error): false {
  if (/Inspected target navigated/.test(error.message)) return false;
  throw error;
}
export const editing = bodyHas("sh");
export const dragging = bodyHas("sh-dragging");
export const batchListed = `!!${one("#rv .ed-batch .rv-btn")}`;
export const railSlides = all("#fe-rail .fe-th .slide");
export const currentRailSlide = one("#fe-rail .fe-th.cur .slide");
export const overviewThumbs = all("#ov .thumb");
export const overviewSlides = all("#ov .thumb .slide");
export const presenterNextSlide = one(".pv-next .slide");
export const selectionArea = `(() => { const r = ${one("#sh-box")}.getBoundingClientRect(); return { left: r.left, top: r.top, width: r.width, height: r.height }; })()`;

type Way = "bar" | "near" | readonly [opener: string, sub?: string];
const EDIT = ["menu-more", "编辑"] as const, VIEW = ["menu-view"] as const, PAGE = ["page-context-menu"] as const, LAYOUT = ["layout-context-menu"] as const;
const WAY_TO = {
  "undo": EDIT,
  "redo": EDIT,
  "find-open": EDIT,
  "save": "bar",
  "save-discard": ["menu-save"],
  "history-open": ["menu-more"],
  "page-new-dialog": "bar",
  "page-new-quick": PAGE,
  "page-duplicate": PAGE,
  "page-hide": PAGE,
  "page-delete": PAGE,
  "page-layout-menu": PAGE,
  "page-reorder-key": ["page-context-menu", "移动"],
  "page-context-menu": "bar",
  "layout-context-menu": "bar",
  "layout-new": LAYOUT,
  "layout-duplicate": LAYOUT,
  "layout-rename": LAYOUT,
  "layout-delete": LAYOUT,
  "text-bold": "near",
  "text-italic": "near",
  "text-underline": "near",
  "text-superscript": "near",
  "text-link-add": "near",
  "text-color-menu": "near",
  "text-color-clear": ["text-color-menu"],
  "text-add-paragraph-button": "near",
  "text-del-paragraph-button": "near",
  "fill-menu": "near",
  "align-menu": "near",
  "image-replace-button": "near",
  "table-row-add-typing": "near",
  "table-row-del-typing": "near",
  "show-from-start": ["menu-show"],
  "show-from-current": "bar",
  "presenter-open": ["menu-show"],
  "comment-new": ["menu-comment"],
  "comment-show-resolved": ["menu-comment"],
  "comment-copy-all": ["menu-comment"],
  "comment-panel-toggle": "bar",
  "view-right-toggle": "bar",
  "view-rail-toggle": "bar",
  "view-edit": VIEW,
  "view-overview": VIEW,
  "master-enter": VIEW,
  "master-leave": "bar",
  "notes-toggle": VIEW,
  "view-guides": VIEW,
  "snap-toggle": VIEW,
  "print": ["menu-export"],
  "lang-switch": "bar",
  "audience-switch": "bar",
  "audience-first": "bar",
  "view-zoom-out": "bar",
  "view-zoom-in": "bar",
  "view-fit": ["menu-zoom"],
  "view-zoom-full": ["menu-zoom"],
  "view-shortcuts": "bar",
  "menu-more": "bar",
  "menu-view": "bar",
  "menu-save": "bar",
  "menu-show": "bar",
  "menu-comment": "bar",
  "menu-export": "bar",
  "menu-zoom": "bar",
} as const satisfies Record<string, Way>;
export type ButtonId = keyof typeof WAY_TO;
export const BUTTON_IDS = Object.keys(WAY_TO) as ButtonId[];

const OPEN_FORMAT = `((document.body.classList.contains('rv-open') && ${one("#fe-side .fe-tab.on")}.textContent === '属性') || ${one("#fe-r2 [data-cmd=view-right-toggle]")}.click())`;
const FIND = `(id, way) => {
  const seen = n => n && !n.closest('[hidden]') && getComputedStyle(n).visibility !== 'hidden' ? n : null;
  const inFrame = id => /-context-menu$/.test(id) ? document.querySelector('#fe-rail .fe-th.cur [data-cmd=' + id + ']') : [...document.querySelectorAll('#fe-top [data-cmd], #fe-r2 [data-cmd], #fe-dock [data-cmd], #fe-banner.open [data-cmd]')].find(n => n.dataset.cmd === id && seen(n)) || null;
  const beside = id => { const find = css => document.querySelector(css + ' [data-cmd=' + id + ']'), floating = seen(find('#fe-float:not([hidden])')); if (floating) return floating; ${OPEN_FORMAT}; return find('#rv'); };
  if (way === 'bar') return inFrame(id);
  if (way === 'near') return beside(id);
  const [from, sub] = way, opener = ${js(["text-color-menu"])}.includes(from) ? beside(from) : inFrame(from);
  if (!opener || opener.disabled) return null;
  const shown = () => opener.classList.contains('open') && (sub || document.querySelector('#fe-pop.open [data-cmd=' + id + ']'));
  if (!shown()) { if (opener.classList.contains('open')) opener.click(); opener.click(); }
  if (sub) [...document.querySelectorAll('#fe-pop.open .fe-mi')].find(n => n.querySelector('.fe-ml').textContent === sub).click();
  return document.querySelector((sub ? '#fe-sub' : '#fe-pop') + '.open [data-cmd=' + id + ']');
}`;
const button = (id: ButtonId) => `(${FIND})(${js(id)}, ${js(WAY_TO[id])})`;
const looked = (id: ButtonId, see: string) => `(() => { const b = ${button(id)}, out = (${see})(b), opener = ${one("#fe .fe-b.open")}; if (opener) opener.click(); return out; })()`;
const menuItem = (menu: ButtonId, label: string) => `(${button(menu)}.click(), ${all("#fe-pop.open :is(.fe-mi, .fe-swatch)")}.find(b => (b.title || b.querySelector('.fe-ml').textContent) === ${js(label)}))`;
const dialogItem = (label: string) => `${DIALOG}.find(b => b.lastChild.textContent === ${js(label)})`;
const itemButton = (title: string) => (row = 0) => `${all("#rv .fe-item")}[${row}].querySelector('[title^="${title}"]')`;
const addItem = () => one('#rv .fe-sec h4 [title^="加一"]');
const rowButton = (title: string) => (row: number) => `(() => {
  const r = window.DECK.shell.sel().querySelectorAll('tr')[${row}].getBoundingClientRect();
  document.elementFromPoint(r.left + 4, r.top + r.height / 2).dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: r.left + 4, clientY: r.top + r.height / 2 }));
  return ${one(`#sh-box .sh-rowbtn [title="${title}"]`)};
})()`;

const ELSEWHERE = {
  "view-show": () => button("show-from-current"),
  "language": (name: string) => menuItem("lang-switch", name),
  "audience": (name: string) => menuItem("audience-switch", name),
  "align-left": () => menuItem("align-menu", "左对齐"),
  "fill-theme": (colour: string) => menuItem("fill-menu", colour),
  "page-layout-change": (layout: string) => menuItem("page-layout-menu", layout),
  "page-new-dialog-layout": (layout: string) => dialogItem(layout),
  "page-new-dialog-copy": () => dialogItem("复制这一页"),
  "page-new-dialog-create": () => one("#fe-modal .fe-main"),
  "page-hide-panel": () => one("#rv [data-cmd=page-hide]"),
  "para-panel-add": addItem,
  "para-panel-del": itemButton("删掉"),
  "para-panel-down": itemButton("下移"),
  "table-panel-add": addItem,
  "table-panel-del": itemButton("删掉"),
  "table-panel-down": itemButton("下移"),
  "table-row-add-edge": rowButton("在下面加一行"),
  "table-row-del-edge": rowButton("删掉这一行"),
  "clash-mine": () => named(CLASH, "用我的"),
  "clash-theirs": () => named(CLASH, "用文件里的"),
  "find-replace-all": () => one("#rv .ed-replace .rv-main"),
  "history-undo-one": (which: number | string) => `${typeof which === "number" ? `${MARKS}[${which}]` : `${MARKS}.find(r => r.textContent.includes(${js(which)}))`}.querySelector('.rv-btn')`,
  "history-undo-batch": () => one("#rv .ed-batch .rv-btn"),
  "comment-scope-all": () => `${all("#rv .rv-seg button")}.find(b => b.textContent.startsWith('全部'))`,
  "comment-open-list": () => one("#rv .rv-th"),
  "show-exit": () => one("#shb"),
  "show-bar-next": () => one("#next"),
  "show-bar-overview": () => one("#ovb"),
  "view-overview-jump": (page: number) => `${overviewThumbs}[${page}]`,
};
type ElsewhereId = keyof typeof ELSEWHERE;
export type CommandId = ButtonId | ElsewhereId;
type Which<K extends CommandId> = K extends ElsewhereId ? Parameters<(typeof ELSEWHERE)[K]> : [];

const PAGE_MENU = ["show-from-current", "page-new-quick", "page-duplicate", "page-hide", "page-delete"];
const OLD_WORDS: Record<string, string> = { "新建一页": "新建页" };

const PANELS = { comments: "批注", format: "属性", history: "历史" };

export class Ui {
  constructor(private readonly run: (js: string) => Promise<any>) {}

  private button<K extends CommandId>(id: K, which: Which<K>): string {
    return id in WAY_TO ? button(id as ButtonId) : (ELSEWHERE[id as ElsewhereId] as (...which: unknown[]) => string)(...which);
  }
  command<K extends CommandId>(id: K, ...which: Which<K>): Promise<void> {
    return this.run(`${this.button(id, which)}.click()`);
  }
  isOn(id: ButtonId | "page-hide-panel"): Promise<boolean> {
    return this.run(id === "page-hide-panel" ? `${this.button(id, [])}.classList.contains('on')` : looked(id, `b => b.classList.contains('on')`));
  }
  isOff(id: ButtonId | "view-show"): Promise<boolean> {
    return this.run(looked(id === "view-show" ? "show-from-current" : id, `b => !b || b.disabled`));
  }
  commandCentre(id: ButtonId): Promise<number[]> {
    return this.run(centreOf(button(id)));
  }
  reveal(id: ButtonId): Promise<void> {
    return this.run(`void ${button(id)}`);
  }
  revealed(id: ButtonId): Promise<{ on: boolean; off: boolean }> {
    return this.run(`(() => { const b = ${button(id)}; return { on: b.classList.contains('on'), off: b.disabled }; })()`);
  }
  reaches(id: ButtonId): Promise<boolean> {
    return this.run(looked(id, `b => !!b && b.dataset.cmd === ${js(id)} && b.getBoundingClientRect().width > 0`));
  }
  async commands(): Promise<ButtonId[]> {
    const found: ButtonId[] = [];
    for (const id of BUTTON_IDS) if (await this.reaches(id)) found.push(id);
    return found;
  }

  editing(): Promise<boolean> {
    return this.run(editing);
  }
  inMaster(): Promise<boolean> {
    return this.run(bodyHas("fe-master"));
  }
  setView(view: "edit" | "show"): Promise<void> {
    return this.run(`window.DECK.shell.set(${js(view)})`);
  }
  hasToolbar(): Promise<boolean> {
    return this.run(`!!${one("#fe")}`);
  }
  async viewButtons(): Promise<string[]> {
    const old = [["▶ 放映", "show-from-current"], ["编辑", "view-edit"], ["总览", "view-overview"], ["放映", "show-from-current"]] as const, seen: string[] = [];
    for (const [name, id] of old) seen.push(name + ((await this.isOff(id)) ? "灰" : ""));
    return seen;
  }

  status(): Promise<string> {
    return this.run(`(() => { const said = ${one("#fe-banner.open:not(.fe-warning) .fe-said")}; return said ? '母版视图　' + said.textContent.slice(2).split('，')[0] : '第 ' + (${RAIL}.findIndex(r => r.classList.contains('cur')) + 1) + ' 页，共 ' + ${RAIL}.length + ' 页'; })()`);
  }
  tip(): Promise<string> {
    return this.toast();
  }
  toast(): Promise<string> {
    return this.run(`(${one("#fe-banner.open.fe-warning .fe-said")} || ${one("#toast")}).textContent`);
  }
  shownToast(): Promise<string | false> {
    return this.run(`(() => { const t = ${one("#toast")}; return !!t && t.classList.contains('open') && t.textContent; })()`);
  }
  saveState(): Promise<string> {
    return this.run(`(() => { const s = ${one("#fe-top [data-cmd=save]")}, words = s.textContent, n = /^保存 (\\d+) 处$/.exec(words); return s.closest('[hidden]') ? '已保存' : n ? '有 ' + n[1] + ' 处没保存' : words; })()`);
  }
  saveButton(): Promise<string | null> {
    return this.run(`(() => { const s = ${one("#fe-top [data-cmd=save]")}; return s.closest('[hidden]') ? null : s.textContent; })()`);
  }

  buttonsSeen(): Promise<string[]> {
    return this.run(`[...document.querySelectorAll('button[data-cmd]')].filter(b => b.getBoundingClientRect().width > 0 && getComputedStyle(b).visibility !== 'hidden').map(b => b.dataset.cmd)`);
  }
  shortcutsListed(): Promise<string[]> {
    return this.run(`[...document.querySelectorAll('#fe-modal.open .fe-shortcuts [data-cmd]')].flatMap(p => p.dataset.cmd.split(' '))`);
  }
  shortcutsOpen(): Promise<boolean> {
    return this.run(`!!${one("#fe-modal.open .fe-shortcuts")}`);
  }
  pageWidth(): Promise<number> {
    return this.run(`Math.round(window.DECK.current().el.getBoundingClientRect().width)`);
  }
  faceOf(id: ButtonId): Promise<string | null> {
    return this.run(`(() => { const b = ${button(id)}; return b && b.textContent; })()`);
  }
  tabOn(): Promise<string | null> {
    return this.run(`document.body.classList.contains('rv-open') ? ${one("#fe-side .fe-tab.on")}.textContent : null`);
  }
  masterBanner(): Promise<string | null> {
    return this.run(`(${one("#fe-banner.open:not(.fe-warning) .fe-said")} || { textContent: null }).textContent`);
  }
  warning(): Promise<string | null> {
    return this.run(`(${one("#fe-banner.open.fe-warning .fe-said")} || { textContent: null }).textContent`);
  }

  railShown(): Promise<boolean> {
    return this.run(`(() => { const rail = ${one("#fe-rail")}; return rail.offsetWidth > 0 && getComputedStyle(rail).visibility !== 'hidden'; })()`);
  }
  railScrolls(): Promise<boolean> {
    return this.run(`(() => { const l = ${one("#fe-ths")}; return l.scrollHeight > l.clientHeight; })()`);
  }
  railNames(): Promise<string[]> {
    return this.run(`${RAIL}.map(r => (r.querySelector('.fe-ln') || r.querySelector('.fe-no b')).textContent)`);
  }
  thumbCount(): Promise<number> {
    return this.run(`${RAIL}.length`);
  }
  currentThumb(): Promise<number> {
    return this.run(`${RAIL}.findIndex(r => r.classList.contains('cur'))`);
  }
  currentThumbNumber(): Promise<string> {
    return this.run(`${CURRENT_THUMB}.querySelector('.fe-no b').textContent`);
  }
  pressThumb(k: number): Promise<void> {
    return this.run(`${RAIL}[${k}].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))`);
  }
  thumbBox(k: number): Promise<{ x: number; y: number; height: number }> {
    return this.run(`(() => { const row = ${RAIL}[${k}]; row.scrollIntoView({ block: 'nearest' }); const r = row.querySelector('.fe-bx').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, height: r.height }; })()`);
  }
  thumbInView(k: number): Promise<boolean> {
    return this.run(inside(`${RAIL}[${k}]`, one("#fe-ths")));
  }
  currentThumbInView(): Promise<boolean> {
    return this.run(inside(CURRENT_THUMB, one("#fe-ths")));
  }
  thumbUnsaved(k: number): Promise<boolean> {
    return this.run(`${RAIL}[${k}].classList.contains('dirty')`);
  }
  thumbWithComments(count: number): Promise<number> {
    return this.run(`${RAIL}.findIndex(r => r.dataset.c === '${count}')`);
  }
  hiddenPages(): Promise<number[]> {
    return this.pagesMarked("off");
  }
  unsavedPages(): Promise<number[]> {
    return this.pagesMarked("dirty");
  }
  pickedPages(): Promise<number[]> {
    return this.pagesMarked("pick");
  }
  private pagesMarked(mark: string): Promise<number[]> {
    return this.run(`${RAIL}.flatMap((r, k) => r.classList.contains('${mark}') ? [k + 1] : [])`);
  }
  dropLineShown(): Promise<boolean> {
    return this.run(`getComputedStyle(${one("#fe-rail .fe-dropline")}).display !== 'none'`);
  }

  layoutNameCentre(k: number): Promise<number[]> {
    return this.run(centreOf(`${RAIL}[${k}].querySelector('.fe-ln')`));
  }
  layoutNameTags(k: number): Promise<number> {
    return this.run(`${all("#fe-rail .fe-ln")}[${k}].children.length`);
  }
  layoutHint(x: number, y: number): Promise<string> {
    return this.run(`document.elementFromPoint(${x}, ${y}).closest('.fe-th').title`);
  }
  layoutNameTyped(): Promise<string | null> {
    return this.run(`(() => { const i = ${one("#fe-rail .fe-ln > input")}; return i && document.activeElement === i ? i.value : null; })()`);
  }
  fillLayoutName(name: string): Promise<void> {
    return this.run(`(() => { const i = ${one("#fe-rail .fe-ln > input")}; i.value = ${js(name)}; i.blur(); })()`);
  }

  async menu(): Promise<string[]> {
    const rows = await this.menuRows(), old = js(OLD_WORDS);
    if (!rows.some(row => row.id === "page-delete")) return rows.map(row => (row.id ? row.label : (row.ticked ? "✓ " : "　") + row.label));
    return PAGE_MENU.map(id => rows.find(row => row.id === id)!.label).map(label => JSON.parse(old)[label] ?? label);
  }
  menuRows(): Promise<{ id: string | null; label: string; ticked: boolean }[]> {
    return this.run(`${MENU}.map(b => ({ id: b.dataset.cmd || null, label: b.querySelector('.fe-ml').textContent, ticked: b.classList.contains('fe-ticked') }))`);
  }
  menuWords(): Promise<string[]> {
    return this.run(`[...document.querySelectorAll('#fe-pop.open > *')].map(n => n.tagName === 'HR' ? '-' : n.matches('.fe-mi') ? [n.querySelector('.fe-ml'), n.querySelector('kbd')].filter(Boolean).map(x => x.textContent).join(' ') : n.textContent)`);
  }
  contextCommand(id: "page-new-quick" | "page-hide" | "layout-new" | "layout-duplicate" | "layout-rename" | "layout-delete"): Promise<void> {
    return this.run(`${one(`#fe-pop.open [data-cmd=${id}]`)}.click()`);
  }
  menuOnScreen(): Promise<boolean> {
    return this.run(`${one("#fe-pop")}.getBoundingClientRect().bottom <= innerHeight`);
  }
  tickedLayoutInView(layout: string): Promise<boolean> {
    return this.run(inside(`${MENU}.find(b => b.classList.contains('fe-ticked') && b.querySelector('.fe-ml').textContent === ${js(layout)})`, one("#fe-pop")));
  }

  dialogChoices(): Promise<string[]> {
    return this.run(`${all("#fe-modal.open .fe-new-page > button")}.map(b => b.lastChild.textContent + (b.classList.contains('on') ? ' ✓' : ''))`);
  }
  dialogPicturesFit(): Promise<boolean> {
    return this.run(`${all("#fe-modal .fe-pic")}.every(p => { const r = p.getBoundingClientRect(), g = p.closest('.fe-new-page').getBoundingClientRect(); return r.width > 60 && r.width < g.width / 4 && Math.abs(r.width / r.height - window.DECK.size[0] / window.DECK.size[1]) < 0.05; })`);
  }

  picked(): Promise<string | null> {
    return this.run(`window.DECK.shell.sel() ? window.DECK.shell.sel().dataset.id : null`);
  }
  selectionShown(): Promise<boolean> {
    return this.run(`${one("#sh-box")}.style.display === 'block'`);
  }
  selectedCount(): Promise<number> {
    return this.run(`${all("#sh-marks i")}.length`);
  }
  handleCount(side: string): Promise<number> {
    return this.run(`${all(`#sh-box .sh-h-${side}`)}.length`);
  }
  handle(side: string): Promise<number[]> {
    return this.run(centreOf(one(`#sh-box .sh-h-${side}`)));
  }
  lineEnds(): Promise<number[][]> {
    return this.run(`${all("#sh-box > i")}.map(h => ${centreOf("h")})`);
  }

  pickLayer(id: string): Promise<void> {
    return this.run(`(${OPEN_FORMAT}, ${one(`#rv .fe-layer[data-of="${id}"]`)}.click())`);
  }
  layerNames(): Promise<string[]> {
    return this.run(`(${OPEN_FORMAT}, [...document.querySelectorAll('#rv .fe-layers > *')].map(n => n.textContent))`);
  }
  floating(): Promise<string[][] | null> {
    return this.run(`(() => { const bar = ${one("#fe-float")}; return bar.hidden ? null : [...bar.children].reduce((groups, n) => (n.matches('.fe-vr') ? groups.push([]) : groups.at(-1).push(n.dataset.cmd), groups), [[]]); })()`);
  }
  floatingCovers(block: string): Promise<{ words: boolean; frame: boolean }> {
    return this.run(`(() => {
      const bar = ${one("#fe-float")}.getBoundingClientRect(), words = document.createRange(), meets = r => r.left < bar.right && r.right > bar.left && r.top < bar.bottom && r.bottom > bar.top;
      words.selectNodeContents(window.DECK.current().el.querySelector('.b[data-id="${block}"]'));
      return { words: [...words.getClientRects()].some(meets), frame: meets(${one("#sh-box")}.getBoundingClientRect()) };
    })()`);
  }
  sections(): Promise<string[]> {
    return this.run(`${all("#rv .fe-facts h4")}.map(h => h.firstChild.textContent)`);
  }
  facts(): Promise<string> {
    return this.run(`${one("#rv .fe-facts")}.textContent`);
  }
  items(): Promise<string[]> {
    return this.run(`${all("#rv .fe-item > span:nth-child(2)")}.map(n => n.textContent)`);
  }
  fieldValue(field: "x" | "y" | "w" | "h"): Promise<string> {
    return this.run(`${one(`#rv [data-field=${field}]`)}.value`);
  }
  focusField(field: "x" | "y" | "w" | "h"): Promise<void> {
    return this.run(`${one(`#rv [data-field=${field}]`)}.focus()`);
  }
  fixedCard(): Promise<string | null> {
    return this.run(`(${one("#fe-fixed:not([hidden])")} || { textContent: null }).textContent`);
  }

  hideLabel(): Promise<string> {
    return this.run(`${ELSEWHERE["page-hide-panel"]()}.title`);
  }
  openPanel(panel: keyof typeof PANELS): Promise<void> {
    return this.run(`(() => { if (!${bodyHas("rv-open")}) ${one("#rvb")}.click(); ${all("#fe-side .fe-tab")}.find(b => b.textContent === ${js(PANELS[panel])}).click(); })()`);
  }
  historyTexts(): Promise<string[]> {
    return this.run(`${all("#rv .rv-mark .rv-quote")}.map(n => n.textContent)`);
  }
  historyHas(what: string): Promise<boolean> {
    return this.run(`${MARKS}.some(r => r.textContent.includes(${js(what)}))`);
  }
  historyUndoable(): Promise<boolean> {
    return this.run(`!!${one("#rv .rv-mark .rv-btn")}`);
  }
  historyPlace(): Promise<string> {
    return this.run(`${one("#rv .rv-mark .rv-hint")}.textContent`);
  }
  historyBatch(): Promise<string> {
    return this.run(`${one("#rv .ed-batch span")}.textContent`);
  }
  replaceAllLabel(): Promise<string | null> {
    return this.run(`(${ELSEWHERE["find-replace-all"]()} || { textContent: null }).textContent`);
  }
  findShown(): Promise<boolean> {
    return this.run(`!!${one("#rv .ed-replace input")}`);
  }
  previewReplace(find: string, to: string): Promise<void> {
    return this.run(`(() => { const [find, to] = ${all("#rv .ed-replace input")}; find.value = ${js(find)}; to.value = ${js(to)}; ${one("#rv .ed-replace .rv-btn")}.click(); })()`);
  }

  clashText(): Promise<string | false> {
    return this.run(`(() => { const b = ${one("#ed-box")}; return b.classList.contains('open') && b.textContent; })()`);
  }
  clashShown(): Promise<boolean> {
    return this.run(`${one("#ed-box")}.classList.contains('open')`);
  }
  clashChoices(): Promise<string[]> {
    return this.run(`${CLASH}.map(b => b.textContent)`);
  }

  canComment(): Promise<boolean> {
    return this.run(`!!${one("#rvb")}`);
  }
  placingComment(): Promise<boolean> {
    return this.run(bodyHas("rv-pick"));
  }
  addComment(block: string, text: string): Promise<void> {
    return this.run(`(() => {
      const shell = window.DECK.shell;
      shell.select(window.DECK.current().el.querySelector('.b[data-id=${js(block)}]'));
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', bubbles: true, cancelable: true }));
      const card = ${one("#rv-card")};
      card.querySelector('textarea').value = ${js(text)};
      card.querySelector('.rv-cfoot .rv-btn').click();
      card.querySelector('.rv-chead > .rv-x:last-child').click();
      shell.select(null);
    })()`);
  }
  commentPanel(): Promise<[title: string, wholeDeckOff: boolean, newOff: boolean]> {
    return this.run(`(() => { const p = ${one("#rv")}; return [p.querySelector('.rv-head b').textContent, p.querySelector('.rv-whole').disabled, p.querySelector('.rv-new').disabled]; })()`);
  }
  commentRow(): Promise<number[]> {
    return this.run(`(() => { const r = ${one("#rv .rv-th")}.getBoundingClientRect(); return [r.left + 20, r.top + r.height / 2]; })()`);
  }
  commentCard(): Promise<string | null> {
    return this.run(`(() => { const c = ${one("#rv-card")}; return c.classList.contains('open') ? c.textContent : null; })()`);
  }

  notes(): Promise<string | undefined> {
    return this.run(`(${one("#nt .nt-body")} || {}).textContent`);
  }
  notesShown(): Promise<boolean> {
    return this.run(bodyHas("nt-open"));
  }
  showNotes(): Promise<void> {
    return this.run(`window.DECK.setNotes(true)`);
  }

  overviewShown(): Promise<boolean> {
    return this.run(`${one("#ov")}.classList.contains('open')`);
  }
  overviewCovers(): Promise<boolean[]> {
    return this.run(`['#fe-top', '#fe-rail', '#fe-dock'].map(css => { const r = document.querySelector(css).getBoundingClientRect(); return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2).closest('#ov') !== null; })`);
  }
  presenterReady(): Promise<boolean> {
    return this.run(`!!${one("#pv")}`);
  }
}
