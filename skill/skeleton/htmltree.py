import re
from html.parser import HTMLParser

WS = re.compile(r"[ \t\n\r\f]+")
VOID = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"}
# 开一个新的块时，前面没写结束标签的这些元素算是到此为止（浏览器也是这么读的）
BLOCKS = {"address", "article", "aside", "blockquote", "div", "dl", "fieldset", "figure", "footer", "form", "h1", "h2", "h3", "h4", "h5", "h6",
          "header", "hr", "main", "nav", "ol", "p", "pre", "section", "table", "ul"}
INLINE = {"a", "abbr", "b", "bdi", "bdo", "br", "cite", "code", "del", "dfn", "em", "i", "ins", "kbd", "mark", "q", "s", "samp", "small", "span",
          "strong", "sub", "sup", "time", "u", "var", "wbr"}
CONTAINERS = {"article", "aside", "div", "dl", "figure", "footer", "header", "main", "nav", "ol", "section", "table", "tbody", "tfoot", "thead", "tr", "ul"}
OPAQUE = {"math", "script", "style", "svg", "template"}
CELLS = {"td", "th"}


def norm(text):
    return WS.sub(" ", text).strip(" ")


class Node:
    def __init__(self, tag, attrs, start, open_end, raw, parent):
        self.tag, self.attrs, self.start, self.open_end, self.raw, self.parent = tag, attrs, start, open_end, raw, parent
        self.close_start = self.end = open_end
        self.children = []

    def text(self):
        return "".join(c if isinstance(c, str) else "" if c.is_notes() else c.text() for c in self.children)

    def walk(self):
        for c in self.children:
            if isinstance(c, Node):
                yield c
                yield from c.walk()

    def sig(self):
        return self.tag, tuple(sorted((k, v or "") for k, v in self.attrs if k not in ("data-e", "data-t")))

    def inlined_by_build(self):
        return any((v or "").startswith("assets/") for _, v in self.attrs)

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
        if n.tag in VOID or n.close_start == n.end or not (norm(n.text()) or n.tag in CELLS):
            return False
        inside = list(n.walk())
        if any(c.tag not in INLINE for c in inside):
            return False
        if any(c.inlined_by_build() for c in inside):
            return False
        return n.tag not in CONTAINERS or any(isinstance(c, str) and norm(c) for c in n.children)

    def notes(self):
        return [n for n in self.top.walk() if n.is_notes()] if self.top else []

    def inner(self, node):
        return self.text[node.open_end: node.close_start]

    def around(self, node):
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
        n = self.els[k]
        before, after = self.around(n)
        return {"e": k, "tag": n.tag, "text": norm(n.text()), "before": before[-30:], "after": after[:30]}

    def text_ranges(self, node, deep=True):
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
    sec = Section(section_text)
    out, pos = [], 0
    for k, n in enumerate(sec.els):
        cut = n.open_end - (2 if section_text[n.open_end - 2: n.open_end] == "/>" else 1)
        out.append(section_text[pos:cut].rstrip(" ") + f' data-e="{k}"' + (" data-t" if k in sec.units else ""))
        pos = cut
    return "".join(out) + section_text[pos:]
