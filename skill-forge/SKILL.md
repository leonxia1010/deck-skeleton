---
name: deck-forge
description: forge 版演示稿骨架：稿子写成 forge（JSON），网页和 PPTX 从同一份源画出来，所以两边对得上。一条命令新建稿子，拼成断网可放的单文件，自带翻页、触屏、全屏、中英切换、总览、按版本看、讲者备注和讲者视图、批注，一条命令转成 PPTX、PDF、发出去的网页，还能查字有没有超出框。新建 forge 版演示稿，或在用本骨架建的稿子（目录里有 deck.forge 和 skeleton/VERSION）里写页面、拼装、收审稿意见、转 PPT、升级骨架时使用。不管故事线、文案和视觉风格。
---

# deck-forge

管五件事：新建稿子、把 forge 页面拼成网页、规定 forge 页面怎么写、收审稿意见、转成 PPTX 和 PDF。放映和审稿功能都在骨架里，新稿子不用再写。

这一版能看、放映、写批注。在本机开着本地服务时，还能在页面上改字、拖动、换图、删块，按 M 进母版视图改母版和版式，新建、复制、删除版式，给版式改名。加删页还没有，这些都直接改 forge 文件。

## 命令

命令都用 Bun 跑（要 1.4.5 或更新，没装就 `brew install bun`）。新建稿子还要 git，查版面和转 PDF 还要 Chrome。

```sh
# 新建稿子（目录必须不存在或是空的）。示范稿是中英双语；只要中文加 --langs zh
bun ${CLAUDE_SKILL_DIR}/skeleton/cli.js new <稿子目录> --title "标题"

# 拼工作版 index.html（在稿子目录里跑）：全部语言、全部版本、讲稿、批注都在里面
bun skeleton/cli.js build

# 拼对外版，发客户用：不带只给自己人的页和块，不带讲稿，不带批注。文件名取 deck.json 的 output，没填就用目录名
bun skeleton/cli.js build --final

# 拼讲者版：页面和对外版一样，加上讲稿。文件名加 -presenter
bun skeleton/cli.js build --presenter

# 拼别的版本：internal 是对内版，或 deck.json 的 versions 里自己加的。文件名加 -版本名
bun skeleton/cli.js build --version internal

# 本地服务：看稿、写批注；在这台电脑上打开时能双击改字，保存才写进 forge 文件。改了 forge 文件不用再拼，开着的页面自己重拼、刷新
bun skeleton/cli.js serve

# 查版面：字超出自己的框（报页、块 id、超出多少）、字压着字、字超出画布、字号太小。只报不改，要本机有 Chrome
bun skeleton/cli.js check

# 转 PPTX：一种语言一个文件，放在稿子目录。只出一种加 --lang en，换位置加 -o
bun skeleton/cli.js pptx

# 讲者版 PPTX：讲稿放进每页的备注栏，文件名加 -presenter。只给自己人
bun skeleton/cli.js pptx --presenter

# 转 PDF：参数和 pptx 一样，每页是 PPT 宽屏大小，字能选能搜。PDF 里没有讲稿
bun skeleton/cli.js pdf

# 导入客户的 PPT 模板：母版和版式搬进 deck.forge，打印搬了什么、哪些成了原件。导入过再跑，先列出会换掉什么，加 --replace 才换
bun skeleton/cli.js import-template assets/tpl/模板.pptx

# 整理 forge 文件的排法，补上缺的块 id
bun skeleton/cli.js fmt

# 把稿子的骨架换成本技能当前的版本（只换 skeleton/）。先停掉这份稿子在跑的本地服务
bun ${CLAUDE_SKILL_DIR}/skeleton/cli.js upgrade <稿子目录>
```

`build`、`pptx`、`pdf`、`check`、`fmt` 会顺手给没写 id 的块补上 id，并打印补在了哪个文件。

## 写页面之前

先读 `references/forge-conventions.md`。它规定文件怎么放、块怎么写、颜色和字号怎么引用名字、页码、双语、讲稿、母版和版式、客户模板。示范稿就是照它写的。

## 做稿子的规矩

