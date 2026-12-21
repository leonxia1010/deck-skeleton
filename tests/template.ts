import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { REPO } from "./harness.ts";

export const BRAND = "品牌内页";
export const EXTRAS = "Section Header";
export const PNG_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

type Edits = Readonly<Record<string, (text: string) => string>>;

const EMPTY = join(REPO, "src", "pptx", "pptx-defaults", "default.pptx");
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

export const emu = (pt: number) => Math.round(pt * 12700);
const xfrm = ([x, y, w, h]: readonly number[], extra = "") => `<a:xfrm><a:off x="${emu(x!)}" y="${emu(y!)}"/><a:ext cx="${emu(w!)}" cy="${emu(h!)}"/>${extra}</a:xfrm>`;
const solid = (hex: string) => `<a:solidFill><a:srgbClr val="${hex}"/></a:solidFill>`;
const shape = (id: number, name: string, box: readonly number[], inside: string, geometry = '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>', tail = "", visual = "") =>
  `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"${visual}/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>${xfrm(box)}${geometry}${inside}</p:spPr>${tail}</p:sp>`;
const line = (id: number, name: string, box: readonly number[]) =>
  `<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr><p:spPr>${xfrm(box)}<a:prstGeom prst="line"><a:avLst/></a:prstGeom>` +
  `<a:ln w="76200" cap="rnd">${solid("0F48D7")}</a:ln></p:spPr></p:cxnSp>`;
const picture = (id: number, name: string, box: readonly number[], rId: string) =>
  `<p:pic><p:nvPicPr><p:cNvPr id="${id}" name="${name}"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${rId}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>` +
  `<p:spPr>${xfrm(box)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;
const tag = shape(
  8,
  "tag",
  [40, 20, 200, 30],
  "<a:noFill/>",
  undefined,
  `<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="zh-CN" sz="1200" b="1"/><a:t>内部资料</a:t></a:r><a:fld id="{B6F15528-21DE-4FAA-801E-634DDDAF4B2B}" type="slidenum"><a:rPr sz="1200"/><a:t>‹#›</a:t></a:fld></a:p></p:txBody>`,
);
const marks =
  `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="20" name="marks"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>` +
  `<p:grpSpPr>${xfrm([600, 30, 60, 40], `<a:chOff x="${emu(100)}" y="${emu(200)}"/><a:chExt cx="${emu(30)}" cy="${emu(10)}"/>`)}</p:grpSpPr>${line(21, "mark", [100, 205, 30, 0])}</p:grpSp>`;
const triangle =
  `<a:custGeom><a:avLst/><a:gdLst/><a:rect l="0" t="0" r="r" b="b"/><a:pathLst><a:path w="100" h="100">` +
  `<a:moveTo><a:pt x="0" y="100"/></a:moveTo><a:lnTo><a:pt x="50" y="0"/></a:lnTo><a:lnTo><a:pt x="100" y="100"/></a:lnTo><a:close/></a:path></a:pathLst></a:custGeom>`;
const gradient =
  `<a:gradFill><a:gsLst><a:gs pos="0"><a:srgbClr val="FF0000"/></a:gs><a:gs pos="30000"><a:srgbClr val="0000FF"/></a:gs><a:gs pos="100000"><a:srgbClr val="00FF00"/></a:gs></a:gsLst><a:lin ang="5400000" scaled="0"/></a:gradFill>`;
