import { beforeAll, describe, expect, test } from "bun:test";
import { strFromU8, strToU8, unzipSync } from "fflate";
import { readFileSync, writeFileSync } from "node:fs";
import { join, posix } from "node:path";
import { renderSource } from "../forge.ts";
import { copyDemo, spawn, tempDir } from "../harness.ts";
import { exportDeck, FORGE_CLI, importDeck, type Raw } from "../roundtrip.ts";
import { box, frame, picture, rel, sp, withSlides, words, xfrm } from "../slides.ts";
import {
  BRAND,
  editTemplate,
  EXTRAS,
  makeTemplate,
  NIGHT,
  PNG_BASE64,
  twoMasters,
} from "../template.ts";

const SECRET = "OUTSECRET",
  SLIDE = "SLIDESECRET",
  KEPT = "KEPTPART";
const MAIN = "application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml";
const MACRO_MAIN = "application/vnd.ms-powerpoint.presentation.macroEnabled.main+xml";
const OFFICE = "application/vnd.openxmlformats-officedocument";
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const DOC_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const MS_REL = "http://schemas.microsoft.com/office";
const P = `xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${DOC_REL}" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"`;
const TREE =
  '<p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>';
const CLR =
  '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>';
const CORE = "http://schemas.openxmlformats.org/package/2006";
const PNG = Uint8Array.from(atob(PNG_BASE64), char => char.charCodeAt(0));

type Files = Record<string, string | Uint8Array<ArrayBuffer>>;

const typed = (type: string, id: string, target: string, external = false) =>
  `<Relationship Id="${id}" Type="${type}" Target="${target}"${external ? ' TargetMode="External"' : ""}/>`;
const rels = (...items: string[]) =>
  `${HEAD}<Relationships xmlns="${CORE}/relationships">${items.join("")}</Relationships>`;
const bytes = (text: string) => new Uint8Array(strToU8(text));
const before = (end: string, more: string) => (text: string) => {
  if (!text.includes(end)) throw new Error(`做测试原稿时没找到：${end}`);
  return text.replace(end, () => `${more}${end}`);
};
const THUMBNAIL = bytes(`\xff\xd8 ${SECRET} thumbnail`);
const book = (): Uint8Array<ArrayBuffer> => bytes(`PK ${SECRET} macro book`);

const master = (tag: string, name: string) =>
  `${HEAD}<p:${tag} ${P}>${TREE}${sp(2, name, "", words(name), '<p:ph type="hdr" sz="quarter"/>')}${sp(3, "Notes", "", words(name), '<p:ph type="body" idx="1"/>')}</p:spTree></p:cSld>${CLR}</p:${tag}>`;

const ADDED: readonly (readonly [
  part: string,
  type: string,
  content: string | Uint8Array<ArrayBuffer>,
])[] = [
  [
    "docProps/custom.xml",
    `${OFFICE}.custom-properties+xml`,
    `${HEAD}<Properties xmlns="${DOC_REL.replace("relationships", "custom-properties")}"><property fmtid="{D5CDD505-2E9C-101B-9397-08002B2CF9AE}" pid="2" name="${SECRET}"/></Properties>`,
  ],
  [
    "docMetadata/LabelInfo.xml",
    "application/vnd.ms-office.classificationlabels+xml",
    `<clbl:labelList xmlns:clbl="http://schemas.microsoft.com/office/2020/mipLabelMetadata"><clbl:label id="${SECRET}"/></clbl:labelList>`,
  ],
  [
    "customUI/customUI.xml",
    "application/xml",
    `<customUI xmlns="http://schemas.microsoft.com/office/2006/01/customui" onLoad="${SECRET}"/>`,
  ],
  ["customXml/item1.xml", "application/xml", `<brief>${SECRET}</brief>`],
  ["ppt/vbaProject.bin", "application/vnd.ms-office.vbaProject", bytes(`${SECRET} vba`)],
  [
    "ppt/commentAuthors.xml",
    `${OFFICE}.presentationml.commentAuthors+xml`,
    `<p:cmAuthorLst ${P}><p:cmAuthor id="0" name="${SECRET}" initials="S" lastIdx="1" clrIdx="0"/></p:cmAuthorLst>`,
  ],
  [
    "ppt/authors.xml",
    "application/vnd.ms-powerpoint.authors+xml",
    `<p188:authorLst xmlns:p188="http://schemas.microsoft.com/office/powerpoint/2018/8/main"><p188:author id="{1}" name="${SECRET}"/></p188:authorLst>`,
  ],
  [
    "ppt/comments/comment1.xml",
    `${OFFICE}.presentationml.comments+xml`,
    `<p:cmLst ${P}><p:cm authorId="0" idx="1"><p:pos x="0" y="0"/><p:text>${SECRET}</p:text></p:cm></p:cmLst>`,
  ],
  [
    "ppt/revisionInfo.xml",
    "application/vnd.ms-powerpoint.revisioninfo+xml",
    `<p1510:revInfo xmlns:p1510="http://schemas.microsoft.com/office/powerpoint/2015/10/main" x="${SECRET}"/>`,
  ],
  [
    "ppt/changesInfos/changesInfo1.xml",
    "application/vnd.ms-powerpoint.changesinfo+xml",
    `<pc:chgInfo xmlns:pc="http://schemas.microsoft.com/office/powerpoint/2013/main/command" name="${SECRET}"/>`,
  ],
  [
    "ppt/tags/tag1.xml",
    `${OFFICE}.presentationml.tags+xml`,
    `<p:tagLst ${P}><p:tag name="${SECRET}" val="${SECRET}"/></p:tagLst>`,
  ],
  [
    "ppt/handoutMasters/handoutMaster1.xml",
    `${OFFICE}.presentationml.handoutMaster+xml`,
    master("handoutMaster", `${SECRET} handout`),
  ],
  [
    "ppt/notesMasters/notesMaster1.xml",
    `${OFFICE}.presentationml.notesMaster+xml`,
    master("notesMaster", `${SECRET} notes master`),
  ],
  [
    "ppt/activeX/activeX1.xml",
    "application/vnd.ms-office.activeX+xml",
    `<ax:ocx xmlns:ax="http://schemas.microsoft.com/office/2006/activeX" xmlns:r="${DOC_REL}" ax:classid="{${SECRET}}" r:id="rId1"/>`,
  ],
  ["ppt/activeX/activeX1.bin", "application/vnd.ms-office.activeX", bytes(`${SECRET} control`)],
  ["ppt/embeddings/oleObject1.bin", `${OFFICE}.oleObject`, bytes(`${SECRET} ole`)],
  ["ppt/embeddings/book.xlsm", "application/vnd.ms-excel.sheet.macroEnabled.12", book()],
  ["ppt/media/unused.png", "image/png", new Uint8Array([...PNG, ...bytes(`${SECRET} unused`)])],
  ["ppt/media/orphan.png", "image/png", new Uint8Array([...PNG, ...bytes(`${SECRET} orphan`)])],
  ["ppt/fonts/font1.fntdata", "application/x-fontdata", bytes(`${KEPT} font`)],
];

