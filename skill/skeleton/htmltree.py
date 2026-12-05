"""把一段 HTML 读成树，每个元素记着它在这段文字里的位置。build.py（给元素打编号）和 edit.py（找到要改的那一段）共用。
稿子里不要改这个文件。

元素的编号：一个 <section> 里的元素按出现的先后从 0 数，<section> 自己不算，讲稿块（<aside class="notes">）和它里面的不算。
拼工作版时把这个编号写在元素上（data-e），页面靠它告诉服务改的是哪一个。两边用的是这里的同一段代码，所以数出来一样。

一段字：里面只有字和行内标签的元素，页面上双击就能改的最小单位。拼工作版时在它上面写 data-t，页面不用自己判断。
"""
import re
from html.parser import HTMLParser

WS = re.compile(r"[ \t\n\r\f]+")  # 和 edit.js 的 norm() 一样：只折 HTML 的空白，全角空格、不换行空格照留
VOID = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"}
# 开一个新的块时，前面没写结束标签的这些元素算是到此为止（浏览器也是这么读的）
BLOCKS = {"address", "article", "aside", "blockquote", "div", "dl", "fieldset", "figure", "footer", "form", "h1", "h2", "h3", "h4", "h5", "h6",
          "header", "hr", "main", "nav", "ol", "p", "pre", "section", "table", "ul"}
# 行内标签。一段字里面只能有这些
INLINE = {"a", "abbr", "b", "bdi", "bdo", "br", "cite", "code", "del", "dfn", "em", "i", "ins", "kbd", "mark", "q", "s", "samp", "small", "span",
          "strong", "sub", "sup", "time", "u", "var", "wbr"}
# 用来装别的块的标签：自己直接带着字才算一段字，不然往里找（一排标签各改各的，不连成一段）
CONTAINERS = {"article", "aside", "div", "dl", "figure", "footer", "header", "main", "nav", "ol", "section", "table", "tbody", "tfoot", "thead", "tr", "ul"}
# 这些里面的东西不在页面上改
OPAQUE = {"math", "script", "style", "svg", "template"}


def norm(text):
    return WS.sub(" ", text).strip(" ")


class Node:
    """一个元素。start..open_end 是开始标签，close_start..end 是结束标签（没写结束标签时两个数相等）。"""

    def __init__(self, tag, attrs, start, open_end, raw, parent):
        self.tag, self.attrs, self.start, self.open_end, self.raw, self.parent = tag, attrs, start, open_end, raw, parent
        self.close_start = self.end = open_end
        self.children = []  # Node 或 str（一段字）

    def text(self):
        return "".join(c if isinstance(c, str) else c.text() for c in self.children)

    def walk(self):
        for c in self.children:
            if isinstance(c, Node):
                yield c
                yield from c.walk()

    def sig(self):
        """认「是不是原来就有的那个元素」用：标签加属性。页面上才有的编号不算。"""
        return self.tag, tuple(sorted((k, v or "") for k, v in self.attrs if k not in ("data-e", "data-t")))

    def classes(self):
        return (dict(self.attrs).get("class") or "").split()

    def is_notes(self):
        return self.tag == "aside" and "notes" in self.classes()


class _Tree(HTMLParser):
    def __init__(self, text):
        super().__init__(convert_charrefs=True)
        self.src = text
        self.lines = [0] + [m.end() for m in re.finditer("\n", text)]
        self.root = Node("", [], 0, 0, "", None)
        self.root.end = self.root.close_start = len(text)
        self.cur = self.root

    def here(self):
        line, col = self.getpos()
        return self.lines[line - 1] + col

    def shut(self, node, at_start, at_end):
        node.close_start, node.end = at_start, at_end
        self.cur = node.parent

    def implied(self, tag, pos):
        """开 tag 之前，把按规矩该结束的元素结束掉：li 遇到下一个 li，p 遇到下一个块，格子遇到下一个格子或下一行。"""
        def nearest(names, stop):
            n = self.cur
            while n is not self.root and n.tag not in stop:
                if n.tag in names:
                    return n
                n = n.parent
            return None

        target = None
        if tag == "li":
            target = nearest({"li"}, {"ul", "ol"})
        elif tag in ("td", "th"):
            target = nearest({"td", "th"}, {"tr", "table"})
        elif tag == "tr":
            target = nearest({"tr"}, {"table", "tbody", "thead", "tfoot"})
        elif tag in BLOCKS and self.cur.tag == "p":
            target = self.cur
        while target and self.cur is not target.parent:
            self.shut(self.cur, pos, pos)

    def handle_starttag(self, tag, attrs):
        pos = self.here()
        self.implied(tag, pos)
        raw = self.get_starttag_text()
        node = Node(tag, attrs, pos, pos + len(raw), raw, self.cur)
        self.cur.children.append(node)
        if tag not in VOID:
            self.cur = node

    def handle_startendtag(self, tag, attrs):
        pos = self.here()
        raw = self.get_starttag_text()
        self.cur.children.append(Node(tag, attrs, pos, pos + len(raw), raw, self.cur))

    def handle_endtag(self, tag):
        if tag in VOID:
            return
        n = self.cur
        while n is not self.root and n.tag != tag:
            n = n.parent
        if n is self.root:
            return  # 多出来的结束标签，浏览器也不理
        pos = self.here()
        end = self.src.index(">", pos) + 1
        while self.cur is not n:
            self.shut(self.cur, pos, pos)
        self.shut(n, pos, end)

    def handle_data(self, data):
        self.cur.children.append(data)

    def close(self):
        super().close()
        while self.cur is not self.root:
            self.shut(self.cur, len(self.src), len(self.src))


