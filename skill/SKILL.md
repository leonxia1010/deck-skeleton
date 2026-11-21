---
name: deck-skeleton
description: HTML 演示稿（网页当 PPT 放）的骨架：一条命令新建稿子，一页一个文件拼成断网可放的单文件，自带翻页、触屏、全屏、中英切换、总览、能拖的出血线和母版、标题三种对齐、按数字画图表、审稿栏和新旧版对比，以及一套以后能转 PPT 的页面写法约定。新建 HTML 演示稿、html ppt、网页幻灯片、提案页、比稿稿子，或在用本骨架建的稿子（目录里有 skeleton/VERSION）里写页面、拼装、收审稿意见、升级骨架时使用。不管故事线、文案和视觉风格。
---

# deck-skeleton

管四件事：新建稿子、把页面拼成成品、规定页面怎么写、收审稿意见。放映和审稿功能都在骨架里，新稿子不用再写。

## 命令

```sh
# 新建稿子（目录必须不存在或是空的）。双语稿加 --langs zh-Hans,en
python3 -I ${CLAUDE_SKILL_DIR}/scripts/new_deck.py <稿子目录> --title "标题"

# 拼工作版 index.html（在稿子目录里跑；带出血线和审稿栏）
python3 -I skeleton/build.py

# 拼交付版（不带出血线、审稿栏、旧版对比），文件名取 deck.json 的 output，没填就用目录名
python3 -I skeleton/build.py --final

# 把稿子的骨架换成本技能当前的版本（只换 skeleton/）
python3 -I ${CLAUDE_SKILL_DIR}/scripts/new_deck.py --upgrade <稿子目录>
```

## 写页面之前

先读 `references/page-conventions.md`。它规定一页的结构、出血线、标题对齐、文字和表格的写法、图表怎么只写一份数字、编组标记。照着写，以后转 PPT 不用返工。

## 做稿子的规矩

- 页面写在 `pages/`，版式和配色写在 `theme.css`，图片和字体放 `assets/`，设置在 `deck.json`。
- 新稿子自带六页示范页。看懂写法后，写自己的页面前把示范页、`theme.css` 里的示范样式、`assets/mark.svg` 都删掉，并改掉 `deck.json` 的 `favicon`。`theme.css` 里的 `.cover .mark`、`.num`、`.cap`、`.src` 和图表容器的样式留着，`.cover .mark` 换成自己的 logo 文件。
- `deck.json` 的 `output` 是交付版的文件名，带 `.html`；留空就用目录名。`index.html` 和交付版都提交进稿子的 git。
- `skeleton/` 不手改。骨架有问题，告诉用户去骨架的开发仓库改。
- 每改一轮就拼一次，拼完打开到改的那一页给用户看：`index.html#页号`。其他语言是 `#页号/en`。
- 拼装输出里的「注意」和报错要处理完再交。
- 稿子目录是独立的 git 仓库。试大改动之前先提交，不行就还原。
- 放映快捷键在页面上按 `?` 看。
- 每页都有的东西（每页一行字、留存稿的 logo 落款）写进 `master.html`，不要在每页重复写，也不要用伪元素。写法见页面写法约定的「母版」一节。
- logo 默认只放封面左上和结束页，内页不放；比稿不放客户 logo，客户名写成字。按场景怎么放，见页面写法约定的「logo」一节。
- 用户想自己调母版：起 `skeleton/serve.py`，让他按 `M` 进母版视图拖。位置写进 `deck.json` 的 `master`，以它为准。
- 用户想自己调出血线：起 `skeleton/serve.py`，让他按 `G` 后直接拖线。位置写进 `deck.json` 的 `grid`，以它为准，这之后不要再在 `theme.css` 里改同名变量。

## 收审稿意见

1. 在稿子目录里后台起服务：`python3 -I skeleton/serve.py`。手机、平板也要看就加 `--lan`。
2. 把它打印的地址给用户（默认 `http://127.0.0.1:8765/#页号`）。用户按 `C` 打开审稿栏：按页打标、写本页意见、划选文字或点选元素打标记、写整体意见。
3. 用户说看完了，读 `review/review.md`。里面只有还没处理的意见，每条标记后面有编号。
4. 逐条改 `pages/` 和 `theme.css`。每处理完一条标记，把它的编号加进 `review/done.json`（一个字符串数组，如 `["mabc123"]`）。`review/comments.json` 由页面写，不要手改。本页意见和整体意见没有编号，处理完告诉用户，由用户自己清。
5. 重拼。用户开着的页面会自己刷新，停在原来那页，处理完的标记变灰。

- **新旧版对比**：把 `deck.json` 的 `compare` 填成稿子 git 里的一个标签或提交（如 `"v2"`），重拼。用户按 `Tab` 在同一页切换新旧版，在审稿栏里逐页选用哪一版，选择会写进 `review.md`。对比完把 `compare` 清空。
- **稿子发给别人收意见**：发工作版 `index.html`。对方双击打开，按 `C` 写意见，点「复制全部意见」把文字发回来。
- **意见按页面名字存**。调顺序不影响，改页面文件名（数字后面那段）会让那页的意见对不上。
- 测试时不要清浏览器的存储（`localStorage.clear()` 之类）。本地网页共用一个存储，会清掉用户别的稿子里的意见。

## 这一版没有的

PDF、逐页截图、转 PPT 还没做。用户要这些时如实说，不要临时往稿子里手写一套。