const jump = (action: string, id = "") =>
  ` u="sng"><a:hlinkClick r:id="${id}" action="ppaction://${action}"/>`;
const macroBook = frame(
  83,
  "带宏的表",
  [10, 200, 100, 50],
  "http://schemas.openxmlformats.org/presentationml/2006/ole",
  `<p:oleObj name="${SECRET}" r:id="rId84" progId="Excel.SheetMacroEnabled.12"><p:embed/></p:oleObj>`,
);
const onLayout =
  sp(
    80,
    "跳转",
    `${xfrm([10, 100, 100, 20])}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>`,
    words("看下一页", jump("hlinksldjump", "rId81")) + words("跑宏", jump(`macro?name=${SECRET}`)),
    '<p:custDataLst><p:tags r:id="rId82"/></p:custDataLst>',
  ) + macroBook;
const controls =
  '<p:controls><p:control spid="1" name="Box1" r:id="rId83" imgW="1" imgH="1"/></p:controls>';

function original(macros = true): Uint8Array {
  const pages = [
    {
      shapes: box(2, "第一页", [10, 10, 200, 40], "00AA00", words(SLIDE)),
      layout: 6,
      notes: [`${SLIDE} memo`],
      rels:
        rel("rId60", "comments", "../comments/comment1.xml") +
        rel("rId61", "tags", "../tags/tag1.xml") +
        rel("rId62", "oleObject", "../embeddings/oleObject1.bin"),
    },
    {
      shapes: box(2, "藏着的页", [10, 10, 200, 40], "0000AA", words(`${SLIDE} hidden`)),
      layout: 3,
      attrs: ' show="0"',
    },
  ];
  const parts: Files = Object.fromEntries(
    ADDED.filter(([name]) => macros || name !== "ppt/vbaProject.bin").map(([name, , content]) => [
      name,
      content,
    ]),
  );
  parts["docProps/thumbnail.jpeg"] = THUMBNAIL;
  parts["docProps/core.xml"] =
    `${HEAD}<cp:coreProperties xmlns:cp="${CORE}/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">` +
    `${["dc:title", "dc:subject", "dc:creator", "cp:keywords", "dc:description", "cp:lastModifiedBy", "cp:category", "cp:contentStatus"].map(tag => `<${tag}>${SECRET}</${tag}>`).join("")}<cp:revision>31</cp:revision><dcterms:created xsi:type="dcterms:W3CDTF">1999-01-02T03:04:05Z</dcterms:created></cp:coreProperties>`;
  parts["docProps/app.xml"] =
    `${HEAD}<Properties xmlns="${DOC_REL.replace("relationships", "extended-properties")}" xmlns:vt="${DOC_REL.replace("relationships", "docPropsVTypes")}"><Template>${SECRET}</Template><TotalTime>999</TotalTime>` +
    `<TitlesOfParts><vt:vector size="1" baseType="lpstr"><vt:lpstr>${SECRET} hidden slide title</vt:lpstr></vt:vector></TitlesOfParts><Manager>${SECRET}</Manager><Company>${SECRET}</Company></Properties>`;
  parts["ppt/printerSettings/printerSettings1.bin"] = bytes(`${SECRET} printer`);
  parts["ppt/_rels/viewProps.xml.rels"] = rels(rel("rId1", "slide", "slides/slide2.xml"));
  parts["ppt/_rels/presProps.xml.rels"] = rels(
    rel("rId1", "hyperlink", `file:///C:/${SECRET}/index.htm`, true),
  );
  parts["ppt/activeX/_rels/activeX1.xml.rels"] = rels(
    typed(`${MS_REL}/2006/relationships/activeXControlBinary`, "rId1", "activeX1.bin"),
  );
  for (const folder of ["handoutMaster", "notesMaster"])
    parts[`ppt/${folder}s/_rels/${folder}1.xml.rels`] = rels(
      rel("rId1", "theme", "../theme/theme1.xml"),
    );
  const types = ADDED.filter(([name]) => name in parts)
    .map(([name, type]) => `<Override PartName="/${name}" ContentType="${type}"/>`)
    .join("");
  const template = editTemplate(withSlides(pages, makeTemplate(960, 540), parts, types), {
    "[Content_Types].xml": text => (macros ? text.replace(MAIN, MACRO_MAIN) : text),
    "_rels/.rels": before(
      "</Relationships>",
      typed(`${DOC_REL}/custom-properties`, "rId70", "docProps/custom.xml") +
        typed(
          `${MS_REL}/2020/02/relationships/classificationlabels`,
          "rId71",
          "docMetadata/LabelInfo.xml",
        ) +
        typed(`${MS_REL}/2006/relationships/ui/extensibility`, "rId72", "customUI/customUI.xml"),
    ),
    "ppt/_rels/presentation.xml.rels": before(
      "</Relationships>",
      [
        macros ? typed(`${MS_REL}/2006/relationships/vbaProject`, "rId200", "vbaProject.bin") : "",
        rel("rId201", "commentAuthors", "commentAuthors.xml"),
        typed(`${MS_REL}/2018/10/relationships/authors`, "rId202", "authors.xml"),
        typed(`${MS_REL}/2015/10/relationships/revisionInfo`, "rId203", "revisionInfo.xml"),
        typed(
          `${MS_REL}/2016/11/relationships/changesInfo`,
          "rId204",
          "changesInfos/changesInfo1.xml",
        ),
        rel("rId205", "tags", "tags/tag1.xml"),
        rel("rId206", "handoutMaster", "handoutMasters/handoutMaster1.xml"),
        rel("rId207", "notesMaster", "notesMasters/notesMaster1.xml"),
        rel("rId208", "customXml", "../customXml/item1.xml"),
        rel("rId209", "font", "fonts/font1.fntdata"),
      ].join(""),
    ),
    "ppt/presentation.xml": text =>
      text
        .replace(
          "</p:sldMasterIdLst>",
          '</p:sldMasterIdLst><p:notesMasterIdLst><p:notesMasterId r:id="rId207"/></p:notesMasterIdLst><p:handoutMasterIdLst><p:handoutMasterId r:id="rId206"/></p:handoutMasterIdLst>',
        )
        .replace(
          "<p:defaultTextStyle>",
          `<p:embeddedFontLst><p:embeddedFont><p:font typeface="Calibri"/><p:regular r:id="rId209"/></p:embeddedFont></p:embeddedFontLst><p:custShowLst><p:custShow name="${SECRET}" id="0"><p:sldLst><p:sld r:id="rId500"/></p:sldLst></p:custShow></p:custShowLst>` +
            `<p:custDataLst><p:tags r:id="rId205"/></p:custDataLst><p:defaultTextStyle>`,
        )
        .replace(
          "</p:defaultTextStyle>",
          `</p:defaultTextStyle><p:modifyVerifier algorithmName="SHA-512" hashData="${SECRET}" saltData="AA==" spinValue="1"/><p:extLst><p:ext uri="{521415D9-36F7-43E2-AB2F-B90AF26B5E84}"><p14:sectionLst xmlns:p14="${MS_REL}/powerpoint/2010/main"><p14:section name="${SECRET}" id="{6B1D2E9A-0000-4000-8000-000000000001}"><p14:sldIdLst/></p14:section></p14:sectionLst></p:ext>` +
            `<p:ext uri="{00000000-0000-4000-8000-000000000001}"><x:note xmlns:x="urn:x">${SECRET}</x:note></p:ext></p:extLst>`,
        ),
    "ppt/viewProps.xml": () =>
      `${HEAD}<p:viewPr ${P} lastView="outlineView"><p:normalViewPr><p:restoredLeft sz="15620"/><p:restoredTop sz="94660"/></p:normalViewPr><p:outlineViewPr><p:cViewPr><p:scale><a:sx n="1" d="1"/><a:sy n="1" d="1"/></p:scale><p:origin x="0" y="0"/></p:cViewPr><p:sldLst><p:sld r:id="rId1" collapse="1"/></p:sldLst></p:outlineViewPr><p:gridSpacing cx="76200" cy="76200"/></p:viewPr>`,
    "ppt/presProps.xml": () =>
      `${HEAD}<p:presentationPr ${P}><p:htmlPubPr title="${SECRET}" r:id="rId1"><p:sldAll/></p:htmlPubPr><p:showPr><p:present/><p:custShow id="0"/></p:showPr></p:presentationPr>`,
    "ppt/slideMasters/slideMaster1.xml": before(
      "</p:cSld>",
      '<p:custDataLst><p:tags r:id="rId90"/></p:custDataLst>',
    ),
    "ppt/slideMasters/_rels/slideMaster1.xml.rels": before(
      "</Relationships>",
      rel("rId90", "tags", "../tags/tag1.xml"),
    ),
    "ppt/slideLayouts/slideLayout6.xml": text =>
      before("</p:cSld>", controls)(before("</p:spTree>", onLayout)(text)),
    "ppt/slideLayouts/_rels/slideLayout6.xml.rels": before(
      "</Relationships>",
      rel("rId81", "slide", "../slides/slide2.xml") +
        rel("rId82", "tags", "../tags/tag1.xml") +
        rel("rId83", "control", "../activeX/activeX1.xml") +
        rel("rId84", "package", "../embeddings/book.xlsm") +
        rel("rId85", "image", "../media/unused.png"),
    ),
  });
  return template;
}

