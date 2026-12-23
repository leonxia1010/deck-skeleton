const js = (value: unknown) => JSON.stringify(value);
const one = (css: string) => `document.querySelector(${js(css)})`;
const all = (css: string) => `[...document.querySelectorAll(${js(css)})]`;
const bodyHas = (name: string) => `document.body.classList.contains(${js(name)})`;
const named = (list: string, label: string) => `${list}.find(b => b.textContent === ${js(label)})`;
const centreOf = (node: string) => `(() => { const r = ${node}.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`;
const inside = (node: string, box: string) => `(() => { const a = ${node}.getBoundingClientRect(), b = ${box}.getBoundingClientRect(); return a.top >= b.top - 1 && a.bottom <= b.bottom + 1; })()`;

const TABS = all("#sh-top .sh-tabs button");
const BUTTONS = all("#sh-top .sh-cmd");
const RAIL = all("#sh-left .sh-th");
const CURRENT_THUMB = one("#sh-left .sh-th.cur");
const MENU = all("#sh-menu.open button");
const DIALOG = all("#sh-dlg .sh-lay button");
const CLASH = all("#ed-box button");
const MARKS = all("#rv .rv-mark");

export const editing = bodyHas("sh");
export const dragging = bodyHas("sh-dragging");
export const batchListed = `!!${one("#rv .ed-batch .rv-btn")}`;
export const railSlides = all("#sh-left .sh-th .slide");
export const currentRailSlide = one("#sh-left .sh-th.cur .slide");
export const overviewThumbs = all("#ov .thumb");
export const overviewSlides = all("#ov .thumb .slide");
export const presenterNextSlide = one(".pv-next .slide");
export const selectionArea = `(() => { const r = ${one("#sh-box")}.getBoundingClientRect(); return { left: r.left + 4, top: r.top + 4, width: r.width - 10, height: r.height - 10 }; })()`;

const RIBBON = {
  "undo": ["开始", "↶ 撤销"],
  "page-new-dialog": ["开始", "新建页"],
  "page-duplicate": ["开始", "复制页"],
  "page-hide": ["开始", "隐藏页"],
  "page-layout-menu": ["开始", "版式 ▾"],
  "layout-new": ["开始", "新建"],
  "layout-duplicate": ["开始", "复制"],
  "layout-rename": ["开始", "重命名"],
  "layout-delete": ["开始", "删除"],
  "text-underline": ["开始", "U"],
  "fill-menu": ["开始", "填充 ▾"],
  "align-menu": ["开始", "对齐 ▾"],
  "snap-toggle": ["开始", "自动对齐"],
  "text-add-paragraph-button": ["开始", "加一条"],
  "text-del-paragraph-button": ["开始", "删这一条"],
  "find-open": ["开始", "查找替换"],
  "page-new-dialog-insert": ["插入", "新建页"],
  "image-replace-button": ["插入", "换图"],
  "table-row-add-typing": ["插入", "加一行"],
  "table-row-del-typing": ["插入", "删一行"],
  "show-from-start": ["放映", "从头放"],
  "show-from-current": ["放映", "从这一页放"],
  "presenter-open": ["放映", "讲者视图"],
  "comment-new": ["审阅", "新建批注"],
  "history-open": ["审阅", "改动历史和存档"],
  "view-edit": ["视图", "编辑"],
  "view-overview": ["视图", "总览"],
  "view-show": ["视图", "放映"],
  "master-enter": ["视图", "母版"],
  "master-leave": ["视图", "母版"],
  "notes-toggle": ["视图", "讲稿栏"],
} as const;
export type RibbonId = keyof typeof RIBBON;
const RIBBON_IDS = Object.keys(RIBBON) as RibbonId[];

const ribbon = (id: RibbonId) => `(${named(TABS, RIBBON[id][0])}.click(), ${named(BUTTONS, RIBBON[id][1])})`;
const menuItem = (menu: RibbonId, label: string) => `(${ribbon(menu)}.click(), ${MENU}.find(b => b.textContent.replace(/^(✓ |　)/, '') === ${js(label)}))`;
const dialogItem = (label: string) => `${DIALOG}.find(b => b.lastChild.textContent === ${js(label)})`;
const panelButton = (label: string) => (n = 0) => `${all("#rv .sh-cmd")}.filter(b => b.textContent === ${js(label)})[${n}]`;
const rowButton = (which: number) => (row: number) => `${all("#sh-box .sh-rowbtn")}[${row}].querySelectorAll('button')[${which}]`;

