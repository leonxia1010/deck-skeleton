import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pixels } from "../png.ts";
import { office, REPO, running, skipping, spawn, tempDir, until } from "../harness.ts";
import { FORGE_CLI, importDeck } from "../roundtrip.ts";
import { editTemplate, emu, makeTemplate, manyLayouts } from "../template.ts";

const OFFICE = office();
const SKIP = skipping("import-compare.test.ts", {
  真的对照: OFFICE ? "" : "这台电脑上没有 LibreOffice",
});
const IMAGES = join("review", "template");

function deck(template = makeTemplate()): string {
  const dir = tempDir("forge-compare-");
  mkdirSync(join(dir, "pages"));
  writeFileSync(join(dir, "deck.json"), JSON.stringify({ title: "试稿" }));
  writeFileSync(
    join(dir, "deck.forge"),
    JSON.stringify({
      schema: "deck.v1",
      width: 720,
      height: 405,
      langs: ["zh"],
      master: { zh: [{ id: "mine", rect: "", bbox: [300, 200, 200, 100], fill: "#FF0000" }] },
    }),
  );
  writeFileSync(join(dir, "base.pptx"), template);
  return dir;
}

function imported(dir: string, soffice: string, tmp = tempDir("forge-compare-tmp-")) {
  const done = spawn([process.execPath, FORGE_CLI, "import-template", "base.pptx"], dir, {
    ...process.env,
    SOFFICE: soffice,
    TMPDIR: tmp,
  });
  return {
    ...done,
    lines: done.out.trimEnd().split("\n"),
    left: readdirSync(tmp).filter(name => name.startsWith("deck-compare-")),
  };
}

const hatched = (id: number, [x, y, w, h]: readonly number[]) =>
  `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="hatched"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${emu(x!)}" y="${emu(y!)}"/><a:ext cx="${emu(w!)}" cy="${emu(h!)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>` +
  `<a:pattFill prst="dkVert"><a:fgClr><a:srgbClr val="000000"/></a:fgClr><a:bgClr><a:srgbClr val="333333"/></a:bgClr></a:pattFill><a:ln><a:noFill/></a:ln></p:spPr></p:sp>`;
const alone = (shape: string) => (xml: string) =>
  xml
    .replace("<p:sldLayout ", '<p:sldLayout showMasterSp="0" ')
    .replace("</p:spTree>", `${shape}</p:spTree>`);
const lossy = () =>
  editTemplate(makeTemplate(), {
    "ppt/slideLayouts/slideLayout1.xml": alone(hatched(70, [100, 100, 60, 40])),
    "ppt/slideLayouts/slideLayout4.xml": alone(hatched(71, [100, 100, 400, 200])),
  });

function original(layouts: readonly string[]): string {
  const work = tempDir("forge-compare-"),
    source = join(work, "in.forge"),
    before = join(work, "原稿.pptx");
  writeFileSync(join(work, "base.pptx"), lossy());
  writeFileSync(
    source,
    JSON.stringify({
      schema_version: "forge.v1",
      unit: "pt",
      width: 720,
      height: 405,
      template: "base.pptx",
      panels: layouts.map(layout => ({ layout, blocks: [{ rect: "", bbox: [10, 10, 50, 50] }] })),
    }),
  );
  expect(
    spawn([process.execPath, join(REPO, "src", "cli.ts"), "forge", source, "-o", before], work)
      .code,
  ).toBe(0);
  return before;
}

function drawsFirst(dir: string, layouts: number): string {
  const fake = join(dir, "fake.ts");
  writeFileSync(
    fake,
    `#!/usr/bin/env bun
import { writePng } from "${join(REPO, "src", "forge", "png.ts")}";
const files = process.argv.filter(arg => arg.endsWith(".pptx")), out = process.argv[process.argv.indexOf("--outdir") + 1], black = writePng({ width: 1920, height: 1080, rgb: new Uint8Array(1920 * 1080 * 3) });
for (const file of files.slice(0, ${layouts * 2})) await Bun.write(out + "/" + file.replace(".pptx", ".png"), black);
await Bun.write("${join(dir, "drawn")}", "");
`,
    { mode: 0o755 },
  );
  return fake;
}

