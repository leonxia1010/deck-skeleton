import type { Group } from "../variants.ts";
import { bench, pageFile, pageFileOf, pageSecs, slide, variants } from "./address.js";
import { nameIn, reload } from "./doc.js";
import { el, who } from "./dom.js";
import { sendNow } from "./handoff.ts";
import * as host from "./host.ts";
import { lendWeb } from "./insert.ts";
import type { Item } from "./menu.ts";
import { drawBanner, say } from "./notice.ts";
import { openTakes } from "./overview.ts";
import { buildThumbs } from "./pages.js";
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
  op: "variant-add" | "variant-use" | "variant-del",
  page: string,
  n: number | undefined,
  words: (n: number) => string,
  then: (n: number) => void = () => {},
): Promise<void> {
  return sendNow(
    "api/edit",
    { file: page, op, by: who(), ...(n === undefined ? {} : { n }) },
    "没改成",
    (body, unread) => {
      const { change: made } = body as Done;
      if (!made) return;
      then(made.variants.n);
      say(words(made.variants.n) + unread, [
        "撤销",
        () =>
          void sendNow("api/undo", { id: made.id, by: who() }, "没撤掉", (_, still) =>
            say(`撤掉了${still}`),
          ),
      ]);
    },
  );
}
export const addTake = (page: string): Promise<void> =>
  change(
    "variant-add",
    page,
    undefined,
    n => `给第 ${pageNumber(page)} 页加了方案 ${n}`,
    n => {
      const made = groupAt(page)?.all.find(v => v.n === n);
      if (made && !boarding()) void lookAt(made.file);
    },
  );
export const useTake = (page: string, n: number): Promise<void> =>
  change("variant-use", page, n, () => `第 ${pageNumber(page)} 页换成了方案 ${n}`);
export const dropTake = (page: string, n: number): Promise<void> =>
  change("variant-del", page, n, () => `删掉了第 ${pageNumber(page)} 页的方案 ${n}`);

export function takesItems(files: readonly string[]): Item[] {
  const [page] = files;
  if (!page || files.length > 1) return [];
  return [
    { label: "加一个方案", run: () => void addTake(page) },
    ...(groupAt(page) ? [{ label: "并排看方案", run: () => openTakes(page) }] : []),
  ];
}

function button(text: string, tip: string, run: () => void): HTMLButtonElement {
  const node = el("button", "fe-b", text) as HTMLButtonElement;
  node.type = "button";
  node.title = tip;
  node.onmousedown = e => e.preventDefault();
  node.onclick = run;
  return node;
}
export function takesBar({ use, all }: Group): HTMLElement[] {
  const here = fileOf(host.current().el),
    page = pageFile(here),
    now = numberOf(here),
    sides = el("span", "fe-sides");
  sides.append(
    ...all.map(({ n, file }) => {
      const side = button(
        `方案 ${n}`,
        n === use ? "放映和导出用的是这个" : "看这个方案，能在上面改",
        () => void lookAt(file),
      );
      side.classList.toggle("on", n === now);
      side.classList.toggle("fe-used", n === use);
      return side;
    }),
  );
  const chosen =
    now === use
      ? el("span", "fe-using", "正在用")
      : button("用这个", "放映和导出都用这个方案", () => void useTake(page, now!));
  return [sides, chosen, button("并排看", "把这一页的方案放在一起比", () => openTakes(page))];
}

export function mountTakes(): void {
  document.addEventListener("deck:show", () => {
    putBack([pageFileOf(host.current().el)]);
    drawBanner();
  });
  document.addEventListener("deck:takes", () =>
    queueMicrotask(() => {
      if (editing() && !inMaster()) buildThumbs();
      drawBanner();
    }),
  );
}
