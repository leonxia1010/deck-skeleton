import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export type RenderCase = {
  group: string;
  name: string;
  files: Record<string, string | Uint8Array>;
  inputs: string[];
};
export type Templates = Readonly<{
  slides: string;
  plain: string;
  sections: string;
  noCore: string;
  noSlideView: string;
  blankNamed: string;
  noBlank: string;
  gaps: string;
  keptSlide: string;
  empty: string;
  real?: string;
}>;

const j = JSON.stringify;
const doc = (fields: object, panels: object[] = [{}]) =>
  j({ ...fields, panels: panels.map(panel => ({ blocks: [], ...panel })) });
const one = (group: string, name: string, fields: object, panels?: object[]): RenderCase => ({
  group,
  name,
  files: { "in.forge": doc(fields, panels) },
  inputs: ["in.forge"],
});

export const PREP: Readonly<Record<"slides" | "plain", string>> = {
  slides: doc(
    {
      lang: "zh-CN",
      guides: [
        { orient: "v", pos: 40 },
        { orient: "h", pos: 270 },
      ],
    },
    [
      { title: "一", memo: "第一页的讲稿\n第二行", bg_color: "#112233" },
      { layout: "Title Slide", hidden: true, transition: { effect: "fade" } },
      { memo: "第三页", layout: "Title and Content" },
    ],
  ),
  plain: doc({}, [{ title: "a" }, { layout: "Title Slide" }]),
};

export function editZip(
  from: string,
  to: string,
  edits: Readonly<Record<string, (text: string) => string | null>>,
): void {
  const entries = unzipSync(readFileSync(from));
  for (const [name, edit] of Object.entries(edits)) {
    const changed = edit(strFromU8(entries[name]!));
    if (changed === null) delete entries[name];
    else entries[name] = strToU8(changed);
  }
  writeFileSync(to, zipSync(entries));
}

function replaced(text: string, from: string | RegExp, to: string): string {
  const next = text.replace(from, to);
  if (next === text) throw new Error(`没找到要改的地方：${from}`);
  return next;
}

