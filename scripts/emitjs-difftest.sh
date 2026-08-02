#!/usr/bin/env bash
# EmitJS 차등 테스트 (EMIT_JS_PLAN.md §6-1)
# 같은 Lean 프로그램을 (a) Lean 인터프리터, (b) EmitJS→Node로 실행해 stdout을 비교한다.
set -uo pipefail
cd "$(dirname "$0")/.."

EMITJS=emit-js/.lake/build/bin/emitjs
BUILD=tests/emitjs/build
mkdir -p "$BUILD"
cp emit-js/runtime/runtime.js "$BUILD/"

fail=0
for src in tests/emitjs/src/*.lean; do
  name=$(basename "$src" .lean)
  stdin_file="tests/emitjs/src/$name.stdin"
  [ -f "$stdin_file" ] || stdin_file=/dev/null

  expected=$(lake env lean --run "$src" < "$stdin_file") || { echo "SKIP $name (interpreter failed)"; continue; }
  lake env lean -o "$BUILD/$name.olean" "$src" || { echo "FAIL $name (compile)"; fail=1; continue; }
  if ! "$EMITJS" --path "$BUILD" --root main --out "$BUILD/$name.mjs" --exe "$name" 2> "$BUILD/$name.manifest"; then
    echo "FAIL $name (emit — see $BUILD/$name.manifest)"
    tail -20 "$BUILD/$name.manifest"
    fail=1
    continue
  fi
  actual=$(node "$BUILD/$name.mjs" < "$stdin_file" 2> "$BUILD/$name.stderr")
  if [ "$expected" == "$actual" ]; then
    echo "PASS $name"
  else
    echo "FAIL $name (output mismatch)"
    diff <(echo "$expected") <(echo "$actual") | head -20
    head -5 "$BUILD/$name.stderr"
    fail=1
  fi
done
# ── 솔버 end-to-end: 네이티브 바이너리 vs EmitJS→Node (EMIT_JS_PLAN.md §5 phase 4 완료 판정)
if [ -f data/words.txt ]; then
  lake build kwordle > /dev/null 2>&1
  mkdir -p out
  if emit-js/.lake/build/bin/emitjs --path .lake/build/lib/lean --root main \
      --out out/kwordle.mjs --exe Main 2> out/kwordle.manifest; then
    cp emit-js/runtime/runtime.js out/
    session=$'5\n비상 oosss\n상무 bbbbb\n무상 sssss\n'
    expected=$(printf '%s' "$session" | .lake/build/bin/kwordle data/words.txt 2>&1)
    actual=$(printf '%s' "$session" | node out/kwordle.mjs data/words.txt 2>&1)
    if [ "$expected" == "$actual" ]; then
      echo "PASS solver-e2e (native vs emitjs)"
    else
      echo "FAIL solver-e2e"
      diff <(echo "$expected") <(echo "$actual") | head -10
      fail=1
    fi
  else
    echo "FAIL solver-e2e (emit)"
    tail -5 out/kwordle.manifest
    fail=1
  fi
else
  echo "SKIP solver-e2e (data/words.txt 없음 — scripts/fetch-words.sh)"
fi

exit $fail
