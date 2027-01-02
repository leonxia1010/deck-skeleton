import { versionName, type Version } from "./config.ts";
import type { Listing } from "./versions.ts";

type Notes = ReadonlyMap<string, ReadonlyMap<string, string>>;
type Shown = {
  langs: readonly string[];
  names: readonly string[];
  bodies: (lang: string) => readonly string[];
  notes: Notes | null;
  keepCJK: readonly string[];
};

const CJK = /[　-〿一-鿿＀-￯]+/g;

export function versionsLine(
  versions: readonly Listing[],
  picked: (Version & { id: string }) | null,
  leftOut: readonly string[],
): string {
  if (picked)
    return (
      `版本：${versionName(picked.id, picked.name)}` +
      (picked.notes ? "，带讲稿" : "，不带讲稿") +
      (leftOut.length ? "。别的版本才有的页没进来：" + leftOut.join("  ") : "")
    );
  const groups = new Map<string, Listing[]>();
  for (const v of versions) groups.set(v.same, [...(groups.get(v.same) ?? []), v]);
  return (
    "版本：" +
    [...groups.values()]
      .map(
        g =>
          g.map(v => versionName(v.id, v.name)).join("、") +
          ` ${g[0]!.count} 页` +
          (g[0]!.notes ? "" : "，不带讲稿"),
      )
      .join("；") +
    (groups.size < versions.length ? "。名字写在一起的几种现在拼出来一模一样" : "")
  );
}

export function chineseLeft({ langs, names, bodies, notes, keepCJK }: Shown): string[] {
  const out: string[] = [];
  for (const l of langs) {
    if (!l.toLowerCase().startsWith("en")) continue;
    for (const [k, sec] of bodies(l).entries()) {
      let body = sec.replace(/<[^>]+>/g, " ");
      for (const keep of keepCJK) body = body.replaceAll(keep, "");
      const left = body.match(CJK);
      if (left) out.push(`注意，英文第 ${k + 1} 页（${names[k]}）还有中文：${left.join(" ")}`);
    }
    if (!notes) continue;
    for (const [k, n] of names.entries()) {
      const left = (notes.get(n)?.get(l) ?? "").replace(/<[^>]+>/g, " ").match(CJK);
      if (left) out.push(`注意，英文第 ${k + 1} 页（${n}）的讲者备注里有中文：${left.join(" ")}`);
    }
  }
  return out;
}
