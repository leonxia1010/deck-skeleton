import { createHash } from "node:crypto";
import { find, findAll, remove, sub } from "./oxml.ts";
import type { Presentation } from "./presentation.ts";
import type { Section } from "./schema.ts";

const SECTIONS_EXT_URI = "{521415D9-36F7-43E2-AB2F-B90AF26B5E84}";

const guidOf = (seed: string) =>
  `{${createHash("sha256")
    .update(seed)
    .digest("hex")
    .slice(0, 32)
    .replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5")
    .toUpperCase()}}`;
const slideIds = (presentation: Presentation) =>
  findAll(presentation.slideIdList(), "p:sldId").map(entry => entry.getAttribute("id")!);

export function writeSections(presentation: Presentation, sections: readonly Section[]): void {
  const extensions = find(presentation.root, "p:extLst") ?? sub(presentation.root, "p:extLst");
  findAll(extensions, "p:ext")
    .filter(extension => extension.getAttribute("uri") === SECTIONS_EXT_URI)
    .forEach(remove);
  const list = sub(sub(extensions, "p:ext", { uri: SECTIONS_EXT_URI }), "p14:sectionLst"),
    ids = slideIds(presentation);
  sections.forEach(({ name, panels }, index) => {
    const slides = sub(
      sub(list, "p14:section", { name, id: guidOf(`${index} ${name}`) }),
      "p14:sldIdLst",
    );
    for (const id of ids.splice(0, panels)) sub(slides, "p14:sldId", { id });
  });
}

export function readSections(presentation: Presentation): { name: string; slides: number[] }[] {
  const extensions = find(presentation.root, "p:extLst"),
    ids = slideIds(presentation);
  const list =
    extensions &&
    findAll(extensions, "p:ext")
      .map(extension => find(extension, "p14:sectionLst"))
      .find(found => found);
  return (list ? findAll(list, "p14:section") : []).map(section => {
    const slides = find(section, "p14:sldIdLst");
    return {
      name: section.getAttribute("name") ?? "",
      slides: (slides ? findAll(slides, "p14:sldId") : [])
        .map(entry => ids.indexOf(entry.getAttribute("id")!))
        .filter(k => k >= 0),
    };
  });
}
