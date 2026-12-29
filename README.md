# lean-korean-wordle-solver

한국어 자모(자음·모음) 단위 Wordle(숫자야구식)의 다음 시도 단어를 추천해 주는 솔버 CLI. Lean 4로 작성되었습니다.

## 규칙

- 단어는 자모 열로 **완전 분해**됩니다.
  - 합성 모음: ㅐ→ㅏㅣ, ㅒ→ㅑㅣ, ㅔ→ㅓㅣ, ㅖ→ㅕㅣ, ㅘ→ㅗㅏ, ㅙ→ㅗㅏㅣ, ㅚ→ㅗㅣ, ㅝ→ㅜㅓ, ㅞ→ㅜㅓㅣ, ㅟ→ㅜㅣ, ㅢ→ㅡㅣ
  - 쌍자음: ㄲ→ㄱㄱ, ㄸ→ㄷㄷ, ㅃ→ㅂㅂ, ㅆ→ㅅㅅ, ㅉ→ㅈㅈ / 겹받침: ㄳ→ㄱㅅ, ㄺ→ㄹㄱ 등
  - 예: `무상` = ㅁㅜㅅㅏㅇ (5자모), `왜곡` = ㅇㅗㅏㅣㄱㅗㄱ (7자모)
- 위치별 피드백: `s`(strike: 자리까지 일치) · `b`(ball: 포함되지만 다른 자리) · `o`(out: 미포함)
- 판정은 **Wordle식 개수 카운팅**입니다. 자리 일치(s)가 정답 자모를 먼저 소모하고,
  남은 자모 개수만큼만 왼쪽부터 b가 배정되며, 초과분은 o가 됩니다.
  예: 정답에 ㅕ가 1개뿐이면 추측의 첫 ㅕ가 s일 때 두 번째 ㅕ는 o.
  다른 판정 규칙이 필요하면 `KoreanWordle/Feedback.lean`의 `compute` 함수만 교체하면 됩니다.

## 설치 및 준비

