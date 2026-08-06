#!/usr/bin/env python3
"""EmitJS 벤치마크 하니스 — 여러 실행 변종을 라운드로빈으로 교차 실행해 비교한다.

같은 머신에서도 열/스케줄링 드리프트가 수 %씩 끼므로, 변종 A를 N번 돌리고 B를 N번
돌리는 방식은 신뢰하기 어렵다. 여기서는 한 라운드에 모든 변종을 한 번씩 돌리고
라운드를 반복한다 (드리프트가 모든 변종에 고르게 분산된다).

사용:
  python3 scripts/emitjs-bench.py --reps 9 --stdin session.txt \\
      "native=.lake/build/bin/kwordle data/words.txt" \\
      "node-base=node out/bench/base.mjs data/words.txt"
"""

import argparse
import statistics
import subprocess
import sys
import time


def run_once(cmd: str, stdin_data: bytes) -> float:
    t0 = time.perf_counter()
    p = subprocess.run(cmd, shell=True, input=stdin_data,
                       stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    dt = time.perf_counter() - t0
    if p.returncode != 0:
        sys.exit(f"FAILED ({p.returncode}): {cmd}\n{p.stderr.decode(errors='replace')[:2000]}")
    return dt * 1000.0


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--reps", type=int, default=7)
    ap.add_argument("--warmup", type=int, default=1)
    ap.add_argument("--stdin", default=None, help="각 실행의 stdin으로 넣을 파일")
    ap.add_argument("cases", nargs="+", help="label=command")
    args = ap.parse_args()

    stdin_data = b""
    if args.stdin:
        with open(args.stdin, "rb") as f:
            stdin_data = f.read()

    cases = []
    for c in args.cases:
        label, _, cmd = c.partition("=")
        if not cmd:
            sys.exit(f"bad case (label=command 형식이어야 함): {c}")
        cases.append((label, cmd))

    for _ in range(args.warmup):
        for _, cmd in cases:
            run_once(cmd, stdin_data)

    samples = {label: [] for label, _ in cases}
    for r in range(args.reps):
        for label, cmd in cases:
            samples[label].append(run_once(cmd, stdin_data))
        print(f"  라운드 {r + 1}/{args.reps} 완료", file=sys.stderr)

    base = None
    print(f"\n{'변종':<22}{'min':>9}{'median':>9}{'mean':>9}{'stdev':>8}   vs base")
    print("-" * 68)
    for label, _ in cases:
        s = samples[label]
        med = statistics.median(s)
        if base is None:
            base = med
        sd = statistics.stdev(s) if len(s) > 1 else 0.0
        print(f"{label:<22}{min(s):>8.0f}ms{med:>8.0f}ms{statistics.mean(s):>8.0f}ms"
              f"{sd:>7.1f}ms   {med / base:>6.3f}×")


if __name__ == "__main__":
    main()
