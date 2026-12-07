import html.entities
import json
import re
import sys
import time
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "skill" / "skeleton"))
import build  # noqa: E402
import htmltree  # noqa: E402

SECTION = re.compile(r"<section\b.*?</section>", re.S)


def utf16(text):
    out, at = [0], 0
    for ch in text:
        at += 2 if ord(ch) > 0xFFFF else 1
        out.append(at)
    return out


def node(n, u):
    kids = [c if isinstance(c, str) else node(c, u) for c in n.children]
    return [n.tag, [[k, v] for k, v in n.attrs], u[n.start], u[n.open_end], u[n.close_start], u[n.end], n.raw, kids]


def marks(text, u):
    p = build._Marks(text)
    p.feed(text)
    p.close()
    return {"found": [[u[m.start], u[m.end], u[m.tag_end], m.value, m.tag] for m in sorted(p.found)], "unclosed": p.unclosed}


def section(text, a, b):
    u = utf16(text)
    sec = htmltree.Section(text)
    ranges = lambda deep: [[[u[x], u[y]] for x, y in sec.text_ranges(n, deep)] for n in ([sec.top] if sec.top else []) + sec.els]
    return {
        "span": [a, b],
        "els": [u[n.start] for n in sec.els],
        "units": sorted(sec.units),
        "unit": [htmltree.Section.is_unit(n) for n in sec.els],
        "sig": [[t, [list(p) for p in attrs]] for t, attrs in (n.sig() for n in sec.els)],
        "notes": [u[n.start] for n in sec.notes()],
        "at": [sec.at(k) for k in range(len(sec.els))],
        "around": [list(sec.around(n)) for n in sec.els],
        "deep": ranges(True),
        "shallow": ranges(False),
        "stamp": htmltree.stamp(text),
        "marks": marks(text, u),
    }


def guarded(fn):
    try:
        return fn()
    except Exception:
        return {"error": True}


def snapshot(text):
    u = utf16(text)
    return {
        "tree": guarded(lambda: node(htmltree.tree(text), u)),
        "marks": guarded(lambda: marks(text, u)),
        "sections": [guarded(lambda m=m: section(m.group(0), u[m.start()], u[m.end()])) for m in SECTION.finditer(text)],
    }


def time_once(texts):
    t0 = time.perf_counter()
    for t in texts:
        htmltree.tree(t)
        p = build._Marks(t)
        p.feed(t)
        p.close()
    print((time.perf_counter() - t0) * 1000)


if __name__ == "__main__":
    if sys.argv[1:] == ["entities"]:
        json.dump(html.entities.html5, sys.stdout, separators=(",", ":"), sort_keys=True)
    elif sys.argv[1:] == ["time"]:
        time_once(json.loads(sys.stdin.buffer.read().decode("utf-8")))
    else:
        texts = json.loads(sys.stdin.buffer.read().decode("utf-8"))
        sys.stdout.write(json.dumps([snapshot(t) for t in texts]))
