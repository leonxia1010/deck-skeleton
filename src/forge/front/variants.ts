import type { Said as Kept } from "../edit.ts";
import type { Group } from "../variants.ts";
import { bench, pageFile, pageFileOf, pageSecs, slide, variants } from "./address.js";
import { follow } from "./canvas.js";
import { nameIn, reload } from "./doc.js";
import { el, get, who } from "./dom.js";
import { sendNow } from "./handoff.ts";
import { when } from "./history.js";
import * as host from "./host.ts";
import { icon } from "./icons.ts";
import { lendWeb } from "./insert.ts";
import { type Item, openMenu } from "./menu.ts";
import { drawBanner, say } from "./notice.ts";
import { openTakes } from "./overview.ts";
import { buildThumbs, paint } from "./pages.js";
import { commit } from "./text.js";
import { editing, inMaster, onPages, showAt, ui } from "./ui.ts";

export { openTakes };
export type Variant = Group["all"][number];
type Done = {
  readonly change: { readonly id: string; readonly variants: { readonly n: number } } | null;
};

const groups = () => variants as Readonly<Record<string, Group>>;
const fileOf = (section: HTMLElement) => section.dataset.file!;
const numberOf = (file: string) => groupAt(file)?.all.find(v => v.file === file)?.n;

export const groupAt = (file: string): Group | undefined => groups()[pageFile(file)];
export const groupHere = (): Group | undefined =>
  onPages() ? groupAt(fileOf(host.current().el)) : undefined;
export const takeAt = (file: string): number | undefined =>
  pageFile(file) === file ? undefined : numberOf(file);
export const nameAt = (file: string, before = ""): string =>
  pageFile(file) === file ? "" : `${before}方案 ${numberOf(file)}`;
export const seenTake = (): { variant?: number } =>
  groupHere() ? { variant: numberOf(fileOf(host.current().el))! } : {};
export const takeShown = (page: string, n: number): boolean | undefined => {
  const group = Object.entries(groups()).find(([file]) => nameIn(file) === page)?.[1],
    { name } = host.current();
  return group?.all.some(v => v.n === n) ? name === page && seenTake().variant === n : undefined;
};

const seated = (page: string, lang: string): HTMLElement | undefined =>
  pageSecs(lang).find((section: HTMLElement) => pageFileOf(section) === page);

export function seatFile(file: string): boolean {
  return host.deck.langs
    .map(lang => {
      const next: HTMLElement | null = slide({ file }, lang),
        now = seated(pageFile(file), lang);
      if (!next || !now || next === now) return false;
      for (const mark of ["data-hidden", "data-page-for"]) {
        const value = now.getAttribute(mark);
        if (value === null) next.removeAttribute(mark);
        else next.setAttribute(mark, value);
      }
      now.classList.remove("on");
      now.replaceWith(next);
      bench.append(now);
      return true;
    })
    .some(Boolean);
}
export function takeAway(file: string): void {
  if (seatFile(pageFile(file)) && !inMaster()) host.reread(null);
  for (const lang of host.deck.langs) slide({ file }, lang)?.remove();
}
export function putBack(but: readonly string[] = []): void {
  const away = [...new Set<string>(pageSecs(host.deck.langs[0]!).map(fileOf))].filter(
    file => pageFile(file) !== file && !but.includes(pageFile(file)),
  );
  if (!away.map(file => seatFile(pageFile(file))).some(Boolean)) return;
  if (!inMaster()) host.reread(null);
  host.renumber();
}
export function bring(file: string): void {
  if (!slide({ file }, host.deck.langs[0])) return void (groupAt(file) && lookAt(file));
  if (!seatFile(file)) return;
  host.reread(nameIn(pageFile(file)));
  host.renumber();
}

const fresh = new Set<HTMLElement>();
export const readied = (file: string): boolean =>
  host.deck.langs.every(lang => {
    const section: HTMLElement | null = slide({ file }, lang);
    return section !== null && !fresh.has(section);
  });
export const drawnAside = (): string[] =>
  [...new Set(Object.values(groups()).flatMap(({ all }) => all.map(v => v.file)))].filter(
    file => pageFile(file) !== file && readied(file),
  );

