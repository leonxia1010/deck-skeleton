# deck-skeleton 验证清单

这个目录是验证 deck-skeleton 用户可见行为的依据。先读这一份，再照对应功能那一份操作。

## 起点

- 用 `launch.sh <名字> <端口>` 起一份验证用的示范稿，`doctor.sh <名字>` 退出码是 0。
- 示范稿是中英双语，页号：1 封面、2 文字、3 表格、4 图表、5 卡片。
- 每一份功能说明都从「刚起好、`pages/` 没有改动」开始。上一轮留了改动就重新起一份（换个名字），不要在脏稿子上接着验。
- 只操作这次验证起的稿子。

## 操作的规矩

- 每段脚本接在 `$VERIFY_HOME/<名字>/prelude.js` 后面，交给 `ego-browser nodejs`，输出用 `tee` 存进证据目录。写法见上一层的 `SKILL.md`。
- 认东西用选择器和 class（`.slide.on`、`.sh-sel`、`.ed-cur`、`.sh-save`、`#toast`），不用写死的坐标。坐标只从 `point()`、`handle()` 拿。
- 每段脚本最后调 `done()`。
- 改了骨架代码就重跑 `launch.sh`，再跑 `doctor.sh`。

## 证明和没验的怎么报

- 记下动作和动作之后的状态，不只是最后一张图。
- 改动类的证明要有保存以后的 `git diff`。
- 撤销类的证明要做到再保存以后 `git diff` 为空。
- `errors()` 不是 `[]` 就算没过。
- 走不通的入口照实报：试了什么命令、卡在哪个前提上。不要拿另一个入口的结果顶替。

## 每份功能说明的格式

开头一个标题加一段话，说用户看得见的行为。后面四节，顺序固定：

1. `Sub-features`：每个行为一个短名字，一行。
2. `How to get to it (user POV)`：用户能从哪些地方进来。
3. `Driving it with ego-browser`（命令行功能是 `Driving it with the shell`）：先写 `Preconditions:`，再一条一条写「用户做什么、跑什么、看到什么」。
4. `Gotchas`：会白费功夫或者让结果不作数的坑。

## 功能

| 文件 | 功能 |
| --- | --- |
| `edit-text.md` | 在页面上改字、保存、撤销 |
| `drag-resize.md` | 拖位置、改大小 |
| `move-alone-fill.md` | 单独动框里的一样东西、换填充 |
| `select-many.md` | Shift 点、拉框多选，一起拖、一起删、对齐，拖的时候吸附，删整块，有图表的页面上删和存 |
| `add-remove-items.md` | 加删列表项，调顺序 |
| `replace-image.md` | 换图 |
| `check-layout.md` | 查版面（命令行） |
| `pages-and-versions.md` | 缩略图栏里隐藏、删、退回、调顺序、复制、新建页，页和块标给谁看，两版分开写 |

还没写进清单的：加删表格行、批注、改动历史和全部替换、存档和退回、母版视图和出血线、放映和讲者视图、中英切换、出各版本的文件、转 PPT。要验这些，先照上面的格式补一份。