describe("没有能用的 LibreOffice", () => {
  test("SOFFICE 指的程序不存在：清单最后说没对照过，导入照样成功", () => {
    const { code, err, lines } = imported(deck(), "/没有这个程序");
    expect([code, err]).toEqual([0, ""]);
    expect(lines.at(-1)).toBe(
      "没和原模板对照过：这台电脑上没有 LibreOffice。装了以后再导入一次就会对照",
    );
    expect(lines.join("\n")).not.toContain("正在和原模板对照");
  });

  test("程序跑完说成功、一张图都没写：清单最后说 LibreOffice 没出图，导入照样成功，不留临时文件", () => {
    const { code, err, lines, left } = imported(deck(), "/usr/bin/true");
    expect([code, err]).toEqual([0, ""]);
    expect(lines.at(-1)).toMatch(/^没和原模板对照过：LibreOffice 没出图（.+）$/);
    expect(left).toEqual([]);
  });

  test("程序启动不了：清单最后也说 LibreOffice 没出图", () => {
    const dir = deck();
    writeFileSync(join(dir, "broken"), "这不是程序", { mode: 0o755 });
    const { code, lines } = imported(dir, join(dir, "broken"));
    expect(code).toBe(0);
    expect(lines.at(-1)).toMatch(/^没和原模板对照过：LibreOffice 没出图（.+）$/);
  });

  test("只有一个版式没出图：别的照样对照，清单点名没对照的那个", () => {
    const dir = deck(),
      { code, lines } = imported(dir, drawsFirst(dir, 10));
    expect(code).toBe(0);
    expect(lines.at(-2)).toBe("和原模板对照过：10 个版式，都对得上");
    expect(lines.at(-1)).toMatch(
      /^　版式「Vertical Title and Text」没对照过：LibreOffice 没出图（.+）$/,
    );
  });

  test("十来个以内的版式没出图：一个一行；再多就合成一行，写有几个、为什么", () => {
    const few = deck(),
      one = imported(few, drawsFirst(few, 1)).lines;
    expect(one.at(-11)).toBe("和原模板对照过：1 个版式，都对得上");
    for (const line of one.slice(-10))
      expect(line).toMatch(/^　版式「.+」没对照过：LibreOffice 没出图（.+）$/);
    const many = deck(manyLayouts(12)),
      { code, lines } = imported(many, drawsFirst(many, 1));
    expect(code).toBe(0);
    expect(lines.at(-2)).toBe("和原模板对照过：1 个版式，都对得上");
    expect(lines.at(-1)).toMatch(/^　另有 11 个版式没对照过：LibreOffice 没出图（.+）$/);
    expect(lines.join("\n")).not.toContain("」没对照过");
  });

  test("版式很多的模板：开始对照之前就写明有几个版式、大约要几分钟", async () => {
    const dir = deck(manyLayouts(120)),
      stuck = join(dir, "stuck.sh");
    writeFileSync(stuck, "#!/bin/sh\nexec sleep 300\n", { mode: 0o755 });
    const proc = Bun.spawn([process.execPath, FORGE_CLI, "import-template", "base.pptx"], {
      cwd: dir,
      env: { ...process.env, SOFFICE: stuck, TMPDIR: tempDir("forge-compare-tmp-") },
      stdout: "pipe",
      stderr: "ignore",
    });
    let said = "";
    for await (const part of proc.stdout.pipeThrough(new TextDecoderStream()))
      if ((said += part).includes("正在和原模板对照")) break;
    proc.kill("SIGTERM");
    await proc.exited;
    expect(said).toMatch(
      /正在和原模板对照 120 个版式，大约要 [2-9] 分钟…不想等就按 Ctrl\+C 停掉，稿子不受影响\n/,
    );
  });

  test.each<[string, NodeJS.Signals]>([
    ["按 Ctrl+C", "SIGINT"],
    ["关掉终端窗口", "SIGHUP"],
  ])("对照到一半%s：出图的程序停掉，不留临时文件，稿子已经导入好了", async (_, end) => {
    const dir = deck(),
      tmp = tempDir("forge-compare-tmp-"),
      stuck = join(dir, "stuck.sh"),
      note = join(dir, "pid");
    writeFileSync(stuck, `#!/bin/sh\nsleep 300 &\necho $! > '${note}'\nwait\n`, { mode: 0o755 });
    const proc = Bun.spawn([process.execPath, FORGE_CLI, "import-template", "base.pptx"], {
      cwd: dir,
      env: { ...process.env, SOFFICE: stuck, TMPDIR: tmp },
      stdout: "ignore",
      stderr: "ignore",
    });
    const pid = await until(
      "出图的程序启动",
      async () => existsSync(note) && readFileSync(note, "utf8").trim(),
      60,
    );
    proc.kill(end);
    expect(await proc.exited).toBe(130);
    expect(running(String(pid))).toBe(false);
    expect(readdirSync(tmp).filter(name => name.startsWith("deck-compare-"))).toEqual([]);
    expect(JSON.parse(readFileSync(join(dir, "deck.forge"), "utf8")).imported).toMatch(
      /^[0-9a-f]{16}$/,
    );
  });
});

