#!/bin/sh
# 把某个版本标签里的 skill/ 装到技能安装目录。
# 用法：scripts/release.sh <版本标签> [--dry-run]
# 安装目录只归这个脚本管，不手改。回上一版就是拿旧标签再跑一次。
set -eu

TAG="${1:-}"
MODE="${2:-}"
REPO="$(cd "$(dirname "$0")/.." && pwd)"
INSTALL="${DECK_SKELETON_INSTALL:-$HOME/Documents/DevSpace/Skills/06-slides/deck-skeleton}"
LINK="${DECK_SKELETON_LINK:-$HOME/.claude/skills/deck-skeleton}"

if [ -z "$TAG" ] || { [ -n "$MODE" ] && [ "$MODE" != "--dry-run" ]; }; then
  echo "用法：scripts/release.sh <版本标签> [--dry-run]" >&2
  exit 2
fi
if ! git -C "$REPO" rev-parse -q --verify "refs/tags/$TAG" >/dev/null; then
  echo "没有这个标签：$TAG" >&2
  exit 1
fi
if ! git -C "$REPO" cat-file -e "$TAG:skill/SKILL.md" 2>/dev/null; then
  echo "$TAG 里没有 skill/SKILL.md，不能装" >&2
  exit 1
fi

# 已有内容的安装目录必须带本脚本写的 VERSION 文件，否则不碰。
OLD="（无）"
if [ -d "$INSTALL" ] && [ -n "$(ls -A "$INSTALL")" ]; then
  if [ ! -f "$INSTALL/VERSION" ]; then
    echo "安装目录已有内容，但不是本脚本装的（没有 VERSION 文件）：$INSTALL" >&2
    exit 1
  fi
  OLD="$(cat "$INSTALL/VERSION")"
fi

TMP="$(mktemp -d)"
trap 'st=$?; rm -rf "$TMP"; exit $st' EXIT

if git -C "$REPO" cat-file -e "$TAG:skill/skeleton/cli.js" 2>/dev/null; then
  mkdir "$TMP/src" "$TMP/fresh"
  git -C "$REPO" archive "$TAG" | tar -x -C "$TMP/src"
  (cd "$TMP/src" && bun install --frozen-lockfile >/dev/null && bun scripts/bundle.ts "$TMP/fresh")
  for f in $(cd "$TMP/fresh" && find . -type f); do
    if ! cmp -s "$TMP/fresh/$f" "$TMP/src/skill/skeleton/$f"; then
      echo "$TAG 里的 skill/skeleton/${f#./} 不是这个标签的 src/ 打出来的。先跑 bun scripts/bundle.ts skill/skeleton，提交，再打标签" >&2
      exit 1
    fi
  done
  rm -rf "$TMP/src" "$TMP/fresh"
fi
git -C "$REPO" archive "$TAG" skill | tar -x -C "$TMP"
printf '%s\n' "$TAG" > "$TMP/skill/VERSION"

if [ "$MODE" = "--dry-run" ]; then
  echo "试跑，不改任何文件。"
  echo "现在装着：${OLD}，要装：${TAG}，安装目录：${INSTALL}"
  if [ -d "$INSTALL" ]; then
    rsync -a --checksum --delete --dry-run --itemize-changes "$TMP/skill/" "$INSTALL/"
  else
    echo "安装目录还不存在，会新建并放进这些文件："
    (cd "$TMP/skill" && find . -type f | sort)
  fi
  if [ ! -e "$LINK" ] && [ ! -L "$LINK" ]; then
    echo "会新建软链：$LINK -> $INSTALL"
  fi
  exit 0
fi

mkdir -p "$INSTALL"
# 按内容比对，不看修改时间：同一秒内的两次提交、大小相同的文件也不会漏。
rsync -a --checksum --delete "$TMP/skill/" "$INSTALL/"
echo "已装 ${TAG}，原来是 ${OLD}，安装目录：${INSTALL}"

# 软链只在不存在时新建，已有的不动。
if [ -L "$LINK" ] || [ -e "$LINK" ]; then
  if [ "$(cd "$LINK" 2>/dev/null && pwd -P)" != "$(cd "$INSTALL" && pwd -P)" ]; then
    echo "注意：$LINK 已存在，但指向的不是安装目录，没有改它" >&2
  fi
else
  ln -s "$INSTALL" "$LINK"
  echo "已建软链：$LINK -> $INSTALL"
fi
