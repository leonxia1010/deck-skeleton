---
name: deck-skeleton
description: HTML 演示稿（网页当 PPT 放）的骨架：一条命令新建稿子，一页一个文件拼成断网可放的单文件，自带翻页、触屏、全屏、中英切换、总览、能拖的出血线和母版、标题三种对齐、按数字画图表、审稿栏和新旧版对比、讲者备注和讲者视图，一条命令转成可编辑的 PPTX，以及一套页面写法约定。新建 HTML 演示稿、html ppt、网页幻灯片、提案页、比稿稿子，或在用本骨架建的稿子（目录里有 skeleton/VERSION）里写页面、拼装、收审稿意见、转 PPT、升级骨架时使用。不管故事线、文案和视觉风格。
---

# deck-skeleton

管五件事：新建稿子、把页面拼成成品、规定页面怎么写、收审稿意见、转成可编辑的 PPTX。放映和审稿功能都在骨架里，新稿子不用再写。

## 命令

```sh
# 新建稿子（目录必须不存在或是空的）。双语稿加 --langs zh-Hans,en
python3 -I ${CLAUDE_SKILL_DIR}/scripts/new_deck.py <稿子目录> --title "标题"

# 拼工作版 index.html（在稿子目录里跑；带出血线和审稿栏）
python3 -I skeleton/build.py

# 拼对外版，发客户用（不带出血线、审稿栏、旧版对比、讲者备注，也不带只给自己人的内容），文件名取 deck.json 的 output，没填就用目录名
python3 -I skeleton/build.py --final

# 拼讲者版：页面和对外版一样，加上讲者备注，给讲的人用。文件名是 output 后面加 -presenter（如 deck-presenter.html）
python3 -I skeleton/build.py --presenter

# 拼别的版本：internal 是对内版（全部内容加讲稿），或 deck.json 的 versions 里自己加的。文件名加 -版本名
python3 -I skeleton/build.py --version internal

# 转成可编辑的 PPTX：一种语言一个文件，放在稿子目录。只出一种加 --lang en，换位置加 -o
python3 -I skeleton/topptx.py

# 转讲者版 PPTX：讲稿放进每页的备注栏，文件名加 -presenter。只给自己人
python3 -I skeleton/topptx.py --presenter

# 转别的版本的 PPTX，文件名加 -版本名
python3 -I skeleton/topptx.py --version internal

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
- **讲者备注**写在每种语言的 `<section>` 里，用 `<aside class="notes">`，写法见页面写法约定的「讲者备注」一节。放映时按 `N` 看这页的讲稿，按 `P` 开讲者视图（第二个窗口：讲稿、下一页、计时，两个窗口一起翻页）。
- **写了讲稿的稿子，工作版 `index.html` 和讲者版只给自己人**：两个文件的源码里都有讲稿，按 `N` 就能看到。`serve.py --lan` 开的地址也是工作版。发给客户的只用 `--final` 拼的对外版，对外版一个讲稿的字都不带。
- **分版本**：同一份稿子默认能出对内、对外、讲者三种。只给自己人看的页、块、几个字、讲稿段落，按页面写法约定的「版本」一节标 `<!-- for: internal -->` 或 `data-for="internal"`；同一个位置两版写得不一样就写两份各标各的。工作版装着全部内容，按 `V` 换着看每种版本。发出去的文件一种版本一个，别的版本的内容不进它的源码。用户说「这页（这段、这个数）只给自己人看」「客户版不要这个」时，照这个标，不要另拷一份稿子去删。
- 用户想自己调母版：起 `skeleton/serve.py`，让他按 `M` 进母版视图拖。位置写进 `deck.json` 的 `master`，以它为准。
- 用户想自己调出血线：起 `skeleton/serve.py`，让他按 `G` 后直接拖线。位置写进 `deck.json` 的 `grid`，以它为准，这之后不要再在 `theme.css` 里改同名变量。

## 收审稿意见

1. 在稿子目录里后台起服务：`python3 -I skeleton/serve.py`。手机、平板也要看就加 `--lan`。
2. 把它打印的地址给用户（默认 `http://127.0.0.1:8765/#页号`）。用户按 `C` 打开审稿栏：按页打标、写本页意见、划选文字或点选元素打标记、写整体意见。
3. 用户说看完了，读 `review/review.md`。里面只有还没处理的意见，每条标记后面有编号。
4. 逐条改 `pages/` 和 `theme.css`。每处理完一条标记，把它的编号加进 `review/done.json`（一个字符串数组，如 `["mabc123"]`）。`review/comments.json` 由页面写，不要手改。本页意见和整体意见没有编号，处理完告诉用户，由用户自己清。
5. 重拼。用户开着的页面会自己刷新，停在原来那页，处理完的标记变灰。

- **新旧版对比**：把 `deck.json` 的 `compare` 填成稿子 git 里的一个标签或提交（如 `"v2"`），重拼。用户按 `Tab` 在同一页切换新旧版，在审稿栏里逐页选用哪一版，选择会写进 `review.md`。对比完把 `compare` 清空。
- **稿子发给别人收意见**：发工作版 `index.html`。对方双击打开，按 `C` 写意见，点「复制全部意见」把文字发回来。稿子里写了讲稿时，工作版不发给客户，先问用户：要么把讲稿删掉再拼工作版，要么只发交付版、意见让客户直接说。
- **意见按页面名字存**。调顺序不影响，改页面文件名（数字后面那段）会让那页的意见对不上。
- 测试时不要清浏览器的存储（`localStorage.clear()` 之类）。本地网页共用一个存储，会清掉用户别的稿子里的意见。

## 转 PPT

1. 转之前先拼一次，把拼装的「注意」处理完。
2. 有客户或公司的 PPT 底版时，在 `deck.json` 的 `pptx` 里写底版、每页用哪个版式、参考线，写法见页面写法约定的「转 PPTX」。写了底版，母版里的 logo 这类东西交给底版的版式，不画到页上。
3. 跑 `python3 -I skeleton/topptx.py`。要本机有 Chrome 和 pptx-forge（`--forge` 指它的目录，或设环境变量 `PPTX_FORGE`）。找不到时如实告诉用户缺哪样。
4. 看命令打印的「注意」：哪些变成了图片、哪些和网页不完全一样、哪段字被形状盖住了。要能改的，按提示换写法再转。校验没过的不交。
5. 讲的人要在 PowerPoint 里看讲稿时，另转一份 `--presenter`。讲者版带讲稿，只给自己人；给客户的是不加 `--presenter` 的那份。自己人要带内部内容的 PPT 时转 `--version internal`。
6. 交之前在 PowerPoint 里打开看一眼。LibreOffice 没有微软雅黑这类字体，折行和网页对不上，不能拿它判断对不对。

## 这一版没有的

PDF、逐页截图还没做。转 PPT 时横条图、堆叠图是图片，上标下标按普通字放，标题是文本框不是标题占位符。用户要这些时如实说，不要临时往稿子里手写一套，也不要在转出来的 pptx 上另外打补丁。
