type Told<T> = {
  title: string;
  intro: string;
  example: string;
  todo: T[];
  sync: T[];
  lines: (items: T[]) => string[];
};

export function changesText<T>({ title, intro, example, todo, sync, lines }: Told<T>): string {
  const rest = todo.filter(c => !sync.includes(c)).slice(-20);
  const out = [`# 页面上的改动${title}`, "", intro, ""];
  if (sync.length)
    out.push(
      "## 待同步",
      "",
      `这些地方只改了一种语言。把别的语言跟着改好，再把编号写进 review/done.json（如 ["${example}"]）。`,
      "",
      ...lines(sync),
    );
  if (rest.length)
    out.push(
      "## 别的改动",
      "",
      "只是告诉你改过什么，不用处理。最多列最近 20 条。",
      "",
      ...lines(rest),
    );
  if (!todo.length) out.push("（没有要看的改动）");
  return out.join("\n").replace(/\n+$/, "") + "\n";
}