export function deriveTemplates(
  prepared: Readonly<Record<"slides" | "plain", string>>,
  dir: string,
  empty: string,
  real?: string,
): Templates {
  const at = (name: string) => `${dir}/${name}.pptx`;
  const sectionExt =
    '<p:ext uri="{521415D9-36F7-43E2-AB2F-B90AF26B5E84}"><p14:sectionLst xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main">' +
    '<p14:section name="S" id="{11111111-2222-3333-4444-555555555555}"><p14:sldIdLst><p14:sldId id="256"/></p14:sldIdLst></p14:section></p14:sectionLst></p:ext>';
  editZip(prepared.slides, at("sections"), {
    "ppt/presentation.xml": text =>
      replaced(
        replaced(
          text,
          "<p:defaultTextStyle>",
          '<p:custShowLst><p:custShow name="x" id="0"><p:sldLst/></p:custShow></p:custShowLst><p:defaultTextStyle>',
        ),
        "<p:extLst>",
        `<p:extLst>${sectionExt}`,
      ),
  });
  editZip(prepared.plain, at("noCore"), {
    "docProps/core.xml": () => null,
    "_rels/.rels": text => replaced(text, /<Relationship [^>]*core-properties"[^>]*\/>/, ""),
    "[Content_Types].xml": text =>
      replaced(text, /<Override PartName="\/docProps\/core.xml"[^>]*\/>/, ""),
  });
  editZip(prepared.plain, at("noSlideView"), {
    "ppt/viewProps.xml": text => replaced(text, /<p:slideViewPr>.*<\/p:slideViewPr>/, ""),
  });
  editZip(prepared.plain, at("blankNamed"), {
    "ppt/slideLayouts/slideLayout2.xml": text =>
      replaced(text, '<p:cSld name="Title and Content">', '<p:cSld name="空白">'),
  });
  editZip(prepared.plain, at("noBlank"), {
    "ppt/slideLayouts/slideLayout7.xml": text =>
      replaced(text, '<p:cSld name="Blank">', '<p:cSld name="Nothing">'),
  });
  editZip(prepared.plain, at("gaps"), {
    "ppt/_rels/presentation.xml.rels": text => replaced(text, /Id="rId4"/, 'Id="rId30"'),
  });
  editZip(prepared.slides, at("keptSlide"), {
    "ppt/presentation.xml": text =>
      replaced(
        text,
        "<p:defaultTextStyle>",
        '<p:custShowLst><p:custShow name="x" id="0"><p:sldLst><p:sld r:id="rId9"/></p:sldLst></p:custShow></p:custShowLst><p:defaultTextStyle>',
      ),
  });
  const names = [
    "sections",
    "noCore",
    "noSlideView",
    "blankNamed",
    "noBlank",
    "gaps",
    "keptSlide",
  ] as const;
  return {
    ...prepared,
    ...(Object.fromEntries(names.map(name => [name, at(name)])) as Record<
      (typeof names)[number],
      string
    >),
    empty,
    real,
  };
}

const BG = [
  "#FF0000",
  "#ff8800",
  "#80FF0000",
  "#00FF0000",
  "none",
  "NONE",
  "",
  " #123456 ",
  "#FFF",
  "red",
  "#FF0000@45",
  "#FF0000,#0000FF",
  "#FF0000,#0000FF@45",
  "#FF0000,#0000FF@-90",
  "#FF0000,#0000FF@450.5",
  "#FF0000,#00FF00,#0000FF@0.0001",
  "#FF0000,#0000FF@c50,50",
  "#FF0000,#0000FF@r10,90",
  "#FF0000,#0000FF@S0,0",
  "#80FF0000,#400000FF@30",
  "#FF0000,none",
  "#FF0000,#0000FF@x",
  "#FF0000,#0000FF@c1",
  "#FF0000,#0000FF@inf",
  "#FF0000,#0000FF@nan",
  "#FF0000,#0000FF@c1e400,5",
];
const GUIDES = [
  [],
  [{ orient: "v", pos: 0 }],
  [{ orient: "h", pos: 540 }],
  [
    { orient: "v", pos: 0.0625 },
    { orient: "h", pos: 0.1875 },
    { orient: "v", pos: 0.3125 },
  ],
  [
    { orient: "v", pos: -10 },
    { orient: "h", pos: 1e6 },
  ],
  Array.from({ length: 20 }, (_, k) => ({ orient: k % 2 ? "h" : "v", pos: k * 13.37 })),
  [{ orient: "h", pos: "12.5" }],
  [{ orient: "v", pos: "inf" }],
  [{ orient: "v", pos: "nan" }],
];
const MEMOS = [
  "一行",
  "两行\n第二行",
  "软换行\v同一段",
  "\n",
  "  ",
  "a\n\nb",
  "控制字\x07\x1b\r回车",
  "表情🙂和\ttab",
  "不合法\uffff",
  "末尾换行\n",
];
const TRANSITIONS = [
  { effect: "fade" },
  { effect: "randomBar" },
  { effect: "none" },
  { effect: "" },
  { effect: "bogus" },
  { effect: 5 },
  { effect: true },
  { effect: [1] },
  { effect: { a: 1 } },
  {},
  { speed: "slow" },
];
const TITLES = ["整份的标题", 5, 1.5, true, [1, "a"], "", 0, "长".repeat(255), "长".repeat(256)];

const BOX = [10, 10, 200, 60];
const TEXTS: unknown[] = [
  "",
  "a",
  "a\nb",
  "a\vb",
  "a\n\nb",
  "\n",
  "末尾\n",
  "中文",
  "ひらがな",
  "한국어",
  "mixed 中 en",
  "控制\x01\x0c\x0e\x1f\x7f字",
  "回车\r字",
  "tab\tx",
  "  ",
  "￾",
  "\ud800",
  "前𐀀后",
  "\udc00\ud800",
  "\ud800\ud801x",
  5,
  5.5,
  1e-7,
  1e21,
  -0,
  true,
  false,
  null,
  [],
  [""],
  ["a", "b"],
  [["a"], "b"],
  [null],
  [5, 1.5],
  {},
  { text: "" },
  { text: null },
  { text: 5 },
  { text: "a\nb", alignment: "right" },
  { runs: [] },
  { runs: "ab" },
  { runs: 5 },
  { runs: null },
  { runs: true },
  { runs: { k: 1, j: 2 } },
  { runs: [{ text: "a" }, "b", 5, null, [1]] },
  { runs: [{ text: "x", field: "page" }] },
  { runs: [{ field: "page" }] },
  { runs: [{ field: "date" }, { field: "datetime", text: "d" }] },
  { runs: [{ field: [1], text: "f" }] },
  { runs: [{ field: { a: 1 }, text: "f" }] },
  { runs: [{ field: "bogus", text: "t" }] },
  { runs: [{ field: 0 }] },
  { runs: [{ text: "a\vb\nc", field: "page" }] },
  { runs: [{ text: null }] },
  { text: "x", st: "bold, 20pt, Arial, ea:SimSun, cs:Tahoma, #112233, italic, underline, strike" },
  { text: "x", st: "lt:, ea:none, cs:none" },
  { text: "x", st: "#XYZ" },
  { text: "x", st: "-bold, 9.5pt" },
  { text: "x", color: "#FF0000" },
  { text: "x", color: "none" },
  { text: "x", color: "bad" },
  { text: "x", color: "#FF0000,#00FF00@45" },
  { text: "x", color: 5 },
  { text: "x", weight: 700 },
  { text: "x", weight: 599 },
  { text: "x", weight: 600 },
  { text: "x", weight: 650 },
  { text: "x", weight: true },
  { text: "x", weight: "700" },
  { text: "x", weight: 700, st: "-bold" },
];
const RUN_SPACINGS: unknown[] = [
  1.5,
  -2,
  0,
  "2",
  "",
  [1],
  [],
  { a: 1 },
  {},
  true,
  false,
  null,
  1e300,
];
const HREFS: unknown[] = [
  "https://example.com/a",
  "",
  5,
  null,
  "a\nb",
  "a\tb",
  "a\rb",
  "a\x01b",
  "\ud800",
  "a&b<c>\"d'",
  "中文链接",
];
const PARAGRAPH: Record<string, unknown[]> = {
  alignment: [
    "center",
    "right",
    "justify",
    "distributed",
    "bogus",
    "",
    0,
    5,
    true,
    [1],
    { a: 1 },
    null,
  ],
  line_spacing: [
    1.2,
    0,
    "18pt",
    " 18 PT ",
    "1.5",
    "pt",
    "abc",
    "nan",
    "inf",
    null,
    true,
    [1],
    { a: 1 },
    -1,
  ],
  space_before: [6, "6pt", "6", "x", 0, null, true, [1]],
  space_after: [3.25, "2.5pt", "", false],
  char_spacing: RUN_SPACINGS,
  list: [
    "ul",
    "ul,-",
    "ul1,l@Wingdings",
    "ul9,•",
    "ol",
    "ol2,i@{}.",
    "ol,a@({})",
    "ol,A@{})",
    "ol,1@{}",
    "ol,i@{}",
    "ol,x@y",
    "ul١",
    " ul , * @ Symbol ",
    "ul12",
    "bullets",
    "",
    5,
    true,
    false,
    null,
    [],
    {},
    { type: "number" },
    { type: "ordered", level: 3 },
    { type: ["ol"] },
    { type: "bullet", marker: { text: "•", st: "Arial, 10pt, #FF0000" }, list_indent: 11 },
    { marker: { text: 5, st: "#80FF0000" } },
    { marker: { st: "#FF0000,#00FF00" } },
    { marker: "-" },
    { marker: 5 },
    { marker: "" },
    { marker: { text: "" } },
    { level: "2" },
    { level: 2.7 },
    { level: "x" },
    { level: null },
    { level: 20 },
    { level: -1 },
    { level: true },
    { level: " ١٢ " },
    { level: "1_0" },
    { list_indent: null },
    { list_indent: "x" },
    { list_indent: "7.5" },
  ],
  list_indent: [10, "12", "x", null, [1]],
};
const BODY: Record<string, unknown[]> = {
  margin: [
    [1, 2, 3, 4],
    [1, 2],
    "x",
    [1, "2", 3, 4],
    ["a", 1, 1, 1],
    [null, 1, 1, 1],
    [0.5, 0.25, 1e-9, -3],
  ],
  margin_left: [5, "x", null, "7"],
  margin_bottom: [0, true],
  v_alignment: ["middle", "center", "bottom", "top", "bogus", [1], 0, ""],
  word_wrap: [false, 0, true, null, "no"],
  autofit: ["shape", "text", "x", null],
  alignment: ["center", [1]],
  line_spacing: [1.5, "20pt"],
  space_before: [6, 0],
  space_after: [6, ""],
  char_spacing: [2, "x"],
};
const BLOCK_TEXT: Record<string, unknown[]> = {
  columns: [2, 3.7, 1, 0, -2, "3", "", [3], [], true, { a: 1 }, null, 1e20],
  column_gap: [12, "x", "", true, false, [1], { a: 1 }, null, -1.5],
  text_dir: ["vert", "cw", "ccw", "stacked", "x", [1], { a: 1 }, null, 5],
};
const SHAPES: [string, Record<string, unknown>][] = [
  ["rect", {}],
  ["rect", { corner_radius: 10 }],
  ["rect", { corner_radius: 0 }],
  ["rect", { corner_radius: -5 }],
  ["rect", { corner_radius: 500 }],
  ["rect", { corner_radius: "10" }],
  ["rect", { corner_radius: true }],
  ["rect", { corner_radius: 10, rcorners: ["lt"] }],
  ["rect", { corner_radius: 10, rcorners: ["lt", "rt", "rb", "lb"] }],
  ["rect", { corner_radius: 10, rcorners: [] }],
  ["rect", { corner_radius: 10, rcorners: ["x", 1, [1], "rb"] }],
  ["rect", { corner_radius: 10, rcorners: "lt" }],
  ["rect", { corner_radius: 80, rcorners: ["lt", "rb"] }],
  ["rect", { corner_radius: 10, rcorners: ["rt", "rb", "lb"], bbox: [0, 0, -50, 30] }],
  ["circle", {}],
  ["ellipse", { bbox: [0, 0, 0, 30] }],
  ["trapezoid", { top_ratio: 0.5 }],
  ["trapezoid", { top_ratio: 2 }],
  ["trapezoid", { top_ratio: "x" }],
  ["trapezoid", {}],
  ["chevron", { tip_depth: 0.25 }],
  ["chevron", { tip_depth: 0.3, bbox: [0, 0, 0, 0] }],
  ["home_plate", { tip_depth: 0.5 }],
  ["home_plate", {}],
  ["arrow", {}],
  ["arrow", { direction: "left", shaft_width: 0.5, head_length: 0.3 }],
  ["arrow", { direction: "up", head_length: 0.3 }],
  ["arrow", { direction: "down", shaft_width: 1.2345678 }],
  ["arrow", { direction: "x" }],
  ["arrow", { direction: null }],
  ["arrow", { direction: [1] }],
  ["arrow", { direction: 5 }],
  ["arc", {}],
  ["arc", { start_angle: 270, sweep_angle: 90 }],
  ["arc", { start_angle: -30 }],
  ["arc", { sweep_angle: 400.5 }],
  ["pie", { start_angle: 0, sweep_angle: 120 }],
  ["barc", { start_angle: 180, sweep_angle: 180, thickness: 0.5 }],
  ["barc", { thickness: -1 }],
  ["barc", { thickness: 2 }],
  ["barc", { thickness: "0.3" }],
  ["preset", { preset: "ppt.star5", text: "星" }],
  ["preset", { preset: "star5" }],
  ["preset", { preset: "ppt." }],
  ["preset", { preset: "" }],
  ["preset", { preset: "nope" }],
  ["preset", { preset: 5 }],
  ["preset", { preset: null }],
  ["preset", { preset: "ppt.ppt.rect" }],
  ["preset", { preset: "ppt.cloudCallout", text: { runs: [{ text: "a" }] } }],
];
const LOOKS: Record<string, unknown[]> = {
  fill: [
    "#FF0000",
    "none",
    "#80FF0000",
    "#00FF0000",
    "#FF0000,#0000FF@45",
    "#FF0000,#0000FF@c50,50",
    "bad",
    5,
    null,
    "",
  ],
  stroke: ["#000000", "#80123456", "#FF0000,#0000FF", "bad", 5, "none"],
  line_width: [2, "3", "x", null, true, [1], 0.0001],
  dash: ["dashed", "dotted", "x", [1], {}, { a: 1 }, 0, null],
  line_ends: [
    ["round", "triangle"],
    ["stealth", "oval"],
    ["diamond", "arrow", "triangle"],
    [[1]],
    [{ a: 1 }],
    "triangle",
    [null, 5],
    ["none", "round"],
  ],
  opacity: [0.5, -1, 2, true, false, "0.5", 0],
  rot: [30, -30, 400, true, 0, "30", 1e20, 0.001],
  flip: ["h", "v", "x", null],
  shadow: [
    {},
    { blur: 2, dist: 1, angle: -90, color: "#80FF0000" },
    { color: "none" },
    { color: "bad" },
    { blur: "x" },
    { blur: null },
    { color: 5 },
    [1],
    "x",
    { angle: "45" },
  ],
  id: ["名字", "", 5, "a\x01b", "\ud800", 'a&<>"b'],
};
const LINES: unknown[] = [
  "0,0->100,50",
  "100,50->0,0",
  "0,50->100,0",
  "0,0->0,0",
  "nonsense",
  "1,2,3->4,5",
  "1->2,3",
  " 1 , 2 -> 3 , 4 ",
  5,
  null,
  "a,b->c,d",
  "1,2->3,4->5,6",
  "1,2->,4",
  "١,٢->٣,٤",
];
const POLYLINES: unknown[] = [
  "0,0 10,10",
  "0,0 10,10 20,0 30,10",
  "0,0",
  "",
  "0,0　10,10",
  "0,0 a,b",
  "0,0 1,2,3",
  5,
  "-1,-1\t\n5,5",
];
const PATHS: unknown[] = [
  "M 0 0 L 10 10 Z",
  "m 0 0 l 10 10 h 5 v 5 z",
  "M0,0 Q 5 5 10 0",
  "M 0 0 C 1 2 3 4 5 6 c 1 1 1 1 1 1",
  "M 0 20 A 20 20 0 0 1 40 20",
  "M 0 0 A 0 5 0 0 1 10 10",
  "M 0 0 A 5 5 30 1 0 10 0",
  "M 0 0 A 10 10 0 0 1 10 0",
  "M 0 0 A 10 10 0 1 1 10 0",
  "M 0 0 A 10 6 30 1 0 8 4",
  "M 0 0 a 5 3 45 1 1 10 4",
  "M 10 10 A 1 1 0 0 1 10 10",
  "M 0 0 A 1 1 0 0 0 100 0",
  "M 0 0 a 1e-200 1e-200 0 0 1 1 1",
  "M 0 0 A 1e200 1e200 0 0 1 10 10",
  "M 0 0 A 5 5 1e999 0 1 10 10",
  "",
  "Z",
  "10 10",
  "M 1",
  "M 1 L",
  "M 0 0 Z 5 5",
  "M١ ٢ L ٣ ٤",
  "M 1e2 .5 L -.5e1 +3",
  "M 0 0 L 1 2 3 4",
  "m 1 1 2 2",
  "M 1 1 Z L 2 2",
  "M 1 L 2 3",
  "M 0 0 H -5 V -5",
  5,
  null,
  "M 0 0 L 1e999 1",
];

const TABLE_BOX = [20, 20, 400, 200];
const TABLES: unknown[] = [
  [
    ["a", "b"],
    ["c", "d"],
  ],
  [["a"], ["b", "c", "d"]],
  [],
  [[]],
  [[], []],
  "ab",
  5,
  null,
  true,
  { a: 1, b: 2 },
  [5, "xyz"],
  [[1, 1.5, true, null, 1e21]],
  [{ tr: ["a", "b"], fill: "#EEEEEE", bw_bottom: 1, st: "bold" }, { tr: ["c"] }],
  [{ tr: 5 }],
  [{ tr: null }],
  [{}, ["a"]],
  [{ tr: "ab" }],
  [{ a: 1 }],
  [{ tr: { a: 1 } }],
  [["a", ["p1", "p2"], [["x"], "y"]]],
  Array.from({ length: 12 }, (_, row) =>
    Array.from({ length: 9 }, (_, column) => `${row}-${column}`),
  ),
];
const CELLS: unknown[] = [
  { text: "x", fill: "#FF0000", stroke: "#00FF00", bw_left: 2 },
  {
    runs: [
      { text: "a", href: "https://x.test" },
      { text: "b", bold: true },
    ],
  },
  { text: null },
  { text: ["p1", "p2"] },
  {},
  { text: 5 },
  { runs: [] },
  { runs: "ab", text: "t" },
  { merged: true },
  { merged: 0, text: "m" },
  { text: "x", stroke: "none", bw_top: 3 },
  { text: "x", stroke: "#FF0000,#0000FF", bw_right: 1 },
  { text: "x", fill: "#FF0000,#0000FF@45" },
  { text: "x", fill: "none" },
  { text: "x", fill: "bad" },
  { text: "x", stroke: "bad", bw_left: 1 },
  { text: "x", bw_left: "2" },
  { text: "x", bw_left: true },
  { text: "x", bw_left: -1 },
  { text: "x", bw_left: 0.0001 },
  { text: "x", v_alignment: "bottom" },
  { text: "x", v_alignment: "middle" },
  { text: "x", v_alignment: "bogus" },
  { text: "x", v_alignment: [1] },
  { text: "x", v_alignment: 0 },
  { text: "x", margin: [1, 2, 3, 4] },
  { text: "x", margin_left: 9 },
  { text: "x", margin: "x" },
  { text: "x", margin_top: "y" },
  { text: "x", st: "Arial, 20pt, #FF0000, italic" },
  { text: "x", alignment: "right", line_spacing: 1.5 },
  { text: "", st: "20pt" },
  { text: "x", color: "bad" },
  { text: "x", list: "ul" },
  { text: "a\nb\vc" },
];
const SPANS: [string, unknown[][]][] = [
  [
    "横跨",
    [
      [{ text: "wide", colspan: 2 }, { merged: true }, "c"],
      ["d", "e", "f"],
      ["g", "h", "i"],
    ],
  ],
  [
    "竖跨",
    [
      [{ text: "tall", rowspan: 2 }, "b", "c"],
      [{ merged: true }, "e", "f"],
      ["g", "h", "i"],
    ],
  ],
  [
    "两向都跨",
    [
      [
        { text: "big", rowspan: 2, colspan: 2, fill: "#EEEEEE", bw_bottom: 2 },
        { merged: true },
        "c",
      ],
      [{ merged: true }, { merged: true }, "f"],
      ["g", "h", "i"],
    ],
  ],
  [
    "跨出表外",
    [
      [{ text: "x", colspan: 5 }, "b", "c"],
      [{ text: "y", rowspan: 9 }, "e", "f"],
      ["g", "h", "i"],
    ],
  ],
  [
    "被跨的格子还写了字",
    [
      [{ text: "w", colspan: 2 }, "covered", "c"],
      ["d", "e", "f"],
      ["g", "h", "i"],
    ],
  ],
  [
    "重叠的合并",
    [
      [{ text: "a", colspan: 2 }, { merged: true }, "c"],
      [{ text: "b", rowspan: 2, colspan: 2 }, "e", "f"],
      ["g", "h", "i"],
    ],
  ],
  [
    "后跨盖住前跨",
    [
      ["a", { text: "b", rowspan: 2 }, "c"],
      [{ text: "d", colspan: 3 }, "e", "f"],
      ["g", "h", "i"],
    ],
  ],
  [
    "跨度是字",
    [
      [{ text: "s", colspan: "2" }, { merged: true }, "c"],
      [{ text: "t", rowspan: " ٢ " }, "e", "f"],
      ["g", "h", "i"],
    ],
  ],
  [
    "跨度不是数",
    [
      [{ text: "s", colspan: "x" }, "b", "c"],
      ["d", "e", "f"],
    ],
  ],
  [
    "跨度是 null",
    [
      [{ text: "s", colspan: null }, "b", "c"],
      ["d", "e", "f"],
    ],
  ],
  [
    "跨度是列表",
    [
      [{ text: "s", rowspan: [2] }, "b", "c"],
      ["d", "e", "f"],
    ],
  ],
  [
    "跨度是小数",
    [
      [{ text: "s", colspan: 2.9 }, "b", "c"],
      ["d", "e", "f"],
    ],
  ],
  [
    "跨度是 true",
    [
      [{ text: "s", colspan: true, rowspan: false }, "b", "c"],
      ["d", "e", "f"],
    ],
  ],
  [
    "负跨度",
    [
      ["a", "b", "c"],
      ["d", { text: "e", rowspan: -1, colspan: 2 }, "f"],
      ["g", "h", "i"],
    ],
  ],
  [
    "零跨度在第一行",
    [
      [{ text: "a", rowspan: 0, colspan: 2 }, "b", "c"],
      ["d", "e", "f"],
      ["g", "h", "i"],
    ],
  ],
  [
    "很负的跨度",
    [
      [{ text: "a", rowspan: -50, colspan: 2 }, "b", "c"],
      ["d", "e", "f"],
    ],
  ],
  [
    "跨度很大",
    [
      [{ text: "a", rowspan: 1e300, colspan: 2 }, "b", "c"],
      ["d", "e", "f"],
    ],
  ],
  [
    "边框粗的赢",
    [
      [
        { text: "a", bw_right: 1, stroke: "#FF0000" },
        { text: "b", bw_left: 3, stroke: "#0000FF" },
      ],
      [{ text: "c", bw_top: 2 }, "d"],
    ],
  ],
  [
    "跨格的边框",
    [
      [{ text: "a", rowspan: 2, bw_right: 2 }, "b", { text: "c", bw_left: 4 }],
      [{ merged: true }, { text: "e", bw_left: 1 }, "f"],
      [{ text: "g", bw_top: 5 }, "h", "i"],
    ],
  ],
];
const TABLE_KEYS: Record<string, unknown[]> = {
  col_widths: [
    [100, 300],
    [100],
    "x",
    [100, "200"],
    [true, 1],
    [-10, 20],
    [1e12, 1],
    [0, 0],
    null,
    [1.5, 2.25],
    [],
    [100, 200, 300],
  ],
  row_heights: [[50, 150], [50], "x", [-10, 20], [1e12, 1], null, [0.5, 0.25], [true, false]],
  bw_left: [1, "2", true, -1, null],
  bw_bottom: [2.5, 0],
  stroke: ["#FF0000", "none", "bad", 5],
  fill: ["#EEEEEE", "bad"],
  st: ["Arial, 9pt, #333333", "bold"],
  v_alignment: ["bottom", "center"],
  margin: [[1, 2, 3, 4], "x"],
  alignment: ["center"],
  id: ["表", 5],
  rot: [30],
  opacity: [0.5],
};

const IMAGES = join(import.meta.dir, "..", "tests", "fixtures", "images");
const PHOTO = "media/photo.png";
const MANY_COLORS = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path d="M2 2 22 22" stroke="currentColor"/><path d="M22 2 2 22" stroke = 'currentColor' fill="currentColor"/><circle cx="12" cy="12" r="5" fill="currentColor" stroke="currentColor"/></svg>`;
const CLIPS: unknown[] = [
  { circle: "" },
  { ellipse: 1 },
  { path: "M 0 0 L 10 0 L 5 10 Z" },
  { path: 5 },
  { path: "bad" },
  { path: "M 0 0 L 1e999 1" },
  { rect: "", corner_radius: 10 },
  { rect: "", corner_radius: true },
  { rect: "", corner_radius: -1 },
  { rect: "", corner_radius: "5" },
  { rect: "", corner_radius: 10, rcorners: ["lt"] },
  { rect: "", corner_radius: 10, rcorners: ["lt", "rt", "rb", "lb"] },
  { rect: "" },
  { bbox: [10, 10, 80, 40] },
  { bbox: [20, 15, 40, 20] },
  { bbox: [0, 0, 120, 60] },
  { bbox: [10, 10, 80, 40], circle: "" },
  { left: 30 },
  { bbox: [1e7, 10, 80, 40] },
  { bbox: [10.5, 10.25, 33.3, 20.1], rect: "", corner_radius: 4 },
  { bbox: [10, 10, 0, 0] },
  "x",
  [1],
  null,
];
const IMAGE_KEYS: Record<string, unknown[]> = {
  desc: ["说明", "", 5, 0, null, "a\x01b", "\ud800", 'a&<>"b', [1]],
  opacity: [0.5, 0, 1, true, -1, "0.5", 0.333333],
  stroke: ["#FF0000", "#FF0000,#0000FF", "bad", "none", 5],
  fill: ["#00FF00", "bad"],
  rot: [30, -400],
  flip: ["h", "v"],
  id: ["图", 5],
  st: ["bold, 20pt, #FF0000"],
};

function imageCase(
  name: string,
  blocks: unknown[],
  extra: Record<string, string | Uint8Array> = {},
): RenderCase {
  const named = (file: string) => readFileSync(join(IMAGES, file));
  const files: Record<string, string | Uint8Array> = {
    "in.forge": doc({ margin: [0, 0, 0, 0] }, [{ blocks }]),
    ...extra,
  };
  for (const file of readdirSync(IMAGES)) files[`media/${file}`] = named(file);
  return { group: "图片", name, files, inputs: ["in.forge"] };
}

function imageCases(): RenderCase[] {
  const cases: RenderCase[] = [];
  const boxes = [
    [10, 10, 80, 40],
    [100, 10, 0, 30],
    [200, 10, 50, 0],
    [300, 10, 0, 0],
    [10, 100, -40, 20],
    [10, 200, 300, 200],
  ];
  for (const file of readdirSync(IMAGES).sort()) {
    cases.push(
      imageCase(
        file,
        boxes.map(bbox => ({ image: `media/${file}`, bbox })),
      ),
    );
  }
  for (const image of [
    "media/nope.png",
    "nope/a.b/c.webp",
    "",
    5,
    null,
    [1],
    "media",
    "media/",
    "/nope/x.png",
    "~/nope/x.png",
    "media/./photo.png",
    "./media//photo.png",
    "media/../media/photo.png",
    "a\u0000b.png",
  ]) {
    cases.push(
      imageCase(`image=${j(image)}`, [
        { image, bbox: [10, 10, 80, 40] },
        { image, bbox: [10, 60, 80, 40], desc: "占位", st: "bold, 16pt", fill: "#FFEEEE" },
      ]),
    );
  }
  CLIPS.forEach(clip =>
    cases.push(
      imageCase(`clip=${j(clip)}`, [
        { image: PHOTO, bbox: [10, 10, 80, 40], clip },
        { image: "media/icon.svg", bbox: [100, 10, 40, 40], clip },
      ]),
    ),
  );
  for (const [key, values] of Object.entries(IMAGE_KEYS)) {
    values.forEach(value =>
      cases.push(
        imageCase(`${key}=${j(value)}`, [
          { image: PHOTO, bbox: [10, 10, 80, 40], [key]: value },
          { image: "media/icon.svg", bbox: [100, 10, 40, 40], [key]: value },
        ]),
      ),
    );
  }
  cases.push(
    imageCase("同一张图用三次", [
      { image: PHOTO, bbox: [0, 0, 80, 40] },
      { image: "media/copy-of-photo.png", bbox: [0, 50, 80, 40] },
      { image: "media/UPPER.PNG", bbox: [0, 100, 80, 40] },
      { image: "media/photo.webp", bbox: [0, 150, 80, 40] },
      { image: "media/photo.webp", bbox: [0, 200, 80, 40] },
    ]),
  );
  cases.push(
    imageCase("在组里", [
      {
        group: [
          { image: PHOTO, bbox: [10, 10, 80, 40] },
          { image: "media/nope.png", bbox: [50, 50, 20, 20] },
        ],
        local_coord: true,
        bbox: [100, 100, 300, 200],
      },
    ]),
  );
  cases.push(
    imageCase("$for 出图", [
      {
        $for: "$items, row",
        items: [PHOTO, "media/icon.svg", "media/nope.png"],
        bbox: [0, 0, 300, 90],
        block: { image: "$items" },
      },
    ]),
  );
  cases.push(
    imageCase("很大的 svg", [
      { image: "media/icon.svg", bbox: [0, 0, 960, 540] },
      { image: "media/text.svg", bbox: [0, 0, 300, 100], fill: "#123456" },
    ]),
  );
  cases.push(
    imageCase(
      "svg 里几处 currentColor",
      [
        { image: "media/many.svg", bbox: [0, 0, 40, 40], stroke: "#FF0000", fill: "#0000FF" },
        { image: "media/many.svg", bbox: [50, 0, 40, 40] },
      ],
      { "media/many.svg": MANY_COLORS },
    ),
  );
  cases.push(
    imageCase(
      "变形门槛附近",
      [
        [0, 0, 84, 40],
        [0, 50, 80, 42.2],
        [0, 100, 80, 38],
        [0, 150, 76, 40],
        [0, 200, 80, 40.5],
      ].map(bbox => ({ image: PHOTO, bbox })),
    ),
  );
  cases.push(
    imageCase("越界的图", [
      { image: PHOTO, bbox: [900, 500, 100, 100] },
      { image: "media/nope.png", bbox: [-50, 0, 100, 100] },
    ]),
  );
  cases.push(
    imageCase("文件名带引号", [{ image: 'media/引号".png', bbox: [10, 10, 80, 40] }], {
      'media/引号".png': readFileSync(join(IMAGES, "photo.png")),
    }),
  );
  cases.push(
    imageCase("文件名带控制字", [{ image: "media/a\u0007b.png", bbox: [10, 10, 80, 40] }], {
      "media/a\u0007b.png": readFileSync(join(IMAGES, "photo.png")),
    }),
  );
  cases.push(
    imageCase("文件名带 & 和 <", [{ image: "media/a&<b>.png", bbox: [10, 10, 80, 40] }], {
      "media/a&<b>.png": readFileSync(join(IMAGES, "photo.png")),
    }),
  );
  return cases;
}

const CHART_BOX = [20, 20, 400, 240];
const INFINITE = "__INFINITE__";
const CHART_TABLE = [
  ["x", "A", "B"],
  ["Q1", 1, 2],
  ["Q2", 3.5, null],
  ["Q3", -2, 0.25],
];
const CHART_KINDS = ["bar", "column", "line", "area", "pie", "doughnut"];
const CHART_PAYLOADS: unknown[] = [
  5,
  "x",
  null,
  [],
  {},
  { type: "bar" },
  { type: "scatter", data: { table: CHART_TABLE } },
  { type: 5, data: { table: CHART_TABLE } },
  { type: null, data: { table: CHART_TABLE } },
  { mark: "bar", data: {} },
  { encoding: {} },
  { layout: "x" },
  { nodes: [] },
  { data: 5 },
  { data: { table: [] } },
  { data: { table: "x" } },
  { data: { table: [[]] } },
  { data: { table: [["x", "A"]] } },
  { data: { table: [["x"], ["a"], ["b"]] } },
  { data: { table: [{ tr: ["x", "A"] }, { tr: ["a", 1] }, { a: 1 }, { tr: "ab" }] } },
  { data: { table: [["x", "A"], { tr: null }] } },
  { data: { table: [["x", "A"], 5] } },
  { data: { table: [["x", "A"], "ab"] } },
  { data: { table: [["x", "A", "B"], ["a"], [], ["b", 1, 2, 3]] } },
  {
    data: {
      table: [
        [1.5, 2, 1e20, true, null, { a: 1 }, [1]],
        ["a", 1, 2, 3, 4, 5, 6],
      ],
    },
  },
  {
    data: {
      table: [
        ["x", "A"],
        [1.5, 1],
        [2, 2],
        [1e20, 3],
        [true, 4],
        [null, 5],
        [{ a: 1 }, 6],
        [-0.5, 7],
      ],
    },
  },
  {
    data: {
      table: [
        ["x", "A"],
        ["a", true],
        ["b", "5"],
        ["c", null],
        ["d", { a: 1 }],
        ["e", 1e300],
        ["f", 1e-300],
        ["g", 0.1],
      ],
    },
  },
  {
    data: {
      table: [
        ["x", "A"],
        ["a", 1 / 3],
        ["b", 1234567.890123456],
        ["c", 0.1 + 0.2],
        ["d", 2e-7 / 3],
        ["e", 9007199254740992],
        ["f", 123456789012345680000],
      ],
    },
  },
  { type: "pie", data: { table: [["x"], ["a"]] } },
  { type: "doughnut", data: { table: [["x"], ["a"]] } },
  { type: "line", data: { table: [["x"], ["a"]] } },
  { type: "pie", data: { table: CHART_TABLE }, series: ["B", "A"] },
  {
    data: {
      table: [
        ["x", ...Array.from({ length: 30 }, (_, k) => `S${k}`)],
        ["a", ...Array.from({ length: 30 }, (_, k) => k)],
      ],
    },
  },
  { data: { table: [["x", "A"], ...Array.from({ length: 40 }, (_, k) => [`c${k}`, k * 1.5])] } },
];
const CHART_LABELS: unknown[] = [
  "",
  "=SUM(1)",
  "=",
  "{=A1:A2}",
  "=LAMBDA(x,x)(1)",
  "=XSINGLE(1)",
  "=_xlfn.FILTER(A1)",
  "{=FILTER(A1,1)}",
  "http://x.test/a#b",
  "https://x.test/a b",
  "ftp://x",
  "mailto:a@b",
  "internal:Sheet1!A1",
  "external:c:/x.xlsx#S!A1",
  "external:./rel",
  "file:///tmp/a",
  "file://",
  "external:",
  "external:a",
  "http:x",
  " sp",
  "sp ",
  "_x0041_",
  "a&<>\"'",
  "a\r\nb\rc",
  "\t",
  "<r>x</r>",
  "\u3000全角",
  `http://x.test/${"a".repeat(2100)}`,
  "x".repeat(33000),
  "😀".repeat(16400),
  "\ud800",
  "a\u0001b",
  "\ufffe",
];
const CHART_SERIES: unknown[] = [
  ["A"],
  ["B", "A"],
  ["nope"],
  [{ value: "B" }],
  [{ value: "Z" }, "A", "B"],
  [5],
  [true],
  [null],
  [],
  "A",
  5,
  [{ value: 1 }],
  [{}],
  [{ value: "x" }],
  ["x", "x"],
  [{ value: "A" }, { value: "A" }],
];
const SERIES_STYLES: unknown[] = [
  { fill: "#FF0000" },
  { fill: "none" },
  { fill: "bad" },
  { fill: "#FF0000,#0000FF@45" },
  { fill: "#80FF0000" },
  { fill: 5 },
  {
    points: [
      { index: 0, fill: "#00FF00" },
      { index: 2, fill: "#0000FF" },
    ],
  },
  {
    points: [
      { index: true, fill: "#00FF00" },
      { index: 1, fill: "#0000FF" },
      { index: true, fill: "#FF00FF" },
    ],
  },
  { points: [{ index: -1, fill: "#00FF00" }] },
  {
    points: [
      { index: 1.5, fill: "#00FF00" },
      { index: "1", fill: "#00FF00" },
      { fill: "#00FF00" },
      5,
    ],
  },
  { points: [{ index: 0, fill: "none" }] },
  {
    points: [
      { index: 0, fill: "#123456" },
      { index: 0, fill: "#654321" },
    ],
  },
  { points: [{ index: 5e9, fill: "#00FF00" }] },
  { points: [{ index: 0, fill: "bad" }] },
  { points: "x" },
  { labels: true },
  { labels: {} },
  { labels: 0 },
  { labels: { format: "0.0" } },
  { labels: { format: 5 } },
  { labels: { format: "a\u0001" } },
  { labels: { position: "outside" } },
  { labels: { position: "inside" } },
  { labels: { position: "center" } },
  { labels: { position: "bogus" } },
  { labels: { position: [1] } },
  { labels: { position: null } },
  { labels: { st: "Arial, 9pt, #FF0000, bold, italic, ea:SimSun, cs:Mangal" } },
  { labels: { st: "0.5pt" } },
  { labels: { st: "5000pt" } },
  { labels: { st: "ea:SimSun" } },
  {
    fill: "#FF0000",
    points: [{ index: 1, fill: "#00FF00" }],
    labels: { format: "0%", position: "outside", st: "8pt" },
  },
];
const CHART_KEYS: Record<string, unknown[]> = {
  bar_gap: [40, 150, 0, 500, 600, -1, true, 2.7, "40", null],
  axes: [
    { x: { show: false }, y: { show: true } },
    { x: { show: "" }, y: { show: 0 } },
    { x: { stroke: "none" }, y: { stroke: "#FF0000" } },
    { x: { stroke: "#80FF0000" }, y: { stroke: "#FF0000,#00FF00" } },
    { x: { stroke: "NONE" }, y: { stroke: "bad" } },
    { x: { stroke: 5 } },
    { x: { labels: { st: "Arial, 9pt, #00FF00" } }, y: { labels: { st: "bold" } } },
    { x: { labels: { st: "" } }, y: { labels: "x" } },
    { y: { min: 0, max: 10 } },
    { y: { min: -5.5, max: true } },
    { y: { min: "5", max: null } },
    { y: { min: 1e20, max: -1 } },
    { x: { min: 0 } },
    "x",
    { x: 5, y: [1] },
    {
      x: { show: true, stroke: "#123456", labels: { st: "8pt" } },
      y: { show: false, stroke: "none", min: 0, max: 25, labels: { st: "ea:SimSun, 7pt" } },
    },
  ],
  legend: [
    { show: true },
    { show: false },
    { show: 0 },
    { show: "" },
    { position: "left" },
    { position: "right" },
    { position: "top", show: true },
    { position: "bottom" },
    { position: "bogus" },
    { position: [1] },
    { position: null },
    { st: "Arial, 9pt, #FF0000, bold" },
    { st: "0.5pt" },
    "x",
    null,
  ],
};
const CHART_FORMATS: unknown[] = [
  ["", "0.0%"],
  ["", 2],
  ["", true],
  ["", { a: 1 }],
  ["", [1]],
  ["", "a<b"],
  ["", "a&amp;b&#65;"],
  ["", "&bogus;"],
  ["", "a]]>b"],
  ["", "\u0001"],
  ["", "&#1;"],
  "x",
  [0, "0", "0"],
  ["", "General", "0.00"],
  ["", "0.00", "0.00"],
  ["", 'a\tb\nc\rd "e"'],
  ["", "\ud800"],
];
const CHART_BLOCK_KEYS: Record<string, unknown[]> = {
  st: [
    "Arial, 9pt, #FF0000, bold, italic, ea:SimSun, cs:Mangal",
    "0.5pt",
    "ea:none",
    "-bold, -italic",
    "#80FF0000",
    "lt+ea:Georgia",
  ],
  chart_engine: ["mso", "vega_lite", "", 5, null, { a: 1 }],
  id: ["图表", 5],
  reflection: [1],
  bbox: [null, [0, 0, -100, -50], [900, 500, 100, 100], [1e12, 0, 10, 10], [0.4, 0.6, 33.3, 33.3]],
};

