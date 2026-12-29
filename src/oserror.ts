import { getSystemErrorMessage } from "node:util";
import { OSError, repr } from "./python.ts";

const ERRNO: Readonly<Record<string, readonly [string, string]>> = {
  ENOENT: ["FileNotFoundError", "No such file or directory"],
  EACCES: ["PermissionError", "Permission denied"],
  EPERM: ["PermissionError", "Operation not permitted"],
  EISDIR: ["IsADirectoryError", "Is a directory"],
  ENOTDIR: ["NotADirectoryError", "Not a directory"],
  ENAMETOOLONG: ["OSError", "File name too long"],
};

export function strerror(error: NodeJS.ErrnoException): string | undefined {
  return error.code !== undefined && Object.hasOwn(ERRNO, error.code)
    ? ERRNO[error.code]![1]
    : undefined;
}

export function osError(error: unknown, path: string): unknown {
  const { code, errno } = (error ?? {}) as { code?: string; errno?: number };
  if (code === undefined) return error;
  const [name, text] = Object.hasOwn(ERRNO, code)
    ? ERRNO[code]!
    : ["OSError", errno === undefined ? code : getSystemErrorMessage(errno)];
  const translated = new OSError(
    `${errno === undefined ? "" : `[Errno ${Math.abs(errno)}] `}${text}: ${repr(path)}`,
  );
  translated.name = name;
  return translated;
}
