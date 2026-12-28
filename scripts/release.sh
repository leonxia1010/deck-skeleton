#!/bin/dash
set -eu

TAG="${1:-}"
MODE="${2:-}"
REPO="$(cd "$(dirname "$0")/.." && pwd)"
SKILL="${DECK_SKELETON_SKILL:-skill}"
case "$SKILL" in
  skill) NAME=deck-skeleton; FLAG="" ;;
  skill-forge) NAME=deck-forge; FLAG="--forge" ;;
  *) echo "DECK_SKELETON_SKILL 只能是 skill 或 skill-forge" >&2; exit 2 ;;
esac
INSTALL="${DECK_SKELETON_INSTALL:-$HOME/Documents/DevSpace/Skills/06-slides/$NAME}"
LINK="${DECK_SKELETON_LINK:-$HOME/.claude/skills/$NAME}"

if [ -z "$TAG" ] || { [ -n "$MODE" ] && [ "$MODE" != "--dry-run" ]; }; then
  echo "用法：scripts/release.sh <版本标签> [--dry-run]" >&2
  exit 2
fi
if ! git -C "$REPO" rev-parse -q --verify "refs/tags/$TAG" >/dev/null; then
  echo "没有这个标签：$TAG" >&2
  exit 1
fi
if ! git -C "$REPO" cat-file -e "$TAG:$SKILL/SKILL.md" 2>/dev/null; then
  echo "$TAG 里没有 $SKILL/SKILL.md，不能装" >&2
  exit 1
fi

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

if git -C "$REPO" cat-file -e "$TAG:$SKILL/skeleton/cli.js" 2>/dev/null; then
  BUILT_WITH="$(git -C "$REPO" show "$TAG:package.json" | sed -n 's/^ *"packageManager": *"bun@\([^"]*\)".*/\1/p')"
  LOCAL_BUN="$(bun --version)"
  if [ -n "$BUILT_WITH" ] && [ "$BUILT_WITH" != "$LOCAL_BUN" ]; then
    echo "注意：${TAG} 的包是 Bun ${BUILT_WITH} 打的，本机是 Bun ${LOCAL_BUN}，没核对包和 src/ 对不对得上。要核对，先装 Bun ${BUILT_WITH}：curl -fsSL https://bun.com/install | bash -s \"bun-v${BUILT_WITH}\"" >&2
  else
    mkdir "$TMP/src" "$TMP/fresh"
    git -C "$REPO" archive "$TAG" | tar -x -C "$TMP/src"
    (cd "$TMP/src" && bun install --frozen-lockfile >/dev/null && bun scripts/bundle.ts $FLAG "$TMP/fresh")
    for f in $(cd "$TMP/fresh" && find . -type f); do
      if ! cmp -s "$TMP/fresh/$f" "$TMP/src/$SKILL/skeleton/$f"; then
        echo "$TAG 里的 $SKILL/skeleton/${f#./} 不是这个标签的 src/ 打出来的。先跑 bun scripts/bundle.ts $FLAG $SKILL/skeleton，提交，再打标签" >&2
        exit 1
      fi
    done
    if ! OLD_FILES="$(bun "$REPO/scripts/leftovers.ts" "$TMP/src/$SKILL/skeleton" "$TMP/fresh" "$TMP/src/src")"; then
      echo "$TAG 的 $SKILL/skeleton 里有打包不再产出、程序也不读的旧文件，删掉再打标签：" >&2
      echo "$OLD_FILES" >&2
      exit 1
    fi
    rm -rf "$TMP/src" "$TMP/fresh"
  fi
fi
git -C "$REPO" archive "$TAG" "$SKILL" | tar -x -C "$TMP"
printf '%s\n' "$TAG" > "$TMP/$SKILL/VERSION"

if [ "$MODE" = "--dry-run" ]; then
  echo "试跑，不改任何文件。"
  echo "现在装着：${OLD}，要装：${TAG}，安装目录：${INSTALL}"
  if [ -d "$INSTALL" ]; then
    rsync -a --checksum --delete --dry-run --itemize-changes "$TMP/$SKILL/" "$INSTALL/"
  else
    echo "安装目录还不存在，会新建并放进这些文件："
    (cd "$TMP/$SKILL" && find . -type f | sort)
  fi
  if [ "${LINK%/}" != "${INSTALL%/}" ] && [ ! -e "$LINK" ] && [ ! -L "$LINK" ]; then
    echo "会新建软链：$LINK -> $INSTALL"
  fi
  exit 0
fi

mkdir -p "$INSTALL"
rsync -a --checksum --delete "$TMP/$SKILL/" "$INSTALL/"
echo "已装 ${TAG}，原来是 ${OLD}，安装目录：${INSTALL}"

if [ -L "$LINK" ] || [ -e "$LINK" ]; then
  if [ "$(cd "$LINK" 2>/dev/null && pwd -P)" != "$(cd "$INSTALL" && pwd -P)" ]; then
    echo "注意：$LINK 已存在，但指向的不是安装目录，没有改它" >&2
  fi
else
  mkdir -p "$(dirname "$LINK")"
  ln -s "$INSTALL" "$LINK"
  echo "已建软链：$LINK -> $INSTALL"
fi