const table =
  `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="60" name="grid"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>` +
  `<p:xfrm><a:off x="0" y="0"/><a:ext cx="${emu(100)}" cy="${emu(50)}"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblGrid><a:gridCol w="${emu(100)}"/></a:tblGrid>` +
  `<a:tr h="${emu(50)}"><a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p/></a:txBody><a:tcPr/></a:tc></a:tr></a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;
const extras = [
  shape(50, "pill", [10, 10, 100, 40], solid("00AA00"), '<a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val 25000"/></a:avLst></a:prstGeom>'),
  shape(51, "peak", [10, 60, 200, 100], solid("123456"), triangle),
  shape(52, "dark", [10, 170, 50, 50], '<a:solidFill><a:schemeClr val="accent1"><a:lumMod val="50000"/></a:schemeClr></a:solidFill>'),
  shape(53, "accent", [70, 170, 50, 50], '<a:solidFill><a:schemeClr val="accent2"><a:alpha val="50000"/></a:schemeClr></a:solidFill><a:ln w="12700"><a:solidFill><a:schemeClr val="dk1"/></a:solidFill><a:prstDash val="dash"/></a:ln>'),
  shape(54, "fade", [130, 170, 50, 50], gradient),
  shape(55, "secret", [190, 170, 50, 50], solid("FFFFFF"), undefined, "", ' hidden="1"'),
  shape(56, "star", [250, 170, 50, 50], solid("FFFFFF"), '<a:prstGeom prst="star5"><a:avLst/></a:prstGeom>'),
  table,
  picture(57, "vector", [300, 10, 50, 50], "rId91"),
].join("");

function emf(): Uint8Array<ArrayBuffer> {
  const view = new DataView(new ArrayBuffer(108));
  const ints = (at: number, values: readonly number[]) => values.forEach((value, k) => view.setInt32(at + k * 4, value, true));
  ints(0, [1, 88, 0, 0, 99, 99, 0, 0, 2646, 2646, 0x464d4520, 0x10000, 108, 2, 1]);
  ints(60, [0, 0, 0, 0, 1024, 768, 320, 240]);
  ints(88, [14, 20, 0, 16, 20]);
  return new Uint8Array(view.buffer);
}

function swap(text: string, from: string, to: string): string {
  if (!text.includes(from)) throw new Error(`做测试底版时没找到：${from}`);
  return text.replace(from, to);
}

export function makeTemplate(width = 720, height = 405, more: Edits = {}): Uint8Array {
  const entries = unzipSync(readFileSync(EMPTY));
  const brand = [shape(4, "band", [0, 0, 100, 50], `${solid("132555")}<a:ln><a:noFill/></a:ln>`), picture(5, "photo", [500, 20, 200, 100], "rId90"), line(6, "rule", [40, 380, 300, 0]), marks, tag].join("");
  const edits: Edits = {
    "ppt/presentation.xml": text => swap(text, 'cx="9144000" cy="6858000"', `cx="${emu(width)}" cy="${emu(height)}"`),
    "[Content_Types].xml": text =>
      swap(text, "</Types>", '<Override PartName="/ppt/media/dot.png" ContentType="image/png"/><Override PartName="/ppt/media/old.emf" ContentType="image/x-emf"/></Types>'),
    "ppt/slideMasters/slideMaster1.xml": text =>
      swap(
        swap(text, '<p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg>', `<p:bg><p:bgPr>${solid("336699")}<a:effectLst/></p:bgPr></p:bg>`),
        "</p:spTree>",
        `${shape(30, "master band", [0, 395, 720, 10], solid("CC0000"))}</p:spTree>`,
      ),
    "ppt/slideLayouts/slideLayout6.xml": text =>
      swap(
        swap(text, '<p:cSld name="Title Only">', `<p:cSld name="${BRAND}"><p:bg><p:bgPr>${solid("F7F7F7")}<a:effectLst/></p:bgPr></p:bg>`),
        "</p:spTree>",
        `${brand}</p:spTree>`,
      ),
    "ppt/slideLayouts/_rels/slideLayout6.xml.rels": text => swap(text, "</Relationships>", `<Relationship Id="rId90" Type="${REL}/image" Target="../media/dot.png"/></Relationships>`),
    "ppt/slideLayouts/slideLayout3.xml": text => swap(swap(text, "<p:sldLayout ", '<p:sldLayout showMasterSp="0" '), "</p:spTree>", `${extras}</p:spTree>`),
    "ppt/slideLayouts/_rels/slideLayout3.xml.rels": text => swap(text, "</Relationships>", `<Relationship Id="rId91" Type="${REL}/image" Target="../media/old.emf"/></Relationships>`),
    "ppt/slideLayouts/slideLayout7.xml": text =>
      swap(text, "</p:spTree>", `${shape(40, "blank dot", [10, 10, 20, 20], solid("00AA00"), '<a:prstGeom prst="ellipse"><a:avLst/></a:prstGeom>')}</p:spTree>`),
    "ppt/slideLayouts/slideLayout2.xml": text => swap(text, "<p:sldLayout ", '<p:sldLayout showMasterSp="0" '),
    ...more,
  };
  for (const [name, edit] of Object.entries(edits)) entries[name] = strToU8(edit(strFromU8(entries[name]!)));
  entries["ppt/media/dot.png"] = Uint8Array.from(atob(PNG_BASE64), char => char.charCodeAt(0));
  entries["ppt/media/old.emf"] = emf();
  return zipSync(entries);
}

export function editTemplate(bytes: Uint8Array, edits: Edits, add: Readonly<Record<string, string | Uint8Array<ArrayBuffer>>> = {}): Uint8Array {
  const entries = unzipSync(bytes);
  for (const [name, edit] of Object.entries(edits)) entries[name] = strToU8(edit(strFromU8(entries[name]!)));
  for (const [name, value] of Object.entries(add)) entries[name] = typeof value === "string" ? strToU8(value) : value;
  return zipSync(entries);
}