[elan](https://github.com/leanprover/elan)만 있으면 됩니다(툴체인 v4.31.0은 첫 빌드 때 자동 설치).

```sh
./scripts/fetch-words.sh   # 표준국어대사전 기반 단어 목록 → data/words.txt (약 36.5만 단어)
lake build
```

직접 만든 단어 목록을 쓰려면 `data/words.txt`를 교체하거나(한 줄당 한 단어),
실행 시 경로를 첫 인자로 넘기면 됩니다. 한글 음절 외 문자가 섞인 줄은 로드 시 자동으로 건너뜁니다.

## 사용법

```sh
lake exe kwordle [사전경로=data/words.txt] [추천개수=5]
```

첫 줄에 자모 수 N을 입력하면 첫 추천이 나오고, 이후 `단어 피드백` 줄을 넣을 때마다
후보를 좁혀 다음 추천을 출력합니다. `단어 / 피드백` 형태도 허용하며, `quit`으로 종료합니다.

```
$ lake exe kwordle
사전 로드 완료: 365013개 단어 (data/words.txt)
자모 개수 N: 5
[후보 24094개] 추천 5개: 가외 (ㄱㅏㅇㅗㅣ), 개오 (ㄱㅏㅣㅇㅗ), ...
> 비상 oosss
[후보 54개] 추천 5개: 로상 (ㄹㅗㅅㅏㅇ), 루상 (ㄹㅜㅅㅏㅇ), 호상 (ㅎㅗㅅㅏㅇ), ...
> 상무 bbbbb
[후보 1개] 남은 후보 전부: 무상 (ㅁㅜㅅㅏㅇ)
> 무상 sssss
정답을 찾았습니다. 축하합니다!
```

추천은 「남은 후보 중 서로 다른 자모들의 빈도 합」이 큰 순서라서, 힌트가 없을 때는
자모가 겹치지 않으면서 흔한 자모를 많이 덮는 단어가 먼저 나오고, 힌트가 쌓이면
green 유지·yellow 재배치·gray 배제를 모두 만족하는 후보만 남습니다.

## Web 데모 — 브라우저에서 네이티브 JS로 실행

서버 없이 브라우저 안에서 솔버를 통째로 돌리는 Lean 4 → JavaScript 백엔드가
[`emit-js/`](emit-js/README.md)에 있고 (설계: [EMIT_JS_PLAN.md](EMIT_JS_PLAN.md)),
데모 UI는 [`web/`](web/)의 SolidStart(SolidJS) 앱입니다.

한 화면에 한 단계씩 보여 줍니다. 지금 단계는 `state/game.ts`의 `phase`가 게임 상태에서 계산합니다.

1. **게임 설정:** 자모 개수 N을 정하거나 스크린샷을 고르면 게임이 시작됩니다.
2. **단어 고르기:** 추천에서 고르거나 게임에 입력한 단어를 적고 「다음」을 누릅니다.
3. **색 옮기기:** 타일을 눌러 게임에서 받은 판정을 지정하고(회색 없음 → 노랑 있음 → 초록 일치 순환)
   「기록에 추가」하면 후보가 좁혀지고 단어 고르기로 돌아갑니다.
4. **정답:** 모든 타일이 초록인 줄이 생기면 결과를 보여 줍니다.

잘못 넣은 줄은 기록의 「고치기」로 다시 고르고, 지운 기록은 「되돌리기」로 복구합니다.
진행 중인 게임은 탭을 닫기 전까지 새로고침해도 남습니다(`sessionStorage`).

「스크린샷으로 시작하기」에서 게임 화면을 고르거나 붙여넣으면 지금까지의 기록을 한 번에 채웁니다. 게임판에서 자모와 색을 읽어
자모 개수와 기록을 채우고 바로 다음 추천을 냅니다. 이미지는 브라우저 밖으로 나가지 않습니다.

- 기록에 스크린샷에서 잘라 낸 줄이 함께 표시되고, 잘못 읽은 타일은 눌러서 고칩니다. 확실하지 않은 타일은 붉은 테두리와 물음표로 표시됩니다.
- 회색·노랑·초록 타일과 고딕 계열 글꼴의 기본 자모 24개를 읽습니다. 명조나 장식 글꼴은 잘못 읽을 수 있습니다.
- 인식기(`web/src/lib/screenshot/`)는 타일을 찾아 글자를 자모별 획 모양(`jamo-shapes.ts`)과 비교하는 순수 TypeScript라서 따로 내려받는 모델이 없습니다.

처음 들어오면 4단계 사용법 팝업이 자동으로 뜹니다(다시 보려면 우측 상단 `?` 버튼).
기록에서 이미 초록(자리 일치)으로 확정된 자리는 다음 추측에서 자동으로 미리 채워집니다.

로컬 실행 (Node.js 24+, corepack의 yarn berry 사용 — `nodeLinker: pnpm`, PnP 미사용):

```sh
cd web
corepack yarn install
corepack yarn fetch-words   # 단어 목록이 없다면 (scripts/fetch-words.sh)
corepack yarn emit          # Lean → JS 방출 + public/emitjs/ 에 복사 (scripts/emit-web.sh)
corepack yarn dev           # 개발 서버 → http://localhost:3000
corepack yarn test          # 스크린샷 인식 테스트 (빌드 불필요)
corepack yarn build         # 정적 사이트 prerender → .output/public
```

방출된 Lean 모듈(`web/public/emitjs/`)은 번들에 넣지 않고 정적 자산으로 동적 로드하므로,
Lean 쪽을 다시 방출해도(`yarn emit`) 프런트엔드 재빌드가 필요 없습니다.

경계는 무상태 JSON 세 개입니다 (도메인 로직은 `KoreanWordle/Api.lean`의 순수 함수,
JS 래퍼는 `WebJS.lean`):

| 함수 | 요청 | 응답 |
| --- | --- | --- |
| `wjsDecompose` | `{"word": "무상"}` | `{"word", "jamo", "size"}` |
| `wjsFindWord` | `{"jamo": "ㅁㅜㅅㅏㅇ"}` | `{"word": "무상"}` (사전에 없으면 `null`) |
| `wjsSuggest` | `{"n": 5, "k": 5, "history": [{"word": "비상", "pattern": "oosss"}]}` | `{"total", "suggestions": [{"word", "jamo", "score"}]}` |

`wjsSuggest`의 기록은 `"word"` 대신 `"jamo": "ㅂㅣㅅㅏㅇ"`으로도 줄 수 있습니다.

GitHub Pages 배포(`.github/workflows/deploy-pages.yml`)는 이 앱의 정적 빌드를 올립니다.
prerender된 HTML의 자산 참조는 빌드 후 단계(`web/scripts/postbuild.mjs`)가 전부 상대
경로로 만들어 `/<repo>/` 하위 경로에서도 그대로 동작합니다.

CLI를 Node로 돌리거나 차등 테스트를 하려면:

```sh
./scripts/emitjs-difftest.sh   # 인터프리터/네이티브와 stdout 비교 (솔버 e2e 포함)
```

## 개발

```sh
lake test    # Tests.lean의 #guard 스위트 — 컴파일 성공 = 테스트 통과
```

### 테스트 케이스 추가

`Tests.lean` 맨 아래 「사용자 테스트 케이스 추가란」에 한 줄씩 추가하면 됩니다.
문자열 기반 도우미 덕분에 자모 배열 리터럴 없이 케이스를 쓸 수 있습니다:

```lean
#guard decomposeStr full "까치" == some "ㄱㄱㅏㅊㅣ"   -- 분해 검증 (kordle 방식은 full 대신 kordle)
#guard judge full "쌀" "삶" == some "sobb"             -- 판정 검증: 추측 vs 정답 → s/b/o 패턴
```

실패한 케이스는 `lake test` 시 해당 `#guard` 줄에 컴파일 에러로 표시됩니다.

쌍자음·쌍받침·겹받침은 같은 자모 여러 개로 분해되므로(빵→ㅂㅂㅏㅇ, 밖→ㅂㅏㄱㄱ)
같은 자음·모음이 추측이나 정답에 여러 번 나올 수 있습니다. 개수 카운팅 의미론에서는
정답의 각 자모가 한 번씩만 소모되어, 예컨대 추측 쌀(ㅅㅅㅏㄹ) vs 정답 삶(ㅅㅏㄹㅁ)이면
정답에 ㅅ이 하나뿐이므로 첫 ㅅ이 s로 소모하고 두 번째 ㅅ은 o가 됩니다(`sobb`).
다른 판정 규칙이 필요하면 `KoreanWordle/Feedback.lean`의 `compute`를 교체하고
이 테스트들을 그 규칙에 맞게 갱신하세요.

| 대상 | 내용 |
| --- | --- |
| `KoreanJamo` | 자모 분해 라이브러리 (독립 — 솔버에 의존하지 않음) |
| `KoreanWordle` | 판정(`Feedback`)·사전·랭킹(`Solver`)·Web API 순수 로직(`Api`) |
| `Tests` | `lake test`용 `#guard` 스위트 |
| `kwordle` | CLI/REPL 실행 파일 (`Main.lean`) |
| `WebJS` | EmitJS 경계 래퍼 (`WebJS.lean` — 브라우저 데모가 직접 호출하는 순수 함수들) |
| `web/` | 브라우저 데모의 SolidStart(SolidJS) 앱 — GitHub Pages 배포 대상 (사용법 팝업, 자동 프리필 등) |

꼬들(두벌식 낱자, ㅐㅔㅒㅖ 유지) 방식 분해도 `KoreanJamo.kordle`로 들어 있어
`Main.lean`의 `tables` 정의 하나만 바꾸면 전환됩니다.

단어 목록 출처: [acidsound/korean_wordlist](https://github.com/acidsound/korean_wordlist) (국립국어원 표준국어대사전 기반).
