import { afterAll, describe, expect, test } from "bun:test";
import { unzipSync } from "fflate";
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { cleanUp, copyDemo, REPO, spawn, tempDir } from "../harness.ts";
import { makeTemplate, PNG_BASE64 } from "../template.ts";
import { DECK, LANGS, rewrite, Service, SUMMARY } from "./service.ts";

afterAll(cleanUp);

const CLI = join(REPO, "src", "forge", "cli.ts"),
  MARK = "THEIRPICTURE",
  THEIRS = Buffer.concat([Buffer.from(PNG_BASE64, "base64"), Buffer.from(MARK)]);
const cli = (dir: string, ...args: string[]) => spawn([process.execPath, CLI, ...args], dir);
const git = (dir: string, ...args: string[]) => spawn(["git", ...args], dir);

function outside(): string {
  const dir = tempDir("forge-outside-");
  writeFileSync(join(dir, "theirs.png"), THEIRS);
  return dir;
}

function demo(prepare: (dir: string) => void = () => {}): string {
  const dir = tempDir("forge-links-");
  copyDemo(dir);
  prepare(dir);
  return dir;
}

function filesUnder(dir: string): Record<string, string> {
  return Object.fromEntries(
    readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter(e => e.isFile())
      .map(e => [
        join(e.parentPath, e.name),
        readFileSync(join(e.parentPath, e.name)).toString("base64"),
      ]),
  );
}

const picture = (dir: string, image: string) =>
  rewrite(dir, SUMMARY, raw =>
    LANGS.forEach(lang => raw[lang].blocks.push({ id: "far", image, bbox: [10, 10, 40, 40] })),
  );
const base64 = (text: string) =>
  [0, 1, 2].map(skip =>
    Buffer.from(`${"x".repeat(skip)}${text}`)
      .toString("base64")
      .slice(skip && 4, -4),
  );
const holds = (bytes: Uint8Array) =>
  Buffer.from(bytes).includes(MARK) || base64(MARK).some(part => Buffer.from(bytes).includes(part));

test("记号查得出来：图放在稿子里时，网页和 PPTX 里都有它", () => {
  const dir = demo(dir => {
    writeFileSync(join(dir, "assets/own.png"), THEIRS);
    picture(dir, "assets/own.png");
  });
  expect(cli(dir, "build").code).toBe(0);
  expect(holds(readFileSync(join(dir, "index.html")))).toBe(true);
  expect(cli(dir, "pptx", "--lang", "zh", "-o", join(dir, "out.pptx")).code).toBe(0);
  expect(Object.values(unzipSync(readFileSync(join(dir, "out.pptx")))).some(holds)).toBe(true);
});

describe.each([
  ["文件", "assets/away.png", "theirs.png", "assets/away.png"],
  ["文件夹", "assets/away", "", "assets/away/theirs.png"],
])("页面用的图是指到稿子外面的链接（%s）", (_, at, to, image) => {
  const linked = () =>
    demo(dir => {
      symlinkSync(join(outside(), to), join(dir, at));
      picture(dir, image);
    });

  test("拼出来的网页、转出的 PPTX 都不带它，和图不在时一样画占位，说出是哪张", () => {
    const dir = linked();
    for (const args of [["build"], ["build", "--final"]]) {
      const done = cli(dir, ...args);
      expect([done.code, done.err]).toEqual([0, ""]);
      expect(done.out).toMatch(new RegExp(`image not found: '${image}'.*link`));
    }
    const pages = readdirSync(dir).filter(name => name.endsWith(".html"));
    expect(pages.length).toBeGreaterThan(1);
    for (const page of pages)
      expect([page, holds(readFileSync(join(dir, page)))]).toEqual([page, false]);
    const done = cli(dir, "pptx", "--lang", "zh", "-o", join(dir, "out.pptx"));
    expect([done.code, done.out]).toEqual([0, expect.stringContaining(image)]);
    expect(
      Object.entries(unzipSync(readFileSync(join(dir, "out.pptx")))).filter(([, bytes]) =>
        holds(bytes),
      ),
    ).toEqual([]);
  });

  test("底图也一样", () => {
    const dir = linked();
    rewrite(dir, DECK, raw => void (raw.master = { ...raw.master, bg_image: image }));
    const done = cli(dir, "build");
    expect([done.code, done.out]).toEqual([
      0,
      expect.stringMatching(new RegExp(`bg_image not found: "${image}".*link`)),
    ]);
    expect(holds(readFileSync(join(dir, "index.html")))).toBe(false);
  });

  test("存档里没有它的内容", () =>
    Service.use(
      async deck => {
        expect((await deck.call("GET", "/api/archives")).body.timeline.length).toBeGreaterThan(0);
        const listed = git(
          deck.dir,
          "ls-tree",
          "-r",
          "--name-only",
          "refs/deck-archive/main",
        ).out.split("\n");
        expect(listed).toContain("assets/logo.svg");
        expect(listed.filter(path => path.startsWith("assets/away"))).toEqual([]);
        const blob = git(deck.dir, "hash-object", "--no-filters", join(deck.dir, image)).out.trim();
        expect(git(deck.dir, "cat-file", "-e", blob).code).not.toBe(0);
      },
      dir => {
        git(dir, "init", "-q");
        symlinkSync(join(outside(), to), join(dir, at));
        picture(dir, image);
      },
    ));
});

