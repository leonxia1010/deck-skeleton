import { nodeAt } from "./address.js";
import { select, sels } from "./canvas.js";
import { type Kept as Find, keptFind, reopenFind } from "./find.ts";
import * as host from "./host.ts";
import { inMaster, keep, remembered } from "./ui.ts";

type Place = {
  readonly page: string | null;
  readonly lang: string;
  readonly picked: readonly object[];
  readonly find: Find | null;
};
const PLACE = `deck-forge-place:${location.pathname}`;
const reloaded = () =>
  (performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined)
    ?.type === "reload";

export function mountComeback(): void {
  const place = reloaded() ? remembered<Place>(PLACE) : null;
  addEventListener("pagehide", () => {
    const { name, lang } = host.current();
    keep(PLACE, { page: name, lang, picked: sels, find: keptFind() } satisfies Place);
  });
  if (!place) return;
  const at = inMaster()
    ? -1
    : host.list(place.lang).findIndex(section => section.getAttribute("data-page") === place.page);
  if (at >= 0) host.show(at, place.lang);
  select(place.picked.map(nodeAt));
  if (place.find) reopenFind(place.find);
}
