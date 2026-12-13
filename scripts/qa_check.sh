#!/usr/bin/env bash
# qa_check.sh — QuantMind 2.8.0 统一检查：go build / go vet / go test / npm run build
# 用法：在仓库根目录 scripts/qa_check.sh [--skip-frontend]
# 设置 QA_MYSQL_DSN 时会额外在真实 MySQL 上验证 ① 的建表/唯一索引/去重（会建删 signal_perf_records，只能指向测试库）。
# 每一步单独记结果，全部跑完再汇总；任何一步失败退出码为 1。日志写到 .qa_logs/（已加入 .gitignore）。

set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
LOG="$ROOT/.qa_logs"; mkdir -p "$LOG"
SKIP_FE=0; [ "${1:-}" = "--skip-frontend" ] && SKIP_FE=1

declare -a NAMES RESULTS
run() {
  local name="$1"; shift
  local f="$LOG/$(echo "$name" | tr ' /' '__').log"
  printf '==> %s\n' "$name"
  if "$@" >"$f" 2>&1; then RESULTS+=("PASS"); else RESULTS+=("FAIL"); tail -30 "$f"; fi
  NAMES+=("$name")
}

cd "$ROOT/backend"
run "go build ./..." go build ./...
run "go vet ./..."   go vet ./...
run "go test ./..."  go test -count=1 ./...

if [ "$SKIP_FE" = 0 ]; then
  cd "$ROOT/frontend"
  [ -d node_modules ] || run "npm ci" npm ci --no-audit --no-fund
  run "npm run build" npm run build
fi

echo; fail=0
for i in "${!NAMES[@]}"; do
  printf '%-16s %s\n' "${RESULTS[$i]}" "${NAMES[$i]}"
  [ "${RESULTS[$i]}" = FAIL ] && fail=1
done
echo "日志：$LOG"
exit $fail
