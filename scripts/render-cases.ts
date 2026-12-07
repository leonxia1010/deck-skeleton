import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { readFileSync, writeFileSync } from "node:fs";

export type RenderCase = { group: string; name: string; files: Record<string, string | Uint8Array>; inputs: string[]; differs?: string };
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
const doc = (fields: object, panels: object[] = [{}]) => j({ ...fields, panels: panels.map(panel => ({ blocks: [], ...panel })) });
const one = (group: string, name: string, fields: object, panels?: object[]): RenderCase => ({ group, name, files: { "in.forge": doc(fields, panels) }, inputs: ["in.forge"] });

export const PREP: Readonly<Record<"slides" | "plain", string>> = {
  slides: doc({ lang: "zh-CN", guides: [{ orient: "v", pos: 40 }, { orient: "h", pos: 270 }] }, [
    { title: "一", memo: "第一页的讲稿\n第二行", bg_color: "#112233" },
    { layout: "Title Slide", hidden: true, transition: { effect: "fade" } },
    { memo: "第三页", layout: "Title and Content" },
  ]),
  plain: doc({}, [{ title: "a" }, { layout: "Title Slide" }]),
};

export function editZip(from: string, to: string, edits: Readonly<Record<string, (text: string) => string | null>>): void {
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

export function deriveTemplates(prepared: Readonly<Record<"slides" | "plain", string>>, dir: string, empty: string, real?: string): Templates {
  const at = (name: string) => `${dir}/${name}.pptx`;
  const sectionExt =
    '<p:ext uri="{521415D9-36F7-43E2-AB2F-B90AF26B5E84}"><p14:sectionLst xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main">' +
    '<p14:section name="S" id="{11111111-2222-3333-4444-555555555555}"><p14:sldIdLst><p14:sldId id="256"/></p14:sldIdLst></p14:section></p14:sectionLst></p:ext>';
  editZip(prepared.slides, at("sections"), {
    "ppt/presentation.xml": text =>
      replaced(
        replaced(text, "<p:defaultTextStyle>", '<p:custShowLst><p:custShow name="x" id="0"><p:sldLst/></p:custShow></p:custShowLst><p:defaultTextStyle>'),
        "<p:extLst>",
        `<p:extLst>${sectionExt}`,
      ),
  });
  editZip(prepared.plain, at("noCore"), {
    "docProps/core.xml": () => null,
    "_rels/.rels": text => replaced(text, /<Relationship [^>]*core-properties"[^>]*\/>/, ""),
    "[Content_Types].xml": text => replaced(text, /<Override PartName="\/docProps\/core.xml"[^>]*\/>/, ""),
  });
  editZip(prepared.plain, at("noSlideView"), { "ppt/viewProps.xml": text => replaced(text, /<p:slideViewPr>.*<\/p:slideViewPr>/, "") });
  editZip(prepared.plain, at("blankNamed"), { "ppt/slideLayouts/slideLayout2.xml": text => replaced(text, '<p:cSld name="Title and Content">', '<p:cSld name="空白">') });
  editZip(prepared.plain, at("noBlank"), { "ppt/slideLayouts/slideLayout7.xml": text => replaced(text, '<p:cSld name="Blank">', '<p:cSld name="Nothing">') });
  editZip(prepared.plain, at("gaps"), { "ppt/_rels/presentation.xml.rels": text => replaced(text, /Id="rId4"/, 'Id="rId30"') });
  editZip(prepared.slides, at("keptSlide"), {
    "ppt/presentation.xml": text => replaced(text, "<p:defaultTextStyle>", '<p:custShowLst><p:custShow name="x" id="0"><p:sldLst><p:sld r:id="rId9"/></p:sldLst></p:custShow></p:custShowLst><p:defaultTextStyle>'),
  });
  const names = ["sections", "noCore", "noSlideView", "blankNamed", "noBlank", "gaps", "keptSlide"] as const;
  return { ...prepared, ...(Object.fromEntries(names.map(name => [name, at(name)])) as Record<(typeof names)[number], string>), empty, real };
}

const BG = [
  "#FF0000", "#ff8800", "#80FF0000", "#00FF0000", "none", "NONE", "", " #123456 ", "#FFF", "red", "#FF0000@45",
  "#FF0000,#0000FF", "#FF0000,#0000FF@45", "#FF0000,#0000FF@-90", "#FF0000,#0000FF@450.5", "#FF0000,#00FF00,#0000FF@0.0001",
  "#FF0000,#0000FF@c50,50", "#FF0000,#0000FF@r10,90", "#FF0000,#0000FF@S0,0", "#80FF0000,#400000FF@30", "#FF0000,none",
  "#FF0000,#0000FF@x", "#FF0000,#0000FF@c1", "#FF0000,#0000FF@inf", "#FF0000,#0000FF@nan", "#FF0000,#0000FF@c1e400,5",
];
const GUIDES = [
  [], [{ orient: "v", pos: 0 }], [{ orient: "h", pos: 540 }], [{ orient: "v", pos: 0.0625 }, { orient: "h", pos: 0.1875 }, { orient: "v", pos: 0.3125 }],
  [{ orient: "v", pos: -10 }, { orient: "h", pos: 1e6 }], Array.from({ length: 20 }, (_, k) => ({ orient: k % 2 ? "h" : "v", pos: k * 13.37 })),
  [{ orient: "h", pos: "12.5" }], [{ orient: "v", pos: "inf" }], [{ orient: "v", pos: "nan" }],
];
const MEMOS = ["一行", "两行\n第二行", "软换行\v同一段", "\n", "  ", "a\n\nb", "控制字\x07\x1b\r回车", "表情🙂和\ttab", "不合法\uffff", "末尾换行\n"];
const TRANSITIONS = [{ effect: "fade" }, { effect: "randomBar" }, { effect: "none" }, { effect: "" }, { effect: "bogus" }, { effect: 5 }, { effect: true }, { effect: [1] }, { effect: { a: 1 } }, {}, { speed: "slow" }];
const TITLES = ["整份的标题", 5, 1.5, true, [1, "a"], "", 0, "长".repeat(255), "长".repeat(256)];

export function edgeCases(t: Templates): RenderCase[] {
  const cases: RenderCase[] = [];
  const add = (group: string, name: string, fields: object, panels?: object[]) => cases.push(one(group, name, fields, panels));
  const kinds = Object.entries(t).filter((entry): entry is [string, string] => typeof entry[1] === "string" && entry[0] !== "keptSlide");

  for (const [kind, path] of kinds) {
    add("底版", `${kind} 两页一页带讲稿`, { template: path }, [{ memo: "讲稿" }, { layout: "Title Slide" }]);
    add("底版", `${kind} 没有页`, { template: path }, []);
    add("版式", `${kind} 各种版式名`, { template: path }, [{ layout: "Title Slide" }, { layout: "Blank" }, { layout: "不存在" }, { layout: "" }, { layout: null }, { layout: "空白" }]);
    add("参考线", `${kind} 参考线`, { template: path, guides: [{ orient: "v", pos: 99.5 }, { orient: "h", pos: 13 }] });
    add("讲稿", `${kind} 讲稿加语言`, { template: path, lang: "zh-CN" }, [{ memo: "讲稿\n第二行" }, {}, { memo: "再一页" }]);
    add("其他", `${kind} 给了宽高`, { template: path, width: 960, height: 540 });
    add("其他", `${kind} 给了宽`, { template: path, width: 1000 });
  }
  cases.push({
    ...one("底版", "自定义放映引用了底版的页", { template: t.keptSlide }, [{}, {}, {}]),
    differs: "Python 只删掉没被别处引用的页，留下的那页和新页同名，出的文件里有两个 slide2.xml，打不开；新的把底版的页全删掉",
  });
  cases.push({ group: "底版", name: "相对路径", files: { "tpl/底版.pptx": readFileSync(t.plain), "in.forge": doc({ template: "tpl/底版.pptx" }) }, inputs: ["in.forge"] });
  add("底版", "文件不存在", { template: "/nonexistent/底版.pptx" });
  cases.push({ group: "底版", name: "不是 zip", files: { "bad.pptx": "not a zip", "in.forge": doc({ template: "bad.pptx" }) }, inputs: ["in.forge"] });
  add("版式", "空白模板 版式名", {}, [{ layout: "Title Slide" }, { layout: "Blank" }, { layout: "Two Content" }, { layout: "不存在" }]);

  GUIDES.forEach(guides => add("参考线", `空白模板 ${j(guides).slice(0, 60)}`, { guides }));
  add("参考线", "有参考线的底版 清空", { template: t.slides, guides: [] });
  add("参考线", "有参考线的底版 不写", { template: t.slides });

  BG.forEach(bg => add("背景", `${j(bg)}`, {}, [{ bg_color: bg }, { bg_color: bg, hidden: true }]));
  if (t.real) add("背景", "真底版 渐变", { template: t.real }, [{ bg_color: "#FF0000,#0000FF@45" }]);

  add("隐藏页", "隐藏混着", {}, [{ hidden: true }, { hidden: false }, { hidden: "yes", memo: "藏着的讲稿" }, { hidden: 0 }]);
  MEMOS.forEach(memo => add("讲稿", `空白模板 ${j(memo)}`, {}, [{ memo }, {}]));
  MEMOS.forEach(memo => add("讲稿", `有讲稿母版的底版 ${j(memo)}`, { template: t.slides, lang: "ja-JP" }, [{ memo }]));
  add("讲稿", "很多页都有讲稿", { lang: "zh-CN" }, Array.from({ length: 12 }, (_, k) => ({ memo: `第 ${k + 1} 页` })));
  TRANSITIONS.forEach(transition => add("切换", j(transition), {}, [{ transition }]));

  add("其他", "page_number", {}, [{ page_number: true }, { page_number: "x" }, { page_number: false }, { page_number: "" }]);
  add("其他", "sections", { sections: [1] });
  add("其他", "lang 空", { lang: "" }, [{ memo: "x" }]);
  TITLES.forEach(title => add("其他", `title=${j(title).slice(0, 30)}`, { title }, [{ title: "页标题" }]));
  add("其他", "页标题", {}, [{ title: "" }, { title: "第二页的标题" }]);
  for (const width of [71.9, 72, 960, 4032, 4032.1, 1e-3]) add("其他", `宽 ${width}`, { width, height: 540 });
  add("其他", "宽高半磅", { width: 960.5, height: 540.25 });
  cases.push({
    group: "其他",
    name: "两个文件合并",
    files: { "a.forge": doc({ title: "合并" }, [{ memo: "a" }]), "b.forge": doc({ title: "不用" }, [{ hidden: true }, {}]) },
    inputs: ["a.forge", "b.forge"],
  });
  return cases;
}
