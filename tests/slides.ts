import { editTemplate, emu, makeTemplate } from "./template.ts";

export type SlideXml = {
  shapes: string;
  layout?: number;
  attrs?: string;
  bg?: string;
  tail?: string;
  colors?: string;
  rels?: string;
  notes?: readonly string[];
};

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const OFFICE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const TYPES = "application/vnd.openxmlformats-officedocument.presentationml";
const DECLARE = `xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${OFFICE}" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"`;
const TREE =
  '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>';

export const rel = (id: string, kind: string, target: string, external = false) =>
  `<Relationship Id="${id}" Type="${OFFICE}/${kind}" Target="${target}"${external ? ' TargetMode="External"' : ""}/>`;
const relationships = (inside: string) =>
  `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${inside}</Relationships>`;
export const xfrm = ([x, y, w, h]: readonly number[], tag = "a:xfrm") =>
  `<${tag}><a:off x="${emu(x!)}" y="${emu(y!)}"/><a:ext cx="${emu(w!)}" cy="${emu(h!)}"/></${tag}>`;
export const words = (text: string, run = "", paragraph = "") =>
  `<a:p>${paragraph}<a:r><a:rPr lang="zh-CN"${run ? `${run}</a:rPr>` : "/>"}<a:t>${text}</a:t></a:r></a:p>`;
export const sp = (id: number, name: string, look: string, body = "", visual = "", own = "") =>
  `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr${own}/><p:nvPr>${visual}</p:nvPr></p:nvSpPr><p:spPr>${look}</p:spPr>${body && `<p:txBody>${body.includes("<a:bodyPr") ? "" : "<a:bodyPr/><a:lstStyle/>"}${body}</p:txBody>`}</p:sp>`;
export const box = (id: number, name: string, at: readonly number[], fill = "00AA00", body = "") =>
  sp(
    id,
    name,
    `${xfrm(at)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="${fill}"/></a:solidFill>`,
    body,
  );
export const frame = (id: number, name: string, at: readonly number[], uri: string, inside = "") =>
  `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id}" name="${name}"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>${xfrm(at, "p:xfrm")}<a:graphic><a:graphicData uri="${uri}">${inside}</a:graphicData></a:graphic></p:graphicFrame>`;
export const picture = (id: number, name: string, at: readonly number[], rId: string) =>
  `<p:pic><p:nvPicPr><p:cNvPr id="${id}" name="${name}"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${rId}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${xfrm(at)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;

export function withSlides(
  slides: readonly SlideXml[],
  template: Uint8Array = makeTemplate(),
  parts: Readonly<Record<string, string | Uint8Array<ArrayBuffer>>> = {},
  types = "",
): Uint8Array {
  const add: Record<string, string | Uint8Array<ArrayBuffer>> = { ...parts };
  slides.forEach(
    (
      {
        shapes,
        layout = 7,
        attrs = "",
        bg = "",
        tail = "",
        colors = "<a:masterClrMapping/>",
        rels = "",
        notes,
      },
      k,
    ) => {
      const n = k + 1;
      add[`ppt/slides/slide${n}.xml`] =
        `${HEAD}<p:sld ${DECLARE}${attrs}><p:cSld>${bg}<p:spTree>${TREE}${shapes}</p:spTree></p:cSld><p:clrMapOvr>${colors}</p:clrMapOvr>${tail}</p:sld>`;
      add[`ppt/slides/_rels/slide${n}.xml.rels`] = relationships(
        `${rel("rId1", "slideLayout", `../slideLayouts/slideLayout${layout}.xml`)}${notes ? rel("rId2", "notesSlide", `../notesSlides/notesSlide${n}.xml`) : ""}${rels}`,
      );
      if (!notes) return;
      const body = sp(
        3,
        "Notes",
        "",
        notes.map(text => words(text)).join(""),
        '<p:ph type="body" idx="1"/>',
      );
      add[`ppt/notesSlides/notesSlide${n}.xml`] =
        `${HEAD}<p:notes ${DECLARE}><p:cSld><p:spTree>${TREE}${sp(2, "Number", "", words("7"), '<p:ph type="sldNum" idx="10"/>')}${body}</p:spTree></p:cSld></p:notes>`;
      add[`ppt/notesSlides/_rels/notesSlide${n}.xml.rels`] = relationships(
        rel("rId1", "slide", `../slides/slide${n}.xml`),
      );
    },
  );
  const list = slides.map((_, k) => `<p:sldId id="${300 + k}" r:id="rId${500 + k}"/>`).join("");
  return editTemplate(
    template,
    {
      "ppt/presentation.xml": text =>
        text
          .replace(/<p:sldIdLst\s*\/>|<p:sldIdLst>.*?<\/p:sldIdLst>/s, "")
          .replace(/(<p:sldSz)/, `<p:sldIdLst>${list}</p:sldIdLst>$1`),
      "ppt/_rels/presentation.xml.rels": text =>
        text.replace(
          "</Relationships>",
          `${slides.map((_, k) => rel(`rId${500 + k}`, "slide", `slides/slide${k + 1}.xml`)).join("")}</Relationships>`,
        ),
      "[Content_Types].xml": text =>
        text.replace(
          "</Types>",
          `${slides.map(({ notes }, k) => `<Override PartName="/ppt/slides/slide${k + 1}.xml" ContentType="${TYPES}.slide+xml"/>${notes ? `<Override PartName="/ppt/notesSlides/notesSlide${k + 1}.xml" ContentType="${TYPES}.notesSlide+xml"/>` : ""}`).join("")}${types}</Types>`,
        ),
    },
    add,
  );
}
