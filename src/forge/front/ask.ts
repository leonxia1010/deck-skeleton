import { nodeAt, refKey, refOf } from "./address.js";
import { commandButton } from "./buttons.ts";
import { select } from "./canvas.js";
import { write } from "./comments.ts";
import { drawMarks } from "./comment-pins.ts";
import { el, t } from "./dom.js";
import { action, type Field, field } from "./fields.ts";
import { pickWaiter } from "./handoff.ts";
import * as host from "./host.ts";
import { icon } from "./icons.ts";
import { say } from "./notice.ts";
import { chosen, nameOf, targetOfAll } from "./place.ts";
import { enter, setAsking, ui } from "./ui.ts";

type Ref = { readonly file: string; readonly lang: string; readonly id: string };
const MOST = 2;
export const askBar: HTMLElement = el("div", "fe-ask");
const chips = el("span", "fe-chips");
let refs: readonly Ref[] = [],
  line: Field | null = null;

const refTo = (node: Element) => refOf(node) as Ref;
const nodes = (): Element[] =>
  refs
    .map(ref => nodeAt(ref) as Element | null)
    .filter((node): node is Element => !!node && host.current().el.contains(node));
export function refsShown(): Element[] {
  return ui.asking ? nodes() : [];
}
export function askHolds(): boolean {
  return ui.asking && !!line?.area.value.trim();
}

export function openAsk(): void {
  if (!line) build();
  refs = chosen().map(refTo);
  if (refs.length) select(null);
  setAsking(true);
  line!.area.focus();
}
export function closeAsk(): void {
  setAsking(false);
  (document.activeElement as HTMLElement | null)?.blur();
}
function letGo(): void {
  const { area } = line ?? {},
    text = area?.value ?? "",
    left = refs,
    { index, lang } = host.current();
  if (!area || !text.trim()) return;
  fill(area, "");
  say(t("这句没发出去", "Not sent"), [
    t("接着写", "Keep writing"),
    () => {
      host.show(index, lang);
      refs = left;
      fill(area, text);
      setAsking(true);
      area.focus();
    },
  ]);
}
function fill(area: HTMLTextAreaElement, text: string): void {
  area.value = text;
  area.dispatchEvent(new Event("input"));
}
export function addRef(node: Element): void {
  const ref = refTo(node);
  if (!refs.some(other => refKey(other) === refKey(ref))) refs = [...refs, ref];
  backToLine();
}
export function backToLine(): void {
  enter({ is: "idle" });
  line!.area.focus();
}

function build(): void {
  line = field(
    "描述要做的更改",
    "",
    () => {},
    (text, at) =>
      pickWaiter(at, waiter => {
        const target = targetOfAll(nodes());
        fill(line!.area, "");
        closeAsk();
        write(target, text, "ai", waiter);
      }),
  );
  askBar.append(chips, line.area, commandButton("ask-point", "icon"), line.send);
  document.addEventListener("mousedown", e => {
    const at = e.target as Element;
    if (
      ui.asking &&
      ui.mode.is === "idle" &&
      !askHolds() &&
      !at.closest(".fe-ask, #fe-pop, [data-cmd=ask-open]")
    )
      closeAsk();
  });
}
function chip(name: string, drop?: () => void): HTMLElement {
  const node = el("span", "fe-ref");
  node.append(el("span", "", name));
  if (drop) node.append(action(icon("close"), drop, "去掉", "fe-square"));
  return node;
}
export function drawAsk(): void {
  askBar.classList.toggle("open", ui.asking);
  if (!ui.asking) return letGo();
  const there = nodes(),
    rest = there.length - MOST;
  chips.replaceChildren(
    ...there.slice(0, MOST).map((node, at) =>
      chip(nameOf(node), () => {
        refs = refs.filter(ref => nodeAt(ref) !== there[at]);
        drawAsk();
        drawMarks();
        line!.area.focus();
      }),
    ),
    ...(rest > 0 ? [chip(`还有 ${rest} 样`)] : []),
  );
}