function chartCase(
  name: string,
  blocks: unknown[],
  fields: object = { margin: [0, 0, 0, 0] },
): RenderCase {
  const text = doc(fields, [{ blocks }]).replaceAll(`"${INFINITE}"`, "1e400");
  return { group: "图表", name, files: { "in.forge": text }, inputs: ["in.forge"] };
}

function chartCases(): RenderCase[] {
  const cases: RenderCase[] = [];
  const add = (name: string, blocks: unknown[], fields?: object) =>
    cases.push(chartCase(name, blocks, fields));
  const chart = (extra: object, kind = "bar") => ({
    chart: { type: kind, data: { table: CHART_TABLE }, ...extra },
    bbox: CHART_BOX,
  });
  for (const kind of CHART_KINDS) {
    add(`${kind} 最简单`, [chart({}, kind)]);
    SERIES_STYLES.forEach(style =>
      add(`${kind} 系列 ${j(style)}`, [
        chart({ series: [{ value: "A", ...(style as object) }, "B"] }, kind),
      ]),
    );
    for (const [key, values] of Object.entries(CHART_KEYS))
      values.forEach(value => add(`${kind} ${key}=${j(value)}`, [chart({ [key]: value }, kind)]));
    CHART_FORMATS.forEach(formats =>
      add(`${kind} col_formats=${j(formats)}`, [
        chart({ data: { table: CHART_TABLE, col_formats: formats } }, kind),
      ]),
    );
  }
  CHART_PAYLOADS.forEach(payload =>
    add(`chart=${j(payload)?.slice(0, 80)}`, [{ chart: payload, bbox: CHART_BOX }]),
  );
  CHART_LABELS.forEach(text =>
    add(`类别 ${j(text)?.slice(0, 40)}`, [
      {
        chart: {
          data: {
            table: [
              ["x", "A"],
              [text, 1],
              ["b", 2],
            ],
          },
        },
        bbox: CHART_BOX,
      },
    ]),
  );
  CHART_LABELS.forEach(text =>
    add(`系列名 ${j(text)?.slice(0, 40)}`, [
      {
        chart: {
          data: {
            table: [
              ["x", text, "B"],
              ["a", 1, 2],
            ],
          },
        },
        bbox: CHART_BOX,
      },
    ]),
  );
  CHART_SERIES.forEach(series => add(`series=${j(series)}`, [chart({ series })]));
  for (const [key, values] of Object.entries(CHART_BLOCK_KEYS))
    values.forEach(value => add(`${key}=${j(value)}`, [{ ...chart({}), [key]: value }]));
  add("数是无穷大", [
    {
      chart: {
        data: {
          table: [
            ["x", "A"],
            ["a", INFINITE],
          ],
        },
      },
      bbox: CHART_BOX,
    },
  ]);
  add("bar_gap 是无穷大", [chart({ bar_gap: INFINITE })]);
  add("格式是无穷大", [chart({ data: { table: CHART_TABLE, col_formats: ["", INFINITE] } })]);
  add("最小值是无穷大", [chart({ axes: { y: { min: INFINITE } } })]);
  add("字号是无穷大", [{ ...chart({}), st: `${"9".repeat(400)}pt` }]);
  add("三张图表", [chart({}), chart({}, "pie"), chart({}, "line")]);
  add("坏图表夹在中间", [
    chart({}),
    chart({ bar_gap: 600 }),
    chart({
      data: {
        table: [
          ["x", "A"],
          ["a", INFINITE],
        ],
      },
    }),
    chart({ series: [{ value: "A", points: [{ index: -1, fill: "#000000" }] }] }),
    chart({}, "doughnut"),
  ]);
  add("在组里", [
    {
      group: [chart({}), { tbox: "后", bbox: [0, 0, 50, 20] }],
      local_coord: true,
      bbox: [10, 10, 500, 300],
    },
    { group: [chart({}, "pie")] },
  ]);
  add("$for 出图表", [
    {
      $for: "$items, row",
      items: ["bar", "pie", "nope"],
      bbox: [0, 0, 900, 300],
      block: { chart: { type: "$items", data: { table: CHART_TABLE } } },
    },
  ]);
  add("页和整份的设定往下传", [chart({ series: [{ value: "A", labels: true }] })], {
    st: "Georgia, 11pt, #333333, ea:Kaiti SC",
    margin: [0, 0, 0, 0],
  });
  add("图表前后的 id", [
    { rect: "", bbox: BOX },
    chart({}),
    { rect: "", bbox: BOX },
    { ...chart({}), id: "二" },
  ]);
  return cases;
}

