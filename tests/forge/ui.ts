const js = (value: unknown) => JSON.stringify(value);
const one = (css: string) => `document.querySelector(${js(css)})`;
const all = (css: string) => `[...document.querySelectorAll(${js(css)})]`;
const bodyHas = (name: string) => `document.body.classList.contains(${js(name)})`;
const named = (list: string, label: string) => `${list}.find(b => b.textContent === ${js(label)})`;
const centreOf = (node: string) =>
  `(() => { const r = ${node}.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`;
const inside = (node: string, box: string) =>
  `(() => { const a = ${node}.getBoundingClientRect(), b = ${box}.getBoundingClientRect(); return a.top >= b.top - 1 && a.bottom <= b.bottom + 1; })()`;

const RAIL = all("#fe-rail .fe-th");
const CURRENT_THUMB = one("#fe-rail .fe-th.cur");
const MENU = all("#fe-pop.open .fe-mi");
const DIALOG = all("#fe-modal.open .fe-layouts > button"),
  SAMPLES = all("#fe-modal.open .fe-samples > button");
const CLASH = all("#fe-modal.open .fe-foot .fe-b");
const CHANGES = all("#rv .fe-changes > .fe-change");
const MARKS = `${CHANGES}.filter(r => !r.matches('.fe-batch'))`;

const NOTES = all("#rv .fe-note-words");

export function midReload(error: Error): false {
  if (/Inspected target navigated/.test(error.message)) return false;
  throw error;
}
export const editing = bodyHas("sh");
export const dragging = bodyHas("sh-dragging");
export const railSlides = all("#fe-rail .fe-th .slide");
export const currentRailSlide = one("#fe-rail .fe-th.cur .slide");
export const overviewThumbs = all(":is(#ov .thumb, #fe-over .fe-tile .fe-fr)");
export const overviewSlides = all(":is(#ov .thumb, #fe-over) .slide");
export const presenterNextSlide = one(".pv-next .slide");
export const selectionArea = `(() => { const r = ${one("#sh-box")}.getBoundingClientRect(); return { left: r.left, top: r.top, width: r.width, height: r.height }; })()`;

type Way = "bar" | "near" | readonly [opener: string, sub?: string];
const EDIT = ["menu-more", "编辑"] as const,
  VIEW = ["menu-view"] as const,
  PAGE = ["page-context-menu"] as const,
  LAYOUT = ["layout-context-menu"] as const;
