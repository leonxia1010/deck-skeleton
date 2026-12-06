# 在页面上改字

框里的一段字要点三下才进去打字：第一下选中整个框，第二下选中这一段，第三下进去打字。已经选着这个框里的一段、或者正在里面打字时，点同一个框里的另一段，一下就选中那一段，或者一下就在那一段点的位置打字。自己有底色或边框的一段（胶囊），按在色块上、字外面也算按到它。双击字直接进去。不在任何框里的字（页面标题、老写法的页面）点一下就打字。退出后这一段算没保存，保存才写进 `pages/`。能撤销、重做。

## Sub-features

- `click-levels` 点一下选中框，再点同一段选中这一段，再点一下进去打字，光标落在点的位置。
- `text-sibling` 选着一段时点同一个框里的另一段，选中那一段；打字时点同一个框里的另一段，在那一段点的位置打字。
- `text-dblclick` 双击字直接进去打字。
- `text-title` 页面标题点一下就打字。
- `text-commit` `Esc` 退出打字并选中这一段，这一段左边出现色条，标题栏写「有 N 处没保存」。再按 `Esc` 选中整个框，再按什么都不选。
- `text-undo` `⌘Z` 撤销，`⇧⌘Z` 重做。
- `text-save` `⌘S` 保存，源文件只变这一段所在的那一行。

## How to get to it (user POV)

- 点三下一段字（框、这一段、打字），或者双击。
- 页面标题点一下。
- 选中一段后按回车（进去并全选），或直接打字（接在后面）。
- `Tab`、`Shift+Tab` 在各段之间走。

## Driving it with ego-browser

Preconditions:

- `doctor.sh <名字>` 退出码 0，`pages/` 没有改动。
- 示范稿第 2 页的文本框（`.body > div`，没有底色和边框）里有两段 `p`，下面是一个两条的列表。

- **点三下进去打字。** `await open(2); const p = await onText(".body p", 0, 0.3, 0.2);` 然后 `await click(p)` 三次。每次之后的 `picked()` 依次是 `选中 1 样[div]`、`选中 1 样[p]`、`打字中<p> 选中 0 样[]`。
- **打几个字再退出。** `await type("新加的字"); await key("Escape");` 之后 `picked()` 是 `选中 1 样[p]`，`saveState()` 是 `有 1 处没保存`，`document.querySelectorAll(".slide.on .ed-dirty").length` 是 1。再按两次 `Escape`，依次是 `选中 1 样[div]`、`选中 0 样[]`。
- **撤销、重做。** `await key("Meta+z");` 之后 `saveState()` 是 `已保存`。`await key("Meta+Shift+z");` 字又回来。
- **双击直接打字。** `await dbl(await onText(".body p", 1, 0.5, 0.25));` 之后 `picked()` 是 `打字中<p> 选中 0 样[]`。
- **标题点一下就打字。** `await click(await onText(".ttl", 0));` 之后 `picked()` 是 `打字中<h2> 选中 0 样[]`。
- **保存。** `await save();` 之后 `saveState()` 是 `已保存`。命令行里 `git -C $R/deck diff -- pages` 只有 `02-text.html` 中文那一段的一行变了，新字插在点的位置，`<b>`、`<a>` 这些标签原样留着。
- **Proof.** 脚本输出存成 `edit-text.log`，`git diff` 存成 `edit-text.diff`，`changes.md` 的结尾存成 `edit-text.changes.md`（多一条「改字」，带「待同步：en」）。最后 `errors()` 是 `[]`。2026-12-06 在新建的示范稿上照上面走了一遍，都对得上。

## Gotchas

- `type()` 只能打进英文字母和直接给的汉字，走不到中文输入法。输入法下的回车、候选词这类行为这里验不了，照实报「没验」。
- 点一段字要点在看得见的字上（用 `onText()`），点在同一行右边的空白处算点框里的空白，选中的是整个框，进不去打字。
- 点的位置决定光标在哪。要接在段尾打，先 `getSelection().selectAllChildren(document.querySelector(".ed-cur"))` 再 `collapseToEnd()`。
- 退出打字后还要按两次 `Escape` 才是什么都不选（这一段、框、什么都不选）。`Escape` 退出打字时就已经记下改动了；还在打字时点别的地方，也会先记下这一段。还选着一段时点同一个框里的另一段，到的是那一段，不是整个框，脚本别期望先选中框。
- 2026-12-06 在 v0.14.1 上走过一遍：点三下、同框另一段、`Esc` 三下、撤销重做、双击后点同框另一段、标题、回车全选、保存，结果和上面一致，保存后只有中文第一段那一行变了。
- 母版、页码、图表里的字改不了，点上去不会进打字。