async function ready(file: string): Promise<string | undefined> {
  if (readied(file)) return;
  const stubs = host.deck.langs.flatMap(lang => {
    if (slide({ file }, lang)) return [];
    const stub = seated(pageFile(file), lang)!.cloneNode(false) as HTMLElement;
    stub.classList.remove("on");
    stub.dataset.file = file;
    fresh.add(stub);
    bench.append(stub);
    return [stub];
  });
  const said = (await reload(file).catch(() => "本地服务停了")) as string | undefined;
  for (const stub of stubs) {
    fresh.delete(stub);
    if (said) stub.remove();
  }
  if (said) return `方案 ${numberOf(file)} 画不出来：${said}`;
  const webs = new Set(
    [...bench.querySelectorAll<HTMLElement>("[data-web]")]
      .map(node => node.dataset.web!)
      .filter(html => html && !host.hasWeb(html)),
  );
  await Promise.all([...webs].map(lendWeb));
  return undefined;
}
let turn = 0;
export async function lookAt(file: string, show = true): Promise<string | undefined> {
  if (show) commit();
  const mine = show ? ++turn : turn,
    said = await ready(file);
  if (!show) return said;
  if (mine !== turn || (!groupAt(file) && pageFile(file) !== file)) return;
  if (said) say(said);
  else showAt({ file }, host.current().lang);
  return said;
}

const pageNumber = (page: string) => host.pages().indexOf(nameIn(page)) + 1;
const boarding = () => ui.view.at === "over";
function change(
  op: "variant-add" | "variant-use" | "variant-del" | "variant-note" | "variant-order",
  page: string,
  n: number | undefined,
  words: (n: number) => string,
  then: (n: number) => void = () => {},
  more: { note?: string; to?: number } = {},
): Promise<void> {
  return sendNow(
    "api/edit",
    { file: page, op, by: who(), ...(n === undefined ? {} : { n }), ...more },
    "没改成",
    (body, unread) => {
      const { change: made } = body as Done;
      if (!made) return;
      then(made.variants.n);
      void learn();
      say(words(made.variants.n) + unread, [
        "撤销",
        () =>
          void sendNow("api/undo", { id: made.id, by: who() }, "没撤掉", (_, still) => {
            void learn();
            say(`撤掉了${still}`);
          }),
      ]);
    },
  );
}
export const addTake = (page: string, from?: number): Promise<void> =>
  change(
    "variant-add",
    page,
    from,
    n => `给第 ${pageNumber(page)} 页加了方案 ${n}`,
    n => {
      const made = groupAt(page)?.all.find(v => v.n === n);
      if (made && !boarding()) void lookAt(made.file);
    },
  );
export const useTake = (page: string, n: number): Promise<void> =>
  change("variant-use", page, n, () => `第 ${pageNumber(page)} 页换成了方案 ${n}`);
export function dropTake(page: string, n: number): Promise<void> {
  const seen = fileOf(host.current().el);
  return change(
    "variant-del",
    page,
    n,
    () => `删掉了第 ${pageNumber(page)} 页的方案 ${n}`,
    () => {
      if (!boarding() && groupAt(page)?.all.some(v => v.file === seen)) void lookAt(seen);
    },
  );
}
const noteTake = (page: string, n: number, note: string): Promise<void> =>
  change(
    "variant-note",
    page,
    n,
    () => (note ? `方案 ${n} 的说明改了` : `方案 ${n} 的说明去掉了`),
    () => {},
    { note },
  );
const moveTake = (page: string, n: number, to: number): Promise<void> =>
  change(
    "variant-order",
    page,
    n,
    () => `方案 ${n} 挪到了第 ${to} 个`,
    () => {},
    { to },
  );

export function takesItems(files: readonly string[]): Item[] {
  const [page] = files;
  if (!page || files.length > 1) return [];
  return [
    { label: "加一个方案", run: () => void addTake(page) },
    ...(groupAt(page) ? [{ label: "并排看方案", run: () => openTakes(page) }] : []),
  ];
}

type Said = { readonly note: string; readonly made: string };
let said: Readonly<Record<string, Readonly<Record<number, Kept>>>> | null = null;
async function learn(): Promise<void> {
  const { code, body } = (await get("api/takes").catch(() => ({ code: 0 }))) as {
    code: number;
    body?: { said: Record<string, Record<number, Kept>> };
  };
  if (code !== 200) return;
  said = body!.said;
  drawBanner();
}
export function saidOf(page: string, n: number): Said | null {
  const kept = said?.[nameIn(page)]?.[n],
    made = kept ? [kept.by, kept.ts && when(kept.ts)].filter(Boolean).join(" ") : "";
  return kept && (kept.note || made) ? { note: kept.note, made } : null;
}