function blockCase(
  group: string,
  name: string,
  blocks: unknown[],
  fields: object = { margin: [0, 0, 0, 0] },
): RenderCase {
  return one(group, name, fields, [{ blocks }]);
}

export function blockCases(): RenderCase[] {
  const cases: RenderCase[] = [];
  const add = (group: string, name: string, blocks: unknown[], fields?: object) =>
    cases.push(blockCase(group, name, blocks, fields));
  TEXTS.forEach(text => add("文字", j(text) ?? String(text), [{ tbox: text, bbox: BOX }]));
  TEXTS.forEach(text =>
    add("文字", `语言 ${j(text) ?? String(text)}`, [{ tbox: text, bbox: BOX }], { lang: "ja-JP" }),
  );
  RUN_SPACINGS.forEach(value =>
    add("文字", `run char_spacing ${j(value)}`, [
      { tbox: { runs: [{ text: "a", char_spacing: value }, { text: "b" }] }, bbox: BOX },
    ]),
  );
  HREFS.forEach(href =>
    add("文字", `href ${j(href)}`, [
      {
        tbox: { runs: [{ text: "see " }, { text: "link", href }, { text: "again", href }] },
        bbox: BOX,
      },
    ]),
  );
  add("文字", "两个块同一链接", [
    { tbox: { runs: [{ text: "a", href: "https://x.test" }] }, bbox: BOX },
    { rect: { runs: [{ text: "b", href: "https://x.test" }] }, bbox: BOX },
  ]);
  add("文字", "链接的块后来失败", [
    {
      tbox: [
        { runs: [{ text: "a", href: "https://y.test" }] },
        { runs: [{ text: "b", color: "bad" }] },
      ],
      bbox: BOX,
    },
  ]);
  for (const [key, values] of Object.entries(PARAGRAPH)) {
    values.forEach(value =>
      add("段落", `${key}=${j(value)}`, [
        { tbox: { text: "第一行\n二", [key]: value }, bbox: BOX },
      ]),
    );
  }
  for (const [key, values] of Object.entries(BODY)) {
    values.forEach(value =>
      add("块的字", `${key}=${j(value)}`, [
        { tbox: ["一", "二"], bbox: BOX, [key]: value },
        { rect: "", bbox: BOX, [key]: value },
      ]),
    );
  }
  for (const [key, values] of Object.entries(BLOCK_TEXT)) {
    values.forEach(value =>
      add("块的字", `${key}=${j(value)}`, [{ tbox: "x", bbox: BOX, [key]: value }]),
    );
  }
  add("块的字", "页和整份的设定往下传", [{ tbox: { runs: [{ text: "a" }] }, bbox: BOX }], {
    st: "Arial, 14pt, #333333",
    margin: [7.2, 7.2, 3.6, 3.6],
    alignment: "right",
    line_spacing: 1.1,
  });
  add(
    "块的字",
    "整份没写 margin",
    [
      { tbox: "plain", bbox: BOX },
      { tbox: "one side", bbox: BOX, margin_left: 10 },
    ],
    {},
  );
  add("块的字", "空字的形状保留字号", [
    { rect: "", bbox: BOX, st: "20pt" },
    { rect: [""], bbox: BOX, st: "20pt" },
    { rect: { text: "", alignment: "center" }, bbox: BOX },
  ]);
  SHAPES.forEach(([kind, extra]) =>
    add("形状", `${kind} ${j(extra)}`, [{ [kind]: "字", bbox: BOX, ...extra }]),
  );
  for (const [key, values] of Object.entries(LOOKS)) {
    values.forEach(value =>
      add("样子", `${key}=${j(value)}`, [
        { rect: "x", bbox: BOX, stroke: "#000000", [key]: value },
        { tbox: "y", bbox: BOX, [key]: value },
      ]),
    );
  }
  add("样子", "不支持的属性", [
    { rect: "", bbox: BOX, reflection: 1, "3d": {}, image_fill: "x", transform: null },
  ]);
  for (const bbox of [
    [1, 2, 3, 4],
    [1, 2, 3],
    ["1", 2, 3, 4],
    [true, 1, 1, 1],
    [0, 0, -10, -10],
    [0.5, 1.5, 2.5, 3.5],
    [1e12, 0, 1, 1],
    [-1e300, 1e300, 1e300, 1],
    null,
    "x",
  ]) {
    add("位置", `bbox=${j(bbox)}`, [
      { tbox: "t", bbox },
      { rect: "r", bbox },
      { line: "0,0->10,10", bbox },
      { path: "M 0 0 L 5 5", bbox },
    ]);
  }
  add("位置", "单独给边", [
    { rect: "", bbox: [10, 10, 100, 50], left: 40, height: 20 },
    { rect: "", left: 1, top: 2, width: 3, height: 4 },
    { rect: "", bbox: [1, 2, 3, 4], width: null },
    { rect: "" },
  ]);
  add("位置", "越界只报带字的", [
    { tbox: "off the edge", bbox: [900, 500, 100, 100] },
    { rect: "label", bbox: [-20, 10, 100, 40] },
    { rect: "", bbox: [900, 500, 100, 100] },
    { line: "0,0->200,0", bbox: [900, 10, 200, 1] },
    { path: "M 0 0 L 2000 0", text: "p" },
    { tbox: "fits", bbox: [0, 0, 960, 540] },
    { tbox: " ", bbox: [2000, 0, 5, 5] },
  ]);
  const near = (bbox: number[]) => ({ tbox: "边", bbox });
  add("越界", "离边 0.5 磅以内不报", [
    near([-0.5, 0, 10, 10]),
    near([0, -0.5, 10, 10]),
    near([950.5, 0, 10, 10]),
    near([0, 530.5, 10, 10]),
  ]);
  add("越界", "离边超过 0.5 磅就报", [
    near([-0.51, 0, 10, 10]),
    near([0, -0.51, 10, 10]),
    near([950.51, 0, 10, 10]),
    near([0, 530.51, 10, 10]),
  ]);
  add("越界", "数字的写法", [
    near([1e-7, -3, 1e6, 10]),
    near([0.1 + 0.2, 0, 1e21, 1]),
    near([-123456789, 1.5, 2.25, 3]),
    near([959.9999999, 0, 1, 1]),
    near([-1e-5, 0, 1, 1]),
  ]);
  add("越界", "各种带字的块", [
    { rect: "字", bbox: [950, 0, 20, 10] },
    { circle: "字", bbox: [-20, 0, 40, 40] },
    { arrow: "字", bbox: [0, 530, 40, 40] },
    { preset: "star5", text: "星", bbox: [940, 520, 40, 40] },
    { lines: "0,0 30,30", text: "折", bbox: [950, 0, 30, 30] },
    { line: "0,0->30,30", bbox: [950, 0, 30, 30] },
    { rect: [""], bbox: [950, 0, 30, 30] },
    { rect: { runs: [] }, bbox: [950, 0, 30, 30] },
  ]);
  add("越界", "组和宏里的路径", [
    {
      group: [{ group: [near([800, 0, 100, 10])], local_coord: true, bbox: [100, 0, 300, 100] }],
      local_coord: true,
      bbox: [50, 0, 400, 100],
    },
    { group: [near([950, 0, 20, 10])], st: "bold" },
    {
      $for: "$items, row",
      items: ["a", "b", "c"],
      bbox: [700, 0, 300, 10],
      block: { tbox: "$items" },
    },
  ]);
  add("越界", "不是默认大小的页", [near([990, 0, 20, 10]), near([0, 330, 10, 10])], {
    width: 1000.5,
    height: 333.25,
  });
  LINES.forEach(line =>
    add("线", `line ${j(line)}`, [
      { line, bbox: [10, 10, 100, 50] },
      { line, stroke: "#FF0000", line_ends: ["round", "triangle"] },
    ]),
  );
  POLYLINES.forEach(lines =>
    add("线", `lines ${j(lines)}`, [
      { lines, bbox: [10, 10, 100, 50] },
      { lines, fill: "#FF0000", text: "折线" },
      { lines, stroke: "#00FF00", line_width: 3 },
    ]),
  );
  PATHS.forEach(path =>
    add("路径", j(path), [
      { path, bbox: [10, 10, 100, 50] },
      { path, stroke: "#000000", text: { runs: [{ text: "路" }] } },
    ]),
  );
  const child = (n: number) => ({ tbox: `子${n}`, bbox: [n * 10, n * 5, 40, 20] });
  const groups: [string, unknown][] = [
    [
      "只分享样式",
      {
        group: [child(1), { rect: "", bbox: [0, 0, 5, 5] }],
        st: "Arial, ea:Kaiti SC, 8pt, #666666",
        fill: "#051C2C",
      },
    ],
    [
      "local_coord",
      {
        group: [child(1), child(2)],
        local_coord: true,
        bbox: [100, 100, 200, 120],
        id: "组",
        rot: 15,
        flip: "h",
      },
    ],
    ["local_coord 没有 bbox", { group: [child(1)], local_coord: true }],
    [
      "嵌套",
      {
        group: [
          child(1),
          { group: [child(2), { line: "0,0->5,5" }], local_coord: 1, bbox: [5, 5, 50, 50] },
        ],
        local_coord: "yes",
        bbox: [10, 20, 300, 200],
      },
    ],
    [
      "组里有负宽",
      { group: [{ rect: "", bbox: [100, 0, -50, 10] }], local_coord: true, bbox: [0, 0, 100, 100] },
    ],
    [
      "组里负宽有别的撑着",
      {
        group: [
          { rect: "", bbox: [0, 0, 300, 10] },
          { rect: "", bbox: [100, 0, -50, 10] },
        ],
        local_coord: true,
        bbox: [0, 0, 100, 100],
      },
    ],
    [
      "组里坐标太大",
      {
        group: [{ rect: "", bbox: [3e9, 0, 1, 1] }, child(1)],
        local_coord: true,
        bbox: [0, 0, 100, 100],
      },
    ],
    ["组本身负宽", { group: [child(1)], local_coord: true, bbox: [0, 0, -100, 100] }],
    ["组本身太大", { group: [child(1)], local_coord: true, bbox: [3e9, 0, 100, 100] }],
    [
      "组里一个坏块",
      {
        group: [child(1), { line: "nonsense" }, { hexagon: "" }, child(2)],
        local_coord: true,
        bbox: [0, 0, 100, 100],
      },
    ],
    [
      "组里越界的字",
      {
        group: [{ tbox: "x", bbox: [900, 0, 100, 10] }],
        local_coord: true,
        bbox: [50, 0, 100, 100],
      },
    ],
    ["group=5", { group: 5, local_coord: true, bbox: [0, 0, 10, 10] }],
    ["group=null", { group: null }],
    ["group=null local_coord", { group: null, local_coord: true, bbox: [0, 0, 10, 10] }],
    ["group=null local_coord 没 bbox", { group: null, local_coord: true }],
    ["local_coord=0", { group: [child(1)], local_coord: 0, bbox: [0, 0, 10, 10] }],
    ['local_coord=""', { group: [child(1)], local_coord: "", bbox: [0, 0, 10, 10] }],
  ];
  groups.forEach(([name, block]) => add("组", name, [child(0), block, child(9)]));
  add("组", "id 在组的前后", [
    { group: [child(1)], local_coord: true, bbox: [0, 0, 10, 10] },
    { rect: "", bbox: BOX },
    { group: [child(2)], local_coord: true, bbox: [0, 0, 10, 10] },
  ]);
  TABLES.forEach(table =>
    add("表格", `table=${j(table)?.slice(0, 60)}`, [{ table, bbox: TABLE_BOX, row_heights: null }]),
  );
  CELLS.forEach(cell =>
    add("表格", `格子 ${j(cell)}`, [
      {
        table: [
          [cell, "b"],
          ["c", "d"],
        ],
        bbox: TABLE_BOX,
        row_heights: [100, 100],
      },
    ]),
  );
  SPANS.forEach(([name, table]) =>
    add("表格", name, [{ table, bbox: TABLE_BOX, row_heights: table.map(() => 50) }]),
  );
  for (const [key, values] of Object.entries(TABLE_KEYS)) {
    values.forEach(value =>
      add("表格", `${key}=${j(value)}`, [
        {
          table: [
            ["a", "b"],
            [{ text: "c", bw_top: 1 }, "d"],
          ],
          bbox: TABLE_BOX,
          [key]: value,
        },
      ]),
    );
  }
  for (const bbox of [
    null,
    [0, 0, 0, 0],
    [0, 0, -100, -50],
    [900, 500, 100, 100],
    [1e12, 0, 10, 10],
    [0, 0, 1e12, 10],
    [0.4, 0.6, 33.3, 33.3],
  ]) {
    add("表格", `bbox=${j(bbox)}`, [
      {
        table: [
          ["a", "b", "c"],
          ["d", "e", "f"],
        ],
        bbox,
      },
    ]);
  }
  add(
    "表格",
    "整份和页的设定往下传",
    [{ table: [["a", { text: "b", st: "-bold" }]], bbox: TABLE_BOX }],
    {
      st: "Arial, 14pt, #333333, bold",
      margin: [7.2, 7.2, 3.6, 3.6],
      stroke: "#00FF00",
      v_alignment: "bottom",
    },
  );
  add(
    "表格",
    "整份没写 margin",
    [{ table: [["a", { text: "b", margin_left: 3 }]], bbox: TABLE_BOX }],
    {},
  );
  add("表格", "在组里", [
    {
      group: [
        { table: [["a"]], bbox: BOX },
        { tbox: "后", bbox: BOX },
      ],
      local_coord: true,
      bbox: [0, 0, 300, 300],
    },
    { group: [{ table: [["a"]], bbox: BOX }] },
  ]);
  add("表格", "$for 出表格", [
    {
      $for: "$items, row",
      items: [[["a"]], [["b", "c"]], 5],
      bbox: [0, 0, 300, 90],
      block: { table: "$items" },
    },
  ]);
  add("表格", "表格前后的 id", [
    { rect: "", bbox: BOX },
    { table: [["a"]], bbox: BOX },
    { rect: "", bbox: BOX },
    { table: [["b"]], bbox: BOX, id: "二" },
  ]);
  add("其他", "嵌入和不认识的块", [
    { embedded: "x.xlsx", bbox: BOX },
    { hexagon: "", bbox: BOX },
    {},
  ]);
  add("其他", "$for 出文字", [
    {
      $for: "$items, column",
      items: ["a", 5, { runs: [{ text: "b", color: "nope" }] }],
      bbox: [0, 0, 300, 90],
      block: { tbox: "$items", fill: "#EEEEEE" },
    },
  ]);
  add(
    "其他",
    "很多块",
    Array.from({ length: 60 }, (_, k) => ({
      [k % 2 ? "rect" : "tbox"]: `第 ${k} 个`,
      bbox: [k * 15, k * 8, 40, 20],
    })),
  );
  return [...cases, ...imageCases(), ...chartCases(), ...mixedCases(200)];
}