test("指到稿子里面的图片链接照样用", () => {
  const dir = demo(dir => {
    writeFileSync(join(dir, "assets/own.png"), THEIRS);
    symlinkSync("own.png", join(dir, "assets/same.png"));
    picture(dir, "assets/same.png");
  });
  const done = cli(dir, "build");
  expect([done.code, done.out.includes("not found")]).toEqual([0, false]);
  expect(holds(readFileSync(join(dir, "index.html")))).toBe(true);
});

describe("导入模板不往稿子外面写", () => {
  test.each([["assets/master"], ["assets"]])(
    "%s 是指到外面的链接：不导入，说出是哪个文件，稿子和外面都不变",
    folder => {
      const away = outside(),
        dir = demo(dir => {
          writeFileSync(join(dir, "base.pptx"), makeTemplate(960, 540));
          rmSync(join(dir, folder), { recursive: true, force: true });
          symlinkSync(away, join(dir, folder));
        });
      const before = [
        filesUnder(join(dir, "pages")),
        readFileSync(join(dir, DECK), "utf8"),
        readFileSync(join(dir, "deck.json"), "utf8"),
        filesUnder(away),
      ];
      const done = cli(dir, "import-template", "base.pptx");
      expect([done.code, done.err]).toEqual([
        1,
        expect.stringMatching(/assets\/master\/.*是个链接.*指到稿子目录外面/),
      ]);
      expect([
        filesUnder(join(dir, "pages")),
        readFileSync(join(dir, DECK), "utf8"),
        readFileSync(join(dir, "deck.json"), "utf8"),
        filesUnder(away),
      ]).toEqual(before);
    },
  );

  test("要写的那张图自己是指到外面的链接：外面的文件不被盖掉", () => {
    const away = outside(),
      dir = demo(dir => writeFileSync(join(dir, "base.pptx"), makeTemplate(960, 540)));
    expect(cli(dir, "import-template", "base.pptx").code).toBe(0);
    const [name] = readdirSync(join(dir, "assets/master"));
    rmSync(join(dir, "assets/master", name!));
    symlinkSync(join(away, "theirs.png"), join(dir, "assets/master", name!));
    const done = cli(dir, "import-template", "base.pptx", "--replace");
    expect([done.code, done.err]).toEqual([1, expect.stringContaining(`assets/master/${name}`)]);
    expect(readFileSync(join(away, "theirs.png")).equals(THEIRS)).toBe(true);
  });

  test("模板自己是指到外面的链接：不导入，也不拿它转 PPTX", () => {
    const away = tempDir("forge-outside-"),
      dir = demo(dir => {
        writeFileSync(join(away, "base.pptx"), makeTemplate(960, 540));
        symlinkSync(join(away, "base.pptx"), join(dir, "assets/base.pptx"));
      });
    const said = expect.stringMatching(/assets\/base\.pptx.*是个链接.*指到稿子目录外面/);
    const done = cli(dir, "import-template", "assets/base.pptx");
    expect([done.code, done.err]).toEqual([1, said]);
    rmSync(join(dir, "assets/base.pptx"));
    writeFileSync(join(dir, "assets/base.pptx"), makeTemplate(960, 540));
    expect(cli(dir, "import-template", "assets/base.pptx").code).toBe(0);
    rmSync(join(dir, "assets/base.pptx"));
    symlinkSync(join(away, "base.pptx"), join(dir, "assets/base.pptx"));
    const made = cli(dir, "pptx", "--lang", "zh");
    expect([made.code, made.err]).toEqual([1, said]);
  });
});