- 页面写在 `pages/`，一页一个 `.forge` 文件。全稿共用的尺寸、语言、主题色、样式名、参考线、母版、版式写在 `deck.forge`。标题、版本、导出名、客户模板写在 `deck.json`。图片放 `assets/`。
- 新稿子自带五页示范页。看懂写法后，写自己的页面前把示范页和 `assets/logo.svg` 换掉，改掉 `deck.forge` 的主题色和母版。
- `skeleton/` 不手改。骨架有问题，告诉用户去骨架的开发仓库改。
- 每改一轮就拼一次，拼完打开到改的那一页给用户看：`index.html#页号`。其他语言是 `#页号/en`。开着 `serve` 时不用拼，页面自己刷新。
- 拼装输出里的「注意」和报错要处理完再交。
- 写完或改完字以后跑 `bun skeleton/cli.js check`。框是固定的，和 PowerPoint 一样：字多了会露到框外面，下面的东西不会让开。报出来的「字超出自己的框」要改完再交：删字、缩字号，或把框改大并挪开下面的块。双语稿两种语言都会查。
- 稿子目录是独立的 git 仓库。试大改动之前先提交，不行就还原。
- 放映快捷键在页面上按 `?` 看。
- **讲稿**写在每种语言的 `notes` 里。放映时按 `N` 看这页的讲稿，按 `P` 开讲者视图（第二个窗口：讲稿、下一页、计时，两个窗口一起翻页）。
- **写了讲稿的稿子，工作版 `index.html` 和讲者版只给自己人**：两个文件里都有讲稿，按 `N` 就能看到。`serve --lan` 开的地址也是工作版。发给客户的只用 `--final` 拼的对外版。
- **分版本**：默认能出对内、对外、讲者三种。只给自己人看的页、块、讲稿，加 `"for": ["internal"]`。工作版装着全部内容，按 `V` 换着看每种版本，页码跟着变。发出去的文件一种版本一个，别的版本的内容不进它的源码。用户说「这页（这块、这句讲稿）只给自己人看」时，照这个标，不要另拷一份稿子去删。
- 按 `G` 显示 `deck.forge` 里的参考线。这一版拖不动，要改就改 `deck.forge` 的 `guides`。

## 收审稿意见

1. 在稿子目录里后台起服务：`bun skeleton/cli.js serve`。手机、平板也要看就加 `--lan`。
2. 把它打印的地址给用户（默认 `http://127.0.0.1:8765/#页号`）。用户按 `C` 写批注：点页面上一块、拖一个框，或在右栏「批注」里对整份稿子说一句。一条批注是一串对话，页面上有图钉。
3. 用户说看完了，读 `review/review.md` 和 `review/changes.md`。`review.md` 里只有还等着回的批注，每条带编号、挂在哪（`块 c1-body「那一块的原文」`、一块区域的位置，或整页）和整串对话。`块` 后面是块的 id，到那一页的 forge 文件里按 id 找。`changes.md` 是用户在页面上直接改的字，见下面。
4. 逐条改 forge 文件。改字、改位置都在原来那块上改，id 不动，批注才挂得住。每处理完一条，在 `review/replies.json` 里这条的编号下回一句怎么改的：`{"mabc123": [{"by": "AI", "ts": "2026-01-01T09:00:00Z", "text": "标题缩成一行了"}]}`。这个文件只由改稿的人写，页面只读它。`review/comments.json` 和 `review/review.md` 由页面写，不要手改。解不解决由用户在页面上点。
5. 开着 `serve` 时不用拼：页面每秒看一次源文件，变了就重拼、刷新，停在原来那页，批注还在。没开服务时跑一次 `build`。

- **动 forge 文件之前先读 `review/changes.md`**。里面是用户在页面上改的字（双击改字、全部替换），已经写进 forge 文件了，不要再改一遍，也不要改回去。「待同步」一节是只改了一种语言的地方：按块 id 把别的语言跟着改好，再把编号加进 `review/done.json`（如 `["c1a2b3"]`）。标着「这一块后来又改过」的，以文件里现在的为准。母版和版式的改动列在「母版」「版式 内页」这样的小节里；页面换了版式记成「换版式」；网页上给版式改了名记成「版式改名」，`deck.forge` 和用它的页面已经换成新名字了；新建、复制、删除版式记成「新建版式」「复制版式」「删除版式」，写着名字。`review/changes.json` 由服务写，不要手改。
- 用户在页面上加粗、上标、加链接、换主题色，写进去的是那一段的 `runs`：加粗是 `st` 里的 `bold`，上标是 `baseline`，链接是 `href`，颜色是 `st` 里的 `#主题色名`。改这一块时把这些留着。
- **批注按块 id 存**。改了字、挪了位置，批注还挂在那一块上。那一块删了，图钉挪到页面右上角，右栏里标着「找不到原位置」。
- **意见按页面名字存**。调顺序不影响，改页面文件名（数字后面那段）会让那页的意见对不上。
- **稿子发给别人收意见**：发工作版 `index.html`。对方双击打开，按 `C` 写批注，在右栏「批注」的「⋯」里点「复制全部批注」把文字发回来。稿子里写了讲稿时，工作版不发给客户。
- 测试时不要清浏览器的存储（`localStorage.clear()` 之类）。本地网页共用一个存储，会清掉用户别的稿子里的意见。

## 转 PPT

1. 转之前先跑一次 `check`，把字超出框的改完。
2. 有客户或公司的 PPT 模板时，先跑 `bun skeleton/cli.js import-template 模板.pptx`。模板的母版和版式搬进 `deck.forge`，每页用哪个版式写在页面的 `layout` 上。
3. 跑 `bun skeleton/cli.js pptx`，看打印的「注意」。没有「注意」才算转干净。
4. 讲的人要在 PowerPoint 里看讲稿时，另转一份 `--presenter`。只给自己人。
5. 交之前在 PowerPoint 里打开看一眼。

## 这一版没有的

加删页、隐藏页、标版本，存档和退回，新旧版对比，导出对话框，拖参考线。用户要这些时如实说是下一阶段的事，现在改 forge 文件。
