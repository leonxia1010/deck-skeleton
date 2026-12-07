# 页面操作和标版本：缩略图栏里管页，页和块标给谁看

左边缩略图栏里选中一页或几页，能隐藏、删除、拖动调顺序、复制、新建空白页；「开始」页签「给谁看」组能把整页、一块、表格的一行标成只给自己人或只给客户，或者把一块「两版分开写」。都要保存才进文件。保存后在右栏「历史」里一条一条撤；删掉的页从「页面操作之前留的」存档退回。编辑视图里每种版本的页都在，不在当前版本里的页缩略图变灰，按 `V` 换着看。

## Sub-features

- `hide` 隐藏、取消隐藏：缩略图变灰、数字带斜线，放映时跳过，保存后文件开头多 `<!-- hidden -->`。
- `delete-restore` 删页、保存，「历史」里多一份「页面操作之前留的」存档，从它「退回 ▾」「删掉的页 ▸」退回，内容逐字节一样，位置一样，批注挂回来。
- `reorder` 拖动、`⌘↑`、`⌘↓`，多选（`⌘` 点、`Shift` 点、`⌘A`）一起拖；保存后文件名开头的数字重排，名字不变；存档写「调了顺序」。
- `copy-new` `⌘D` 复制到后面，回车新建空白页；新页没保存时能改字，不能写批注；用过的名字不再用。
- `mark` 整页、一块、表格一行标给谁看，双语两种语言一起标；标过的块有小标签；再标「都给」回到原样。
- `split` 两版分开写：这一块后面多一份，两份各标一类人；分出来的那份保存后才能改；正好两类人时才能用。
- `refuse` 不让做的都说原因：最后一页、某种版本一页不剩、存档用不了时删页、重名时做页面操作、缺一种语言的隐藏页取消隐藏、母版、图表里面、标记套着标记、退回撞名、保存时页的清单变了。
- `undo` 保存前 `⌘Z`、`⇧⌘Z`；保存后「历史」里撤，双语的标版本两种语言一起撤。

## How to get to it (user POV)

- 缩略图栏：点、`⌘` 点、`Shift` 点、拖；焦点在缩略图栏时按 `⌘A`、`⌘D`、`⌘↑`、`⌘↓`、回车、`Delete`、退格；右键菜单。
- 「开始」页签：「页」组（新建页、复制页、隐藏页）、「给谁看」组（都给、只给自己人、只给客户、两版分开写）。
- 右栏「格式」：什么都没选时列这一页的名字、给谁看、隐藏。
- 右栏「历史」（`⌘F`）：撤掉一条；存档的「退回 ▾」里「删掉的页 ▸」。

## Driving it with ego-browser

Preconditions:

- `doctor.sh <名字>` 退出码 0，`pages/` 没有改动。示范稿 6 页：cover、text、table、chart、group、backup，backup 是隐藏页。
- 缩略图坐标用下面这个，先滚到看得见再取，不然下半截的缩略图点不到：

  ```js
  const thumb = (n, fy) => ev(a => { const row = document.querySelectorAll("#sh-left .sh-th")[a[0] - 1]; row.scrollIntoView({ block: "center" }); const r = row.lastChild.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height * (a[1] == null ? 0.5 : a[1])]; }, [n, fy]);
  const thumbs = () => ev(() => [...document.querySelectorAll("#sh-left .sh-th")].map(r => r.querySelector("i").textContent + (r.classList.contains("off") ? "灰" : "") + ":" + r._s.getAttribute("data-page")).join(" "));
  ```

- **(a) 隐藏。** `await click(await thumb(3)); await click(await ribbon("隐藏页"));` 之后第 3 张带「灰」，`saveState()` 是「有 1 处没保存」。`await save();` 后 `03-table.html` 第一行是 `<!-- hidden -->`。`python3 -I skeleton/build.py --version external` 打的「页号」少一页。
- **(b) 删页和退回。** 点一张缩略图按 `Delete`，保存。`⌘F` 打开历史，点每个 `.sh-fold` 展开，找 `.sh-arch` 里写着「页面操作之前留的」那一行，点它的「退回 ▾」，`menuItem` 点「删掉的页 ▸」，再点两次「退回 <名字>」。页面自己刷新；`cmp` 退回的文件和删之前留的拷贝。
- **(c) 调顺序。** `dragTo(await thumb(4), await thumb(3, 0.1))` 把第 4 张拖到第 3 张前面。焦点在缩略图栏时 `key("Meta+ArrowDown")`。
- **(d) 标版本。** 页面上 `point()` 选中一块，`ribbon("只给客户")`；当前版本看不到它时选中清掉，`toast()` 是「已标成只给客户，按 V 切到对外、讲者能看到」。保存后 `git diff` 两种语言的那一块都多了 `data-for`。点着表格格子标，`data-for` 写在 `tr` 上。
- **(e) 两版分开写。** 在对内版选中一张卡片，`ribbon("两版分开写")`，直接按 `v` 切到对外，分出来的那份显示、原来那份不显示。保存后在对外版双击那份改字。
- **(f) 历史里撤。** 撤掉按钮可能在窗口下面，先 `scrollIntoView` 再取坐标。页面操作撤掉以后整页刷新，`toast()` 读到的是空的，看文件和缩略图。
- **(g) 别处改了稿子。** 页面上留着没保存的页面操作，另一边改文件，再保存。`ego-browser` 的输出等脚本跑完才出来，脚本里没法等 shell，所以在 shell 里先起一个后台任务 `(sleep 20; 改文件) &`，浏览器脚本里 `await wait(35000)` 再保存。

## Gotchas

- `open(n)` 打开第 n 页时，当前版本是 `localStorage` 里记着的那种。要固定从哪种版本开始，开头 `while (await ev(() => document.getElementById("verb").textContent) !== "对内") await key("v");`。
- prelude 里已经有 `menuItem`（按整段字认），自己再声明一个同名的会让整段脚本报语法错，报的是 await 不在 async 函数里。换个名字。
- 重跑 `launch.sh` 时旧服务没退干净会报「端口已经被别的程序占着」，脚本就停了、用的还是旧代码。先 `kill $(cat $VERIFY_HOME/<名字>/serve.pid)`，等端口空了再起。
- 「撤掉时的检查」要分两次保存才撞得到：一次保存里的取消隐藏和整页标版本是两条记录，单独撤掉一条才会让某种版本一页不剩。
- 退回撞名只在删页记录还在、而现在那一页和存档里的不一样时列在「删掉的页」里。
- 研讨稿的拷贝上验时，证据只留数字和按钮上的字，不留截图，日志里出现的页面名字换掉。