const THUMB = 81;
const strip = el("div"),
  sides = el("div", "fe-sides"),
  fetching = new Set<string>(),
  troubles = new Map<string, string>();
strip.id = "fe-strip";
strip.append(sides);
let stripped: string | null = null;

function button(text: string, tip: string, run: () => void): HTMLButtonElement {
  const node = el("button", "fe-b", text) as HTMLButtonElement;
  node.type = "button";
  node.title = tip;
  node.onmousedown = e => e.preventDefault();
  node.onclick = e => {
    e.stopPropagation();
    run();
  };
  return node;
}
function marked(kind: string, mark: "plus" | "more", tip: string, run: () => void) {
  const node = button("", tip, run);
  node.classList.add(kind);
  node.append(icon(mark));
  return node;
}
const WRITE = "写一句说明";
function noteLine(page: string, n: number, about: Said | null): HTMLButtonElement {
  const line = el(
    "button",
    "fe-side-note",
    about?.note || about?.made || WRITE,
  ) as HTMLButtonElement;
  line.type = "button";
  line.classList.toggle("fe-empty", !about);
  line.title = [about?.note, about?.made, "点一下，写这个方案和别的差在哪"]
    .filter(Boolean)
    .join("\n");
  line.onclick = e => {
    e.stopPropagation();
    writeNote(line, page, n, about?.note ?? "");
  };
  return line;
}
function writeNote(line: HTMLElement, page: string, n: number, was: string): void {
  const box = Object.assign(el("input", "fe-side-note-in") as HTMLInputElement, {
    value: was,
    maxLength: 60,
    placeholder: WRITE,
  });
  let over = false;
  const end = (keep: boolean) => {
    if (over) return;
    over = true;
    const note = box.value.replace(/\s+/g, " ").trim();
    box.replaceWith(line);
    if (keep && note !== was) void noteTake(page, n, note);
  };
  box.onmousedown = e => e.stopPropagation();
  box.onclick = e => e.stopPropagation();
  box.onkeydown = e => {
    if (e.isComposing || e.keyCode === 229) return;
    e.stopPropagation();
    if (e.key === "Enter") end(true);
    else if (e.key === "Escape") end(false);
  };
  box.onblur = () => end(true);
  line.replaceWith(box);
  box.focus();
  box.select();
}
function load(file: string): void {
  if (fetching.has(file)) return;
  fetching.add(file);
  void lookAt(file, false).then(said => {
    fetching.delete(file);
    if (said) troubles.set(file, said);
    drawBanner();
  });
}
let dragged = false;
const dropLine = el("i", "fe-side-line");
function dragTake(page: string, n: number): { move: (e: MouseEvent) => void; end: () => void } {
  const cards = [...sides.querySelectorAll(".fe-side")] as HTMLElement[],
    from = cards.findIndex(card => card.dataset.n === `${n}`),
    moving = cards[from]!;
  let to = from;
  dragged = true;
  document.body.classList.add("sh-paging");
  moving.classList.add("fe-moving");
  sides.append(dropLine);
  return {
    move: e => {
      const box = sides.getBoundingClientRect(),
        k = cards.filter(card => {
          const { left, width } = card.getBoundingClientRect();
          return e.clientX >= left + width / 2;
        }).length,
        edge =
          k < cards.length
            ? cards[k]!.getBoundingClientRect().left - 7
            : cards.at(-1)!.getBoundingClientRect().right + 7;
      to = k > from ? k - 1 : k;
      dropLine.style.left = `${edge - box.left - 1.5}px`;
      dropLine.hidden = to === from;
    },
    end: () => {
      document.body.classList.remove("sh-paging");
      moving.classList.remove("fe-moving");
      dropLine.remove();
      if (to !== from) void moveTake(page, n, to + 1);
    },
  };
}
function side(
  page: string,
  { n, file }: Variant,
  use: number,
  now: number | undefined,
  at: number,
  last: number,
) {
  const card = Object.assign(el("div", "fe-side"), {
      _s: slide({ file }, host.current().lang),
      _take: true,
    }),
    picture = el("button", "fe-fr") as HTMLButtonElement,
    foot = el("span", "fe-side-foot"),
    said = troubles.get(file),
    about = saidOf(page, n);
  foot.append(el("span", "fe-side-name", `方案 ${n}`));
  card.classList.toggle("on", n === now);
  card.onmousedown = (e: MouseEvent) => {
    e.preventDefault();
    dragged = false;
    if (!e.button && !(e.target as Element).closest(".fe-b, .fe-side-note, .fe-side-note-in"))
      follow(e, () => dragTake(page, n));
  };
  card.onclick = () => {
    if (!dragged) void lookAt(file);
  };
  picture.type = "button";
  picture.title = n === use ? "放映和导出用的是这个" : "看这个方案，能在上面改";
  picture.style.aspectRatio = host.deck.size.join("/");
  card.dataset.n = `${n}`;
  const items = (): Item[] => [
      n === use
        ? { label: "正在用这个方案", ticked: true, off: true }
        : {
            label: "用这个方案",
            tip: "放映和导出都用这个方案",
            run: () => void useTake(page, n),
          },
      {
        label: about?.note ? "改说明" : "写说明",
        run: () => {
          const live = sides.querySelector(
            `.fe-side[data-n="${n}"] .fe-side-note`,
          ) as HTMLElement | null;
          if (live) writeNote(live, page, n, about?.note ?? "");
        },
      },
      { label: "照这个再加一个", run: () => void addTake(page, n) },
      {
        label: "移动",
        sub: [
          { label: "往前一格", off: at === 0, run: () => void moveTake(page, n, at) },
          { label: "往后一格", off: at === last, run: () => void moveTake(page, n, at + 2) },
        ],
      },
      { label: "并排看方案", run: () => openTakes(page) },
      "-",
      n === use
        ? { label: "删除方案", off: true, tip: "正在用的方案不能删，先用别的方案" }
        : {
            label: "删除方案",
            danger: true,
            tip: "点错了能撤销",
            run: () => void dropTake(page, n),
          },
    ],
    more = marked("fe-side-more", "more", "用这个方案、写说明、删除", () =>
      openMenu(more, items()),
    );
  card.oncontextmenu = (e: MouseEvent) => {
    e.preventDefault();
    openMenu({ x: e.clientX, y: e.clientY }, items());
  };
  card.append(picture, foot, noteLine(page, n, about), more);
  if (n === use) {
    const used = el("span", "fe-using");
    used.title = "正在用：放映和导出用的是这个方案";
    used.append(icon("tick"));
    card.append(used);
  }
  if (said) picture.append(el("span", "fe-trouble", said));
  else if (readied(file)) paint(card);
  else load(file);
  return card;
}
export function drawTakes(on: boolean): void {
  const group = on ? groupHere() : undefined;
  document.body.classList.toggle("fe-has-takes", group !== undefined);
  if (!group) {
    stripped = null;
    return sides.replaceChildren();
  }
  if (sides.querySelector(".fe-side-note-in")) return;
  if (!said) {
    said = {};
    void learn();
  }
  const { el: shown, lang } = host.current(),
    here = fileOf(shown),
    page = pageFile(here),
    key = JSON.stringify([
      here,
      lang,
      group,
      group.all.map(v => [readied(v.file), troubles.get(v.file), saidOf(page, v.n)]),
    ]);
  if (key === stripped) return;
  stripped = key;
  strip.style.setProperty("--k", `${THUMB / host.deck.size[1]}`);
  sides.replaceChildren(
    ...group.all.map((v, at) => side(page, v, group.use, numberOf(here), at, group.all.length - 1)),
    marked("fe-side-add", "plus", "照正在用的这个再加一个方案", () => void addTake(page)),
    button("并排看", "把这一页的方案放在一起比", () => openTakes(page)),
  );
  const at: HTMLElement | null = sides.querySelector(".on");
  if (at) strip.scrollLeft = at.offsetLeft - (strip.clientWidth - at.offsetWidth) / 2;
}
export const takesShown = (): boolean => document.body.classList.contains("fe-has-takes");
export function stepTake(by: number): void {
  const { all } = groupHere()!,
    at = all.findIndex(v => v.file === fileOf(host.current().el));
  void lookAt(all[(at + by + all.length) % all.length]!.file);
}

export function mountTakes(): void {
  document.getElementById("fe")!.append(strip);
  document.addEventListener("deck:show", () => {
    putBack([pageFileOf(host.current().el)]);
    stripped = null;
    troubles.clear();
    drawBanner();
  });
  document.addEventListener("deck:takes", () =>
    queueMicrotask(() => {
      if (editing() && !inMaster()) buildThumbs();
      drawBanner();
      void learn();
    }),
  );
  addEventListener("focus", () => {
    if (takesShown()) void learn();
  });
}
