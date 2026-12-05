"""审稿用的本地小服务：在浏览器里看工作版 index.html，意见直接存进稿子的 review/ 目录，稿子重拼后页面自动刷新。

用法（在稿子目录里跑）：
  python3 -I skeleton/serve.py              只让这台电脑看，地址 http://127.0.0.1:8765/
  python3 -I skeleton/serve.py --lan        同一个网络里的平板、手机也能看（会打印地址）
  python3 -I skeleton/serve.py --port 9000  换端口

存下来的两个文件：
  review/comments.json   全部意见的原始数据，由审稿的页面写，别手改
  review/review.md       整理好的文字版，给人和 AI 读。只列还没处理的，每条标记后面有编号
在页面上拖出血线、在母版视图里拖元素时，位置写进 deck.json 的 grid 和 master，并自动重拼。
改稿的人自己写的一个文件：
  review/done.json       处理完的标记编号，如 ["mabc123", "mdef456"]。重拼后这些标记在审稿栏里变灰，不再进 review.md
它只发 index.html，不发稿子目录里的别的文件。
"""
import argparse
import json
import re
import socket
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

SKEL = Path(__file__).resolve().parent
ROOT = SKEL.parent
sys.path.insert(0, str(SKEL))  # 用 -I 跑时脚本所在目录不在搜索路径里
sys.dont_write_bytecode = True
import build  # noqa: E402
REVIEW = ROOT / "review"


def is_number(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool)


class Handler(BaseHTTPRequestHandler):
    def reply(self, code, body, kind):
        self.send_response(code)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        path = self.path.split("?")[0].split("#")[0]
        if path in ("/", "/index.html"):
            self.reply(200, (ROOT / "index.html").read_bytes(), "text/html; charset=utf-8")
        elif path == "/api/review":
            def read(name, empty):
                f = REVIEW / name
                return json.loads(f.read_text(encoding="utf-8")) if f.exists() else empty

            body = {"state": read("comments.json", {}), "done": read("done.json", [])}
            self.reply(200, json.dumps(body, ensure_ascii=False).encode(), "application/json")
        elif path == "/api/mtime":
            self.reply(200, str((ROOT / "index.html").stat().st_mtime_ns).encode(), "text/plain")
        else:
            self.reply(404, b"not found", "text/plain")

    def do_PUT(self):
        if self.path not in ("/api/review", "/api/grid", "/api/master"):
            self.reply(404, b"not found", "text/plain")
            return
        data = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        if self.path == "/api/grid":
            self.put_grid(data.get("name"), data.get("value"))
            return
        if self.path == "/api/master":
            self.put_master(data.get("name"), data.get("box"))
            return
        REVIEW.mkdir(exist_ok=True)
        (REVIEW / "comments.json").write_text(json.dumps(data["state"], ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        (REVIEW / "review.md").write_text(data["md"], encoding="utf-8")
        self.reply(200, b"ok", "text/plain")

    def save_and_build(self, cfg):
        """写回 deck.json，重拼，回新成品的修改时间（页面拿它判断这次重拼是不是自己触发的）。"""
        (ROOT / "deck.json").write_text(json.dumps(cfg, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        try:
            build.main([])
        except SystemExit as e:
            self.reply(500, f"位置存了，但重拼失败：{e}".encode(), "text/plain; charset=utf-8")
            return
        self.reply(200, str((ROOT / "index.html").stat().st_mtime_ns).encode(), "text/plain")

    def put_setting(self, key, name, value):
        """把 deck.json 里 key 下面的 name 设成 value；value 是 None 就去掉这一条，回到原值。"""
        cfg = json.loads((ROOT / "deck.json").read_text(encoding="utf-8"))
        group = cfg.get(key) or {}
        if value is None:
            group.pop(name, None)
        else:
            group[name] = value
        cfg[key] = group
        if not group:
            del cfg[key]
        self.save_and_build(cfg)

    def put_grid(self, name, value):
        """拖了一条出血线。"""
        if name not in build.GRID_KEYS or not (value is None or is_number(value)):
            self.reply(400, "不认识的出血线".encode(), "text/plain; charset=utf-8")
            return
        self.put_setting("grid", name, None if value is None else round(value))

    def put_master(self, name, box):
        """在母版视图里拖了一个元素：box 是 {x, y, w}，不是图片的还有 h。"""
        ok = isinstance(name, str) and re.fullmatch(r"[\w-]+", name) and (
            box is None or (isinstance(box, dict) and {"x", "y", "w"} <= set(box) <= {"x", "y", "w", "h"} and all(is_number(v) for v in box.values())))
        if not ok:
            self.reply(400, "母版元素的名字或位置不对".encode(), "text/plain; charset=utf-8")
            return
        self.put_setting("master", name, None if box is None else {k: round(v) for k, v in box.items()})

    def log_message(self, *args):
        pass


def lan_ip():
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("10.255.255.255", 1))
        return s.getsockname()[0]
    finally:
        s.close()


def main():
    ap = argparse.ArgumentParser(description="审稿用的本地小服务")
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--lan", action="store_true", help="让同一个网络里的其他设备也能看")
    a = ap.parse_args()
    if not (ROOT / "index.html").exists():
        raise SystemExit("还没有 index.html，先跑 python3 -I skeleton/build.py")
    server = ThreadingHTTPServer(("0.0.0.0" if a.lan else "127.0.0.1", a.port), Handler)
    print(f"审稿地址：http://127.0.0.1:{a.port}/", flush=True)
    if a.lan:
        print(f"同一个网络里的其他设备：http://{lan_ip()}:{a.port}/", flush=True)
    print("意见存在 review/ 里。按 Ctrl+C 停。", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
