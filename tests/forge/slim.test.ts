import { describe, expect, test } from "bun:test";
import { strFromU8, strToU8, unzipSync } from "fflate";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { copyDemo, spawn, tempDir } from "../harness.ts";
import { exportDeck, FORGE_CLI, importDeck, type Raw } from "../roundtrip.ts";
import { box, picture, rel, sp, withSlides, words } from "../slides.ts";
import { editTemplate, EXTRAS, makeTemplate, PNG_BASE64, twoMasters } from "../template.ts";

const PNG = Uint8Array.from(atob(PNG_BASE64), char => char.charCodeAt(0));
const VERSIONS: [string, ...string[]][] = [
  ["internal"],
  ["external"],
  ["external", "--with-notes"],
];
const TPL = "assets/tpl/原稿.pptx";
const MACRO_MAIN = "application/vnd.ms-powerpoint.presentation.macroEnabled.main+xml";
const NUMBER = sp(
  70,
  "页码",
  "",
  '<a:p><a:fld id="{B6F15528-21DE-4FAA-801E-634DDDAF4B2B}" type="slidenum"><a:rPr/><a:t>‹#›</a:t></a:fld></a:p>',
  '<p:ph type="sldNum" idx="12"/>',
);

const noise = (size: number) =>
  new Uint8Array(
    Buffer.concat(
      Array.from({ length: Math.ceil(size / 64) }, (_, k) =>
        createHash("sha512").update(`${size} ${k}`).digest(),
      ),
    ).subarray(0, size),
  );
const photo = (size: number) => new Uint8Array([...PNG, ...noise(size)]);
const PHOTOS = {
  "ppt/media/photo1.png": photo(300_000),
  "ppt/media/photo2.png": photo(200_000),
  "ppt/media/twin1.png": photo(900),
  "ppt/media/twin2.png": photo(900),
};
const FONT = "KEPTFONT",
  SAID = "ONLYONSLIDE";

const backwards = (text: string) =>
  text.replace(
    /(<Relationships[^>]*>)([\s\S]*)(<\/Relationships>)/,
    (_, head, inside, tail) =>
      `${head}${inside
        .match(/<Relationship [^>]*>/g)
        .reverse()
        .join("")}${tail}`,
  );
const ending = (tag: string, more: string) => (text: string) =>
  text.replace(tag, () => `${more}${tag}`);

function original(): Uint8Array {
  const looks = editTemplate(twoMasters(), {
    "ppt/slideLayouts/slideLayout3.xml": ending(
      "</p:spTree>",
      picture(71, "一对甲", [400, 10, 20, 20], "rId95") +
        picture(72, "一对乙", [430, 10, 20, 20], "rId94"),
    ),
    "ppt/slideLayouts/_rels/slideLayout3.xml.rels": ending(
      "</Relationships>",
      rel("rId94", "image", "../media/twin2.png") + rel("rId95", "image", "../media/twin1.png"),
    ),
    "ppt/_rels/presentation.xml.rels": ending(
      "</Relationships>",
      rel("rId209", "font", "fonts/font1.fntdata"),
    ),
    "ppt/presentation.xml": ending(
      "<p:defaultTextStyle>",
      '<p:embeddedFontLst><p:embeddedFont><p:font typeface="Calibri"/><p:regular r:id="rId209"/></p:embeddedFont></p:embeddedFontLst>',
    ),
  });
  const whole = withSlides(
    [
      {
        shapes:
          picture(2, "照片", [10, 10, 200, 100], "rId60") +
          box(3, "话", [10, 200, 200, 40], "00AA00", words(SAID)),
        layout: 6,
        rels: rel("rId60", "image", "../media/photo1.png"),
        notes: [`${SAID} 讲稿`],
      },
      {
        shapes: picture(2, "照片", [10, 10, 200, 100], "rId60"),
        layout: 3,
        rels: rel("rId60", "image", "../media/photo2.png"),
      },
      { shapes: box(2, "夜", [10, 10, 100, 40]) + NUMBER, layout: 13 },
      { shapes: box(2, "空白", [10, 10, 100, 40]) },
    ],
    looks,
    { ...PHOTOS, "ppt/fonts/font1.fntdata": new Uint8Array(strToU8(FONT)) },
    Object.keys(PHOTOS)
      .map(name => `<Override PartName="/${name}" ContentType="image/png"/>`)
      .join("") +
      '<Override PartName="/ppt/fonts/font1.fntdata" ContentType="application/x-fontdata"/>',
  );
  return editTemplate(
    whole,
    Object.fromEntries(
      Object.keys(unzipSync(whole))
        .filter(name => name.endsWith(".rels"))
        .map(name => [name, backwards]),
    ),
  );
}

