import { strFromU8, unzipSync } from "fflate";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { cleanUp, REPO, spawn, tempDir } from "../harness.ts";

const FIXTURE = join(REPO, "tests", "fixtures", "forge", "old-deck"),
  SOURCES = ["deck.forge", "deck.json", "pages", "assets"],
  MADE_BY = "0.22.0";
export const CLI = join(REPO, "src", "forge", "cli.ts");
export const DRAWN = ["web.html", "zh.xml", "en.xml"];
export const expected = (name: string): string =>
  readFileSync(join(FIXTURE, "drawn", name), "utf8");

function ok(cmd: string[], cwd: string): string {
  const done = spawn(cmd, cwd);
  if (done.code !== 0) throw new Error(`${cmd.join(" ")}\n${done.err || done.out}`);
  return done.out;
}

export function oldDeck(): string {
  const dir = join(tempDir("forge-old-"), "deck");
  for (const name of SOURCES) cpSync(join(FIXTURE, name), join(dir, name), { recursive: true });
  mkdirSync(join(dir, "skeleton"));
  writeFileSync(join(dir, "skeleton", "VERSION"), `${MADE_BY}\n`);
  ok(["git", "init", "-q"], dir);
  ok(["git", "add", "-A"], dir);
  ok(
    [
      "git",
      "-c",
      "user.name=test",
      "-c",
      "user.email=test@example.com",
      "commit",
      "-q",
      "-m",
      "deck",
    ],
    dir,
  );
  return dir;
}

const lines = (markup: string): string => markup.replaceAll("><", ">\n<");

function slides(path: string): string {
  const parts = unzipSync(readFileSync(path), {
    filter: ({ name }) =>
      /^ppt\/(slides|slideLayouts|slideMasters|notesSlides|charts|theme)\/[^/]+\.xml$/.test(name),
  });
  return Object.keys(parts)
    .sort()
    .map(
      name =>
        `${name}\n${lines(strFromU8(parts[name]!)).replace(/(<a:fld id=")\{[^}]*\}/g, "$1")}\n`,
    )
    .join("\n");
}

export function drawn(dir: string, cli = CLI): Record<string, string> {
  for (const command of ["build", "pptx"])
    ok([process.execPath, cli, command, "--version", "internal", dir], dir);
  const web = readFileSync(join(dir, "deck-internal.html"), "utf8");
  const look = web.match(/--\w+:\s*#[0-9a-f]+/gi)!,
    pages = web.match(/<section class="slide[\s\S]*?<\/section>/g)!;
  return {
    "web.html": `${[...new Set(look), ...pages.map(lines)].join("\n")}\n`,
    "zh.xml": slides(join(dir, "deck-internal.pptx")),
    "en.xml": slides(join(dir, "deck-en-internal.pptx")),
  };
}

if (import.meta.main) {
  mkdirSync(join(FIXTURE, "drawn"), { recursive: true });
  for (const [name, text] of Object.entries(drawn(oldDeck(), resolve(process.argv[2] ?? CLI))))
    writeFileSync(join(FIXTURE, "drawn", name), text);
  cleanUp();
}
