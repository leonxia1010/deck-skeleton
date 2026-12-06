# 加删列表项

用户在列表的一条里打字时按回车，下面多出一条；点两下选中一条（第一下选中整个列表）按 `Delete` 删掉它。保存后源文件多一行或少一行，别的行不动。

## Sub-features

- `item-add` 在一条的末尾按回车，加一条空的；打字、退出后算一处没保存。
- `item-delete` 选中一条按 `Delete`，这一条从页面上消失，提示「删掉了 1 样，⌘Z 能撤销」；`⌘Z` 回来，还是选中的。
- `item-save` 保存后源文件里多出的只有新的 `<li>` 那一行。

## How to get to it (user POV)

- 双击一条进去打字（或者点三下），按回车。光标在末尾是加一条，在中间是拆成两条，在开头是在上面加一条。
- 点两下选中一条按 `Delete`；把一条的字删光再退出；在空的一条上按退格。
- 右栏「格式」里每一条旁边的上移、下移、复制、删。
- 「开始」页签里的「加一条」「删这一条」。

## Driving it with ego-browser

Preconditions:

- `doctor.sh <名字>` 退出码 0。
- 示范稿第 2 页的列表（`.body li`）有两条。

- **点法。** `await open(2); const l = await onText(".body li", 1);` `await click(l)` 一下 `picked()` 是 `选中 1 样[ul]`，再一下是 `选中 1 样[li]`。
- **进最后一条，光标放到末尾。** `await dbl(l);` 之后 `picked()` 是 `打字中<li> 选中 0 样[]`，然后 `await ev(() => { const s = getSelection(); s.selectAllChildren(document.querySelector(".ed-cur")); s.collapseToEnd(); });`
- **回车加一条并打字。** `await key("Enter"); await type("third item"); await key("Escape");` 之后 `document.querySelectorAll(".slide.on li:not([data-gone])").length` 是 3，`picked()` 是 `选中 1 样[li]`（新的这一条），`saveState()` 是 `有 1 处没保存`。
- **删掉再撤回。** `await key("Delete");` 之后条数是 2，`toast()` 是「删掉了 1 样，⌘Z 能撤销」，什么都不选。`await key("Meta+z");` 回到 3，又选中这一条。
- **保存。** `await save();` 之后 `saveState()` 是 `已保存`。命令行里 `git -C $R/deck diff -- pages` 多出一行 `<li>third item</li>`，缩进和上一条一样。
- **Proof.** 脚本输出存成 `add-remove-items.log`，`git diff` 存成 `add-remove-items.diff`，改动记录多一条「加一条」，带「待同步：en」。最后 `errors()` 是 `[]`。2026-12-06 在新建的示范稿上走了一遍，都对得上。
- 删整块、选几行一起删、删不掉时的提示，见 `select-many.md`。

## Gotchas

- 数条数要排除 `[data-gone]`：删掉但还没保存的那一条还在页面里，只是藏起来了。
- 新加还没保存的一条带 `data-add`，没有 `data-e`。按 `data-e` 找不到它。
- 列表只剩最后一条时不让删，提示看用的是哪个办法：选中这一条按 `Delete`，提示「一个框里至少留一行，要删整个框就选中整个框」（2026-12-06 v0.14.1 在第 2 页验过）；用右栏「格式」里的「删」或「删这一条」，提示「只剩这一条了，不能删光……」。卡片这类框里还有别的东西时，按 `Delete` 删最后一条会把整个列表一起删掉，不拦。
- 单独摆位置（`position:absolute`）的 `p`、直接放在 `section` 下面的块，加删不了，回车是换行。
- 加删保存以后按 `⌘Z` 撤不了，要到改动历史里撤。2026-12-06 这时提示的是「没有可以撤销的」，不是换图那句「到「改动历史」里撤」。
- 表格行的加删有三处：选中表格后每一行左边的加减按钮、「插入 › 表格」里的「加一行」「删一行」、右栏「格式」。选中格子按 `Delete` 提示「要删这一行，点「插入」里的「删一行」」。这份说明还没写它的步骤。
- 只调了顺序、条数没变时，保存后按 `⌘Z` 提示的是「再往前的换图和加删已经保存了，到「改动历史」里撤（⌘F）」，条数变了才是「没有可以撤销的」。读代码得出的，没在浏览器里验。
