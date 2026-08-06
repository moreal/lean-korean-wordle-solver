import Std.Http
import KoreanWordle

/-!
Web UI 서버 (`lake exe kwordle-web [사전경로] [포트]`).
`Std.Http` 내장 서버로 `web/index.html`과 JSON API 두 개를 서빙한다.
도메인 로직은 전부 `KoreanWordle.Api`(순수)에 있고 이 파일은 HTTP 송수신만 한다.
-/

open Std.Http Std.Async Std.Net
open Lean (Json)
open KoreanWordle

def defaultWebDictPath : String := "data/words.txt"
def defaultPort : Nat := 8080
def indexPath : System.FilePath := "web/index.html"

/-- CLI(`Main.lean`)와 같은 완전 분해 규칙을 쓴다. -/
def webTables : KoreanJamo.Tables := KoreanJamo.full

/-- 요청 바디 상한 (기록 목록 JSON이므로 넉넉한 1MiB). -/
def maxBodyBytes : UInt64 := (1 : UInt64) <<< 20

def jsonRes (b : Response.Builder) (j : Json) : ContextAsync (Response Body.Any) := do
  let r ← b.json j.compress
  return (r : Response Body.Any)

def htmlRes (b : Response.Builder) (content : String) : ContextAsync (Response Body.Any) := do
  let r ← b.html content
  return (r : Response Body.Any)

/-- 정적 자산(`app.css`/`app.js`). `/`와 마찬가지로 매 요청마다 다시 읽으므로
서버 재시작 없이 UI를 고칠 수 있다. MIME을 정확히 지정해야 한다 — 브라우저는
`text/css`가 아니면 스타일시트를, `text/javascript`가 아니면 ESM 모듈을 차단한다. -/
def assetRes (path : System.FilePath) (mime : String) : ContextAsync (Response Body.Any) := do
  match ← (IO.FS.readBinFile path).toBaseIO with
  | .ok bytes =>
    let b := Response.ok.header Header.Name.contentType (Header.Value.ofString! mime)
    let r ← b.fromBytes bytes
    return (r : Response Body.Any)
  | .error _ => jsonRes Response.notFound (Api.errJson s!"{path} 파일이 없습니다")

/-- POST 바디를 JSON으로 읽어 순수 핸들러에 넘긴다. 파싱 실패는 400. -/
def jsonApi (req : Request Body.Stream) (handle : Json → Json) :
    ContextAsync (Response Body.Any) := do
  let bodyStr : String ← req.body.readAll (maximumSize := some maxBodyBytes)
  match Json.parse bodyStr with
  | .error e => jsonRes Response.badRequest (Api.errJson s!"JSON 파싱 실패: {e}")
  | .ok j => jsonRes Response.ok (handle j)

def handler (dict : Array Entry) (req : Request Body.Stream) :
    ContextAsync (Response Body.Any) := do
  match req.line.method, toString req.line.uri.path with
  | .get, "/" =>
    -- 매 요청마다 읽으므로 UI는 서버 재시작 없이 수정할 수 있다.
    match ← (IO.FS.readFile indexPath).toBaseIO with
    | .ok content => htmlRes Response.ok content
    | .error _ => jsonRes Response.notFound (Api.errJson s!"{indexPath} 파일이 없습니다")
  | .get, "/app.css" => assetRes "web/app.css" "text/css; charset=utf-8"
  | .get, "/app.js" => assetRes "web/app.js" "text/javascript; charset=utf-8"
  | .post, "/api/decompose" => jsonApi req (Api.handleDecompose webTables)
  | .post, "/api/suggest" => jsonApi req (Api.handleSuggest webTables dict)
  | _, path => jsonRes Response.notFound (Api.errJson s!"알 수 없는 경로: {path}")

def main (args : List String) : IO UInt32 := do
  let dictPath := args[0]?.getD defaultWebDictPath
  let port := (args[1]?.bind String.toNat?).getD defaultPort
  let dict ←
    try
      loadDict webTables (System.FilePath.mk dictPath)
    catch e =>
      IO.eprintln s!"사전 파일을 열 수 없습니다: {dictPath} ({e})"
      IO.eprintln "먼저 scripts/fetch-words.sh 로 data/words.txt 를 만들거나, 사전 경로를 첫 인자로 지정하세요."
      return (1 : UInt32)
  IO.println s!"사전 로드 완료: {dict.size}개 단어 ({dictPath})"
  IO.println s!"http://127.0.0.1:{port} 에서 대기 중 (종료: Ctrl+C)"
  (← IO.getStdout).flush
  let addr : SocketAddress := .v4 { addr := IPv4Addr.ofParts 127 0 0 1, port := port.toUInt16 }
  Async.block do
    let server ← Server.serve addr (Server.Handler.ofFn (handler dict))
    server.waitShutdown
  return 0