function mixedCases(count: number): RenderCase[] {
  let seed = 20261207;
  const next = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  const pick = <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)]!;
  const pools: [string, unknown[]][] = [
    ...Object.entries(BODY),
    ...Object.entries(BLOCK_TEXT),
    ...Object.entries(LOOKS),
    ...Object.entries(PARAGRAPH),
  ];
  const kinds = [
    "tbox",
    "rect",
    "circle",
    "trapezoid",
    "chevron",
    "arrow",
    "barc",
    "preset",
    "lines",
    "path",
    "line",
  ];
  const content = (kind: string) =>
    kind === "lines"
      ? pick(POLYLINES)
      : kind === "path"
        ? pick(PATHS)
        : kind === "line"
          ? pick(LINES)
          : pick(TEXTS);
  const block = (depth: number): Record<string, unknown> => {
    const kind = depth < 2 && next() < 0.15 ? "group" : pick(kinds);
    const made: Record<string, unknown> = {
      [kind]: kind === "group" ? Array.from({ length: 2 }, () => block(depth + 1)) : content(kind),
      bbox: [next() * 900, next() * 500, next() * 300, next() * 200],
    };
    if (kind === "group" && next() < 0.6) made.local_coord = true;
    if (kind === "preset") made.preset = pick(["ppt.star5", "nope", "ppt.wave"]);
    if (kind !== "group" && next() < 0.5) made.text = pick(TEXTS);
    for (let k = Math.floor(next() * 5); k > 0; k -= 1) {
      const [key, values] = pick(pools);
      made[key] = pick(values);
    }
    if (next() < 0.3)
      made.st = pick([
        "Arial, 12pt",
        "bold, #FF0000",
        "ea:SimSun, 9pt, italic",
        "#80FF0000",
        "-bold, underline",
      ]);
    return made;
  };
  return Array.from({ length: count }, (_, index) =>
    blockCase(
      "混搭",
      String(index),
      Array.from({ length: 4 }, () => block(0)),
      {
        margin: pick([
          [0, 0, 0, 0],
          [5, 5, 2, 2],
        ]),
        lang: pick([null, "zh-CN"]),
      },
    ),
  );
}

