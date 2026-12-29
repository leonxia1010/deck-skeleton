import type { Element } from "@xmldom/xmldom";
import { addNext, elements, find, findAll, insert, make, remove, sub } from "./oxml.ts";
import { CONTENT_TYPE, NS, type PartName, REL } from "./package.ts";
import type { Presentation } from "./presentation.ts";
import { roundInt } from "../python.ts";
import type { Guide } from "./schema.ts";

const GUIDES_EXT_URI = "{EFAFB233-063F-42B5-8137-9DF3F51BA10A}";
export const GUIDE_COLOR = "A4A3A4";
export const GUIDE_UNITS_PER_PT = 8;

export function writeGuides(presentation: Presentation, guides: readonly Guide[]): void {
  const positions = guides.map(
    guide => [guide.orient === "h", roundInt(guide.pos * GUIDE_UNITS_PER_PT)] as const,
  );
  const guideList = presentationGuideList(presentation.root);
  elements(guideList).forEach(remove);
  positions.forEach(([horizontal, pos], index) => {
    const guide = sub(guideList, "p15:guide", { id: index + 1, pos, userDrawn: "1" });
    if (horizontal) guide.setAttribute("orient", "horz");
    sub(sub(guide, "p15:clr"), "a:srgbClr", { val: GUIDE_COLOR });
  });

  const slideView = slideViewOf(viewProperties(presentation));
  slideView.setAttribute("showGuides", "1");
  let viewList = find(slideView, "p:guideLst");
  if (!viewList) {
    viewList = make(slideView.ownerDocument!, "p:guideLst");
    addNext(find(slideView, "p:cViewPr")!, viewList);
  }
  elements(viewList).forEach(remove);
  for (const [horizontal, pos] of positions) {
    const guide = sub(viewList, "p:guide", { pos });
    if (horizontal) guide.setAttribute("orient", "horz");
  }
}

function viewProperties({ pkg, part }: Presentation): Element {
  const found = pkg.related(part, REL.viewProps)[0];
  if (found) return pkg.xml(found).documentElement!;
  const created: PartName = "/ppt/viewProps.xml";
  pkg.add(
    created,
    CONTENT_TYPE.viewProps,
    `<p:viewPr xmlns:a="${NS.a}" xmlns:r="${NS.r}" xmlns:p="${NS.p}"/>`,
  );
  pkg.relate(part, REL.viewProps, created);
  return pkg.xml(created).documentElement!;
}

function presentationGuideList(root: Element): Element {
  const extensions = find(root, "p:extLst") ?? sub(root, "p:extLst");
  const existing = findAll(extensions, "p:ext").find(
    extension => extension.getAttribute("uri") === GUIDES_EXT_URI,
  );
  if (existing) return find(existing, "p15:sldGuideLst")!;
  return sub(sub(extensions, "p:ext", { uri: GUIDES_EXT_URI }), "p15:sldGuideLst");
}

function slideViewOf(view: Element): Element {
  const outer = find(view, "p:slideViewPr");
  const common = outer && find(outer, "p:cSldViewPr");
  if (common) return common;
  const slideView = make(view.ownerDocument!, "p:slideViewPr");
  const normal = find(view, "p:normalViewPr");
  if (normal) addNext(normal, slideView);
  else insert(view, 0, slideView);
  const created = sub(slideView, "p:cSldViewPr");
  const zoom = sub(sub(created, "p:cViewPr"), "p:scale");
  sub(zoom, "a:sx", { n: 100, d: 100 });
  sub(zoom, "a:sy", { n: 100, d: 100 });
  sub(find(created, "p:cViewPr")!, "p:origin", { x: 0, y: 0 });
  return created;
}
