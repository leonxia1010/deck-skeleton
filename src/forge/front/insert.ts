import { frame, pickFile, round, SCALE, select, storeImage } from "./canvas.js";
import { menuItem } from "./commands.ts";
import { reserve } from "./doc.js";
import { get } from "./dom.js";
import * as host from "./host.ts";
import { openMenu, type Spot } from "./menu.ts";
import { say } from "./notice.ts";
import { recorded, SAID } from "../recorded.ts";
import { typeIn } from "./text.js";

type Point = readonly [x: number, y: number];
type Piece =
  | { readonly kind: "tbox" | "circle" | "line" | "table" }
  | { readonly kind: "rect"; readonly corner_radius?: number }
  | { readonly kind: "image"; readonly src: string; readonly bbox?: readonly number[] }
  | { readonly kind: "html"; readonly html: string };
export const pageSize = (): Point => [host.deck.size[0] / SCALE, host.deck.size[1] / SCALE];
const PICTURE: Point = [300, 200];
export const STEP = 12;

const onPage = (then?: (node: Element) => void) =>
  reserve(([node]: [Element], here: boolean) => {
    if (!here) return;
    select([node]);
    then?.(node);
  });
const add = (value: Piece, then?: (node: Element) => void): void =>
  onPage(then)(() => ({ op: "add", value }));
export const addText = (): void => add({ kind: "tbox" }, typeIn);
export const addShape = (kind: "rect" | "circle" | "line"): void => add({ kind });
export const addRounded = (): void => add({ kind: "rect", corner_radius: 16 });
export const addTable = (): void => add({ kind: "table" });

export const askPicture = (): void => pickFile((file: File) => addPicture(file));
export function addPicture(file: File, centre?: Point): void {
  const land = onPage();
  storeImage(
    file,
    "",
    (src: string, width: number, height: number) =>
      land((page: Element) => ({
        op: "add",
        value: {
          kind: "image",
          src,
          ...(width && height ? { bbox: pictureBox(page, width, height, centre) } : {}),
        },
      })),
    () => land(null),
  );
}
function pictureBox(page: Element, width: number, height: number, centre?: Point): number[] {
  const scale = Math.min(PICTURE[0] / width, PICTURE[1] / height);
  return boxFor(page, [width * scale, height * scale], centre);
}
export function boxFor(page: Element, box: Point, centre?: Point): number[] {
  const size = pageSize();
  const start = box.map((side, axis) => {
      const page = size[axis]!,
        middle = centre?.[axis] ?? page / 2,
        at = middle - side / 2;
      return middle > page
        ? Math.max(page, at)
        : middle < 0
          ? Math.min(-side, at)
          : Math.max(0, Math.min(page - side, at));
    }),
    taken = centre ? [] : cornersOn(page);
  while (taken.some(([x, y]) => Math.abs(x - start[0]!) < 1 && Math.abs(y - start[1]!) < 1))
    start.forEach((at, axis) => (start[axis] = at + STEP));
  return round([...start, ...box]);
}
const cornersOn = (page: Element): Point[] =>
  [...page.querySelectorAll<HTMLElement>(":scope > .b[data-id]")].flatMap(node => {
    const box: number[] | null = frame(node);
    return box ? [[box[0]!, box[1]!] as const] : [];
  });

async function addWeb(html: string): Promise<void> {
  add({ kind: "html", html });
  await lendWeb(html);
}
export async function lendWeb(html: string): Promise<void> {
  const got = await get(`api/webs?file=${encodeURIComponent(html)}`).catch(() => null);
  if (got?.code === 200) host.lendWeb(html, got.body.source);
}
export async function webMenu(at: Spot): Promise<void> {
  const got = await get("api/webs").catch(() => null),
    files: string[] | undefined = got?.body.files;
  if (!files) return say("没连上本地服务，列不出网页");
  openMenu(
    at,
    files.length
      ? files.map(html => ({ label: html.replace("assets/", ""), run: () => void addWeb(html) }))
      : [{ label: "assets 文件夹里还没有网页（.html）", off: true }],
  );
}

type Component = { readonly name: string; readonly title: string };
async function addComponent({ name, title }: Component): Promise<void> {
  const land = onPage(),
    got = await get(`api/kit?component=${name}`).catch(() => null);
  if (got?.code !== 200) return (land(null), say(got?.body.error ?? "没放上去：没连上本地服务"));
  const { blocks, size } = got.body;
  land((page: Element) => {
    const frame = boxFor(page, size);
    return {
      op: "paste",
      value: {
        blocks,
        frames: Object.fromEntries(Object.keys(blocks).map(lang => [lang, [frame]])),
      },
      what: recorded(SAID.component, { title }),
    };
  });
}
export async function componentMenu(at: Spot): Promise<void> {
  const got = await get("api/kit").catch(() => null),
    components: Component[] | undefined = got?.body.components;
  if (!components) return say("没连上本地服务，列不出组件");
  openMenu(
    at,
    components.map(component => ({
      label: component.title,
      run: () => void addComponent(component),
    })),
  );
}

export const shapeMenu = (at: Spot): void =>
  openMenu(
    at,
    (["insert-rect", "insert-round", "insert-circle", "insert-line"] as const).map(id =>
      menuItem(id, { icon: SHAPE_ICONS[id] }),
    ),
  );
const SHAPE_ICONS = {
  "insert-rect": "rect",
  "insert-round": "round",
  "insert-circle": "oval",
  "insert-line": "minus",
} as const;