function carrying(files: Record<string, Uint8Array>, word: string): string[] {
  const wide = Buffer.from(word, "utf16le");
  return Object.entries(files).flatMap(([name, body]) =>
    name.includes(word) || Buffer.from(body).includes(word) || Buffer.from(body).includes(wide)
      ? [name]
      : [],
  );
}

function dangling(files: Record<string, Uint8Array>): string[] {
  const relsOf = (part: string) =>
    files[posix.join(posix.dirname(part), "_rels", `${posix.basename(part)}.rels`)]
      ? strFromU8(files[posix.join(posix.dirname(part), "_rels", `${posix.basename(part)}.rels`)]!)
      : "";
  return Object.keys(files).flatMap(part => {
    if (!part.endsWith(".xml") || part === "[Content_Types].xml") return [];
    const own = relsOf(part);
    const missing = [...strFromU8(files[part]!).matchAll(/\br:(?:id|embed|link)="([^"]+)"/g)]
      .filter(([, id]) => !own.includes(`Id="${id}"`))
      .map(([, id]) => `${part} ${id}`);
    const lost = [...own.matchAll(/Target="([^"]+)"(?! TargetMode)/g)]
      .filter(([, target]) => !files[posix.join(posix.dirname(part), target!)])
      .map(([, target]) => `${part} → ${target}`);
    return [...missing, ...lost];
  });
}

