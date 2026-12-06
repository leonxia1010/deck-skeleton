import argparse
import json
import shutil
import sys
import tempfile
import urllib.parse
from pathlib import Path

SKEL = Path(__file__).resolve().parent
sys.path.insert(0, str(SKEL))
sys.dont_write_bytecode = True
import build  # noqa: E402
import topptx  # noqa: E402

ROOT = SKEL.parent


def looked(cfg, langs, audiences, work):
    script = (SKEL / "layout.js").read_text(encoding="utf-8")
    chrome = topptx.Chrome(topptx.find_chrome(), work / "chrome")
    out = []
    try:
        target = chrome.call("Target.createTarget", {"url": "about:blank"})["targetId"]
        s = chrome.call("Target.attachToTarget", {"targetId": target, "flatten": True})["sessionId"]
        chrome.call("Emulation.setDeviceMetricsOverride", {"width": 1920, "height": 1080, "deviceScaleFactor": 1, "mobile": False}, s)
        chrome.call("Page.enable", {}, s)
        for audience in audiences:
            html, _ = build.assemble(cfg, view={"audience": audience, "notes": "internal"}, inline=False, notes_ui=False)
            page = work / f"check-{audience}.html"
            page.write_text(html.replace("<head>", f'<head><base href="{ROOT.as_uri()}/">', 1), encoding="utf-8")
            for lang in langs:
                chrome.call("Page.navigate", {"url": page.as_uri() + "?" + urllib.parse.quote(lang)}, s)
                chrome.wait("Page.loadEventFired", s)
                topptx.evaluate(chrome, s, script)
                for p in topptx.evaluate(chrome, s, f"window.__deckLayout({json.dumps(lang)})"):
                    for found in p["found"]:
                        line = f"{p['page']}（{lang}）：{found}"
                        if line not in out:
                            out.append(line)
    finally:
        chrome.close()
    return out


def main():
    ap = argparse.ArgumentParser(description="查版面：哪些块叠在一起、超出内容区、字比框大、没写位置。只报出来，不改文件")
    ap.add_argument("--lang", help="只查这一种语言")
    a = ap.parse_args()
    cfg = json.loads((ROOT / "deck.json").read_text(encoding="utf-8"))
    if a.lang and a.lang not in cfg["langs"]:
        sys.exit(f"deck.json 的 langs 里没有 {a.lang}")
    audiences = list(dict.fromkeys(v["audience"] for v in build.load_versions(cfg).values()))
    work = Path(tempfile.mkdtemp(prefix="deck-check-"))
    try:
        found = looked(cfg, [a.lang] if a.lang else cfg["langs"], audiences, work)
    finally:
        shutil.rmtree(work, ignore_errors=True)
    for line in found:
        print("注意，" + line)
    print(f"版面查完：{len(found)} 处要看" if found else "版面查完：没有叠住、超出、没写位置的")


if __name__ == "__main__":
    main()
