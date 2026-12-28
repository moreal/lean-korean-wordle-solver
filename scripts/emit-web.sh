#!/usr/bin/env bash
# EmitJS 브라우저 데모 빌드: 방출물을 web/public/emitjs/ 에 모은다.
# 사용: (cd web && corepack yarn emit)  또는  ./scripts/emit-web.sh
#      이후 (cd web && corepack yarn dev) 로 데모를 연다.
set -euo pipefail
cd "$(dirname "$0")/.."

lake build WebJS
(cd emit-js && lake build emitjs)

# SolidStart 앱(web/)은 방출물을 번들에 넣지 않고 public 정적 자산으로 서빙한다
mkdir -p web/public/emitjs
emit-js/.lake/build/bin/emitjs \
  --path .lake/build/lib/lean \
  --root wjsLoadDict --root wjsDictSize --root wjsDecompose --root wjsFindWord --root wjsSuggest \
  --out web/public/emitjs/kwordle-web.mjs \
  WebJS
cp emit-js/runtime/runtime.js web/public/emitjs/
cp data/words.txt web/public/emitjs/
echo "done — (cd web && corepack yarn dev) 로 데모를 여세요"
