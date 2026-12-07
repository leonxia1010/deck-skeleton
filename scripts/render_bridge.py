import hashlib
import json
import sys
import zipfile
from pathlib import Path

sys.dont_write_bytecode = True
from lxml import etree  # noqa: E402
from pptx_forge.renderer import render_files  # noqa: E402

PARSER = etree.XMLParser(remove_blank_text=True, resolve_entities=False)
FIELD = "{http://schemas.openxmlformats.org/drawingml/2006/main}fld"
TIMES = {
    "{http://purl.org/dc/terms/}created",
    "{http://purl.org/dc/terms/}modified",
    "{http://schemas.openxmlformats.org/package/2006/metadata/core-properties}lastPrinted",
}


def render(case):
    try:
        result = render_files([Path(p) for p in case["inputs"]], Path(case["output"]))
        return {"ok": True, "slides": result.slide_count, "warnings": result.warnings}
    except Exception as e:
        return {"ok": False, "error": f"{type(e).__name__}: {e}"}


def normalized(path):
    out = {}
    with zipfile.ZipFile(path) as zf:
        names = zf.namelist()
        if len(names) != len(set(names)):
            out["$duplicates"] = sorted({n for n in names if names.count(n) > 1})
        for name in names:
            data = zf.read(name)
            if name.endswith((".xml", ".rels")):
                root = etree.fromstring(data, PARSER)
                if name == "docProps/core.xml":
                    for child in [c for c in root if c.tag in TIMES]:
                        root.remove(child)
                for field in root.iter(FIELD):
                    field.set("id", "{FIELD}")
                out[name] = etree.tostring(root, method="c14n").decode("utf-8")
            else:
                out[name] = "sha256:" + hashlib.sha256(data).hexdigest()
    return out


def first_diff(a, b):
    if a == b:
        return None
    names = sorted(set(a) | set(b))
    only = [n for n in names if (n in a) != (n in b)]
    if only:
        return "只有一边有：" + ", ".join(f"{n}（{'Python' if n in a else '新的'}）" for n in only[:10])
    for name in names:
        x, y = a[name], b[name]
        if x == y:
            continue
        if not isinstance(x, str) or not isinstance(y, str):
            return f"{name}: {x} ≠ {y}"
        at = next((i for i, (p, q) in enumerate(zip(x, y)) if p != q), min(len(x), len(y)))
        start = max(0, at - 120)
        return f"{name} 第 {at} 个字起不同\n      Python：{x[start:at + 120]}\n      新的：  {y[start:at + 120]}"
    return None


def compare(pair):
    try:
        return {"diff": first_diff(normalized(pair[0]), normalized(pair[1]))}
    except Exception as e:
        return {"diff": f"比不了：{type(e).__name__}: {e}"}


if __name__ == "__main__":
    job = json.loads(sys.stdin.buffer.read().decode("utf-8"))
    out = {"render": [render(c) for c in job.get("render", [])], "compare": [compare(p) for p in job.get("compare", [])]}
    sys.stdout.write(json.dumps(out, ensure_ascii=False))