const SOURCE = original();
const cli = (dir: string, ...args: string[]) => spawn([process.execPath, FORGE_CLI, ...args], dir);
const deckOf = (dir: string): Raw => JSON.parse(readFileSync(join(dir, "deck.forge"), "utf8"));
const kept = (dir: string, name = TPL) => readFileSync(join(dir, name));
const markOf = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex").slice(0, 16);
const RANDOM = /(<a:fld [^>]*?id=")\{[0-9A-F-]{36}\}/g;

function partsOf(files: Record<string, Uint8Array>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(files).map(([name, bytes]) => [
      name,
      name.endsWith(".xml") ? strFromU8(bytes).replace(RANDOM, "$1") : markOf(bytes),
    ]),
  );
}

function fullCopy(): string {
  const back = importDeck(SOURCE);
  expect([back.code, back.err]).toEqual([0, ""]);
  const raw: Raw = { ...deckOf(back.dir), imported: markOf(SOURCE) };
  raw.layouts[`${EXTRAS} 副本`] = {
    ...raw.layouts[EXTRAS],
    zh: raw.layouts[EXTRAS].zh.map((block: Raw) => ({ ...block, id: `${block.id}_2` })),
  };
  raw.layouts["自己加的"] = {
    from: null,
    zh: [{ id: "mine", rect: "", bbox: [10, 10, 40, 40], fill: "#accent1" }],
  };
  writeFileSync(join(back.dir, "deck.forge"), JSON.stringify(raw));
  writeFileSync(join(back.dir, TPL), SOURCE);
  const [first, second] = readdirSync(join(back.dir, "pages"))
    .sort()
    .map(file => join(back.dir, "pages", file)) as [string, string];
  writeFileSync(
    first,
    JSON.stringify({ ...JSON.parse(readFileSync(first, "utf8")), layout: undefined }),
  );
  writeFileSync(
    second,
    JSON.stringify({ ...JSON.parse(readFileSync(second, "utf8")), layout: `${EXTRAS} 副本` }),
  );
  expect(cli(back.dir, "fmt", back.dir).code).toBe(0);
  return back.dir;
}

function valid(path: string): void {
  if (!Bun.which("officecli")) return;
  const done = spawn(["officecli", "validate", path], dirname(path));
  spawn(["officecli", "close", path], dirname(path));
  expect(done.out + done.err).toContain("no errors");
}

