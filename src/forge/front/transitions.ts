import type { Json, Raw } from "../deck.ts";
import { isTransition, TRANSITION_NAMES, transitionName } from "../transition.ts";
import { DECK_FILE } from "./address.js";
import { act, indexIn, pagesNow, raws } from "./doc.js";
import { type Choice, openMenu, type Spot } from "./menu.ts";
import { say } from "./notice.ts";
import { chosen } from "./pages.js";
import { MIXED } from "./readers.ts";

type Page = { readonly transition: Json };

const files = (): string[] => chosen();
const ownOf = (file: string): Json => (pagesNow() as Page[])[indexIn(pagesNow(), file)]!.transition;
const labelOf = (own: Json): string => {
  if (own !== null) return transitionName(own);
  const whole = (raws as Record<string, Raw>)[DECK_FILE]?.transition;
  return `${transitionName(null)}（${isTransition(whole) ? TRANSITION_NAMES[whole] : TRANSITION_NAMES.none}）`;
};
function ownNow(): Json | undefined {
  const all = files().map(ownOf);
  return all.every(own => own === all[0]) ? all[0] : undefined;
}

export function transitionLabel(): string {
  const now = ownNow();
  return now === undefined ? MIXED : labelOf(now);
}
export function transitionMenu(at: Spot): void {
  const now = ownNow();
  openMenu(
    at,
    [null, ...Object.keys(TRANSITION_NAMES)].map((own): Choice => ({
      label: labelOf(own),
      ticked: own === now,
      run: () => {
        if (own === now) return;
        act(
          files()
            .filter(file => ownOf(file) !== own)
            .map(file => ({ file, op: "transition", value: own })),
        );
        say(`切换改成${labelOf(own)}，⌘Z 能撤销`);
      },
    })),
  );
}
