#!/bin/sh
# 표준국어대사전 기반 단어 목록(acidsound/korean_wordlist)을 내려받아
# 한글 음절로만 이루어진 단어만 걸러(중복 제거 포함) data/words.txt 를 만든다.
# (macOS BSD grep은 UTF-8 범위 [가-힣]를 제대로 다루지 못해 python3를 쓴다.)
#
# 직접 만든 목록을 쓰려면 data/words.txt 를 교체하거나,
# 실행 시 경로를 지정하면 된다: lake exe kwordle <경로>
set -eu
cd "$(dirname "$0")/.."
mkdir -p data
curl -fL https://raw.githubusercontent.com/acidsound/korean_wordlist/master/wordslistUnique.txt \
  | python3 -c 'import sys
seen = set()
for line in sys.stdin:
    w = line.strip()
    if w and w not in seen and all("가" <= ch <= "힣" for ch in w):
        seen.add(w)
        print(w)' > data/words.txt
wc -l data/words.txt