test("字体文件是指到外面的链接：不装进网页，说出是哪个", () => {
  const away = outside(),
    dir = demo(dir => {
      writeFileSync(join(away, "f.ttf"), "x");
      symlinkSync(join(away, "f.ttf"), join(dir, "assets/f.ttf"));
      rewrite(dir, "deck.json", raw => void (raw.fonts = [{ family: "F", file: "assets/f.ttf" }]));
    });
  const done = cli(dir, "build");
  expect([done.code, done.err]).toEqual([
    1,
    expect.stringMatching(/assets\/f\.ttf.*是个链接.*指到稿子目录外面/),
  ]);
});

describe("review/、pages/、deck.json 换成了指到外面的链接", () => {
  const swapped = async (
    deck: Service,
    name: string,
    act: () => Promise<{ status: number; body: Record<string, any> }>,
  ) => {
    const away = tempDir("forge-outside-"),
      at = join(deck.dir, name),
      kept = existsSync(at) ? filesUnder(at) : {};
    for (const [file, body] of Object.entries(kept)) {
      mkdirSync(join(away, file.slice(at.length), ".."), { recursive: true });
      writeFileSync(join(away, file.slice(at.length)), Buffer.from(body, "base64"));
    }
    rmSync(at, { recursive: true, force: true });
    symlinkSync(away, at);
    const before = filesUnder(away),
      got = await act();
    expect(got.status).toBeGreaterThanOrEqual(400);
    expect(got.body.error).toMatch(new RegExp(`${name}/.*是个链接.*指到稿子目录外面`));
    expect(filesUnder(away)).toEqual(before);
  };

  test("存批注、改字、改页面都不写到外面，说出是哪个文件", () =>
    Service.use(async deck => {
      const target = deck.blocks(SUMMARY, "zh").find(b => b.tbox)!.id;
      const summary = deck.text(SUMMARY);
      await swapped(deck, "review", () =>
        fetch(`${deck.base}/api/review`, {
          method: "PUT",
          body: JSON.stringify({ state: {}, md: "# 批注\n" }),
        }).then(async res => ({ status: res.status, body: { error: await res.text() } })),
      );
      await swapped(deck, "review", () =>
        deck.change(SUMMARY, "bbox", { id: target, value: [5, 5, 90, 90] }),
      );
      expect(deck.text(SUMMARY)).toBe(summary);
      rmSync(join(deck.dir, "review"));
      await swapped(deck, "pages", () =>
        deck.change(SUMMARY, "bbox", { id: target, value: [5, 5, 90, 90] }),
      );
      expect(deck.text(SUMMARY)).toBe(summary);
    }));

  test("整理排版不顺着链接改外面的文件", () => {
    const away = tempDir("forge-outside-"),
      dir = demo(dir => {
        writeFileSync(
          join(away, "deck.forge"),
          JSON.stringify(JSON.parse(readFileSync(join(dir, DECK), "utf8"))),
        );
        rmSync(join(dir, DECK));
        symlinkSync(join(away, "deck.forge"), join(dir, DECK));
      });
    const before = filesUnder(away),
      done = cli(dir, "fmt");
    expect([done.code, done.err]).toEqual([
      1,
      expect.stringMatching(/deck\.forge.*是个链接.*指到稿子目录外面/),
    ]);
    expect(filesUnder(away)).toEqual(before);
  });
});

test("等话的记录放在指到稿子外面的链接里：不等，那边的文件一个不删", () => {
  const dir = demo(),
    there = tempDir("forge-outside-"),
    old = JSON.stringify({
      id: "w1",
      by: "别人",
      since: "2020-01-01T00:00:00.000Z",
      beat: "2020-01-01T00:00:00.000Z",
    });
  writeFileSync(join(there, "w1.json"), old);
  mkdirSync(join(dir, "review/ai"), { recursive: true });
  symlinkSync(there, join(dir, "review/ai/waiting"));
  const done = cli(dir, "wait", "--by", "帮手");
  expect([done.code, filesUnder(there)]).toEqual([
    1,
    { [join(there, "w1.json")]: expect.any(String) },
  ]);
  expect(done.err).toContain("review/ai/waiting 是个链接，或者在链接里，指到稿子目录外面");
});