test("new --from 对照到一半按 Ctrl+C：这时稿子已经建好、提交过，出图的程序停掉，不留临时文件", async () => {
  const work = tempDir("forge-compare-"),
    dir = join(work, "稿子"),
    tmp = tempDir("forge-compare-tmp-"),
    stuck = join(work, "stuck.sh"),
    note = join(work, "pid");
  writeFileSync(stuck, `#!/bin/sh\nsleep 300 &\necho $! > '${note}'\nwait\n`, { mode: 0o755 });
  const proc = Bun.spawn(
    [process.execPath, FORGE_CLI, "new", dir, "--from", original(["Two Content", "Blank"])],
    {
      cwd: work,
      env: { ...process.env, SOFFICE: stuck, TMPDIR: tmp },
      stdout: "pipe",
      stderr: "ignore",
    },
  );
  const pid = await until(
    "出图的程序启动",
    async () => existsSync(note) && readFileSync(note, "utf8").trim(),
    60,
  );
  proc.kill("SIGINT");
  expect(await proc.exited).toBe(130);
  expect(running(String(pid))).toBe(false);
  expect(readdirSync(tmp).filter(name => name.startsWith("deck-compare-"))).toEqual([]);
  expect(await new Response(proc.stdout).text()).toMatch(
    /\n稿子建好了：.+\n打开 .+\n正在和原模板对照页面用到的 2 个版式，大约要 \d+ 秒…\n$/,
  );
  expect(existsSync(join(dir, "index.html"))).toBe(true);
  expect(readdirSync(join(dir, "pages"))).toHaveLength(2);
  expect(spawn(["git", "log", "--format=%s"], dir).out).toMatch(/^建稿：.+从 PPTX 导入 2 页\n$/);
  expect(spawn(["git", "status", "--porcelain"], dir).out).toBe("");
});

test("图都画完了、正在一个个比的时候按 Ctrl+C：也停下来，不留临时文件", async () => {
  const dir = deck(manyLayouts(60)),
    tmp = tempDir("forge-compare-tmp-");
  const proc = Bun.spawn([process.execPath, FORGE_CLI, "import-template", "base.pptx"], {
    cwd: dir,
    env: { ...process.env, SOFFICE: drawsFirst(dir, 60), TMPDIR: tmp },
    stdout: "ignore",
    stderr: "ignore",
  });
  await until("图都画完", async () => existsSync(join(dir, "drawn")), 60);
  await Bun.sleep(500);
  proc.kill("SIGINT");
  expect(await proc.exited).toBe(130);
  expect(readdirSync(tmp).filter(name => name.startsWith("deck-compare-"))).toEqual([]);
});

