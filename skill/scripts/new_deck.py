"""新建一份演示稿，或把已有稿子的骨架换成本技能当前的版本。

用法：
  python3 -I new_deck.py <稿子目录> [--title 标题] [--langs zh-Hans,en]
  python3 -I new_deck.py --upgrade <稿子目录>

新建：稿子目录必须不存在或是空的。建好后带示范页、自己的 git 仓库和第一次提交，index.html 已经拼好可以直接打开。
升级：只换稿子里的 skeleton/ 目录，不碰 pages/、theme.css、assets/、deck.json。skeleton/ 里有没提交的改动时拒绝升级。
"""
import argparse
import json
import shutil
import subprocess
import sys
from pathlib import Path

SKILL = Path(__file__).resolve().parent.parent
VERSION = (SKILL / "VERSION").read_text().strip() if (SKILL / "VERSION").exists() else "dev"
SKIP = shutil.ignore_patterns("__pycache__", ".DS_Store")


def run(args, cwd):
    subprocess.run(args, cwd=cwd, check=True)


def copy_skeleton(deck):
    shutil.copytree(SKILL / "skeleton", deck / "skeleton", ignore=SKIP)
    (deck / "skeleton" / "VERSION").write_text(VERSION + "\n")


def build(deck):
    run([sys.executable, "-I", "skeleton/build.py"], deck)


def create(deck, title, langs):
    if deck.exists() and any(deck.iterdir()):
        sys.exit(f"目录已有内容，不覆盖：{deck}")
    shutil.copytree(SKILL / "template", deck, ignore=SKIP, dirs_exist_ok=True)
    copy_skeleton(deck)
    cfg_path = deck / "deck.json"
    cfg = json.loads(cfg_path.read_text(encoding="utf-8"))
    cfg["title"] = title or deck.name
    cfg["langs"] = langs
    cfg_path.write_text(json.dumps(cfg, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    (deck / ".gitignore").write_text(".DS_Store\n__pycache__/\n")
    build(deck)
    run(["git", "init", "-q"], deck)
    run(["git", "add", "-A"], deck)
    run(["git", "commit", "-q", "-m", f"建稿：骨架 {VERSION}，带示范页"], deck)
    print(f"稿子建好了：{deck}\n打开 {deck / 'index.html'} 看示范页。写页面前先读技能里的 references/page-conventions.md。")


def upgrade(deck):
    skel = deck / "skeleton"
    if not (skel / "VERSION").exists():
        sys.exit(f"这不是用本骨架建的稿子（没有 skeleton/VERSION）：{deck}")
    status = subprocess.run(["git", "status", "--porcelain", "--", "skeleton"], cwd=deck, capture_output=True, text=True)
    if status.returncode != 0:
        sys.exit(f"稿子目录不是 git 仓库，不升级：{deck}")
    if status.stdout.strip():
        sys.exit("skeleton/ 里有没提交的改动，先提交或还原再升级：\n" + status.stdout)
    old = (skel / "VERSION").read_text().strip()
    shutil.rmtree(skel)
    copy_skeleton(deck)
    build(deck)
    print(f"骨架 {old} → {VERSION}，index.html 已重拼。打开看一眼，没问题再提交。")


def main():
    ap = argparse.ArgumentParser(description="新建演示稿，或升级已有稿子的骨架")
    ap.add_argument("deck", type=Path, help="稿子目录")
    ap.add_argument("--title", help="稿子标题，默认用目录名")
    ap.add_argument("--langs", default="zh-Hans", help="语言，逗号分隔，第一种是默认语言。例：zh-Hans,en")
    ap.add_argument("--upgrade", action="store_true", help="只把稿子的 skeleton/ 换成当前版本")
    a = ap.parse_args()
    deck = a.deck.expanduser().resolve()
    if a.upgrade:
        upgrade(deck)
    else:
        create(deck, a.title, [l.strip() for l in a.langs.split(",") if l.strip()])


if __name__ == "__main__":
    main()