const ELSEWHERE = {
  "align-left": () => menuItem("align-menu", "左对齐"),
  "fill-theme": (colour: string) => menuItem("fill-menu", colour),
  "page-layout-change": (layout: string) => menuItem("page-layout-menu", layout),
  "page-new-dialog-layout": (layout: string) => dialogItem(layout),
  "page-new-dialog-copy": () => dialogItem("复制这一页"),
  "page-new-dialog-create": () => one("#sh-dlg .sh-go"),
  "page-hide-panel": () => one("#rv .sh-box"),
  "para-panel-add": panelButton("＋ 加一条"),
  "para-panel-del": panelButton("删"),
  "para-panel-down": panelButton("↓"),
  "table-panel-add": panelButton("＋ 加一行"),
  "table-panel-del": panelButton("删"),
  "table-panel-down": panelButton("↓"),
  "table-row-add-edge": rowButton(0),
  "table-row-del-edge": rowButton(1),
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
export type CommandId = RibbonId | ElsewhereId;
type Which<K extends CommandId> = K extends ElsewhereId ? Parameters<(typeof ELSEWHERE)[K]> : [];

const CONTEXT_MENU = {
  "page-new-quick": "新建页",
  "page-hide": "隐藏",
  "layout-new": "新建版式",
  "layout-duplicate": "复制版式",
  "layout-rename": "重命名版式",
  "layout-delete": "删除版式",
};

const PANELS = { comments: ["批注", "Comments"], format: ["格式", "Format"], history: ["历史", "History"] };

export class Ui {
  constructor(private readonly run: (js: string) => Promise<any>) {}

  private button<K extends CommandId>(id: K, which: Which<K>): string {
    return id in RIBBON ? ribbon(id as RibbonId) : (ELSEWHERE[id as ElsewhereId] as (...which: unknown[]) => string)(...which);
  }
  command<K extends CommandId>(id: K, ...which: Which<K>): Promise<void> {
    return this.run(`${this.button(id, which)}.click()`);
  }
  isOn(id: CommandId & (RibbonId | "page-hide-panel")): Promise<boolean> {
    return this.run(`${this.button(id, [])}.classList.contains('on')`);
  }
  isOff(id: RibbonId): Promise<boolean> {
    return this.run(`${ribbon(id)}.hasAttribute('disabled')`);
  }
  commandCentre(id: RibbonId): Promise<number[]> {
    return this.run(centreOf(ribbon(id)));
  }
  reveal(id: RibbonId): Promise<void> {
    return this.run(`${named(TABS, RIBBON[id][0])}.click()`);
  }
  revealed(id: RibbonId): Promise<{ on: boolean; off: boolean }> {
    return this.run(`(() => { const b = ${named(BUTTONS, RIBBON[id][1])}; return { on: b.classList.contains('on'), off: b.hasAttribute('disabled') }; })()`);
  }
  async commands(): Promise<RibbonId[]> {
    const seen = await this.run(`Object.fromEntries(${TABS}.map(t => { t.click(); return [t.textContent, ${BUTTONS}.map(b => b.textContent)]; }))`);
    return RIBBON_IDS.filter(id => seen[RIBBON[id][0]]?.includes(RIBBON[id][1]));
  }

  editing(): Promise<boolean> {
    return this.run(editing);
  }
  inMaster(): Promise<boolean> {
    return this.run(bodyHas("sh-master"));
  }
  setView(view: "edit" | "show"): Promise<void> {
    return this.run(`window.DECK.shell.set(${js(view)})`);
  }
  hasToolbar(): Promise<boolean> {
    return this.run(`!!${one("#sh-top")}`);
  }
  viewButtons(): Promise<string[]> {
    return this.run(`${all("#sh-top .sh-go, #sh-status .sh-seg button")}.map(b => b.textContent + (b.disabled ? '灰' : ''))`);
  }

  status(): Promise<string> {
    return this.run(`${one("#sh-status span")}.textContent`);
  }
  tip(): Promise<string> {
    return this.run(`${one("#sh-status .sh-tip")}.textContent`);
  }
  toast(): Promise<string> {
    return this.run(`${one("#toast")}.textContent`);
  }
  shownToast(): Promise<string | false> {
    return this.run(`(() => { const t = ${one("#toast")}; return !!t && t.classList.contains('open') && t.textContent; })()`);
  }
  saveState(): Promise<string> {
    return this.run(`${one("#sh-top .sh-save")}.textContent`);
  }

  railShown(): Promise<boolean> {
    return this.run(`getComputedStyle(${one("#sh-left")}).display !== 'none'`);
  }
  railScrolls(): Promise<boolean> {
    return this.run(`(() => { const l = ${one("#sh-left")}; return l.scrollHeight > l.clientHeight; })()`);
  }
  railNames(): Promise<string[]> {
    return this.run(`${RAIL}.map(r => (r.querySelector('.sh-lname') || r.querySelector('i')).textContent)`);
  }
  thumbCount(): Promise<number> {
    return this.run(`${RAIL}.length`);
  }
  currentThumb(): Promise<number> {
    return this.run(`${RAIL}.findIndex(r => r.classList.contains('cur'))`);
  }
  currentThumbNumber(): Promise<string> {
    return this.run(`${CURRENT_THUMB}.querySelector('i').textContent`);
  }
  pressThumb(k: number): Promise<void> {
    return this.run(`${RAIL}[${k}].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))`);
  }
  thumbBox(k: number): Promise<{ x: number; y: number; height: number }> {
    return this.run(`(() => { const row = ${RAIL}[${k}]; row.scrollIntoView({ block: 'nearest' }); const r = row.lastChild.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, height: r.height }; })()`);
  }
  thumbInView(k: number): Promise<boolean> {
    return this.run(inside(`${RAIL}[${k}]`, one("#sh-left")));
  }
  currentThumbInView(): Promise<boolean> {
    return this.run(inside(CURRENT_THUMB, one("#sh-left")));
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
    return this.run(`getComputedStyle(${one("#sh-left .sh-dropline")}).display !== 'none'`);
  }

  layoutNameCentre(k: number): Promise<number[]> {
    return this.run(centreOf(`${RAIL}[${k}].querySelector('.sh-lname')`));
  }
  layoutNameTags(k: number): Promise<number> {
    return this.run(`${all("#sh-left .sh-lname")}[${k}].children.length`);
  }
  layoutHint(x: number, y: number): Promise<string> {
    return this.run(`document.elementFromPoint(${x}, ${y}).closest('.sh-th').title`);
  }
  layoutNameTyped(): Promise<string | null> {
    return this.run(`(() => { const i = ${one("#sh-left .sh-lname > input")}; return i && document.activeElement === i ? i.value : null; })()`);
  }
  fillLayoutName(name: string): Promise<void> {
    return this.run(`(() => { const i = ${one("#sh-left .sh-lname > input")}; i.value = ${js(name)}; i.blur(); })()`);
  }

  menu(): Promise<string[]> {
    return this.run(`${MENU}.map(b => b.textContent)`);
  }
  contextCommand(id: keyof typeof CONTEXT_MENU): Promise<void> {
    return this.run(`${MENU}.find(b => b.textContent.startsWith(${js(CONTEXT_MENU[id])})).click()`);
  }
  menuOnScreen(): Promise<boolean> {
    return this.run(`${one("#sh-menu")}.getBoundingClientRect().bottom <= innerHeight`);
  }
  tickedLayoutInView(layout: string): Promise<boolean> {
    return this.run(inside(named(MENU, `✓ ${layout}`), one("#sh-menu")));
  }

  dialogChoices(): Promise<string[]> {
    return this.run(`${all("#sh-dlg.open .sh-lay button")}.map(b => b.lastChild.textContent + (b.classList.contains('on') ? ' ✓' : ''))`);
  }
  dialogPicturesFit(): Promise<boolean> {
    return this.run(`${all("#sh-dlg .sh-pic")}.every(p => { const r = p.getBoundingClientRect(), g = p.closest('.sh-lay').getBoundingClientRect(); return r.width > 60 && r.width < g.width / 4 && Math.abs(r.width / r.height - window.DECK.size[0] / window.DECK.size[1]) < 0.05; })`);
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

  hideLabel(): Promise<string> {
    return this.run(`${ELSEWHERE["page-hide-panel"]()}.textContent`);
  }
  openPanel(panel: keyof typeof PANELS): Promise<void> {
    return this.run(`(() => { if (!${bodyHas("rv-open")}) ${one("#rvb")}.click(); ${all("#rv .rv-tabs button")}.find(b => ${js(PANELS[panel])}.includes(b.textContent)).click(); })()`);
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
    return this.run(`['#sh-top', '#sh-left', '#sh-status'].map(css => { const r = document.querySelector(css).getBoundingClientRect(); return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2).closest('#ov') !== null; })`);
  }
  presenterReady(): Promise<boolean> {
    return this.run(`!!${one("#pv")}`);
  }
}