export function edgeCases(t: Templates): RenderCase[] {
  const cases: RenderCase[] = [];
  const add = (group: string, name: string, fields: object, panels?: object[]) =>
    cases.push(one(group, name, fields, panels));
  const kinds = Object.entries(t).filter(
    (entry): entry is [string, string] => typeof entry[1] === "string" && entry[0] !== "keptSlide",
  );

  for (const [kind, path] of kinds) {
    add("底版", `${kind} 两页一页带讲稿`, { template: path }, [
      { memo: "讲稿" },
      { layout: "Title Slide" },
    ]);
    add("底版", `${kind} 没有页`, { template: path }, []);
    add("版式", `${kind} 各种版式名`, { template: path }, [
      { layout: "Title Slide" },
      { layout: "Blank" },
      { layout: "不存在" },
      { layout: "" },
      { layout: null },
      { layout: "空白" },
    ]);
    add("参考线", `${kind} 参考线`, {
      template: path,
      guides: [
        { orient: "v", pos: 99.5 },
        { orient: "h", pos: 13 },
      ],
    });
    add("讲稿", `${kind} 讲稿加语言`, { template: path, lang: "zh-CN" }, [
      { memo: "讲稿\n第二行" },
      {},
      { memo: "再一页" },
    ]);
    add("其他", `${kind} 给了宽高`, { template: path, width: 960, height: 540 });
    add("其他", `${kind} 给了宽`, { template: path, width: 1000 });
  }
  cases.push(one("底版", "自定义放映引用了底版的页", { template: t.keptSlide }, [{}, {}, {}]));
  cases.push({
    group: "底版",
    name: "相对路径",
    files: {
      "tpl/底版.pptx": readFileSync(t.plain),
      "in.forge": doc({ template: "tpl/底版.pptx" }),
    },
    inputs: ["in.forge"],
  });
  add("底版", "文件不存在", { template: "/nonexistent/底版.pptx" });
  cases.push({
    group: "底版",
    name: "不是 zip",
    files: { "bad.pptx": "not a zip", "in.forge": doc({ template: "bad.pptx" }) },
    inputs: ["in.forge"],
  });
  add("版式", "空白模板 版式名", {}, [
    { layout: "Title Slide" },
    { layout: "Blank" },
    { layout: "Two Content" },
    { layout: "不存在" },
  ]);

  GUIDES.forEach(guides => add("参考线", `空白模板 ${j(guides).slice(0, 60)}`, { guides }));
  add("参考线", "有参考线的底版 清空", { template: t.slides, guides: [] });
  add("参考线", "有参考线的底版 不写", { template: t.slides });

  BG.forEach(bg => add("背景", `${j(bg)}`, {}, [{ bg_color: bg }, { bg_color: bg, hidden: true }]));
  if (t.real)
    add("背景", "真底版 渐变", { template: t.real }, [{ bg_color: "#FF0000,#0000FF@45" }]);
  if (t.real)
    add("越界", "真底版的页大小", { template: t.real, width: 300 }, [
      {
        blocks: [
          { tbox: "边", bbox: [950, 0, 20, 10] },
          { tbox: "边", bbox: [0, 535, 10, 10] },
        ],
      },
      { blocks: [{ tbox: "第二页", bbox: [-5, 0, 10, 10] }] },
    ]);
  add("越界", "多页", {}, [
    { blocks: [{ tbox: "一", bbox: [955, 0, 10, 10] }] },
    { blocks: [] },
    { blocks: [{ tbox: "三", bbox: [0, 0, 10, 600] }] },
  ]);

  add("隐藏页", "隐藏混着", {}, [
    { hidden: true },
    { hidden: false },
    { hidden: "yes", memo: "藏着的讲稿" },
    { hidden: 0 },
  ]);
  MEMOS.forEach(memo => add("讲稿", `空白模板 ${j(memo)}`, {}, [{ memo }, {}]));
  MEMOS.forEach(memo =>
    add("讲稿", `有讲稿母版的底版 ${j(memo)}`, { template: t.slides, lang: "ja-JP" }, [{ memo }]),
  );
  add(
    "讲稿",
    "很多页都有讲稿",
    { lang: "zh-CN" },
    Array.from({ length: 12 }, (_, k) => ({ memo: `第 ${k + 1} 页` })),
  );
  TRANSITIONS.forEach(transition => add("切换", j(transition), {}, [{ transition }]));

  add("其他", "page_number", {}, [
    { page_number: true },
    { page_number: "x" },
    { page_number: false },
    { page_number: "" },
  ]);
  add("其他", "sections", { sections: [1] });
  add("其他", "lang 空", { lang: "" }, [{ memo: "x" }]);
  TITLES.forEach(title =>
    add("其他", `title=${j(title).slice(0, 30)}`, { title }, [{ title: "页标题" }]),
  );
  add("其他", "页标题", {}, [{ title: "" }, { title: "第二页的标题" }]);
  for (const width of [71.9, 72, 960, 4032, 4032.1, 1e-3])
    add("其他", `宽 ${width}`, { width, height: 540 });
  add("其他", "宽高半磅", { width: 960.5, height: 540.25 });
  cases.push({
    group: "其他",
    name: "两个文件合并",
    files: {
      "a.forge": doc({ title: "合并" }, [{ memo: "a" }]),
      "b.forge": doc({ title: "不用" }, [{ hidden: true }, {}]),
    },
    inputs: ["a.forge", "b.forge"],
  });
  return cases;
}
