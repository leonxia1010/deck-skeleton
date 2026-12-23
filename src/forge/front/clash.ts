import { el } from "./dom.js";
import { closeModal, openModal } from "./modal.ts";

type Clash = {
  readonly title: string;
  readonly place: string;
  readonly texts: readonly (readonly [whose: string, text: string])[];
  readonly notes: readonly string[];
  readonly ways: readonly (readonly [label: string, run: () => void])[];
};

export function openClash({ title, place, texts, notes, ways }: Clash): void {
  openModal("clash", title, (body, foot) => {
    const table = el("div", "fe-both");
    if (place) table.append(el("p", "", place));
    for (const [whose, text] of texts) table.append(el("span", "", whose), el("q", "", text));
    body.append(table, ...notes.map(note => el("p", "fe-note", note)));
    ways.forEach(([label, run], at) => {
      const button = el("button", `fe-b ${at === ways.length - 1 ? "fe-main" : "fe-plain"}`, label);
      button.onclick = () => {
        closeModal();
        run();
      };
      foot.append(button);
    });
  });
}
