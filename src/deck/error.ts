import { tmpdir } from "node:os";
import type { Json } from "./json.ts";

export class DeckError extends Error {}

export class UsageError extends DeckError {}

export class Conflict extends DeckError {
  constructor(
    message: string,
    readonly current: Json = null,
  ) {
    super(message);
  }
}

export class BadRequest extends DeckError {}

export class BrokenFile extends DeckError {}

type SystemError = Error & { code: string; syscall?: string; path?: string };

const REASONS: Record<string, string> = {
  ENOENT: "不存在",
  EACCES: "没有权限读写",
  EPERM: "没有权限读写",
  EISDIR: "是目录，不是文件",
  ENOTDIR: "路径中间有一段不是目录",
  ENOSPC: "所在的磁盘满了",
  EROFS: "在只读的磁盘上",
  EEXIST: "已经有了",
  EMFILE: "同时打开的文件太多",
  ENAMETOOLONG: "名字太长",
};

function isSystemError(e: unknown): e is SystemError {
  return (
    e instanceof Error &&
    typeof (e as SystemError).code === "string" &&
    ("syscall" in e || "errno" in e)
  );
}

const reasonFor = ({ code }: SystemError) => REASONS[code] ?? `出错了（${code}）`;

export const reasonOf = (e: unknown): string | null => (isSystemError(e) ? reasonFor(e) : null);

function systemMessage(e: SystemError): string {
  const path = e.path ?? "";
  if (!e.syscall && e.message.startsWith("Executable not found"))
    return `这台电脑上找不到程序 ${path}，装上再跑`;
  const reason = reasonFor(e);
  const temp = tmpdir();
  if (path.startsWith(temp))
    return `临时目录 ${temp} 用不了：${path} ${reason}。检查环境变量 TMPDIR 指的目录在不在、能不能写`;
  return `${path ? `${path} ${reason}` : `读写文件时出错（${reason}）`}，没做完。检查这个路径再跑一次`;
}

export function plainMessage(e: unknown): string | null {
  if (e instanceof DeckError) return e.message;
  if (isSystemError(e)) return systemMessage(e);
  return null;
}
