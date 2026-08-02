#!/usr/bin/env bash
# EmitJS 브라우저 데모 빌드: web/emitjs/ 에 산출물을 모은다.
# 사용: ./scripts/emit-web.sh  후  (cd web && python3 -m http.server 8000)
#      → http://localhost:8000/emitjs.html
set -euo pipefail
cd "$(dirname "$0")/.."

lake build WebJS
(cd emit-js && lake build emitjs)

mkdir -p web/emitjs
emit-js/.lake/build/bin/emitjs \
  --path .lake/build/lib/lean \
  --root wjsLoadDict --root wjsDictSize --root wjsDecompose --root wjsSuggest \
  --out web/emitjs/kwordle-web.mjs \
  WebJS
cp emit-js/runtime/runtime.js web/emitjs/
cp data/words.txt web/emitjs/
echo "done — web/emitjs.html 을 정적 서버로 여세요"