def tree(text):
    p = _Tree(text)
    p.feed(text)
    p.close()
    return p.root


class Section:
    """一个 <section>…</section> 的源码读成树。els 是带编号的元素（下标就是编号），units 是其中算「一段字」的编号。"""

    def __init__(self, text):
        self.text = text
        self.top = next((c for c in tree(text).children if isinstance(c, Node)), None)
        self.els = list(self._numbered(self.top)) if self.top else []
        self.index = {id(n): k for k, n in enumerate(self.els)}
        self.units = set(self._units(self.top)) if self.top else set()

    def _numbered(self, node):
        for c in node.children:
            if isinstance(c, Node) and not c.is_notes():
                yield c
                yield from self._numbered(c)

    def _units(self, node):
        for c in node.children:
            if not isinstance(c, Node) or c.is_notes() or c.tag in OPAQUE:
                continue
            if self.is_unit(c):
                yield self.index[id(c)]
            else:
                yield from self._units(c)

    @staticmethod
    def is_unit(n):
        if n.tag in VOID or n.close_start == n.end or not norm(n.text()):  # 没写结束标签的不知道它到哪为止
            return False
        inside = list(n.walk())
        if any(c.tag not in INLINE for c in inside):
            return False
        if any((v or "").startswith("assets/") for c in inside for _, v in c.attrs):  # 拼的时候会换成内嵌数据，页面交回来的认不出
            return False
        return n.tag not in CONTAINERS or any(isinstance(c, str) and norm(c) for c in n.children)

    def notes(self):
        return [n for n in self.top.walk() if n.is_notes()] if self.top else []

    def inner(self, node):
        return self.text[node.open_end: node.close_start]

    def around(self, node):
        """这个元素前面、后面的字（讲稿不算），折过空白。认「是不是原来那一个」时用。"""
        before, after, seen = [], [], False

        def go(n):
            nonlocal seen
            for c in n.children:
                if isinstance(c, str):
                    (after if seen else before).append(c)
                elif c is node:
                    seen = True
                elif not c.is_notes():
                    go(c)

        go(self.top)
        return norm("".join(before)), norm("".join(after))

    def at(self, k):
        """第 k 个元素的位置信息，和页面交来的是同一组：编号、标签、里面的字、前面和后面各一小段字。"""
        n = self.els[k]
        before, after = self.around(n)
        return {"e": k, "tag": n.tag, "text": norm(n.text()), "before": before[-30:], "after": after[:30]}

    def text_ranges(self, node, deep=True):
        """这个元素里面是字的那些区间（在这段源码里的起止位置），标签不算。deep=False 只要直接在它里面的。"""
        out, pos = [], node.open_end
        for c in node.children:
            if isinstance(c, Node):
                out.append((pos, c.start))
                if deep and c.tag not in OPAQUE:
                    out += self.text_ranges(c)
                pos = c.end
        out.append((pos, node.close_start))
        return [(a, b) for a, b in out if b > a]


def stamp(section_text):
    """给每个元素的开始标签加上 data-e="编号"，算一段字的再加 data-t。只在拼工作版时用。"""
    sec = Section(section_text)
    out, pos = [], 0
    for k, n in enumerate(sec.els):
        cut = n.open_end - (2 if section_text[n.open_end - 2: n.open_end] == "/>" else 1)
        out.append(section_text[pos:cut].rstrip(" ") + f' data-e="{k}"' + (" data-t" if k in sec.units else ""))
        pos = cut
    return "".join(out) + section_text[pos:]
