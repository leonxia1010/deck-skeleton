import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { workDir } from "../deck/chrome.ts";
import { type Picture, readPng } from "./png.ts";

const OFFICE_APP = "/Applications/LibreOffice.app/Contents/MacOS/soffice";
export const USUAL_START = 8;
export const LONG_WAIT = 90;

export type Size = readonly [width: number, height: number];

export function findOffice(
  env: Readonly<Record<string, string | undefined>> = process.env,
): string | null {
  if (env.SOFFICE) return Bun.which(env.SOFFICE);
  return Bun.which("soffice") ?? (existsSync(OFFICE_APP) ? OFFICE_APP : null);
}

export const spoken = (seconds: number) =>
  seconds > LONG_WAIT ? `${Math.ceil(seconds / 60)} 分钟` : `${Math.ceil(seconds / 10) * 10} 秒`;

export async function draw(
  office: string,
  work: string,
  files: readonly string[],
  [width, height]: Size,
  seconds: number,
  made: () => number = () => 0,
): Promise<string | null> {
  const size = JSON.stringify({
    PixelWidth: { type: "long", value: String(width) },
    PixelHeight: { type: "long", value: String(height) },
  });
  const profile = pathToFileURL(join(work, "profile")).href;
  let proc: ChildProcess;
  try {
    proc = spawn(
      office,
      [
        `-env:UserInstallation=${profile}`,
        "--headless",
        "--convert-to",
        `png:impress_png_Export:${size}`,
        "--outdir",
        work,
        ...files,
      ],
      { cwd: work, detached: true, stdio: "ignore" },
    );
  } catch (error) {
    return unstarted(error);
  }
  const stop = () => {
    try {
      process.kill(-proc.pid!, "SIGKILL");
    } catch {}
  };
  process.prependOnceListener("SIGINT", stop);
  process.prependOnceListener("SIGTERM", stop);
  let late = false,
    count = made(),
    since = performance.now();
  const timer = setInterval(() => {
    if (made() !== count) [count, since] = [made(), performance.now()];
    if (performance.now() - since < seconds * 1000) return;
    late = true;
    stop();
  }, 200);
  try {
    return await new Promise(resolve => {
      proc.once("error", error => resolve(unstarted(error)));
      proc.once("exit", code =>
        resolve(
          late
            ? `等了 ${seconds} 秒还没画完，停掉了`
            : code === 0
              ? null
              : `程序中途退出，退出码 ${code}`,
        ),
      );
    });
  } finally {
    clearInterval(timer);
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  }
}

const unstarted = (error: unknown) =>
  `启动不了：${(error as NodeJS.ErrnoException).code ?? String(error)}`;

export function drawn(path: string, [width, height]: Size): Picture | null {
  if (!existsSync(path)) return null;
  try {
    const picture = readPng(readFileSync(path));
    return picture.width === width && picture.height === height ? picture : null;
  } catch {
    return null;
  }
}

export async function inWorkDir<T>(prefix: string, run: (path: string) => Promise<T>): Promise<T> {
  const work = workDir(prefix),
    closed = () => process.emit("SIGTERM");
  process.once("SIGHUP", closed);
  try {
    return await run(work.path);
  } finally {
    process.off("SIGHUP", closed);
    work.close(false);
  }
}
