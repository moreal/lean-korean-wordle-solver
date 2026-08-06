#!/usr/bin/env bash
# EmitJS 차등 테스트 (EMIT_JS_PLAN.md §6-1)
# 같은 Lean 프로그램을 (a) Lean 인터프리터, (b) EmitJS→Node로 실행해 stdout을 비교한다.
#
# 각 테스트는 두 방출 모드(기본 / --trampoline)로 모두 돌린다 — 트램폴린이 의미를
# 바꾸지 않는지 상시 감시한다. 예외 두 가지:
#   tests/emitjs/src/<name>.expected    기대 출력을 이 파일로 고정 (인터프리터가 못 도는 경우)
#   tests/emitjs/src/<name>.tramp-only  트램폴린 모드로만 방출 (기본 모드는 스택이 터지는 게 정상)
set -uo pipefail
cd "$(dirname "$0")/.."

EMITJS=emit-js/.lake/build/bin/emitjs
BUILD=tests/emitjs/build
mkdir -p "$BUILD"
cp emit-js/runtime/runtime.js "$BUILD/"

fail=0

# 한 모드로 방출·실행해 기대 출력과 비교한다. $1=name $2=label $3=stdin $4=expected $5...=추가 플래그
run_mode() {
  local name="$1" label="$2" stdin_file="$3" expected="$4"; shift 4
  local out="$BUILD/$name.$label"
  if ! "$EMITJS" --path "$BUILD" --root main --out "$out.mjs" --exe "$@" "$name" 2> "$out.manifest"; then
    echo "FAIL $name [$label] (emit — see $out.manifest)"
    tail -20 "$out.manifest"
    return 1
  fi
  local actual
  actual=$(node "$out.mjs" < "$stdin_file" 2> "$out.stderr")
  if [ "$expected" == "$actual" ]; then
    echo "PASS $name [$label]"
    return 0
  fi
  echo "FAIL $name [$label] (output mismatch)"
  diff <(echo "$expected") <(echo "$actual") | head -20
  head -5 "$out.stderr"
  return 1
}

for src in tests/emitjs/src/*.lean; do
  name=$(basename "$src" .lean)
  stdin_file="tests/emitjs/src/$name.stdin"
  [ -f "$stdin_file" ] || stdin_file=/dev/null

  if [ -f "tests/emitjs/src/$name.expected" ]; then
    expected=$(cat "tests/emitjs/src/$name.expected")
  else
    expected=$(lake env lean --run "$src" < "$stdin_file") || { echo "SKIP $name (interpreter failed)"; continue; }
  fi
  lake env lean -o "$BUILD/$name.olean" "$src" || { echo "FAIL $name (compile)"; fail=1; continue; }

  if [ -f "tests/emitjs/src/$name.tramp-only" ]; then
    # 트램폴린이 없으면 죽어야 정상 — 그 사실 자체가 이 테스트의 존재 이유다
    if "$EMITJS" --path "$BUILD" --root main --out "$BUILD/$name.plain.mjs" --exe "$name" \
         > /dev/null 2>&1 && node "$BUILD/$name.plain.mjs" < "$stdin_file" > /dev/null 2>&1; then
      echo "WARN $name [plain] 트램폴린 없이도 통과 — 더 이상 스택 한계를 짚지 못한다"
    else
      echo "INFO $name [plain] 예상대로 실패 (스택 소진)"
    fi
  else
    run_mode "$name" plain "$stdin_file" "$expected" || fail=1
  fi
  run_mode "$name" tramp "$stdin_file" "$expected" --trampoline || fail=1
done

# ── 솔버 end-to-end: 네이티브 바이너리 vs EmitJS→Node (EMIT_JS_PLAN.md §5 phase 4 완료 판정)
if [ -f data/words.txt ]; then
  lake build kwordle > /dev/null 2>&1
  mkdir -p out
  session=$'5\n비상 oosss\n상무 bbbbb\n무상 sssss\n'
  expected=$(printf '%s' "$session" | .lake/build/bin/kwordle data/words.txt 2>&1)
  for mode in plain tramp; do
    flags=(); [ "$mode" == tramp ] && flags=(--trampoline)
    if emit-js/.lake/build/bin/emitjs --path .lake/build/lib/lean --root main \
        --out "out/kwordle.$mode.mjs" --exe "${flags[@]}" Main 2> "out/kwordle.$mode.manifest"; then
      cp emit-js/runtime/runtime.js out/
      actual=$(printf '%s' "$session" | node "out/kwordle.$mode.mjs" data/words.txt 2>&1)
      if [ "$expected" == "$actual" ]; then
        echo "PASS solver-e2e [$mode] (native vs emitjs)"
      else
        echo "FAIL solver-e2e [$mode]"
        diff <(echo "$expected") <(echo "$actual") | head -10
        fail=1
      fi
    else
      echo "FAIL solver-e2e [$mode] (emit)"
      tail -5 "out/kwordle.$mode.manifest"
      fail=1
    fi
  done
else
  echo "SKIP solver-e2e (data/words.txt 없음 — scripts/fetch-words.sh)"
fi

exit $fail