describe("稿子自己的文件是指到稿子外面的链接：不读，说出是哪个", () => {
  const COPIED = "THEIRWORDS";
  const astray = (file: string) => {
    const away = tempDir("forge-outside-"),
      dir = demo(),
      whole = file.endsWith("/") ? file.slice(0, -1) : file;
    cpSync(join(dir, whole), join(away, "theirs"), { recursive: true });
    rmSync(join(dir, whole), { recursive: true });
    symlinkSync(join(away, "theirs"), join(dir, whole));
    return { dir, away };
  };

  test.each([[SUMMARY], [DECK], ["deck.json"], ["pages/"]])(
    "%s：拼、发出去的网页、转 PPTX 都停下，不出文件，两边的文件都不动",
    file => {
      const { dir, away } = astray(file),
        before = [filesUnder(dir), filesUnder(away)];
      for (const args of [["build"], ["build", "--final"], ["pptx", "--lang", "zh"]]) {
        const done = cli(dir, ...args);
        expect([args, done.code, done.err]).toEqual([
          args,
          1,
          expect.stringMatching(new RegExp(`没读：${file}.*是个链接.*指到稿子目录外面`)),
        ]);
      }
      expect([filesUnder(dir), filesUnder(away)]).toEqual(before);
    },
  );

  test("指到稿子里面的照样读", () => {
    const dir = demo(dir => {
      mkdirSync(join(dir, "kept"));
      cpSync(join(dir, SUMMARY), join(dir, "kept/two.forge"));
      rmSync(join(dir, SUMMARY));
      symlinkSync("../kept/two.forge", join(dir, SUMMARY));
    });
    expect(cli(dir, "build").code).toBe(0);
  });

  test("开着本地服务时换成了链接：页面还是上一次拼好的，说出是哪个文件，外面那份的字不出现，那边连名字带时间都不动", () =>
    Service.use(async deck => {
      const away = tempDir("forge-outside-"),
        there = join(away, "theirs.forge"),
        raw = JSON.parse(deck.text(SUMMARY));
      raw.zh.blocks[0].tbox = COPIED;
      writeFileSync(there, JSON.stringify(raw));
      const before = [filesUnder(away), statSync(there).ctimeMs],
        page = await (await fetch(deck.base)).text(),
        rev = await deck.rev(SUMMARY);
      rmSync(join(deck.dir, SUMMARY));
      symlinkSync(there, join(deck.dir, SUMMARY));
      expect((await deck.call("GET", "/api/mtime")).body.error).toMatch(
        /没读：pages\/02-summary\.forge 是个链接.*指到稿子目录外面/,
      );
      const now = await (await fetch(deck.base)).text();
      expect([now.includes("data-page"), now.includes(COPIED), page.includes(COPIED)]).toEqual([
        true,
        false,
        false,
      ]);
      const got = await deck.call("GET", `/api/page?file=${SUMMARY}`);
      expect([got.status, got.body.error]).toEqual([
        409,
        expect.stringContaining("指到稿子目录外面"),
      ]);
      const pages = readdirSync(join(deck.dir, "pages"))
        .sort()
        .map(name => `pages/${name}`);
      expect(
        (
          await deck.post("/api/edit", {
            file: "pages/02-SUMMARY.forge",
            lang: "zh",
            op: "page-copy",
            of: SUMMARY,
            rev,
            pages,
          })
        ).status,
      ).toBe(409);
      expect([filesUnder(away), statSync(there).ctimeMs]).toEqual(before);
    }));
});