function clean(files: Record<string, Uint8Array>, title: string, drawn = /^$/): void {
  expect(carrying(files, SECRET)).toEqual([]);
  expect(Object.values(files).some(body => Buffer.from(body).equals(Buffer.from(THUMBNAIL)))).toBe(
    false,
  );
  expect(Object.keys(files).filter(name => name.startsWith("docProps/"))).toEqual([
    "docProps/core.xml",
  ]);
  const core = strFromU8(files["docProps/core.xml"]!);
  expect(
    [...core.matchAll(/<(\w+:\w+)[^>]*>([^<]*)<\/\1>/g)].map(([, tag, value]) => [tag, value]),
  ).toEqual([["dc:title", title]]);
  const types = strFromU8(files["[Content_Types].xml"]!);
  expect(types).toContain(`PartName="/ppt/presentation.xml" ContentType="${MAIN}"`);
  expect(types).not.toMatch(/macro|vba|activeX|printerSettings|jpeg/i);
  const known =
    /^(\[Content_Types\]\.xml|_rels\/\.rels|docProps\/core\.xml|ppt\/(presentation|presProps|viewProps|tableStyles)\.xml|ppt\/(slides|slideLayouts|slideMasters|theme|media|fonts|notesSlides|notesMasters)\/[^/]+)$/;
  expect(
    Object.keys(files).filter(
      name => !name.includes("_rels/") && !known.test(name) && !drawn.test(name),
    ),
  ).toEqual([]);
  expect(dangling(files)).toEqual([]);
}

function valid(path: string): void {
  if (!Bun.which("officecli")) return;
  const done = spawn(["officecli", "validate", path], posix.dirname(path));
  spawn(["officecli", "close", path], posix.dirname(path));
  expect(done.out + done.err).toContain("no errors");
}

const VERSIONS: [string, ...string[]][] = [
  ["external"],
  ["internal"],
  ["external", "--with-notes"],
];

