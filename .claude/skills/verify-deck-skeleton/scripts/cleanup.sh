#!/bin/sh
set -u
BASE=${VERIFY_HOME:-${TMPDIR:-/tmp}/verify-deck-skeleton}
RUN=${1:?用法：cleanup.sh <名字>}
HOME_DIR=$BASE/$RUN
PID=$(cat "$HOME_DIR/serve.pid" 2>/dev/null || true)
if [ -n "$PID" ] && ps -p "$PID" -o command= 2>/dev/null | grep -Eq "skeleton/serve.py|skeleton/cli.js serve"; then
  kill "$PID"
  echo "停了本地服务，进程 $PID"
fi
rm -rf "$HOME_DIR/deck" "$HOME_DIR/serve.pid" "$HOME_DIR/port" "$HOME_DIR/impl" "$HOME_DIR/serve.log" "$HOME_DIR/build.log" "$HOME_DIR/prelude.js"
echo "稿子和日志删了。证据留在：$HOME_DIR/evidence"
ls "$HOME_DIR/evidence" 2>/dev/null
