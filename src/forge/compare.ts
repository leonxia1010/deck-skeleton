import { existsSync } from "node:fs";

const OFFICE_APP = "/Applications/LibreOffice.app/Contents/MacOS/soffice";

export function findOffice(env: Readonly<Record<string, string | undefined>> = process.env): string | null {
  if (env.SOFFICE) return Bun.which(env.SOFFICE);
  return Bun.which("soffice") ?? (existsSync(OFFICE_APP) ? OFFICE_APP : null);
}
