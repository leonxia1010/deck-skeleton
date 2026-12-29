import { afterAll, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { cleanUp, copyDemo, type Done, newDeck, REPO, spawn, tempDir, ZH } from "./harness.ts";
import { rewrite, SUMMARY } from "./forge/service.ts";

afterAll(cleanUp);

const MEASURED = {
  pages: [],
  rasters: [],
  warnings: [],
  tokens: {},
  count: 1,
  videos: [],
  "bleed-x": 90,
  "title-top": 90,
  "body-top": 200,
  "body-bottom": 900,
  "foot-top": 1000,
};
const FORGE = join(REPO, "src", "forge", "cli.ts"),
  HTML = join(REPO, "src", "cli.ts");

class Place {
  private constructor(
    readonly dir: string,
    readonly desk: string,
    private readonly temp: string,
  ) {}

  static forge(): Place {
    const tmp = tempDir("output-"),
      dir = join(tmp, "稿子");
    copyDemo(dir);
    mkdirSync(join(dir, "assets", "web"), { recursive: true });
    writeFileSync(join(dir, "assets", "web", "live.html"), "<!doctype html><p>一</p>");
    rewrite(dir, SUMMARY, raw =>
      raw.zh.blocks.push({ id: "live", html: "assets/web/live.html", bbox: [0, 0, 90, 60] }),
    );
    return Place.around(dir, tmp);
  }

  static html(): Place {
    const deck = newDeck({ langs: ZH });
    deck.remove("tokens.css");
    return Place.around(deck.dir, deck.tmp);
  }

  private static around(dir: string, tmp: string): Place {
    const place = new Place(dir, join(tmp, "桌面"), join(tmp, "temp"));
    mkdirSync(place.desk);
    mkdirSync(place.temp);
    return place;
  }

  run(args: string[], cwd = this.dir, before = ""): Done {
    return spawn(["/bin/sh", "-c", `${before}exec "$@"`, "sh", process.execPath, ...args], cwd, {
      ...process.env,
      TMPDIR: this.temp,
      CHROME: join(REPO, "tests", "fake-browser.ts"),
      BROWSERS: this.marks,
      EVALUATES: JSON.stringify(MEASURED),
    });
  }

  private get marks(): string {
    return join(this.temp, "browsers");
  }

  get browsed(): boolean {
    return existsSync(this.marks);
  }

  files(): Record<string, string> {
    const out: Record<string, string> = {};
    const visit = (at: string) =>
      readdirSync(at)
        .filter(name => name !== ".git")
        .forEach(name => {
          const path = join(at, name),
            found = lstatSync(path);
          if (found.isDirectory()) visit(path);
          out[path] = found.isFile() ? String(Bun.hash(readFileSync(path))) : "";
        });
    visit(this.dir);
    visit(this.desk);
    return out;
  }
}

type Export = { place: () => Place; args: (place: Place) => string[]; browser: boolean };
const inForge = (...args: string[]): Export => ({
  place: Place.forge,
  args: place => [FORGE, args[0]!, place.dir, ...args.slice(1)],
  browser: true,
});
const inHtml = (browser: boolean, ...args: string[]): Export => ({
  place: Place.html,
  args: () => [HTML, ...args],
  browser,
});
const NAMED: Record<string, Export & { ext: string; before?: string }> = {
  "forge 版 PPTX": { ...inForge("pptx", "--lang", "zh"), ext: ".pptx" },
  "forge 版 PDF": { ...inForge("pdf", "--lang", "zh"), ext: ".pdf" },
  "HTML 版 PPTX": { ...inHtml(true, "pptx"), ext: ".pptx" },
  "HTML 版 PDF": { ...inHtml(true, "pdf"), ext: ".pdf" },
  "forge 命令": {
    ...inHtml(false, "forge", "in.forge"),
    place: () => {
      const place = Place.html();
      writeFileSync(
        join(place.dir, "in.forge"),
        JSON.stringify({
          schema_version: "forge.v1",
          width: 960,
          height: 540,
          panels: [{ blocks: [] }],
        }),
      );
      return place;
    },
    ext: ".pptx",
    before: "error: ",
  },
};
const OWN: Record<string, Export & { file: string }> = {
  "forge 版 PPTX": { ...inForge("pptx", "--lang", "zh"), file: "稿子.pptx" },
  "forge 版 PDF": { ...inForge("pdf", "--lang", "zh"), file: "稿子.pdf" },
  "forge 版工作网页": { ...inForge("build"), file: "index.html" },
  "forge 版对外网页": { ...inForge("build", "--final"), file: "稿子.html" },
  "HTML 版 PPTX": { ...inHtml(true, "pptx"), file: "稿子.pptx" },
  "HTML 版 PDF": { ...inHtml(true, "pdf"), file: "稿子.pdf" },
  "HTML 版工作网页": { ...inHtml(false, "build"), file: "index.html" },
  "HTML 版对外网页": { ...inHtml(false, "build", "--final"), file: "稿子.html" },
};

const locked = (folder: string, run: () => void) => {
  chmodSync(folder, 0o555);
  try {
    run();
  } finally {
    chmodSync(folder, 0o755);
  }
};
const isNew = (path: string) =>
  existsSync(path) && !["", "旧的"].includes(readFileSync(path, "utf8"));

describe.each(Object.entries(NAMED))("%s，用 -o 写明输出文件", (_, made) => {
  const { ext, browser, before = "" } = made;
  const to = (place: Place, out: string, cwd?: string) =>
    place.run([...made.args(place), "-o", out], cwd);

  test("写不了：说出你写的那个路径和原因，不开浏览器，什么也不留下，原来的文件不变", () => {
    const place = made.place(),
      at = (...names: string[]) => join(place.desk, ...names);
    mkdirSync(at(`folder${ext}`));
    writeFileSync(at("file"), "旧的");
    writeFileSync(at(`kept${ext}`), "旧的");
    chmodSync(at(`kept${ext}`), 0o444);
    mkdirSync(at("locked"));
    writeFileSync(at("locked", `kept${ext}`), "旧的");
    symlinkSync(at("没有的"), at("断的"));
    const files = place.files();
    locked(at("locked"), () => {
      for (const [out, why] of [
        [at(`folder${ext}`), "这是一个文件夹"],
        [`${at("交付")}/`, "这是一个文件夹"],
        [at("file", `x${ext}`), "上级路径里有一段是文件"],
        [at("file", "new", `x${ext}`), "上级路径里有一段是文件"],
        [at("断的", `x${ext}`), "上级路径里有一段是断了的链接"],
        [at("断的", "new", `x${ext}`), "上级路径里有一段是断了的链接"],
        [at(`kept${ext}`), "没有写权限"],
        [at("locked", `x${ext}`), "没有写权限"],
        [at("locked", `kept${ext}`), "没有写权限"],
        [at("locked", "new", `x${ext}`), "没有写权限"],
        [at(`${"a".repeat(300)}${ext}`), "名字太长"],
      ] as const)
        expect(to(place, out)).toMatchObject({
          code: 1,
          err: `${before}写不了 ${out}：${why}，换一个输出路径\n`,
        });
    });
    expect(to(place, "")).toMatchObject({ code: 1, err: `${before}-o 后面要写一个文件名\n` });
    expect([place.browsed, place.files()]).toEqual([false, files]);
    expect(to(place, at(`x${ext}`)).code).toBe(0);
    expect([place.browsed, isNew(at(`x${ext}`))]).toEqual([browser, true]);
  });

  test("只写文件名：照写，路径就说你写的那个", () => {
    const place = made.place(),
      cwd = place.dir;
    mkdirSync(join(cwd, "folder"));
    expect(to(place, "./folder", cwd).err).toBe(
      `${before}写不了 ./folder：这是一个文件夹，换一个输出路径\n`,
    );
    expect(to(place, `./x${ext}`, cwd).code).toBe(0);
    expect(isNew(join(cwd, `x${ext}`))).toBe(true);
  });

  test("文件夹还没有就建出来；建好以后才写不成，建的也收走", () => {
    const place = made.place(),
      out = join(place.desk, "新的", "一层", `x${ext}`),
      files = place.files(),
      long = join(place.desk, "新的", "一层", `${"a".repeat(300)}${ext}`);
    expect(to(place, long)).toMatchObject({
      code: 1,
      err: `${before}写不了 ${long}：名字太长，换一个输出路径\n`,
    });
    expect(place.files()).toEqual(files);
    expect([to(place, out).code, isNew(out)]).toEqual([0, true]);
  });

  test("盖掉旧文件：权限照旧；是链接就写进它指的那个文件；文件名快到上限也能写；写到设备也行", () => {
    const place = made.place(),
      old = join(place.desk, `old${ext}`),
      link = join(place.dir, `link${ext}`),
      real = join(place.dir, "real"),
      long = join(place.desk, `${"长".repeat(83)}${ext}`);
    writeFileSync(old, "旧的");
    chmodSync(old, 0o600);
    writeFileSync(real, "旧的");
    symlinkSync(real, link);
    for (const out of [old, link, long, "/dev/null"])
      expect(to(place, out)).toMatchObject({ code: 0, err: "" });
    expect([isNew(old), statSync(old).mode & 0o777]).toEqual([true, 0o600]);
    expect([isNew(real), realpathSync(link)]).toEqual([true, real]);
    expect(isNew(long)).toBe(true);
    expect(readdirSync(place.desk).sort()).toEqual(
      [`old${ext}`, `${"长".repeat(83)}${ext}`].sort(),
    );
  });

  test("是链接，它指的文件还没有：建在它指的地方，链接留着；链接里先进另一个文件夹链接再写 .. 的，落在系统认的地方", () => {
    const place = made.place(),
      at = (...names: string[]) => join(place.dir, "交付", ...names),
      real = join(place.dir, "真的", "里面");
    mkdirSync(at(), { recursive: true });
    mkdirSync(real, { recursive: true });
    symlinkSync(real, at("别处"));
    for (const [link, target, file] of [
      [at(`直接${ext}`), at(`甲${ext}`), at(`甲${ext}`)],
      [at(`相对${ext}`), `../乙${ext}`, join(place.dir, `乙${ext}`)],
      [at("别处", `隔一层${ext}`), `../丙${ext}`, join(place.dir, "真的", `丙${ext}`)],
      [at(`文件夹还没有${ext}`), at("新的", "一层", `丁${ext}`), at("新的", "一层", `丁${ext}`)],
      [at(`绕回来${ext}`), `别处/../己${ext}`, join(place.dir, "真的", `己${ext}`)],
      [at(`绝对绕回来${ext}`), `${at("别处")}/../庚${ext}`, join(place.dir, "真的", `庚${ext}`)],
    ] as const) {
      symlinkSync(target, link);
      expect(to(place, link)).toMatchObject({ code: 0, err: "" });
      expect([isNew(file), readlinkSync(link)]).toEqual([true, target]);
    }
    expect([existsSync(at(`己${ext}`)), existsSync(at(`庚${ext}`))]).toEqual([false, false]);
    symlinkSync(at(`戊${ext}`), at("一环"));
    symlinkSync("一环", at("两环"));
    expect(to(place, at("两环"))).toMatchObject({ code: 0, err: "" });
    expect([isNew(at(`戊${ext}`)), readlinkSync(at("一环")), readlinkSync(at("两环"))]).toEqual([
      true,
      at(`戊${ext}`),
      "一环",
    ]);
    expect(Object.keys(place.files()).filter(path => path.endsWith(".tmp"))).toEqual([]);
  });

  test("你写的路径先进一个文件夹链接再用 .. 退出来，那里已经有这个文件：换掉的是系统认的那一个，字面上那个位置的同名文件不动", () => {
    const place = made.place(),
      at = (...names: string[]) => join(place.dir, "交付", ...names),
      real = join(place.dir, "真的", `有了${ext}`);
    mkdirSync(at(), { recursive: true });
    mkdirSync(join(place.dir, "真的", "里面"), { recursive: true });
    symlinkSync(join(place.dir, "真的", "里面"), at("别处"));
    for (const file of [real, at(`有了${ext}`)]) writeFileSync(file, "旧的");
    expect(to(place, `${at("别处")}/../有了${ext}`)).toMatchObject({ code: 0, err: "" });
    expect([isNew(real), readFileSync(at(`有了${ext}`), "utf8")]).toEqual([true, "旧的"]);
  });

  test("是链接，它指的地方写不了：和直接写那个地方说的一样，绕成一圈的也说清楚；链接不动，什么也不留下", () => {
    const place = made.place(),
      at = (...names: string[]) => join(place.dir, "交付", ...names);
    for (const folder of ["folder", "locked"]) mkdirSync(at(folder), { recursive: true });
    writeFileSync(at("file"), "旧的");
    symlinkSync(at("没有的"), at("断的"));
    const same = [
        ["甲", at("folder"), "这是一个文件夹"],
        ["乙", `${at("还没有")}/`, "这是一个文件夹"],
        ["丙", at("file", "x"), "上级路径里有一段是文件"],
        ["丁", at("断的", "x"), "链接"],
        ["戊", at("locked", "x"), "没有写权限"],
      ] as const,
      round = [
        ["己", at("庚")],
        ["庚", at("己")],
        ["辛", "辛"],
      ] as const;
    for (const [name, target] of [...same, ...round]) symlinkSync(target, at(name));
    const files = place.files();
    locked(at("locked"), () => {
      for (const [name, target, why] of same) {
        const plain = to(place, target);
        expect([plain.code, plain.err.includes(why)]).toEqual([1, true]);
        expect(to(place, at(name))).toEqual({
          ...plain,
          err: plain.err.replace(target, at(name)),
        });
      }
      for (const [name] of round)
        expect(to(place, at(name))).toMatchObject({
          code: 1,
          err: `${before}写不了 ${at(name)}：链接绕成了一圈，换一个输出路径\n`,
        });
    });
    const links = [...same, ...round];
    expect(links.map(([name]) => readlinkSync(at(name)))).toEqual(links.map(([, to]) => to));
    expect([place.browsed, place.files()]).toEqual([false, files]);
  });
});

test("写到一半写不下去：原来的文件还是完整的，不留半个", () => {
  const { place: open, args } = NAMED["forge 命令"]!,
    place = open(),
    out = join(place.desk, "x.pptx");
  writeFileSync(out, "旧的");
  const files = place.files(),
    done = place.run([...args(place), "-o", out], place.dir, "ulimit -f 20; ");
  expect(done).toMatchObject({ code: 1, err: expect.stringContaining(`写不了 ${out}：`) });
  expect(place.files()).toEqual(files);
});

test("forge 命令合并几个输入：输出写不了就停在前面，不留下合并出来的那个文件", () => {
  const { place: make } = NAMED["forge 命令"]!,
    place = make(),
    merged = join(place.dir, "merged.forge"),
    to = (out: string) => place.run([HTML, "forge", "in.forge", "b.forge", "-o", out]);
  writeFileSync(join(place.dir, "b.forge"), readFileSync(join(place.dir, "in.forge")));
  mkdirSync(join(place.desk, "folder.pptx"));
  expect([to(join(place.desk, "folder.pptx")).code, existsSync(merged)]).toEqual([1, false]);
  expect([to(join(place.desk, "x.pptx")).code, existsSync(merged)]).toEqual([0, true]);
});

describe.each(Object.entries(OWN))("%s，没写输出文件", (_, made) => {
  const { file, browser } = made;

  test("写不了：说出是哪个文件、为什么、怎么办，不叫人换没写过的路径；不开浏览器，什么也不留下", () => {
    const place = made.place(),
      out = join(place.dir, file),
      run = () => place.run(made.args(place));
    rmSync(out, { force: true });
    const refused = (why: string) => {
      const files = place.files();
      expect(run()).toMatchObject({ code: 1, err: `写不了 ${out}：${why}，再试一次\n` });
      expect([place.browsed, place.files()]).toEqual([false, files]);
    };
    mkdirSync(out);
    refused("这是一个文件夹。把它改名或挪走");
    rmSync(out, { recursive: true });
    writeFileSync(out, "旧的");
    const noRight = "没有写权限。把这个文件和它所在的文件夹改成可以写";
    locked(place.dir, () => refused(noRight));
    chmodSync(out, 0o444);
    refused(noRight);
    chmodSync(out, 0o644);
    expect(run().code).toBe(0);
    expect([place.browsed, isNew(out)]).toEqual([browser, true]);
  });
});

describe("上一次导出写到一半被杀掉，留下了临时文件", () => {
  const { pid: gone } = Bun.spawnSync(["/usr/bin/true"]);
  const left = (folder: string, name: string, pid: number) => {
    const path = join(folder, `.${name}.${pid}.tmp`);
    writeFileSync(path, "半个");
    return path;
  };

  test.each([
    ...Object.entries(OWN).map(([name, made]) => [name, made, made.file, false] as const),
    ...Object.entries(NAMED).map(([name, made]) => [name, made, `x${made.ext}`, true] as const),
  ])(
    "%s（%#）：再导出同一个文件时收走；还在跑的程序正在写的、别的文件的都不动",
    (_, made, file, given) => {
      const place = made.place(),
        folder = given ? place.desk : place.dir;
      const dead = left(folder, file, gone),
        live = left(folder, file, process.pid),
        other = left(folder, `别的-${file}`, gone);
      const done = place.run([...made.args(place), ...(given ? ["-o", join(folder, file)] : [])]);
      expect(done).toMatchObject({ code: 0, err: "" });
      expect([dead, live, other].map(existsSync)).toEqual([false, true, true]);
      expect(isNew(join(folder, file))).toBe(true);
    },
  );
});

test.each([
  ["forge 版", Place.forge, (place: Place) => [FORGE, "build", place.dir]],
  ["HTML 版", Place.html, () => [HTML, "build"]],
] as const)("%s：同一份稿子三处同时拼，都拼得成，不留临时文件", async (_, open, args) => {
  const place = open();
  for (let round = 0; round < 3; round += 1) {
    const builds = [1, 2, 3].map(() =>
      Bun.spawn([process.execPath, ...args(place)], {
        cwd: place.dir,
        stdout: "ignore",
        stderr: "pipe",
      }),
    );
    const said = await Promise.all(builds.map(build => new Response(build.stderr).text()));
    expect(said).toEqual(["", "", ""]);
  }
  expect(readdirSync(place.dir).filter(name => name.endsWith(".tmp"))).toEqual([]);
});
