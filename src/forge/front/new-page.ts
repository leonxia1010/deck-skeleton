import { layersIn, pageFileOf } from "./address.js";
import { commandButton } from "./buttons.ts";
import { layoutNames, tryOut } from "./doc.js";
import { el, t } from "./dom.js";
import * as host from "./host.ts";
import { loadKit, type Sample, samples } from "./kit-list.ts";
import { closeModal, openModal } from "./modal.ts";
import { addPage, copyPages, layoutHere, left, pageToAdd } from "./pages.js";
import { commit } from "./text.js";

type Layout = string | null;
type Choice =
  | { readonly copy: true }
  | { readonly copy: false; readonly layout: Layout; readonly sample: Sample | null };

export function newPageDlg(): void {
  commit();
  openModal("new-page", "新建一页", (body, foot) => {
    const layouts: HTMLElement = el("div", "fe-picks fe-layouts"),
      kinds: HTMLElement = el("div", "fe-picks fe-samples"),
      go: HTMLButtonElement = el("button", "fe-b fe-main", "新建");
    const buttons: { readonly button: HTMLElement; readonly on: () => boolean }[] = [],
      frames = new Map<Sample, HTMLElement>();
    let now: Choice = { copy: false, layout: layoutHere(), sample: null },
      drawn: Layout | undefined,
      turn = 0;

    function add(
      grid: HTMLElement,
      label: string,
      pic: HTMLElement,
      on: () => boolean,
      pick: () => Choice,
    ): void {
      const button: HTMLElement = el("button");
      button.append(pic, el("span", "", label));
      button.onclick = () => choose(pick());
      buttons.push({ button, on });
      grid.append(button);
    }
    function choose(next: Choice): void {
      now = next;
      mark();
      void draw();
      go.focus();
    }
    const mark = (): void =>
      buttons.forEach(({ button, on }) => button.classList.toggle("on", on()));
    async function draw(): Promise<void> {
      if (now.copy || now.layout === drawn || !frames.size) return;
      const layout = (drawn = now.layout),
        mine = ++turn;
      for (const [sample, pic] of frames) {
        const page = await tryOut(pageToAdd(layout, sample.name), host.current().lang).catch(
          () => null,
        );
        if (mine !== turn || !pic.isConnected) return;
        pic.replaceChildren(...(page ? [host.apart(page)] : []));
      }
    }
    function addSamples(): void {
      if (!samples.length || !kinds.isConnected) return;
      const layoutNow = () => (now.copy ? layoutHere() : now.layout),
        holds = (sample: Sample | null) => () => !now.copy && now.sample === sample;
      kinds.before(el("h4", "", "样页"));
      for (const sample of [null, ...samples]) {
        const pic = frame();
        if (sample) frames.set(sample, pic);
        add(
          kinds,
          sample ? t(sample.title.zh, sample.title.en) : t("空白", "Blank"),
          pic,
          holds(sample),
          () => ({ copy: false, layout: layoutNow(), sample }),
        );
      }
      mark();
      fit(kinds);
      void draw();
    }

    const copied = frame("fe-copy");
    copied.append(el("i"));
    add(
      layouts,
      "复制这一页",
      copied,
      () => now.copy,
      () => ({ copy: true }),
    );
    for (const layout of [...layoutNames(), null])
      add(
        layouts,
        layout ?? "无",
        layoutPic(layout),
        () => !now.copy && now.layout === layout,
        () => ({ copy: false, layout, sample: now.copy ? null : now.sample }),
      );
    body.append(el("h4", "", "版式"), layouts, kinds);
    go.onclick = () => {
      closeModal();
      left.focus();
      if (now.copy) copyPages([pageFileOf(host.current().el)]);
      else addPage(now.layout, now.sample);
    };
    foot.append(commandButton("page-new-dialog-cancel", "text"), go);
    mark();
    fit(layouts);
    layouts.querySelector(".on")!.scrollIntoView({ block: "nearest" });
    if (samples.length) addSamples();
    else void loadKit().then(addSamples);
    go.focus();
  });
}

function frame(look = ""): HTMLElement {
  const pic: HTMLElement = el("span", `fe-pic ${look}`.trim());
  if (!look) pic.style.aspectRatio = host.deck.size.join("/");
  return pic;
}
function layoutPic(name: Layout): HTMLElement {
  const pic = frame(),
    layer = [...(layersIn(host.current().lang) as HTMLElement[])].find(s =>
      name === null ? s.dataset.layer === "master" : s.dataset.name === name,
    );
  if (layer) pic.append(host.apart(layer.cloneNode(true) as HTMLElement));
  return pic;
}
function fit(grid: HTMLElement): void {
  grid
    .querySelectorAll<HTMLElement>(".fe-pic")
    .forEach(pic => pic.style.setProperty("--k", String(pic.clientWidth / host.deck.size[0])));
}