describe("稿子里那份模板文件只留转 PPTX 用得到的", () => {
  test("new --from：原稿的页、页上的图、备注、文档属性不在里面，母版、版式、它们的图和字体在；打印从多大变成多大；用户自己的原稿不动", () => {
    const source = join(tempDir("slim-"), "原稿.pptx");
    writeFileSync(source, SOURCE);
    const back = importDeck(source);
    expect([back.code, back.err]).toEqual([0, ""]);
    expect(readFileSync(source).equals(SOURCE)).toBe(true);
    const files = unzipSync(kept(back.dir)),
      names = Object.keys(files);
    expect(names.filter(name => /slides\/|notes|docProps|photo/.test(name))).toEqual([]);
    expect(
      names.filter(name => /^ppt\/(slideMasters|slideLayouts|theme)\/[^/]+$/.test(name)),
    ).toHaveLength(2 + 13 + 2);
    expect(names.filter(name => /^ppt\/(media|fonts)\//.test(name)).sort()).toEqual([
      "ppt/fonts/font1.fntdata",
      "ppt/media/dot.png",
      "ppt/media/old.emf",
      "ppt/media/twin1.png",
      "ppt/media/twin2.png",
    ]);
    expect(Object.values(files).some(bytes => Buffer.from(bytes).includes(SAID))).toBe(false);
    expect(kept(back.dir).length).toBeLessThan(60_000);
    expect(
      readdirSync(join(back.dir, "assets/pages"))
        .map(name => statSync(join(back.dir, "assets/pages", name)).size)
        .sort(),
    ).toEqual([200_000, 300_000].map(size => size + PNG.length));
    expect(back.out).toMatch(
      /assets\/tpl\/原稿\.pptx 从 \d+ KB 变成了 \d+ KB。只留了转 PPTX 用得到的母版、版式/,
    );
    expect(cli(back.dir, "build", back.dir).out).not.toContain("和上次导入时不一样");
    valid(join(back.dir, TPL));
  });

  test("带宏的 .pptm：宏不在里面，文件的种类还是 .pptm 该有的", () => {
    const source = join(tempDir("slim-"), "原稿.pptm");
    writeFileSync(
      source,
      editTemplate(
        SOURCE,
        {
          "[Content_Types].xml": text =>
            text
              .replace(
                /application\/vnd\.openxmlformats-officedocument\.presentationml\.presentation\.main\+xml/,
                MACRO_MAIN,
              )
              .replace(
                "</Types>",
                '<Override PartName="/ppt/vbaProject.bin" ContentType="application/vnd.ms-office.vbaProject"/></Types>',
              ),
          "ppt/_rels/presentation.xml.rels": ending(
            "</Relationships>",
            '<Relationship Id="rId300" Type="http://schemas.microsoft.com/office/2006/relationships/vbaProject" Target="vbaProject.bin"/>',
          ),
        },
        { "ppt/vbaProject.bin": "macro" },
      ),
    );
    const back = importDeck(source),
      files = unzipSync(kept(back.dir, "assets/tpl/原稿.pptm"));
    expect([back.code, back.out.includes("宏没搬进稿子")]).toEqual([0, true]);
    expect(Object.keys(files)).not.toContain("ppt/vbaProject.bin");
    expect(strFromU8(files["[Content_Types].xml"]!)).toContain(
      `PartName="/ppt/presentation.xml" ContentType="${MACRO_MAIN}"`,
    );
  });

  test("import-template：用户放进稿子的模板文件不动，只说有多少用不到；slim-template --replace 才去掉；同一份完整的模板再导入，说和上次一样", () => {
    const dir = tempDir("slim-");
    copyDemo(dir);
    const template = editTemplate(SOURCE, {
      "ppt/presentation.xml": text =>
        text.replace(/(<p:sldSz )cx="\d+" cy="\d+"/, '$1cx="12192000" cy="6858000"'),
    });
    writeFileSync(join(dir, "模板.pptx"), template);
    const done = cli(dir, "import-template", "模板.pptx", dir);
    expect([done.code, done.err]).toEqual([0, ""]);
    expect(done.out).toMatch(
      /模板\.pptx 里有 \d+ KB 是转 PPTX 用不到的.*文件没动。要去掉，跑 bun skeleton\/cli\.js slim-template/,
    );
    expect(kept(dir, "模板.pptx").equals(template)).toBe(true);
    expect(cli(dir, "build", dir).out).not.toContain("和上次导入时不一样");
    expect(cli(dir, "slim-template", dir, "--replace").code).toBe(0);
    const slim = kept(dir, "模板.pptx");
    expect(Object.keys(unzipSync(slim)).filter(name => name.startsWith("ppt/slides/"))).toEqual([]);
    expect(cli(dir, "build", dir).out).not.toContain("和上次导入时不一样");
    expect(cli(dir, "import-template", "模板.pptx", dir).out).toContain("这次的模板和上次一样");
    writeFileSync(join(dir, "模板.pptx"), template);
    expect(cli(dir, "import-template", "模板.pptx", dir).out).toContain("这次的模板和上次一样");
    expect(cli(dir, "import-template", "模板.pptx", dir, "--replace").code).toBe(0);
    expect(kept(dir, "模板.pptx").equals(template)).toBe(true);
  });

  test("slim-template --replace 写不了模板文件：说是哪个文件、为什么，稿子和模板都不动，不留临时文件", () => {
    const dir = tempDir("slim-"),
      folder = join(dir, "模板"),
      file = join(folder, "模板.pptx");
    copyDemo(dir);
    mkdirSync(folder);
    writeFileSync(
      file,
      editTemplate(SOURCE, {
        "ppt/presentation.xml": text =>
          text.replace(/(<p:sldSz )cx="\d+" cy="\d+"/, '$1cx="12192000" cy="6858000"'),
      }),
    );
    expect(cli(dir, "import-template", "模板/模板.pptx", dir).code).toBe(0);
    const before = [readFileSync(file, "base64"), readFileSync(join(dir, "deck.forge"), "utf8")];
    chmodSync(folder, 0o555);
    try {
      expect(cli(dir, "slim-template", dir, "--replace")).toMatchObject({
        code: 1,
        err: `写不了 ${realpathSync(file)}：没有写权限。把这个文件和它所在的文件夹改成可以写，再试一次\n`,
      });
    } finally {
      chmodSync(folder, 0o755);
    }
    expect([readFileSync(file, "base64"), readFileSync(join(dir, "deck.forge"), "utf8")]).toEqual(
      before,
    );
    expect(readdirSync(folder)).toEqual(["模板.pptx"]);
    expect(cli(dir, "build", dir).out).not.toContain("和上次导入时不一样");
  });

  test("slim-template --replace 查的时候能写、写到一半写不下去：稿子和模板都不动，之后照样能去掉", () => {
    const dir = tempDir("slim-"),
      file = join(dir, "模板.pptx"),
      now = () => [readFileSync(file, "base64"), readFileSync(join(dir, "deck.forge"), "utf8")];
    copyDemo(dir);
    writeFileSync(
      file,
      editTemplate(SOURCE, {
        "ppt/presentation.xml": text =>
          text.replace(/(<p:sldSz )cx="\d+" cy="\d+"/, '$1cx="12192000" cy="6858000"'),
      }),
    );
    expect(cli(dir, "import-template", "模板.pptx", dir).code).toBe(0);
    const before = now(),
      done = spawn(
        [
          "/bin/sh",
          "-c",
          'ulimit -f 30; exec "$@"',
          "sh",
          process.execPath,
          FORGE_CLI,
          "slim-template",
          dir,
          "--replace",
        ],
        dir,
      );
    expect([done.code, done.err]).toEqual([
      1,
      expect.stringContaining(`写不了 ${realpathSync(file)}：`),
    ]);
    expect([now(), readdirSync(dir).filter(name => name.endsWith(".tmp"))]).toEqual([before, []]);
    expect(cli(dir, "build", dir).out).not.toContain("和上次导入时不一样");
    expect(cli(dir, "slim-template", dir, "--replace").code).toBe(0);
    expect(now()[0]).not.toBe(before[0]);
    expect(cli(dir, "build", dir).out).not.toContain("和上次导入时不一样");
  });

  test("模板文件在稿子目录外面：导入和 slim-template 都不改它", () => {
    const away = join(tempDir("slim-"), "模板.pptx"),
      dir = tempDir("slim-"),
      template = makeTemplate(960, 540);
    copyDemo(dir);
    writeFileSync(away, template);
    expect(cli(dir, "import-template", away, dir).code).toBe(0);
    const done = cli(dir, "slim-template", dir, "--replace");
    expect([done.code, done.err]).toEqual([1, expect.stringContaining("不在稿子目录里，不改它")]);
    expect(readFileSync(away).equals(template)).toBe(true);
    expect(cli(dir, "build", dir).out).not.toContain("和上次导入时不一样");
  });
});