const WAY_TO = {
  "undo": EDIT,
  "redo": EDIT,
  "find-open": EDIT,
  "insert-text": "bar",
  "insert-shape-menu": "bar",
  "insert-rect": ["insert-shape-menu"],
  "insert-round": ["insert-shape-menu"],
  "insert-circle": ["insert-shape-menu"],
  "insert-line": ["insert-shape-menu"],
  "insert-table": "bar",
  "insert-image": "bar",
  "insert-web-menu": "bar",
  "insert-component-menu": "bar",
  "save": "bar",
  "save-discard": ["menu-save"],
  "history-open": ["menu-more"],
  "receive-open": ["menu-more"],
  "page-new-dialog": "bar",
  "page-new-quick": PAGE,
  "page-duplicate": PAGE,
  "page-hide": PAGE,
  "page-delete": PAGE,
  "section-new": PAGE,
  "page-layout-menu": PAGE,
  "page-reorder-key": ["page-context-menu", "移动"],
  "page-transition-menu": "near",
  "audience-mark": "near",
  "page-context-menu": "bar",
  "section-context-menu": "bar",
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
  "text-style-menu": "near",
  "text-align-menu": "near",
  "text-list-menu": "near",
  "corner-menu": "near",
  "stroke-menu": "near",
  "align-menu": "near",
  "image-replace-button": "near",
  "web-still-remove": "near",
  "web-source-edit": "near",
  "table-row-add-typing": "near",
  "table-row-del-typing": "near",
  "show-from-start": ["menu-show"],
  "show-from-current": "bar",
  "presenter-open": ["menu-show"],
  "comment-new": ["menu-comment"],
  "comment-show-resolved": ["menu-comment"],
  "comment-copy-all": ["menu-comment"],
  "comment-panel-toggle": "bar",
  "ask-open": "bar",
  "view-right-toggle": "bar",
  "view-rail-toggle": "bar",
  "view-edit": VIEW,
  "view-overview": VIEW,
  "page-find": VIEW,
  "master-enter": VIEW,
  "master-leave": "bar",
  "notes-toggle": VIEW,
  "view-guides": VIEW,
  "snap-toggle": VIEW,
  "export-pptx": ["menu-export"],
  "export-pdf": ["menu-export"],
  "export-web": ["menu-export"],
  "export-review": ["menu-export"],
  "export-deck": ["menu-export"],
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

const SIDE = `(document.body.classList.contains('rv-open') ? ${one(".fe-side-head")}.dataset.panel : null)`;
const OPEN_FORMAT = `(${SIDE} === 'format' || ${one("#fe-r2 [data-cmd=view-right-toggle]")}.click())`;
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
const looked = (id: ButtonId, see: string) =>
  `(() => { const b = ${button(id)}, out = (${see})(b), opener = ${one("#fe .fe-b.open")}; if (opener) opener.click(); return out; })()`;
const menuItem = (menu: ButtonId, label: string) =>
  `(${button(menu)}.click(), ${all("#fe-pop.open :is(.fe-mi, .fe-swatch)")}.find(b => (b.querySelector('.fe-ml')?.textContent ?? b.title) === ${js(label)}))`;
const CHOICE = `b => b.lastChild.textContent + (b.classList.contains('on') ? ' ✓' : '')`;
const dialogItem = (label: string) =>
  `${DIALOG}.find(b => b.lastChild.textContent === ${js(label)})`;
const itemButton =
  (title: string) =>
  (row = 0) =>
    `${all("#rv .fe-item")}[${row}].querySelector('[title^="${title}"]')`;
const addItem = () => one('#rv .fe-sec h4 [title^="加一"]');
const rowButton = (title: string) => (row: number) =>
  `(() => {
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
  "page-new-dialog-sample": (sample: string) =>
    `${SAMPLES}.find(b => b.lastChild.textContent === ${js(sample)})`,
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
  "clash-drop": () => named(CLASH, "放弃这一处"),
  "clash-note": () => named(CLASH, "写成批注给 AI"),
  "both-choose": () => named(all("#fe-banner.open .fe-b"), "选留哪份"),
  "both-theirs": () => named(CLASH, "用外面的，我改的不要"),
  "both-keep": () => named(CLASH, "都留着，撞上的保存时再问"),
  "both-still-delete": () => named(CLASH, "还是删掉这一页"),
  "export-changes": () => menuItem("menu-export", "发回改动"),
  "export-go": () => one("#fe-modal.open .fe-foot .fe-main"),
  "export-notes": () => one("#fe-modal.open .fe-export .fe-check input"),
  "export-reveal": () => named(all("#fe-exported button"), "在访达里显示"),
  "outside-jump": () => one("#toast.open .fe-way"),
  "find-close": () => one("#fe-find [data-cmd=find-close]"),
  "find-replace-one": () => one("#fe-find [data-cmd=find-replace-one]"),
  "find-replace-all": () => one("#fe-find [data-cmd=find-replace-all]"),
  "history-undo-one": (which: number | string) =>
    `${typeof which === "number" ? `${MARKS}[${which}]` : `${MARKS}.find(r => r.textContent.includes(${js(which)}))`}.querySelector('.fe-back')`,
  "history-undo-batch": () => one("#rv .fe-batch .fe-back"),
  "history-batch-group": () => one("#rv .fe-batch"),
  "history-jump": (which: number) => `${MARKS}[${which}]`,
  "save-again": () => named(all("#fe-banner.open .fe-b"), "再存一次"),
  "comment-scope-all": () => named(all("#rv .fe-seg button"), "全部"),
  "comment-open-list": () => one("#rv .fe-cc-main"),
  "show-exit": () => one("#fe-bar [data-cmd=show-exit]"),
  "show-bar-next": () => one("#fe-bar [data-cmd=show-next]"),
  "show-bar-overview": () => `(${one("#fe-bar [data-cmd=view-overview]")} || ${one("#ovb")})`,
  "show-bar-comments": () => one("#fe-bar [data-cmd=comment-panel-toggle]"),
  "view-overview-jump": (page: number) => `${overviewThumbs}[${page}]`,
};
type ElsewhereId = keyof typeof ELSEWHERE;
export type CommandId = ButtonId | ElsewhereId;
type Which<K extends CommandId> = K extends ElsewhereId ? Parameters<(typeof ELSEWHERE)[K]> : [];

const PAGE_MENU = [
  "show-from-current",
  "page-new-quick",
  "page-duplicate",
  "page-hide",
  "page-delete",
];
const OLD_WORDS: Record<string, string> = { "新建一页": "新建页" };

type Field =
  | "x"
  | "y"
  | "w"
  | "h"
  | "font_size"
  | "line_spacing"
  | "corner_radius"
  | "opacity"
  | "line_width";
const PANELS = { comments: "批注", format: "属性", history: "历史" };
const PANEL_BY = {
  comments: "comment-panel-toggle",
  format: "view-right-toggle",
  history: "history-open",
} as const;

export class Ui {
  constructor(private readonly run: (js: string) => Promise<any>) {}

  private button<K extends CommandId>(id: K, which: Which<K>): string {
    return id in WAY_TO
      ? button(id as ButtonId)
      : (ELSEWHERE[id as ElsewhereId] as (...which: unknown[]) => string)(...which);
  }
  command<K extends CommandId>(id: K, ...which: Which<K>): Promise<void> {
    return this.run(`${this.button(id, which)}.click()`);
  }
  isOn(id: ButtonId | "page-hide-panel"): Promise<boolean> {
    return this.run(
      id === "page-hide-panel"
        ? `${this.button(id, [])}.classList.contains('on')`
        : looked(id, `b => b.classList.contains('on')`),
    );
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
    return this.run(
      `(() => { const b = ${button(id)}; return { on: b.classList.contains('on'), off: b.disabled }; })()`,
    );
  }
  reaches(id: ButtonId): Promise<boolean> {
    return this.run(
      looked(id, `b => !!b && b.dataset.cmd === ${js(id)} && b.getBoundingClientRect().width > 0`),
    );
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
    const old = [
        ["▶ 放映", "show-from-current"],
        ["编辑", "view-edit"],
        ["总览", "view-overview"],
        ["放映", "show-from-current"],
      ] as const,
      seen: string[] = [];
    for (const [name, id] of old) seen.push(name + ((await this.isOff(id)) ? "灰" : ""));
    return seen;
  }

  status(): Promise<string> {
    return this.run(
      `(() => { const said = ${one("#fe-banner.open:not(.fe-warning) .fe-said")}; return said ? '母版视图　' + said.textContent.slice(2).split('，')[0] : '第 ' + (${RAIL}.findIndex(r => r.classList.contains('cur')) + 1) + ' 页，共 ' + ${RAIL}.length + ' 页'; })()`,
    );
  }
  tip(): Promise<string> {
    return this.toast();
  }
  toast(): Promise<string> {
    return this.run(
      `(${one("#fe-banner.open.fe-warning .fe-said")} || ${one("#toast")}).textContent`,
    );
  }
  shownToast(): Promise<string | false> {
    return this.run(
      `(() => { const t = ${one("#toast")}; return !!t && t.classList.contains('open') && t.textContent; })()`,
    );
  }
  saveState(): Promise<string> {
    return this.run(
      `(() => { const s = ${one("#fe-top [data-cmd=save]")}, words = s.textContent, n = /^保存 (\\d+) 处$/.exec(words); return s.closest('[hidden]') ? '已保存' : n ? '有 ' + n[1] + ' 处没保存' : words; })()`,
    );
  }
  saveButton(): Promise<string | null> {
    return this.run(
      `(() => { const s = ${one("#fe-top [data-cmd=save]")}; return s.closest('[hidden]') ? null : s.textContent; })()`,
    );
  }

  exportDialog(): Promise<{
    title: string;
    facts: string[];
    notes: boolean;
    said: string[];
    go: string;
  } | null> {
    return this.run(
      `(() => { const box = ${one("#fe-modal.open .fe-box:has(.fe-export)")}, shown = css => [...box.querySelectorAll(css)].filter(n => !n.hidden).map(n => n.textContent); return box && { title: box.querySelector('h3').textContent, facts: shown('.fe-fact'), notes: shown('.fe-check').length > 0, said: shown('.fe-export > :is(.fe-ours, .fe-goes, .fe-left)'), go: box.querySelector('.fe-main').textContent }; })()`,
    );
  }
  exportEnd(): Promise<string[]> {
    return this.run(`${all("#fe-exported > *")}.map(n => n.textContent)`);
  }

  buttonsSeen(): Promise<string[]> {
    return this.run(
      `[...document.querySelectorAll('button[data-cmd]')].filter(b => b.getBoundingClientRect().width > 0 && getComputedStyle(b).visibility !== 'hidden').map(b => b.dataset.cmd)`,
    );
  }
  shortcutsListed(): Promise<string[]> {
    return this.run(
      `[...document.querySelectorAll('#fe-modal.open .fe-shortcuts [data-cmd]')].flatMap(p => p.dataset.cmd.split(' '))`,
    );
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
    return this.run(`(${js(PANELS)})[${SIDE}] || null`);
  }
  masterBanner(): Promise<string | null> {
    return this.run(
      `(${one("#fe-banner.open:not(.fe-warning) .fe-said")} || { textContent: null }).textContent`,
    );
  }
  warning(): Promise<string | null> {
    return this.run(
      `(${one("#fe-banner.open.fe-warning .fe-said")} || { textContent: null }).textContent`,
    );
  }

  railShown(): Promise<boolean> {
    return this.run(
      `(() => { const rail = ${one("#fe-rail")}; return rail.offsetWidth > 0 && getComputedStyle(rail).visibility !== 'hidden'; })()`,
    );
  }
  railScrolls(): Promise<boolean> {
    return this.run(
      `(() => { const l = ${one("#fe-ths")}; return l.scrollHeight > l.clientHeight; })()`,
    );
  }
  railNames(): Promise<string[]> {
    return this.run(
      `${RAIL}.map(r => (r.querySelector('.fe-ln') || r.querySelector('.fe-no b')).textContent)`,
    );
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
    return this.run(
      `${RAIL}[${k}].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))`,
    );
  }
  thumbBox(k: number): Promise<{ x: number; y: number; height: number }> {
    return this.run(
      `(() => { const row = ${RAIL}[${k}]; row.scrollIntoView({ block: 'nearest' }); const r = row.querySelector('.fe-bx').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, height: r.height }; })()`,
    );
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
    return this.run(
      `(() => { const i = ${one("#fe-rail .fe-ln > input")}; return i && document.activeElement === i ? i.value : null; })()`,
    );
  }
  fillLayoutName(name: string): Promise<void> {
    return this.run(
      `(() => { const i = ${one("#fe-rail .fe-ln > input")}; i.value = ${js(name)}; i.blur(); })()`,
    );
  }

  async menu(): Promise<string[]> {
    const rows = await this.menuRows(),
      old = js(OLD_WORDS);
    if (!rows.some(row => row.id === "page-delete"))
      return rows.map(row => (row.id ? row.label : (row.ticked ? "✓ " : "　") + row.label));
    return PAGE_MENU.map(id => rows.find(row => row.id === id)!.label).map(
      label => JSON.parse(old)[label] ?? label,
    );
  }
  menuRows(): Promise<{ id: string | null; label: string; ticked: boolean }[]> {
    return this.run(
      `${MENU}.map(b => ({ id: b.dataset.cmd || null, label: b.querySelector('.fe-ml').textContent, ticked: b.classList.contains('fe-ticked') }))`,
    );
  }
  menuWords(): Promise<string[]> {
    return this.run(
      `[...document.querySelectorAll('#fe-pop.open > *')].map(n => n.tagName === 'HR' ? '-' : n.matches('.fe-mi') ? [n.querySelector('.fe-ml'), n.querySelector('kbd')].filter(Boolean).map(x => x.textContent).join(' ') : n.textContent)`,
    );
  }
  contextCommand(
    id:
      | "page-new-quick"
      | "page-hide"
      | "layout-new"
      | "layout-duplicate"
      | "layout-rename"
      | "layout-delete",
  ): Promise<void> {
    return this.run(`${one(`#fe-pop.open [data-cmd=${id}]`)}.click()`);
  }
  menuOnScreen(): Promise<boolean> {
    return this.run(`${one("#fe-pop")}.getBoundingClientRect().bottom <= innerHeight`);
  }
  tickedLayoutInView(layout: string): Promise<boolean> {
    return this.run(
      inside(
        `${MENU}.find(b => b.classList.contains('fe-ticked') && b.querySelector('.fe-ml').textContent === ${js(layout)})`,
        one("#fe-pop"),
      ),
    );
  }

  dialogChoices(): Promise<string[]> {
    return this.run(`${DIALOG}.map(${CHOICE})`);
  }
  sampleChoices(): Promise<string[]> {
    return this.run(`${SAMPLES}.map(${CHOICE})`);
  }
  samplesDrawn(): Promise<string[]> {
    return this.run(
      `${SAMPLES}.filter(b => b.querySelector('.slide')).map(b => b.lastChild.textContent)`,
    );
  }
  dialogPicturesFit(): Promise<boolean> {
    return this.run(
      `${all("#fe-modal .fe-pic")}.every(p => { const r = p.getBoundingClientRect(), g = p.closest('.fe-new-page').getBoundingClientRect(); return r.width > 60 && r.width < g.width / 5 && Math.abs(r.width / r.height - window.DECK.size[0] / window.DECK.size[1]) < 0.05; })`,
    );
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
    return this.run(
      `(${OPEN_FORMAT}, [...document.querySelectorAll('#rv .fe-layers > *')].map(n => n.textContent))`,
    );
  }
  floating(): Promise<string[][] | null> {
    return this.run(
      `(() => { const bar = ${one("#fe-float")}; return bar.hidden ? null : [...bar.children].reduce((groups, n) => (n.matches('.fe-vr') ? groups.push([]) : groups.at(-1).push(n.dataset.cmd), groups), [[]]); })()`,
    );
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
  fieldValue(field: Field): Promise<string> {
    return this.run(`${one(`#rv [data-field=${field}]`)}.value`);
  }
  focusField(field: Field): Promise<void> {
    return this.run(`${one(`#rv [data-field=${field}]`)}.focus()`);
  }
  chartGrid(): Promise<string[][]> {
    return this.run(
      `${all("#rv .fe-chart-row")}.map(r => [...r.querySelectorAll('.fe-chart-corner, input')].map(n => n.value ?? n.textContent))`,
    );
  }
  chartColumns(): Promise<[left: number, width: number][][]> {
    return this.run(
      `${all("#rv .fe-chart-row")}.map(r => [...r.children].filter(n => !n.matches('.fe-chart-end')).map(n => n.getBoundingClientRect()).map(b => [Math.round(b.left), Math.round(b.width)]))`,
    );
  }
  focusChart(
    field: readonly [row: number, column: number] | "unit" | "min" | "max",
  ): Promise<void> {
    return this.run(`${one(`#rv [data-field="chart ${field}"]`)}.focus()`);
  }
  chartScale(): Promise<string[]> {
    return this.run(
      `${all('#rv :is([data-field="chart min"], [data-field="chart max"])')}.map(n => n.value || n.placeholder)`,
    );
  }
  chartFocus(): Promise<string | null> {
    return this.run(`document.activeElement.dataset.field ? document.activeElement.value : null`);
  }
  pressChart(title: string): Promise<void> {
    return this.run(`${one(`#rv .fe-facts [title="${title}"]`)}.click()`);
  }
  chartButtons(): Promise<string[]> {
    return this.run(
      `${all("#rv .fe-facts :is(.fe-seg .fe-choice, .fe-switch, .fe-sec:has(.fe-chart-grid) .fe-b)")}.map(b => b.title + (b.classList.contains('on') ? ' ✓' : ''))`,
    );
  }
  chartRefusal(): Promise<{ says: string; under: string[] } | null> {
    return this.run(
      `(() => { const p = ${one("#rv .fe-wrong")}; return p && { says: p.textContent, under: [...p.previousElementSibling.querySelectorAll('input, span')].map(n => n.value ?? n.textContent).filter(Boolean) }; })()`,
    );
  }
  dockSpare(): Promise<number> {
    return this.run(
      `(${OPEN_FORMAT}, Math.floor(${one("#fe-foot")}.getBoundingClientRect().width - ${one("#fe-dock")}.getBoundingClientRect().width))`,
    );
  }
  styleSets(): Promise<string[]> {
    return this.run(
      `(${OPEN_FORMAT}, ${all("#rv .fe-choice:has(>.fe-dot)")}.map(b => b.textContent + (b.classList.contains('on') ? ' ✓' : '')))`,
    );
  }
  putStyleSet(name: string): Promise<void> {
    return this.run(
      `${all("#rv .fe-choice:has(>.fe-dot)")}.find(b => b.textContent === ${js(name)}).click()`,
    );
  }
  transition(): Promise<string | null> {
    return this.faceOf("page-transition-menu");
  }
  transitionChoices(): Promise<string[]> {
    return this.run(
      `(() => { const b = ${button("page-transition-menu")}; b.click(); const seen = ${MENU}.map(m => (m.classList.contains('fe-ticked') ? '✓ ' : '') + m.querySelector('.fe-ml').textContent); b.click(); return seen; })()`,
    );
  }
  setTransition(name: string): Promise<void> {
    return this.run(`${menuItem("page-transition-menu", name)}.click()`);
  }
  readers(): Promise<string | null> {
    return this.faceOf("audience-mark");
  }
  readerChoices(): Promise<string[]> {
    return this.run(
      `(() => { const b = ${button("audience-mark")}; b.click(); const seen = ${MENU}.map(m => (m.classList.contains('fe-ticked') ? '✓ ' : '') + m.querySelector('.fe-ml').textContent); b.click(); return seen; })()`,
    );
  }
  setReaders(who: string): Promise<void> {
    return this.run(`${menuItem("audience-mark", who)}.click()`);
  }
  readerTags(): Promise<string[]> {
    return this.run(`${all("#sh-marks .fe-readers")}.map(n => n.textContent)`);
  }
  thumbReaders(): Promise<(string | null)[]> {
    return this.run(
      `${RAIL}.map(r => (r.querySelector('.fe-for') || { textContent: null }).textContent)`,
    );
  }
  noteTexts(): Promise<string[]> {
    return this.run(`(${OPEN_FORMAT}, ${NOTES}.map(n => n.value))`);
  }
  noteReaders(): Promise<string[]> {
    return this.run(`${all("#rv .fe-note-for")}.map(b => b.textContent)`);
  }
  noteCentre(row: number): Promise<[number, number]> {
    return this.run(
      `(${OPEN_FORMAT}, ${NOTES}[${row}].scrollIntoView({ block: 'nearest' }), ${centreOf(`${NOTES}[${row}]`)})`,
    ) as Promise<[number, number]>;
  }
  selectNote(): Promise<void> {
    return this.run(`document.activeElement.select()`);
  }
  addNote(): Promise<void> {
    return this.run(`(${OPEN_FORMAT}, ${one('#rv [title="加一条"]')}.click())`);
  }
  dropNote(row: number): Promise<void> {
    return this.run(`${all('#rv [title="删掉这一条"]')}[${row}].click()`);
  }
  setNoteReaders(row: number, who: string): Promise<void> {
    return this.run(
      `(${all("#rv .fe-note-for")}[${row}].click(), ${MENU}.find(b => b.querySelector('.fe-ml').textContent === ${js(who)}).click())`,
    );
  }
  noteReaderChoices(row: number): Promise<string[]> {
    return this.run(
      `(() => { const b = ${all("#rv .fe-note-for")}[${row}]; b.click(); const seen = ${MENU}.map(m => m.querySelector('.fe-ml').textContent); b.click(); return seen; })()`,
    );
  }
  fixedCard(): Promise<string | null> {
    return this.run(`(${one("#fe-fixed:not([hidden])")} || { textContent: null }).textContent`);
  }

  hideLabel(): Promise<string> {
    return this.run(`${ELSEWHERE["page-hide-panel"]()}.title`);
  }
  openPanel(panel: keyof typeof PANELS): Promise<void> {
    return this.run(`${SIDE} === ${js(panel)} || ${button(PANEL_BY[panel])}.click()`).then(
      () => undefined,
    );
  }
  historyTexts(): Promise<string[]> {
    return this.run(
      `${MARKS}.map(r => { const [was, now] = [...r.querySelector('.fe-words').children].map(n => n.textContent); return now === undefined ? was : \`「\${was}」→「\${now}」\`; })`,
    );
  }
  historyHas(what: string): Promise<boolean> {
    return this.run(`${MARKS}.some(r => r.textContent.includes(${js(what)}))`);
  }
  historyUndoable(): Promise<boolean> {
    return this.run(`!!${one("#rv .fe-change .fe-back")}`);
  }
  historyPlace(): Promise<string> {
    return this.run(`${one("#rv .fe-change .fe-at")}.textContent`);
  }
  historyStates(): Promise<string[]> {
    return this.run(
      `${CHANGES}.map(r => (r.querySelector(':scope > .fe-at > span + span') || { textContent: '' }).textContent)`,
    );
  }
  historyBy(): Promise<string[]> {
    return this.run(`${CHANGES}.map(r => r.querySelector('.fe-by b').textContent)`);
  }
  historyBatch(): Promise<string | null> {
    return this.run(
      `(() => { const b = ${one("#rv .fe-batch")}; return b && [b.querySelector('.fe-words'), b.querySelector('.fe-at')].map(n => n.textContent).join('，'); })()`,
    );
  }
  historyInBatch(): Promise<number> {
    return this.run(`${all("#rv .fe-kids > .fe-change")}.length`);
  }
  historyEmpty(): Promise<string | null> {
    return this.run(`(${one("#rv .fe-nothing")} || { textContent: null }).textContent`);
  }
  replaceAllLabel(): Promise<string | null> {
    return this.run(
      `(() => { const b = ${ELSEWHERE["find-replace-all"]()}; return b.offsetWidth ? b.textContent : null; })()`,
    );
  }
  findShown(): Promise<boolean> {
    return this.run(`!!${one("#fe-find.open")}`);
  }
  findHits(): Promise<string[]> {
    return this.run(`${all("#fe-find.open .fe-hit")}.map(n => n.textContent)`);
  }
  findSaid(): Promise<string | null> {
    return this.run(
      `(${one("#fe-find.open .fe-none:not([hidden])")} || { textContent: null }).textContent`,
    );
  }
  findEverywhere(): Promise<void> {
    return this.run(`${one("#fe-find input[type=checkbox]")}.click()`);
  }
  focusReplacement(): Promise<void> {
    return this.run(`${all("#fe-find input")}[1].focus()`);
  }
  fillFind(find: string, to: string): Promise<void> {
    return this.run(
      `(() => { const [find, to] = ${all("#fe-find input")}; to.value = ${js(to)}; find.value = ${js(find)}; find.dispatchEvent(new Event('input', { bubbles: true })); })()`,
    );
  }

  clashText(): Promise<string | false> {
    return this.run(
      `(() => { const b = ${one("#fe-modal.open .fe-clash")}; return !!b && b.closest('.fe-box').textContent; })()`,
    );
  }
  clashShown(): Promise<boolean> {
    return this.run(`!!${one("#fe-modal.open .fe-clash")}`);
  }
  clashChoices(): Promise<string[]> {
    return this.run(`${CLASH}.map(b => b.textContent)`);
  }

  canComment(): Promise<boolean> {
    return this.run(
      `${one("#fe-bar [data-cmd=comment-panel-toggle]")}.getBoundingClientRect().width > 0`,
    );
  }
  placingComment(): Promise<boolean> {
    return this.run(bodyHas("rv-pick"));
  }
  addComment(block: string, text: string): Promise<void> {
    return this.run(`(() => {
      const shell = window.DECK.shell;
      shell.select(window.DECK.current().el.querySelector('.b[data-id=${js(block)}]'));
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', bubbles: true, cancelable: true }));
      const words = ${one(".fe-cbox textarea")};
      words.value = ${js(text)};
      words.dispatchEvent(new Event('input'));
      ${one(".fe-cbox .fe-send")}.click();
    })()`);
  }
  async commentPanel(): Promise<[wholeDeckOff: boolean, newOff: boolean]> {
    await this.openPanel("comments");
    return this.run(`[${one("#rv .fe-whole")}.disabled, ${one(".fe-side-head .fe-new")}.disabled]`);
  }
  commentRow(): Promise<number[]> {
    return this.run(
      `(() => { const r = ${one("#rv .fe-cc-main")}.getBoundingClientRect(); return [r.left + 20, r.top + r.height / 2]; })()`,
    );
  }
  commentCard(): Promise<string | null> {
    return this.run(`(${one("#rv .fe-cc.on")} || { textContent: null }).textContent`);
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
    return this.run(bodyHas("fe-overview"));
  }
  closeOverview(): Promise<void> {
    return this.run(
      `void document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))`,
    );
  }
  overviewCovers(): Promise<boolean[]> {
    return this.run(
      `(() => { const r = ${one("#fe-room")}.getBoundingClientRect(), covers = (x, y) => document.elementFromPoint(x, y).closest('#fe-over') !== null; return [covers(r.left + 100, r.top + r.height / 2), covers(r.left + r.width / 2, r.top + r.height / 2), ...['#fe-top', '#fe-r2', '#fe-dock'].map(css => { const b = document.querySelector(css).getBoundingClientRect(); return covers(b.left + b.width / 2, b.top + b.height / 2); })]; })()`,
    );
  }
  presenterReady(): Promise<boolean> {
    return this.run(`!!${one("#pv")}`);
  }
}
