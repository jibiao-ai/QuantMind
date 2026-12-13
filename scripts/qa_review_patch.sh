#!/usr/bin/env bash
# qa_review_patch.sh — 对一个功能分支 / patch 做 2.8.0 共同约束的静态验收
#
# 用法：
#   scripts/qa_review_patch.sh <patch文件 | 分支名> <前缀> [基线，默认 011a7ad]
#   例：scripts/qa_review_patch.sh signal.patch signal_perf_
#       scripts/qa_review_patch.sh origin/feat/2.8-watch-alert watch_alert_
#
# 检查项：
#   1. 新增文件名是否带本功能前缀（文件名 snake/camel 两种写法都认，如 signal_perf_x.go / SignalPerfPage.jsx）
#   2. 改动的已有文件是否"只加不改"：列出每个已有文件被删除/改写的行
#   3. 新增代码里可疑的造数：math/rand、Math.random、mock、fake、demo、硬编码胜率等
#   4. 版本号是否统一为 2.8.0（只报告，不判失败）
# 结果只是提示，最终由人判断；退出码 1 表示存在需要人看的项。

set -uo pipefail
SRC="${1:?用法: $0 <patch|branch> <prefix> [base]}"
PREFIX="${2:?缺少前缀}"
BASE="${3:-011a7ad}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
WT="$(mktemp -d /tmp/qa_wt.XXXXXX)"
trap 'git -C "$ROOT" worktree remove --force "$WT" >/dev/null 2>&1; rm -rf "$WT"' EXIT

git -C "$ROOT" worktree add --detach "$WT" "$BASE" >/dev/null 2>&1 || { echo "无法检出基线 $BASE" >&2; exit 2; }
cd "$WT"
if [ -f "$SRC" ]; then
  SRC_ABS="$(cd "$(dirname "$SRC")" && pwd)/$(basename "$SRC")"
  git -c user.name=qa -c user.email=qa@local am -3 --keep-cr "$SRC_ABS" >/dev/null 2>&1 \
    || { git am --abort >/dev/null 2>&1; git apply --3way "$SRC_ABS" && git add -A && git -c user.name=qa -c user.email=qa@local commit -qm "apply $SRC"; } \
    || { echo "patch 无法应用到 $BASE" >&2; exit 2; }
else
  git merge -q --no-edit "$SRC" >/dev/null 2>&1 || git checkout -q "$SRC" || { echo "无法取到分支 $SRC" >&2; exit 2; }
fi

flag=0
camel=$(echo "$PREFIX" | sed -E 's/_$//; s/(^|_)([a-z])/\U\2/g')   # signal_perf_ → SignalPerf
echo "== 1. 新增文件前缀（$PREFIX / $camel）"
while IFS= read -r f; do
  b=$(basename "$f")
  case "$b" in
    ${PREFIX}*|${camel}*|*_${PREFIX}*) echo "  ok   $f" ;;
    *) echo "  WARN $f 未带前缀"; flag=1 ;;
  esac
done < <(git diff --name-only --diff-filter=A "$BASE" HEAD)

echo "== 2. 已有文件改动（只加不改：被删除/改写的行）"
while IFS= read -r f; do
  dels=$(git diff -U0 "$BASE" HEAD -- "$f" | grep -E '^-[^-]' || true)
  adds=$(git diff --numstat "$BASE" HEAD -- "$f" | awk '{print $1}')
  case "$f" in *package-lock.json) echo "  info $f（锁文件，跳过）"; continue ;; esac
  if [ -z "$dels" ]; then
    echo "  ok   $f（+$adds，无删除）"
  else
    n=$(echo "$dels" | wc -l)
    echo "  WARN $f（+$adds / -$n）："
    echo "$dels" | head -15 | sed 's/^/         /'
    flag=1
  fi
done < <(git diff --name-only --diff-filter=M "$BASE" HEAD)
dlist=$(git diff --name-only --diff-filter=DR "$BASE" HEAD)
[ -n "$dlist" ] && { echo "  WARN 删除/重命名了已有文件："; echo "$dlist" | sed 's/^/         /'; flag=1; }

echo "== 3. 新增代码里的可疑造数"
sus=$(git diff -U0 "$BASE" HEAD -- . ':!*_test.go' ':!*.test.*' ':!scripts/*' ':!*package-lock.json' \
  | grep -E '^\+[^+]' \
  | grep -inE 'math/rand|rand\.(Intn|Float|Int)|Math\.random|\bmock|\bfake|demo|faker|seedVal|winrate\s*[:=]\s*[0-9]|hit_?rate\s*[:=]\s*[0-9]' || true)
if [ -n "$sus" ]; then echo "$sus" | head -30 | sed 's/^/  CHECK /'; flag=1; else echo "  无"; fi

echo "== 4. 版本号"
grep -rhoE '"version": *"[0-9.]+"|VERSION *= *.[0-9.]+.' frontend/package.json client/package.json frontend/src/pages/ClientDownloadPage.jsx 2>/dev/null | sed 's/^/  /'

exit $flag
