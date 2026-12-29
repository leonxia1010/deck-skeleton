import { afterAll, expect, test } from "bun:test";
import { strFromU8, unzipSync } from "fflate";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { leftovers } from "../scripts/leftovers.ts";

const root = join(import.meta.dir, "..");
const made: string[] = [];
afterAll(() => made.forEach(dir => rmSync(dir, { recursive: true, force: true })));

function tempDeck() {
  const dir = mkdtempSync(join(tmpdir(), "deck-"));
  made.push(dir);
  return dir;
}

function bundleInto(dir: string) {
  const done = Bun.spawnSync([process.execPath, join(root, "scripts", "bundle.ts"), dir]);
  expect(done.exitCode).toBe(0);
}

function cli(deck: string, ...args: string[]) {
  return Bun.spawnSync([process.execPath, join(deck, "skeleton", "cli.js"), ...args], {
    cwd: deck,
  });
}

test("打包出的程序放进稿子的 skeleton 里，不靠仓库的依赖也能跑", () => {
  const deck = tempDeck();
  bundleInto(join(deck, "skeleton"));
  writeFileSync(join(deck, "skeleton", "VERSION"), "v9.9.9\n");
  const done = cli(deck, "--version");
  expect(done.exitCode).toBe(0);
  expect(done.stdout.toString().trim()).toBe("v9.9.9");
});

test("不认识的命令给出用法，退出码 2", () => {
  const deck = tempDeck();
  bundleInto(join(deck, "skeleton"));
  const done = cli(deck, "nope");
  expect(done.exitCode).toBe(2);
  expect(done.stderr.toString()).toContain("用法");
});

test("技能里的 cli.js 和 wasm 是现在的 src 打出来的；改了 src 要重跑 bun scripts/bundle.ts skill/skeleton", () => {
  const fresh = tempDeck();
  bundleInto(fresh);
  const outputs = readdirSync(fresh, { recursive: true, encoding: "utf8" })
    .filter(f => statSync(join(fresh, f)).isFile())
    .sort();
  expect(outputs.length).toBeGreaterThan(0);
  for (const name of outputs)
    expect({
      name,
      same: readFileSync(join(fresh, name)).equals(
        readFileSync(join(root, "skill", "skeleton", name)),
      ),
    }).toEqual({ name, same: true });
});

test("用技能里打包好的 cli.js 新建稿子，再用稿子里的 cli.js 拼出网页", () => {
  const tmp = tempDeck();
  const deck = join(tmp, "稿子");
  const made = Bun.spawnSync(
    [
      process.execPath,
      join(root, "skill", "skeleton", "cli.js"),
      "new",
      deck,
      "--title",
      "测试",
      "--langs",
      "zh-Hans,en",
    ],
    { cwd: tmp },
  );
  expect([made.exitCode, made.stderr.toString()]).toEqual([0, ""]);
  const built = cli(deck, "build");
  expect([built.exitCode, built.stderr.toString()]).toEqual([0, ""]);
  expect(readFileSync(join(deck, "index.html"), "utf8")).toContain("window.DECK=");
});

test("package.json 的 packageManager 记着打包用的 Bun 版本；换了 Bun 重新打包时一起改", () => {
  const { packageManager } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  expect(packageManager).toBe(`bun@${Bun.version}`);
});

test("技能的 skeleton 里没有打包不再产出、程序也不读的旧文件", () => {
  const fresh = tempDeck();
  bundleInto(fresh);
  const tracked = Bun.spawnSync(["git", "ls-files", "-z"], { cwd: join(root, "skill", "skeleton") })
    .stdout.toString()
    .split("\0")
    .filter(Boolean);
  expect(tracked).toContain("shell.html");
  expect(leftovers(tracked, fresh, join(root, "src"))).toEqual([]);
});

test("打包出的程序带着空白模板和画图的 wasm，出的 PPTX 和源码跑的一样", () => {
  const deck = tempDeck();
  bundleInto(join(deck, "skeleton"));
  const icon =
    '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5" stroke="#000" fill="none"/></svg>';
  writeFileSync(join(deck, "icon.svg"), icon);
  const blocks = [
    { tbox: "字", bbox: [0, 0, 100, 20] },
    { image: "icon.svg", bbox: [0, 40, 48, 48] },
  ];
  writeFileSync(
    join(deck, "in.forge"),
    JSON.stringify({ width: 960, height: 540, panels: [{ memo: "讲稿", blocks }] }),
  );
  const bundled = cli(deck, "forge", "in.forge", "-o", "bundled.pptx");
  const source = Bun.spawnSync(
    [process.execPath, join(root, "src", "cli.ts"), "forge", "in.forge", "-o", "source.pptx"],
    { cwd: deck },
  );
  expect([bundled.exitCode, bundled.stderr.toString()]).toEqual([0, ""]);
  expect([source.exitCode, source.stderr.toString()]).toEqual([0, ""]);
  const entries = (name: string) => {
    const files = unzipSync(readFileSync(join(deck, name)));
    files["docProps/core.xml"] = new TextEncoder().encode(
      strFromU8(files["docProps/core.xml"]!).replace(
        /<dcterms:(created|modified)[^>]*>[^<]*<\/dcterms:\1>/g,
        "",
      ),
    );
    return files;
  };
  const [ours, theirs] = [entries("bundled.pptx"), entries("source.pptx")];
  expect(Object.keys(ours)).toContain("ppt/notesSlides/notesSlide1.xml");
  expect(
    Object.keys(ours).some(name => name.startsWith("ppt/media/") && name.endsWith(".png")),
  ).toBe(true);
  expect(ours).toEqual(theirs);
});