describe("用 -o 点名的输出文件", () => {
  const named = (dir: string, out: string, command = "pptx") =>
    cli(dir, command, "--lang", "zh", "-o", out);
  const refused = expect.stringMatching(/没写：.*链接.*稿子目录外面.*-o 换个文件名/);
  const inside = (dir: string) => symlinkSync(outside(), join(dir, "assets/away"));

  test("自己就是一个链接，指到稿子外面：不写，那边的文件还是原来的；换个名字就写", () => {
    const away = outside(),
      dir = demo(),
      theirs = join(away, "theirs.png");
    for (const at of [join(dir, "out.pptx"), join(tempDir("forge-desk-"), "out.pptx")]) {
      symlinkSync(theirs, at);
      const done = named(dir, at);
      expect([at, done.code, done.err]).toEqual([at, 1, refused]);
    }
    expect(readFileSync(theirs).equals(THEIRS)).toBe(true);
    expect(named(dir, join(dir, "other.pptx")).code).toBe(0);
  });

  test("链接指到稿子外面、那边还没有这个文件：一样不写，那边不多出文件，链接留着", () => {
    const away = outside(),
      dir = demo();
    for (const at of [join(dir, "out.pptx"), join(tempDir("forge-desk-"), "out.pptx")]) {
      symlinkSync(join(away, "new.pptx"), at);
      const done = named(dir, at);
      expect([at, done.code, done.err]).toEqual([at, 1, refused]);
      expect(lstatSync(at).isSymbolicLink()).toBe(true);
    }
    expect(readdirSync(away)).toEqual(["theirs.png"]);
  });

  test("链接里写的、或你自己写的路径，先进一个指到外面的文件夹再用 .. 退出来：落在外面，不写，那边不多出文件", () => {
    const up = tempDir("forge-outside-"),
      away = join(up, "里面"),
      dir = demo(),
      through = `${dir}/out/../new.pptx`;
    mkdirSync(away);
    symlinkSync(away, join(dir, "out"));
    symlinkSync(through, join(dir, "link.pptx"));
    symlinkSync("out/../new.pptx", join(dir, "near.pptx"));
    for (const at of [join(dir, "link.pptx"), join(dir, "near.pptx"), through]) {
      const done = named(dir, at);
      expect([at, done.code, done.err]).toEqual([at, 1, refused]);
    }
    expect([
      readdirSync(up),
      readdirSync(away),
      existsSync(join(dir, "new.pptx")),
      lstatSync(join(dir, "link.pptx")).isSymbolicLink(),
      lstatSync(join(dir, "near.pptx")).isSymbolicLink(),
    ]).toEqual([["里面"], [], false, true, true]);
  });

  test("链接放在稿子外面，你写的路径先进一个文件夹链接再用 .. 退到它跟前：照样认出它是链接，不写，那边的文件还是原来的", () => {
    const away = outside(),
      theirs = join(away, "theirs.png"),
      desk = tempDir("forge-desk-"),
      shelf = tempDir("forge-desk-"),
      dir = demo();
    mkdirSync(join(shelf, "里面"));
    symlinkSync(join(shelf, "里面"), join(desk, "sub"));
    symlinkSync(theirs, join(shelf, "out.pptx"));
    const done = named(dir, `${desk}/sub/../out.pptx`);
    expect([done.code, done.err]).toEqual([1, refused]);
    expect([readFileSync(theirs).equals(THEIRS), existsSync(join(desk, "out.pptx"))]).toEqual([
      true,
      false,
    ]);
  });

  test("PDF 也一样：不写，也不把链接换掉", () => {
    const dir = demo(),
      at = join(dir, "out.pdf"),
      away = outside();
    symlinkSync(join(away, "theirs.png"), at);
    const done = named(dir, at, "pdf");
    expect([done.code, done.err]).toEqual([1, refused]);
    expect([lstatSync(at).isSymbolicLink(), readdirSync(away)]).toEqual([true, ["theirs.png"]]);
  });

  test("写在稿子里、其实在一个指到外面的文件夹里：不写", () => {
    const dir = demo(inside),
      done = named(dir, join(dir, "assets/away/out.pptx"));
    expect([done.code, done.err, existsSync(join(dir, "assets/away/out.pptx"))]).toEqual([
      1,
      refused,
      false,
    ]);
  });

  test("只写文件名时，看的是跑命令的那个文件夹，不是稿子目录", () => {
    const dir = demo(),
      desk = tempDir("forge-desk-"),
      theirs = join(outside(), "theirs.png");
    symlinkSync(theirs, join(desk, "out.pptx"));
    const at = (out: string) =>
      spawn([process.execPath, CLI, "pptx", dir, "--lang", "zh", "-o", out], desk);
    expect(at("out.pptx")).toMatchObject({ code: 1, err: refused });
    expect([
      at("other.pptx").code,
      existsSync(join(desk, "other.pptx")),
      readFileSync(theirs).equals(THEIRS),
    ]).toEqual([0, true, true]);
  });

  test("稿子外面的文件夹随便写，路上经过文件夹的链接也行", () => {
    const dir = demo(),
      real = tempDir("forge-desk-"),
      via = join(tempDir("forge-desk-"), "via");
    symlinkSync(real, via);
    expect(named(dir, join(via, "out.pptx")).code).toBe(0);
    expect(existsSync(join(real, "out.pptx"))).toBe(true);
  });
});
