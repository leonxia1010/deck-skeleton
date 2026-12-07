# 查版面（命令行）

`bun skeleton/cli.js check` 用本机的 Chrome 把每一页、每种语言量一遍，报出哪两块字叠住、哪一块超出内容区下沿或左右出血线、哪一块里面的东西比框大、哪一块整个在页面外面、哪一块没写位置。只报不改。

## Sub-features

- `check-clean` 示范稿原样时报 0 处。
- `check-overlap` 两块字叠住时点名这两块。
- `check-bleed` 改了左右出血线以后，用像素写宽度的块报「超出左右出血线」，写 `width:100%` 的不报。
- `check-loose` 直接散放在内容区里的块报「没写位置」。

## How to get to it (user POV)

- 在稿子目录里跑 `bun skeleton/cli.js check`。只查一种语言加 `--lang en`。

## Driving it with the shell

Preconditions:

- 用 `launch.sh <名字> <端口>` 起了一份示范稿，`R=$VERIFY_HOME/<名字>`。这个功能不用浏览器脚本，也不用本地服务在跑。
- 本机有 Chrome。

- **原样。** `(cd $R/deck && bun skeleton/cli.js check)`。输出只有一行「版面查完：没有叠住、超出、没写位置的」。
- **叠住。** 把 `pages/02-text.html` 中文那一版列表的 `top:240px` 改成 `top:120px` 再跑。输出有一行以「注意，text（zh-Hans）：」开头、以「叠在一起了」结尾，点名文本框和列表；没有 `text（en）` 的行。
- **出血线。** 把文件改回去，在 `deck.json` 里加 `"grid": {"bleed-x": 160}` 再跑。输出 4 行「超出左右出血线」：`group` 页的第三张卡片和 `chart` 页的第二个图表，中英各一次。文字页、表格页不报。
- **没写位置。** 去掉 `pages/03-table.html` 中文那一版 `<table>` 上的 `style` 再跑。输出有一行「没写位置，跟着内容区排」。
- **Proof.** 每次的输出存成 `check-layout-<哪一种>.txt`，连同当时的 `git -C $R/deck diff` 一起放进证据目录。2026-12-06 换了点法以后在新建的示范稿上把四种都重跑了一遍，输出和上面写的一样。

## Gotchas

- 查出问题退出码也是 0。只有 `--lang` 给了稿子里没有的语言、或者找不到 Chrome 时是 1。判断有没有问题看最后一行「版面查完：N 处要看」，不看退出码。2026-12-06 在示范稿上把中文第 2 页列表的 `top:240px` 改成 `120px`，报一行 text（zh-Hans）叠住，`版面查完：1 处要看`，退出码 0。

- 没有 Chrome 时这条命令直接报找不到 Chrome。那是环境问题，不是功能坏了。
- 它只看字、表格、图表之间有没有叠住。字压在图上不报，这是有意的。
- 行高很紧的大标题，字的墨迹会比行高高出一点。溢出不到半个字高不算「比框大」。
- 拼装会往标准错误里打字体子集化的提示（`… NOT subset; don't know how to subset; dropped`）。只读标准输出里「注意，」开头的行。
- 改 `deck.json` 和 `pages/` 是在验证用的稿子里改，不是在仓库的 `skill/template/` 里改。