describe.skipIf(!!SKIP.真的对照)("用本机的 LibreOffice 对照", () => {
  test("读对的模板：清单最后一行是都对得上，稿子里自己加的块不算差别，不留图也不留临时文件", () => {
    const dir = deck(),
      { code, err, lines, left } = imported(dir, OFFICE!);
    expect([code, err]).toEqual([0, ""]);
    expect(lines.at(-2)).toMatch(/^正在和原模板对照 11 个版式，大约要 \d+ 秒…$/);
    expect(lines.at(-1)).toBe("和原模板对照过：11 个版式，都对得上");
    expect(
      existsSync(join(dir, IMAGES))
        ? readdirSync(join(dir, IMAGES)).filter(name => name.endsWith(".png"))
        : [],
    ).toEqual([]);
    expect(left).toEqual([]);
  });

  test("两个版式唯一的一块没搬全，画出来只剩底色：都点名，差得多的在前，各有一张图；再导入一份读得对的，旧图拿掉", () => {
    const dir = deck(lossy()),
      { code, lines } = imported(dir, OFFICE!);
    expect(code).toBe(0);
    expect(lines.slice(-3)).toEqual([
      "和原模板对照过：11 个版式，2 个画出来不一样，差得多的排前面：",
      "　版式「Two Content」：看 review/template/04-Two-Content.png",
      "　版式「Title Slide」：看 review/template/01-Title-Slide.png",
    ]);
    for (const line of lines.slice(-2))
      expect(
        pixels(new Uint8Array(readFileSync(join(dir, line.split("看 ")[1]!)))).length,
      ).toBeGreaterThan(1920 * 1080 * 3);
    writeFileSync(join(dir, "base.pptx"), makeTemplate());
    const again = spawn(
      [process.execPath, FORGE_CLI, "import-template", "base.pptx", "--replace"],
      dir,
      { ...process.env, SOFFICE: OFFICE! },
    );
    expect(again.out).toContain("和原模板对照过：11 个版式，都对得上");
    expect(readdirSync(join(dir, IMAGES)).filter(name => name.endsWith(".png"))).toEqual([]);
  });

  test("new --from 只对照有页在用的版式，排在稿子建好以后：读错的有页在用就点名，没有页在用就不比；图留在稿子里，不进建稿的那次提交", () => {
    const started = (layouts: readonly string[]) => {
      const before = original(layouts),
        kept = process.env.SOFFICE;
      process.env.SOFFICE = OFFICE!;
      try {
        return importDeck(before);
      } finally {
        process.env.SOFFICE = kept;
      }
    };
    const back = started(["Two Content", "Blank", "Blank"]);
    expect(back.code).toBe(0);
    expect(back.out).toMatch(
      /\n稿子建好了：.+\n打开 .+\n正在和原模板对照页面用到的 2 个版式，大约要 \d+ 秒…\n和原模板对照过：2 个版式，1 个画出来不一样，差得多的排前面：\n　版式「Two Content」：看 review\/template\/.+\.png\n$/,
    );
    expect(back.out).not.toContain("版式「Title Slide」：看");
    expect(readdirSync(join(back.dir, IMAGES)).filter(name => name.endsWith(".png"))).toHaveLength(
      1,
    );
    expect(spawn(["git", "ls-files", "review"], back.dir).out).toBe("");
    expect(spawn(["git", "status", "--porcelain"], back.dir).out).toBe("");
    const right = started(["Blank"]);
    expect(right.code).toBe(0);
    expect(right.out.endsWith("和原模板对照过：1 个版式，都对得上\n")).toBe(true);
  });
});