describe("转出的 PPTX 里只有稿子写着的东西，原稿的文档属性、缩略图、宏、批注这些都不跟着出去", () => {
  test("造的原稿里每一处都放了记号，记号真的在", () => {
    const files = unzipSync(original());
    const marked = carrying(files, SECRET);
    expect(
      ADDED.map(([name]) => name).filter(
        name => !name.startsWith("ppt/fonts/") && !marked.includes(name),
      ),
    ).toEqual([]);
    expect(marked).toEqual(
      expect.arrayContaining([
        "docProps/core.xml",
        "docProps/app.xml",
        "docProps/thumbnail.jpeg",
        "ppt/presentation.xml",
        "ppt/presProps.xml",
        "ppt/slideLayouts/slideLayout6.xml",
        "ppt/printerSettings/printerSettings1.bin",
      ]),
    );
  });

  describe("new --from", () => {
    let dir = "",
      out = "";
    beforeAll(() => {
      const source = join(tempDir("outgoing-"), "原稿.pptm");
      writeFileSync(source, original());
      const back = importDeck(source, "--title", "新稿子");
      expect([back.code, back.err]).toEqual([0, ""]);
      [dir, out] = [back.dir, back.out];
    });

    test("导入时说一句原稿有宏、宏不带走；嵌着带宏文件的那块点名，不说它原样保留", () => {
      expect(out.split("\n").filter(line => line.includes("宏没搬"))).toHaveLength(1);
      expect(out.split("\n").filter(line => line.includes("带宏的表"))).toEqual([
        expect.stringContaining("没放进 PPTX"),
      ]);
    });

    test.each(VERSIONS)("%s 版 %s", (version, ...flags) => {
      const { files } = exportDeck(dir, version, ...flags);
      clean(files, JSON.parse(readFileSync(join(dir, "deck.json"), "utf8")).title);
      expect(
        carrying(files, `${SLIDE} hidden`).filter(name => !name.startsWith("ppt/slides/")),
      ).toEqual([]);
      expect(carrying(files, `${SLIDE} memo`)).toEqual(
        version !== "external" || flags.length ? ["ppt/notesSlides/notesSlide1.xml"] : [],
      );
      expect(carrying(files, KEPT)).toEqual(["ppt/fonts/font1.fntdata"]);
      valid(join(dir, `${[version, ...flags].join("")}.pptx`));
    });

    test("单个网页文件里也没有", () => {
      for (const args of [[], ["--final"], ["--with-notes"]]) {
        const done = spawn([process.execPath, FORGE_CLI, "build", ...args, dir], dir);
        expect([done.code, done.err]).toEqual([0, ""]);
      }
      const pages = [...new Bun.Glob("*.html").scanSync(dir)];
      expect(pages.length).toBeGreaterThan(1);
      const image = Buffer.from(THUMBNAIL).toString("base64").slice(0, 24);
      for (const page of pages) {
        const html = readFileSync(join(dir, page), "utf8");
        expect([
          page,
          html.includes(SECRET),
          html.includes(image),
          html.includes("1999-01-02"),
        ]).toEqual([page, false, false, false]);
      }
    });
  });

  describe("import-template", () => {
    let dir = "",
      out = "";
    beforeAll(() => {
      dir = tempDir("outgoing-");
      copyDemo(dir);
      writeFileSync(join(dir, "base.pptm"), original());
      const done = spawn([process.execPath, FORGE_CLI, "import-template", "base.pptm", dir], dir);
      expect([done.code, done.err]).toEqual([0, ""]);
      out = done.out;
      const page: Raw = JSON.parse(readFileSync(join(dir, "pages/01-cover.forge"), "utf8"));
      writeFileSync(join(dir, "pages/01-cover.forge"), JSON.stringify({ ...page, layout: BRAND }));
    });

    test("导入时说一句模板有宏、宏不带走", () => {
      expect(out.split("\n").filter(line => line.includes("宏没搬"))).toHaveLength(1);
    });

    test.each(VERSIONS)("%s 版 %s", (version, ...flags) => {
      const output = join(dir, `${[version, ...flags].join("")}.pptx`);
      const done = spawn(
        [
          process.execPath,
          FORGE_CLI,
          "pptx",
          "--version",
          version,
          ...flags,
          "--lang",
          "zh",
          "-o",
          output,
          dir,
        ],
        dir,
      );
      expect([done.code, done.err]).toEqual([0, ""]);
      const files = unzipSync(readFileSync(output));
      const title = /<dc:title>([^<]*)</.exec(strFromU8(files["docProps/core.xml"]!))![1]!;
      expect(title).not.toBe("");
      clean(files, title, /^ppt\/(charts\/chart1\.xml|embeddings\/Microsoft_Excel_Sheet1\.xlsx)$/);
      expect(carrying(files, SLIDE)).toEqual([]);
      valid(output);
    });
  });

  test("没有宏的原稿，导入时不提宏", () => {
    const back = importDeck(original(false));
    expect([back.code, back.err, back.out.includes("宏没搬")]).toEqual([0, "", false]);
  });

  test("老版技能用的底版：外壳里同样只留版式这些，底版的版式、占位符、参考线照旧", () => {
    const { files, warnings } = renderSource(
      JSON.stringify({
        schema_version: "forge.v1",
        unit: "pt",
        template: "base.pptx",
        panels: [{ title: "老稿子", layout: BRAND, memo: "讲稿", blocks: [] }],
      }),
      { "base.pptx": original() },
    );
    clean(files, "老稿子");
    expect(carrying(files, SLIDE)).toEqual([]);
    expect(warnings).toEqual([expect.stringContaining("带宏的表")]);
    expect(
      Object.keys(files).filter(name => /^ppt\/slideLayouts\/[^/]+\.xml$/.test(name)),
    ).toHaveLength(11);
  });

  test("在 deck.forge 里删掉的母版图片，文件里也没有它", () => {
    const logo = new Uint8Array([...PNG, ...bytes(`${SECRET} logo`)]);
    const template = editTemplate(makeTemplate(), {}, { "ppt/media/dot.png": logo });
    const back = importDeck(
      withSlides([{ shapes: box(2, "页", [0, 0, 50, 50]), layout: 6 }], template),
    );
    const path = join(back.dir, "deck.forge");
    expect(carrying(exportDeck(back.dir).files, `${SECRET} logo`)).toHaveLength(1);
    const deck: Raw = JSON.parse(readFileSync(path, "utf8"));
    deck.layouts[BRAND].zh = deck.layouts[BRAND].zh.filter((block: Raw) => !block.image);
    writeFileSync(path, JSON.stringify(deck));
    expect(carrying(exportDeck(back.dir).files, `${SECRET} logo`)).toEqual([]);
  });

  test("版式上的 SmartArt、嵌入的对象是原件：留着时它用到的部件都在，删掉后一个不剩", () => {
    const diagram = "http://schemas.openxmlformats.org/drawingml/2006/diagram";
    const kinds = [
      ["data", "diagramData", "dm"],
      ["layout", "diagramLayout", "lo"],
      ["quickStyle", "diagramStyle", "qs"],
      ["colors", "diagramColors", "cs"],
    ] as const;
    const drawing = "ppt/diagrams/drawing1.xml",
      ole = "ppt/embeddings/oleObject1.bin";
    const xml = (name: string) =>
      name === "data"
        ? `<dgm:dataModel xmlns:dgm="${diagram}"><dgm:ptLst/><dgm:extLst><a:ext xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" uri="http://schemas.microsoft.com/office/drawing/2008/diagram"><dsp:dataModelExt xmlns:dsp="${MS_REL}/drawing/2008/diagram" relId="rId305"/></a:ext></dgm:extLst></dgm:dataModel>`
        : `<x>${KEPT}</x>`;
    const parts: Files = {
      ...Object.fromEntries(kinds.map(([name]) => [`ppt/diagrams/${name}1.xml`, xml(name)])),
      [drawing]: `<x>${KEPT}</x>`,
      [ole]: bytes(KEPT),
    };
    const types =
      kinds
        .map(
          ([name, type]) =>
            `<Override PartName="/ppt/diagrams/${name}1.xml" ContentType="${OFFICE}.drawingml.${type}+xml"/>`,
        )
        .join("") +
      `<Override PartName="/${drawing}" ContentType="application/vnd.ms-office.drawingml.diagramDrawing+xml"/><Override PartName="/${ole}" ContentType="${OFFICE}.oleObject"/>`;
    const art = frame(
      90,
      "流程",
      [10, 10, 100, 50],
      diagram,
      `<dgm:relIds xmlns:dgm="${diagram}" ${kinds.map(([, , id], k) => `r:${id}="rId${301 + k}"`).join(" ")}/>`,
    );
    const object = frame(
      91,
      "对象",
      [10, 70, 100, 50],
      "http://schemas.openxmlformats.org/presentationml/2006/ole",
      '<p:oleObj name="对象" r:id="rId306" progId="Package"><p:embed/></p:oleObj>',
    );
    const links =
      kinds
        .map(([name], k) =>
          rel(
            `rId${301 + k}`,
            `diagram${name[0]!.toUpperCase()}${name.slice(1)}`,
            `../diagrams/${name}1.xml`,
          ),
        )
        .join("") +
      typed(`${MS_REL}/2007/relationships/diagramDrawing`, "rId305", "../diagrams/drawing1.xml") +
      rel("rId306", "oleObject", "../embeddings/oleObject1.bin");
    const template = editTemplate(makeTemplate(), {
      "ppt/slideLayouts/slideLayout6.xml": before("</p:spTree>", art + object),
      "ppt/slideLayouts/_rels/slideLayout6.xml.rels": before("</Relationships>", links),
    });
    const back = importDeck(
      withSlides([{ shapes: box(2, "页", [0, 0, 50, 50]), layout: 6 }], template, parts, types),
    );
    expect([back.code, back.err]).toEqual([0, ""]);
    const carriedParts = () =>
      Object.keys(exportDeck(back.dir).files)
        .filter(name => /^ppt\/(diagrams|embeddings)\//.test(name))
        .sort();
    expect(carriedParts()).toEqual(Object.keys(parts).sort());
    const path = join(back.dir, "deck.forge");
    const deck: Raw = JSON.parse(readFileSync(path, "utf8"));
    deck.layouts[BRAND].zh = deck.layouts[BRAND].zh.filter(
      (block: Raw) => block.keep === undefined,
    );
    writeFileSync(path, JSON.stringify(deck));
    expect(carriedParts()).toEqual([]);
  });

  const STYLES = {
    used: "{AAAA0000-0000-0000-0000-000000000001}",
    unused: "{AAAA0000-0000-0000-0000-000000000002}",
  };
  const styled = (id: string) =>
    `<a:tbl><a:tblPr><a:tableStyleId>${id}</a:tableStyleId></a:tblPr><a:tblGrid><a:gridCol w="1270000"/></a:tblGrid><a:tr h="635000"><a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p/></a:txBody><a:tcPr/></a:tc></a:tr></a:tbl>`;
  const TABLE = "http://schemas.openxmlformats.org/drawingml/2006/table";

  test("藏起来的形状和里面的字：母版、版式、第二个母版、空白版式、原件的组里、页面上，一个都不出去；导入时说出在哪、有几个、叫什么", () => {
    const hide = (shape: string) => shape.replace('" name="', '" hidden="1" name="');
    const quiet = (id: number, name = `${SECRET} ${id}`) =>
      hide(box(id, name, [10, 10, 50, 20], "00AA00", words(SECRET)));
    const slot = (id: number, type: string) =>
      hide(
        sp(
          id,
          `${SECRET} ${id}`,
          xfrm([10, 380, 100, 20]),
          words(SECRET),
          `<p:ph type="${type}" idx="${id}"/>`,
        ),
      ).replace(' name="', ` descr="${SECRET}" name="`);
    const group = (id: number, name: string, inside: string) =>
      `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${inside}</p:grpSp>`;
    const template = editTemplate(
      twoMasters(),
      {
        "ppt/slideMasters/slideMaster1.xml": before("</p:spTree>", quiet(90) + slot(91, "body")),
        "ppt/slideMasters/slideMaster2.xml": before("</p:spTree>", quiet(90)),
        "ppt/slideLayouts/slideLayout4.xml": before(
          "</p:spTree>",
          quiet(90) +
            hide(picture(91, `${SECRET} 91`, [10, 10, 20, 20], "rId95")) +
            slot(92, "body"),
        ),
        "ppt/slideLayouts/_rels/slideLayout4.xml.rels": before(
          "</Relationships>",
          rel("rId95", "image", "../media/hidden.png"),
        ),
        "ppt/slideLayouts/slideLayout6.xml": before(
          "</p:spTree>",
          group(
            90,
            "组合",
            frame(91, "表", [10, 10, 100, 50], TABLE, styled(STYLES.used)) + quiet(92),
          ),
        ),
        "ppt/slideLayouts/slideLayout7.xml": before(
          "</p:spTree>",
          hide(group(90, `${SECRET} 90`, quiet(91))),
        ),
        "ppt/slideLayouts/slideLayout13.xml": before("</p:spTree>", quiet(90)),
      },
      { "ppt/media/hidden.png": new Uint8Array([...PNG, ...bytes(SECRET)]) },
    );
    const source = withSlides(
      [
        {
          shapes:
            box(2, "看得见", [0, 0, 50, 50]) +
            quiet(3) +
            group(4, "组", box(5, "左", [0, 0, 20, 20]) + quiet(6)),
          layout: 6,
        },
        { shapes: box(2, "看得见", [0, 0, 50, 50]), layout: 13 },
      ],
      template,
      {},
      '<Override PartName="/ppt/media/hidden.png" ContentType="image/png"/>',
    );
    const layout = (n: number) => `ppt/slideLayouts/slideLayout${n}.xml`;
    expect(carrying(unzipSync(source), SECRET).sort()).toEqual(
      [
        "ppt/media/hidden.png",
        "ppt/slideMasters/slideMaster1.xml",
        "ppt/slideMasters/slideMaster2.xml",
        layout(4),
        layout(6),
        layout(7),
        layout(13),
        "ppt/slides/slide1.xml",
      ].sort(),
    );
    const back = importDeck(source);
    expect([back.code, back.err]).toEqual([0, ""]);
    const told = (count: number, ...ids: number[]) =>
      `的藏起来的形状 ${count} 个（${ids.map(id => `「${SECRET} ${id}」`).join("、")}）没搬`;
    for (const line of [
      `模板母版${told(2, 90, 91)}`,
      `模板版式「Two Content」${told(3, 90, 91, 92)}`,
      `模板版式「${BRAND}」${told(1, 92)}`,
      `模板版式「Blank」${told(1, 90)}`,
      `模板版式「${NIGHT}」${told(1, 90)}`,
      `模板版式「${NIGHT}」所在的另一个母版${told(1, 90)}`,
      `第 1 页${told(2, 3, 6)}`,
    ])
      expect(back.out).toContain(`注意，${line}`);
    const slots = (xml: string) => [...xml.matchAll(/<p:ph /g)].length;
    for (const version of VERSIONS) {
      const { files } = exportDeck(back.dir, ...version);
      expect(carrying(files, SECRET)).toEqual([]);
      expect(dangling(files)).toEqual([]);
      const master = strFromU8(files["ppt/slideMasters/slideMaster1.xml"]!);
      expect(slots(master)).toBe(
        slots(strFromU8(unzipSync(source)["ppt/slideMasters/slideMaster1.xml"]!)),
      );
      expect(
        Object.values(files).filter(body => Buffer.from(body).includes(STYLES.used)),
      ).toHaveLength(1);
      valid(join(back.dir, `${version.join("")}.pptx`));
    }
  });

  test("没有表格用的表格样式不出去，连名字也没有；有原件在用的那一个留着", () => {
    const [list, end] = [
      (def: string) =>
        `${HEAD}<a:tblStyleLst xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" def="${def}">`,
      "</a:tblStyleLst>",
    ];
    const style = (id: string, name: string) =>
      `<a:tblStyle styleId="${id}" styleName="${name}"><a:wholeTbl><a:tcTxStyle/><a:tcStyle><a:tcBdr/></a:tcStyle></a:wholeTbl></a:tblStyle>`;
    const from = (def: string) =>
      importDeck(
        withSlides(
          [
            {
              shapes:
                box(2, "页", [0, 0, 50, 50]) +
                frame(3, "页上的表", [0, 60, 100, 50], TABLE, styled(STYLES.unused)),
              layout: 3,
            },
          ],
          editTemplate(makeTemplate(), {
            "ppt/tableStyles.xml": () =>
              `${list(def)}${style(STYLES.used, KEPT)}${style(STYLES.unused, SECRET)}${end}`,
            "ppt/slideLayouts/slideLayout3.xml": before(
              "</p:spTree>",
              frame(90, "版式上的表", [0, 60, 100, 50], TABLE, styled(STYLES.used)),
            ),
          }),
        ),
      );
    const stylesIn = (dir: string) => {
      const { files } = exportDeck(dir, "external");
      expect(carrying(files, SECRET)).toEqual([]);
      valid(join(dir, "external.pptx"));
      const text = strFromU8(files["ppt/tableStyles.xml"]!);
      return [
        / def="([^"]*)"/.exec(text)![1],
        [...text.matchAll(/styleName="([^"]*)"/g)].map(([, name]) => name),
      ];
    };
    const kept = from(STYLES.used),
      reset = from(STYLES.unused);
    expect(kept.out).toContain(`版式「${EXTRAS}」的「版式上的表」（表格）`);
    expect(stylesIn(kept.dir)).toEqual([STYLES.used, [KEPT]]);
    expect(stylesIn(reset.dir)).toEqual(["{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}", [KEPT]]);
    const path = join(reset.dir, "deck.forge"),
      deck: Raw = JSON.parse(readFileSync(path, "utf8"));
    deck.layouts[EXTRAS].zh = deck.layouts[EXTRAS].zh.filter(
      (block: Raw) => block.keep === undefined,
    );
    writeFileSync(path, JSON.stringify(deck));
    expect(stylesIn(reset.dir)).toEqual(["{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}", []]);
  });

  test("老版技能用的底版：藏起来的形状和没有表格用的表格样式一样不出去；看得见的、用着的留着", () => {
    const quiet = (id: number) =>
      box(id, `${SECRET} ${id}`, [10, 10, 50, 20], "00AA00", words(SECRET)).replace(
        '" name="',
        '" hidden="1" name="',
      );
    const style = (id: string, name: string) =>
      `<a:tblStyle styleId="${id}" styleName="${name}"><a:wholeTbl><a:tcTxStyle/><a:tcStyle><a:tcBdr/></a:tcStyle></a:wholeTbl></a:tblStyle>`;
    const layout = (n: number) => `ppt/slideLayouts/slideLayout${n}.xml`;
    const template = editTemplate(makeTemplate(), {
      "ppt/slideMasters/slideMaster1.xml": before("</p:spTree>", quiet(90)),
      [layout(3)]: before(
        "</p:spTree>",
        frame(90, "版式上的表", [0, 60, 100, 50], TABLE, styled(STYLES.used)),
      ),
      [layout(4)]: before("</p:spTree>", quiet(90) + quiet(91)),
      [layout(6)]: before(
        "</p:spTree>",
        quiet(90) + box(91, KEPT, [10, 10, 50, 20], "00AA00", words(KEPT)),
      ),
      "ppt/tableStyles.xml": () =>
        `${HEAD}<a:tblStyleLst xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" def="${STYLES.unused}">${style(STYLES.used, KEPT)}${style(STYLES.unused, SECRET)}</a:tblStyleLst>`,
    });
    expect(carrying(unzipSync(template), SECRET).sort()).toEqual(
      [layout(4), layout(6), "ppt/slideMasters/slideMaster1.xml", "ppt/tableStyles.xml"].sort(),
    );
    const { files, warnings } = renderSource(
      JSON.stringify({
        schema_version: "forge.v1",
        unit: "pt",
        template: "base.pptx",
        panels: [
          { title: "老稿子", layout: BRAND, blocks: [] },
          { title: "空白", blocks: [] },
        ],
      }),
      { "base.pptx": template },
    );
    expect(carrying(files, SECRET)).toEqual([]);
    expect(carrying(files, KEPT).sort()).toEqual([layout(6), "ppt/tableStyles.xml"].sort());
    expect(warnings).toEqual([]);
    expect(
      Object.keys(files).filter(name => /^ppt\/slideLayouts\/[^/]+\.xml$/.test(name)),
    ).toHaveLength(11);
    expect(dangling(files)).toEqual([]);
  });
});