describe("以前导入的稿子，模板文件还是整份原稿", () => {
  test("不瘦也能转；slim-template 先说能省多少、不写文件；加 --replace 瘦下来，对内版、对外版、带讲稿的每个内部文件都和瘦之前一样；再瘦一次什么都不变", () => {
    const dir = fullCopy(),
      exported = () => VERSIONS.map(version => partsOf(exportDeck(dir, ...version).files));
    const files = () => [
      kept(dir).toString("base64"),
      readFileSync(join(dir, "deck.forge"), "utf8"),
    ];
    const [before, full] = [exported(), files()];
    expect(cli(dir, "build", dir).out).not.toContain("和上次导入时不一样");
    expect(cli(dir, "import-template", TPL, dir).out).toContain("这次的模板和上次一样");

    const plan = cli(dir, "slim-template", dir);
    expect([plan.code, plan.out]).toEqual([
      0,
      expect.stringMatching(
        /原稿\.pptx 现在 5\d\d KB。[^\n]*共 \d\d KB。能省 \d\d\d KB，转出的 PPTX 不变/,
      ),
    ]);
    expect(plan.out).toContain("没写任何文件。要去掉，加 --replace 再跑一次");
    expect(files()).toEqual(full);

    expect(cli(dir, "slim-template", dir, "--replace").code).toBe(0);
    expect(kept(dir).length).toBeLessThan(60_000);
    expect(readdirSync(join(dir, "assets/tpl"))).toEqual(["原稿.pptx"]);
    const after = exported();
    VERSIONS.forEach((_, k) => expect(after[k]).toEqual(before[k]!));
    expect(cli(dir, "build", dir).out).not.toContain("和上次导入时不一样");

    const slim = files(),
      again = cli(dir, "slim-template", dir, "--replace");
    expect([again.code, again.out]).toEqual([0, `${TPL} 里没有多余的东西，没改文件\n`]);
    expect(files()).toEqual(slim);
  });

  test("模板文件导入以后换过：瘦下来也还提醒和上次导入时不一样", () => {
    const dir = fullCopy();
    writeFileSync(
      join(dir, "deck.forge"),
      JSON.stringify({ ...deckOf(dir), imported: "0123456789abcdef" }),
    );
    expect(cli(dir, "slim-template", dir, "--replace").code).toBe(0);
    expect(deckOf(dir).imported).toBe("0123456789abcdef");
    expect(cli(dir, "build", dir).out).toContain("和上次导入时不一样");
  });

  test("没用模板的稿子：slim-template 说没有要去掉的", () => {
    const dir = tempDir("slim-");
    copyDemo(dir);
    const done = cli(dir, "slim-template", dir);
    expect([done.code, done.err, existsSync(join(dir, "assets/tpl"))]).toEqual([
      1,
      "这份稿子没有用 PPT 模板，没有要去掉的东西\n",
      false,
    ]);
  });
});
