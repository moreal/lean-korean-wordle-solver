// runtime.js — Lean 4 EmitJS 백엔드의 런타임 (EMIT_JS_PLAN.md §4)
//
// 값 표현 (§4.1, 하이브리드 개정):
//   - 필드 없는 생성자 / 박싱된 작은 스칼라  → Number
//   - Nat / Int / USize                     → |v| ≤ 2^53-1 이면 Number, 초과만 BigInt
//     (정준 표현: 같은 값이 두 표현으로 공존하지 않는다. 크기 비교·동등은
//      JS의 혼합 비교(<, <=, ==)가 수학적으로 옳으므로 그대로 쓴다)
//   - UInt64                                → 항상 BigInt (해시 믹싱이 2^53을 넘나들어
//     혼합 표현의 분기 비용만 늘고 이득이 없다)
//   - 힙 객체 (ctor/클로저/문자열/배열/…)    → { t, rc, ... }
//     · ctor    { t: cidx, rc, n, f0, f1, … }  — 고정 슬롯 (배열 없이 1할당).
//       n = 객체 필드 수(자식 순회 범위); 스칼라(usize/ssize) 슬롯은 n 이후 인덱스에
//       고정 프로퍼티로 존재하고 순회에서 제외된다. ctor 판별은 `n !== undefined`.
//     · closure { t: -1, rc, fn, arity, args }
//     · string  { t: 249, rc, s: jsString|null, buf: Uint8Array|null, off, len }   (§4.3)
//       — 바이트-우선: 파일에서 태어난 문자열은 s = null(지연 디코드, S()),
//         buf/off/len이 정본이다. 부분 문자열(extract)은 buf 공유 + off/len 산술만이라
//         뷰 객체 할당이 없다. s로 태어난 문자열(리터럴)은 buf = null(지연 인코딩, sbuf()).
//         불변식: s와 buf 중 적어도 하나는 non-null.
//     · array   { t: 246, rc, f: [elems] }     (가변 길이라 배열 유지; ByteArray t:248도)
//     · ref     { t: 251, rc, v }
//     · handle  { t: 254, rc, h: {...} }
//
// RC는 에뮬레이션한다 (§4.4): 메모리 해제는 GC 몫이지만, rc "카운트"는 C 런타임과
// 동일하게 유지해야 한다. 특히 dec로 rc가 0이 되면 (C의 free처럼) 자식들의 rc를
// 재귀적으로 감소시켜야 한다 — 이걸 빼먹으면 필드 추출 패턴(자식 inc 후 컨테이너 dec)이
// 자식 rc를 영구히 부풀려, rc === 1 제자리 갱신 fast path가 전부 죽는다
// (예: qsort가 스왑마다 배열 전체를 복사해 O(n²)이 된다).
// 같은 이유로 extern들도 C ABI의 소유권 규약(fget은 inc해 반환, 공유 배열 복사 시
// 원소 inc, uset은 옛 원소 dec 등)을 그대로 따른다.
// persistent(닫힌 항)는 rc = Infinity — 항상 "공유됨"으로 판정되고 죽지 않는다.

import * as __self from "./runtime.js";

// ───────────────────────── 진단 (§4.7)

export function __check(syms) {
  const missing = syms.filter((s) => !(s in __self));
  if (missing.length)
    throw new Error("runtime.js missing externs: " + missing.join(", "));
}

export function __missing(name) {
  throw new Error("missing extern called: " + name);
}

export function __io_check(res, what) {
  if (tag(res) === 0) return res.f0;
  throw new Error("initializer failed: " + what + ": " + io_error_str(res.f0));
}

// ───────────────────────── 하이브리드 수 표현 헬퍼

const MAXN = 9007199254740991;   // Number.MAX_SAFE_INTEGER = 2^53 - 1
const MAXB = 9007199254740991n;

// Nat/USize 정규화: 0 ≤ b — 2^53 이하는 Number로
function nnorm(b) { return b <= MAXB ? Number(b) : b; }
// Int 정규화: |b| ≤ 2^53-1 이면 Number로
function inorm(b) { return b <= MAXB && b >= -MAXB ? Number(b) : b; }
// 어느 표현이든 BigInt로
function nb(x) { return typeof x === "bigint" ? x : BigInt(x); }

// ───────────────────────── 객체 모델

export function tag(x) {
  return typeof x === "object" ? x.t : Number(x);
}

// 주의: 문자열에 n: 0을 줘서 lean_free의 부재-프로퍼티 프로브(f/args/v)를 없애는 시도는
// 측정 결과 +11% 손해였다 (2026-08-06, 13회 반복 — 원인 불명확하나 문자열 셰이프 변화가
// 핫한 문자열 연산 IC 전반에 미치는 영향으로 추정). 재시도 금지.
export function lean_mk_string(s) {
  return { t: 249, rc: 1, s, buf: null, off: 0, len: 0 };
}

// 바이트 표현을 이미 아는 곳(파일 입력, extract)에서 만든다. s는 대개 null(지연 디코드).
// buf는 부모 버퍼를 공유해도 된다 — 문자열은 buf를 절대 변경하지 않는다. 대신 공유 buf는
// 부모를 살려두므로(거대 파일의 조각을 오래 보관하는 병리적 경우) 메모리 유지 비용이 있다.
// 불변식: `buf`는 항상 **순수 Uint8Array**다. Node의 Buffer도 Uint8Array이지만 별도 맵을
// 가지므로, 섞이면 바이트를 읽는 모든 지점(인덱싱·length)이 다형이 된다.
// 파일/스트림 경로는 Buffer를 다루니 반드시 정규화해서 넣는다.
function mk_string_with_bytes(s, buf, off, len) {
  return { t: 249, rc: 1, s, buf, off, len };
}

// Buffer(또는 그 subarray)를 복사 없이 순수 Uint8Array 뷰로
function u8_view(b, start, end) {
  return new Uint8Array(b.buffer, b.byteOffset + start, end - start);
}

// TextEncoder/TextDecoder는 상태가 없으므로 전역 1개를 재사용한다
// (호출마다 만들면 사전 로드 같은 대량 문자열 경로가 수백 ms 느려진다).
const UTF8_ENC = new TextEncoder();
const UTF8_DEC = new TextDecoder();

// 짧은 문자열은 TextEncoder 호출 오버헤드가 인코딩 자체보다 커서 수동 인코딩이 빠르다.
// 길이를 먼저 세는 2-패스: 과할당분이 GC에 남지 않도록 정확한 크기로 만든다.
function utf8_encode_short(s) {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    n += c < 0x80 ? 1 : c < 0x800 ? 2 : c >= 0xd800 && c < 0xdc00 ? (i++, 4) : 3;
  }
  const out = new Uint8Array(n);
  let k = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) out[k++] = c;
    else if (c < 0x800) {
      out[k++] = 0xc0 | (c >> 6);
      out[k++] = 0x80 | (c & 0x3f);
    } else if (c >= 0xd800 && c < 0xdc00) {
      const cp = 0x10000 + ((c - 0xd800) << 10) + (s.charCodeAt(++i) - 0xdc00);
      out[k++] = 0xf0 | (cp >> 18);
      out[k++] = 0x80 | ((cp >> 12) & 0x3f);
      out[k++] = 0x80 | ((cp >> 6) & 0x3f);
      out[k++] = 0x80 | (cp & 0x3f);
    } else {
      out[k++] = 0xe0 | (c >> 12);
      out[k++] = 0x80 | ((c >> 6) & 0x3f);
      out[k++] = 0x80 | (c & 0x3f);
    }
  }
  return out;
}

// 바이트 보장: buf가 없으면(리터럴 태생) 지금 인코딩해 채운다. 반환은 buf.
// 이후 바이트 접근은 o.buf[o.off + i] (i는 String.Pos — 문자열 시작 기준 상대 오프셋).
function sbuf(o) {
  if (o.buf === null) {
    const b = o.s.length <= 24 ? utf8_encode_short(o.s) : UTF8_ENC.encode(o.s);
    o.buf = b;
    o.off = 0;
    o.len = b.length;
  }
  return o.buf;
}

// UTF-16 투영 보장: s가 없으면(바이트 태생) 지금 디코드해 채운다.
// 짧은 조각은 TextDecoder 호출 오버헤드가 커서 수동 디코딩이 빠르다 (utf8_slice_to_str).
function S(o) {
  if (o.s !== null) return o.s;
  const b = o.buf, i = o.off, j = i + o.len;
  return (o.s = o.len <= 48 ? utf8_slice_to_str(b, i, j) : UTF8_DEC.decode(b.subarray(i, j)));
}

export function lean_mark_persistent(o) {
  if (typeof o !== "object" || o === null || o.rc === Infinity) return;
  o.rc = Infinity;
  if (o.n !== undefined) {
    for (let i = 0; i < o.n; i++) lean_mark_persistent(o["f" + i]); // 콜드 경로 — 계산 키 허용
  }
  if (o.f) for (const x of o.f) lean_mark_persistent(x);
  if (o.args) for (const x of o.args) lean_mark_persistent(x);
  if (o.v !== undefined) lean_mark_persistent(o.v);
}

export function lean_is_exclusive(o) {
  return typeof o === "object" && o.rc === 1;
}

// ───────────────────────── dec (§4.4: rc가 0이 되면 자식을 재귀 해제)

// 명시적 스택 순회 — 긴 List 해제 시 호출 스택 오버플로를 피한다 (C 런타임의 todo 리스트와 동일)
export function lean_dec_ref(o) {
  if (--o.rc === 0) lean_free(o);
}

// rc가 이미 0에 닿은 객체의 자식 rc를 재귀 감소시킨다 (C의 lean_free_object에 대응).
// 방출 코드의 dec는 카운터 감소를 호출 지점에 인라인하고(사이트별 단형 접근),
// 죽은 객체에 대해서만 여기로 들어온다.
export function lean_free(o) {
  let stack = null;
  for (;;) {
    const n = o.n;
    if (n !== undefined) {
      // ctor 고정 슬롯: 소형 arity는 언롤된 fallthrough switch로 순회한다
      // ("f"+i 문자열 키 생성이 hot path에 끼는 것을 피한다)
      if (n > 8) {
        for (let i = 8; i < n; i++) {
          const c = o["f" + i];
          if (typeof c === "object" && --c.rc === 0) (stack ??= []).push(c);
        }
      }
      switch (n > 8 ? 8 : n) {
        case 8: { const c = o.f7; if (typeof c === "object" && --c.rc === 0) (stack ??= []).push(c); }
        case 7: { const c = o.f6; if (typeof c === "object" && --c.rc === 0) (stack ??= []).push(c); }
        case 6: { const c = o.f5; if (typeof c === "object" && --c.rc === 0) (stack ??= []).push(c); }
        case 5: { const c = o.f4; if (typeof c === "object" && --c.rc === 0) (stack ??= []).push(c); }
        case 4: { const c = o.f3; if (typeof c === "object" && --c.rc === 0) (stack ??= []).push(c); }
        case 3: { const c = o.f2; if (typeof c === "object" && --c.rc === 0) (stack ??= []).push(c); }
        case 2: { const c = o.f1; if (typeof c === "object" && --c.rc === 0) (stack ??= []).push(c); }
        case 1: { const c = o.f0; if (typeof c === "object" && --c.rc === 0) (stack ??= []).push(c); }
      }
    } else {
      const kids = o.f ?? o.args;
      if (kids !== undefined) {
        for (let i = 0; i < kids.length; i++) {
          const c = kids[i];
          if (typeof c === "object" && --c.rc === 0) (stack ??= []).push(c);
        }
      } else if (o.v !== undefined) {
        const c = o.v;
        if (typeof c === "object" && --c.rc === 0) (stack ??= []).push(c);
      }
    }
    if (stack === null || stack.length === 0) return;
    o = stack.pop();
  }
}

export function lean_dec(x) {
  if (typeof x === "object") lean_dec_ref(x);
}

export function lean_dec_ref_n(o, n) {
  o.rc -= n - 1;
  lean_dec_ref(o);
}

// ───────────────────────── 클로저 적용 (§4.5)

// 클로저는 owned로 소비된다: rc === 1이면 고정 인자를 "이동"(rc 무변), 공유 상태면
// C의 apply와 동일하게 고정 인자를 inc하고 클로저를 dec한다 (클로저가 계속 들고 있으므로).
function closure_spend(c) {
  if (c.rc !== 1) {
    c.rc--;
    for (const x of c.args) if (typeof x === "object") x.rc++;
  }
}

export function lean_apply(c, args) {
  for (;;) {
    const have = c.args.length + args.length;
    if (have === c.arity) {
      closure_spend(c);
      return c.fn(...c.args, ...args);
    }
    if (have < c.arity) {
      closure_spend(c);
      return { t: -1, rc: 1, fn: c.fn, arity: c.arity, args: [...c.args, ...args] };
    }
    const need = c.arity - c.args.length;
    closure_spend(c);
    const r = c.fn(...c.args, ...args.slice(0, need));
    args = args.slice(need);
    c = r;
  }
}

// ───────────────────────── IO 결과 (EST.Out: ok/error 각 1필드)

export function lean_io_result_mk_ok(v) {
  return { t: 0, rc: 1, n: 1, f0: v };
}
export function lean_io_result_mk_error(e) {
  return { t: 1, rc: 1, n: 1, f0: e };
}

function io_error_str(e) {
  // IO.Error의 정확한 렌더링 대신 최선의 근사: 첫 문자열 필드를 찾는다
  if (typeof e === "object" && e.n !== undefined) {
    for (let i = 0; i < e.n; i++) {
      const x = e["f" + i];
      if (typeof x === "object" && x.t === 249) return S(x);
      if (typeof x === "object" && x.n !== undefined) {
        const inner = io_error_str(x);
        if (inner !== "<unknown IO.Error>") return inner;
      }
    }
  }
  return "<unknown IO.Error>";
}

export function lean_io_result_show_error(res) {
  host.stderr("uncaught IO error: " + io_error_str(res.f0) + "\n");
}

function mk_user_error(msg) {
  // IO.Error.userError는 마지막 생성자(문자열 1필드) — cidx는 IOError.lean 정의 순서에 따름
  return { t: 18, rc: 1, n: 1, f0: lean_mk_string(msg) };
}

export function lean_mk_io_user_error(s) {
  return { t: 18, rc: 1, n: 1, f0: s };
}

// ───────────────────────── 호스트 IO (Node 기본, 브라우저는 set_host로 주입)

function node_write(fd) {
  return (s) => {
    const buf = Buffer.from(s, "utf8");
    let off = 0;
    while (off < buf.length) off += _fs().writeSync(fd, buf, off, buf.length - off);
  };
}

let _fs_mod = null;
function _fs() {
  if (_fs_mod === null) {
    if (typeof process === "undefined") throw new Error("file IO needs Node (browser: set_host)");
    _fs_mod = process.getBuiltinModule("node:fs");
  }
  return _fs_mod;
}

// Buffer는 Node 전용이므로 모듈 로드 시점(브라우저 포함)에는 참조하지 않는다 — 첫 사용 때 초기화
const stdin_state = { buf: null, eof: false };

function node_stdin_getline() {
  // 동기 stdin 줄 읽기: \n 포함해 돌려준다 (C lean_get_line과 동일), EOF면 ""
  if (stdin_state.buf === null) stdin_state.buf = Buffer.alloc(0);
  for (;;) {
    const nl = stdin_state.buf.indexOf(10);
    if (nl >= 0) {
      const line = stdin_state.buf.subarray(0, nl + 1).toString("utf8");
      stdin_state.buf = stdin_state.buf.subarray(nl + 1);
      return line;
    }
    if (stdin_state.eof) {
      const line = stdin_state.buf.toString("utf8");
      stdin_state.buf = Buffer.alloc(0);
      return line;
    }
    const chunk = Buffer.alloc(65536);
    let n = 0;
    try {
      n = _fs().readSync(0, chunk, 0, chunk.length, null);
    } catch (e) {
      if (e.code === "EAGAIN") continue; // 논블로킹 tty — 재시도
      if (e.code === "EOF") n = 0;
      else throw e;
    }
    if (n === 0) stdin_state.eof = true;
    else stdin_state.buf = Buffer.concat([stdin_state.buf, chunk.subarray(0, n)]);
  }
}

export const host = {
  stdout: null,
  stderr: null,
  getLine: null,
  isTty: (fd) => {
    try {
      return typeof process !== "undefined" &&
        (fd === 0 ? process.stdin : fd === 1 ? process.stdout : process.stderr).isTTY === true;
    } catch { return false; }
  },
};

export function set_host(h) {
  Object.assign(host, h);
}

function host_init() {
  if (host.stdout === null) {
    if (typeof process !== "undefined") {
      host.stdout = node_write(1);
      host.stderr = node_write(2);
      host.getLine = node_stdin_getline;
    } else {
      host.stdout = (s) => console.log(s);
      host.stderr = (s) => console.error(s);
      host.getLine = () => "";
    }
  }
}
host_init();

// ───────────────────────── IO.FS.Stream (flush, read, write, getLine, putStr, isTty)

function mk_closure(fn, arity) {
  return { t: -1, rc: 1, fn, arity, args: [] };
}

function mk_stream(fd) {
  const s = {
    t: 0, rc: 1, n: 6,
    f0: mk_closure((_w) => lean_io_result_mk_ok(0), 1), // flush
    f1: mk_closure((_n, _w) => lean_io_result_mk_error(mk_user_error("Stream.read: not supported")), 2),
    f2: mk_closure((_b, _w) => lean_io_result_mk_error(mk_user_error("Stream.write: not supported")), 2),
    f3: mk_closure((_w) => {
      if (fd !== 0) return lean_io_result_mk_error(mk_user_error("getLine on output stream"));
      return lean_io_result_mk_ok(lean_mk_string(host.getLine()));
    }, 1), // getLine
    f4: mk_closure((s, _w) => {
      (fd === 2 ? host.stderr : host.stdout)(S(s));
      return lean_io_result_mk_ok(0);
    }, 2), // putStr
    f5: mk_closure((_w) => (host.isTty(fd) ? 1 : 0), 1), // isTty : BaseIO — 값 직접 반환
  };
  // 전역 캐시가 계속 들고 있으므로 persistent — 호출자들의 dec에 죽지 않는다
  lean_mark_persistent(s);
  return s;
}

const streams = { 0: null, 1: null, 2: null };

export function lean_get_stdin() {
  return (streams[0] ??= mk_stream(0));
}
export function lean_get_stdout() {
  return (streams[1] ??= mk_stream(1));
}
export function lean_get_stderr() {
  return (streams[2] ??= mk_stream(2));
}

// ───────────────────────── IO.FS.Handle (파일)

export function lean_io_prim_handle_mk(path, mode) {
  // mode: IO.FS.Mode = read | write | writeNew | readWrite | append (cidx 순서)
  const flags = ["r", "w", "wx", "r+", "a"][Number(mode)] ?? "r";
  try {
    const fd = _fs().openSync(S(path), flags);
    return lean_io_result_mk_ok({ t: 254, rc: 1, h: { fd, buf: Buffer.alloc(0), eof: false } });
  } catch (e) {
    return lean_io_result_mk_error(mk_user_error(`failed to open '${S(path)}': ${e.message}`));
  }
}

// 줄의 UTF-8 바이트 슬라이스를 돌려준다 (\n 포함, EOF면 빈 슬라이스).
// 반환 뷰가 참조하는 버퍼는 이후 다시 쓰이지 않으므로(concat이 새 버퍼를 만든다) 안전하다.
function handle_getline_bytes(h) {
  for (;;) {
    const nl = h.buf.indexOf(10);
    if (nl >= 0) {
      const line = h.buf.subarray(0, nl + 1);
      h.buf = h.buf.subarray(nl + 1);
      return line;
    }
    if (h.eof) {
      const line = h.buf;
      h.buf = Buffer.alloc(0);
      return line;
    }
    const chunk = Buffer.alloc(65536);
    const n = _fs().readSync(h.fd, chunk, 0, chunk.length, null);
    if (n === 0) h.eof = true;
    else h.buf = Buffer.concat([h.buf, chunk.subarray(0, n)]);
  }
}

export function lean_io_prim_handle_get_line(hobj) {
  try {
    // 파일 내용은 이미 UTF-8 — 디코드 없이 바이트만 부착한다 (s는 지연 디코드).
    const b = handle_getline_bytes(hobj.h);
    return lean_io_result_mk_ok(
      mk_string_with_bytes(null, u8_view(b, 0, b.length), 0, b.length));
  } catch (e) {
    return lean_io_result_mk_error(mk_user_error(e.message));
  }
}

// IO.FS.Handle.lines의 네이티브 구현 (fdecl 인트린식 오버라이드 — Externs.fdeclOverride).
// v4.31 Init.System.IO의 Lean 정의와 의미론이 정확히 일치해야 한다:
//   - getLine이 ""(EOF)이면 종료
//   - 줄이 \n으로 끝나면 \n 제거, 남은 끝이 \r이면 그것도 제거, push 후 계속
//   - \n 없이 끝나는 마지막 줄은 그대로(\r 유지) push 후 종료
// 줄마다 getLine을 도는 대신 남은 스트림을 통째로 읽어 분할하고, 각 줄 문자열에
// UTF-8 바이트 뷰를 캐시로 부착한다 (이후 trim/Pos 연산의 재인코딩 제거).
export function lean_emitjs_handle_lines(hobj, _w) {
  try {
    const h = hobj.h;
    const chunks = [h.buf];
    while (!h.eof) {
      const chunk = Buffer.alloc(262144);
      const n = _fs().readSync(h.fd, chunk, 0, chunk.length, null);
      if (n === 0) h.eof = true;
      else chunks.push(chunk.subarray(0, n));
    }
    const buf = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks);
    h.buf = Buffer.alloc(0);
    // 파일 전체를 순수 Uint8Array로 1회 정규화 — 모든 줄 문자열이 이 buf를 공유하고
    // off/len만 다르다. 줄당 뷰 객체도, 디코드도 없다 (s는 지연 디코드).
    const u8 = new Uint8Array(buf.buffer, buf.byteOffset, buf.length);
    const f = [];
    let start = 0;
    for (;;) {
      const nl = buf.indexOf(10, start);
      if (nl < 0) break;
      let end = nl;
      if (end > start && buf[end - 1] === 13) end--; // \r\n → \r까지 제거
      f.push(mk_string_with_bytes(null, u8, start, end - start));
      start = nl + 1;
    }
    if (start < buf.length) {
      f.push(mk_string_with_bytes(null, u8, start, buf.length - start));
    }
    lean_dec(hobj); // h는 owned로 소비 (Handle은 자식이 없다)
    return lean_io_result_mk_ok({ t: 246, rc: 1, f });
  } catch (e) {
    return lean_io_result_mk_error(mk_user_error(e.message));
  }
}

export function lean_io_prim_handle_put_str(hobj, s) {
  try {
    const buf = Buffer.from(S(s), "utf8");
    let off = 0;
    while (off < buf.length) off += _fs().writeSync(hobj.h.fd, buf, off, buf.length - off);
    return lean_io_result_mk_ok(0);
  } catch (e) {
    return lean_io_result_mk_error(mk_user_error(e.message));
  }
}

export function lean_io_prim_handle_flush(_hobj) {
  return lean_io_result_mk_ok(0);
}

export function lean_io_prim_handle_is_tty(hobj) {
  return lean_io_result_mk_ok(0);
}

// ───────────────────────── panic

export function lean_panic_fn(dflt, msg) {
  host.stderr(S(msg) + "\n");
  return dflt;
}
export function lean_panic_fn_borrowed(dflt, msg) { return lean_panic_fn(dflt, msg); }

// ───────────────────────── Nat (하이브리드: ≤ 2^53-1 Number, 초과 BigInt)
//
// fast path의 정확성 근거: 두 정수 피연산자가 안전 범위이고 참 결과가 안전 범위면
// IEEE 연산은 정확하다(표현 가능한 참 값은 반올림 없이 그대로 나온다). 참 결과가
// 2^53을 넘으면 계산값도 2^53 이상으로 반올림되므로 `r <= MAXN` 검사가 곧 정확성 검사다.
// 나눗셈은 `(a - a%b) / b` 꼴로 쓴다 — a%b는 정수 연산이라 정확하고, 몫은 나누어
// 떨어지는 안전 정수 나눗셈이라 정확하다.

export function lean_nat_add(a, b) {
  if (typeof a === "number" && typeof b === "number") {
    const r = a + b;
    if (r <= MAXN) return r;
  }
  return nb(a) + nb(b); // 참 결과 > MAXN — BigInt 유지가 정준
}
export function lean_nat_sub(a, b) {
  if (typeof a === "number" && typeof b === "number") return a > b ? a - b : 0;
  const x = nb(a), y = nb(b);
  return x > y ? nnorm(x - y) : 0;
}
export function lean_nat_mul(a, b) {
  if (typeof a === "number" && typeof b === "number") {
    const r = a * b;
    if (r <= MAXN) return r;
    return BigInt(a) * BigInt(b);
  }
  return nnorm(nb(a) * nb(b)); // 한쪽이 big이어도 0·1 곱은 작아질 수 있다
}
export function lean_nat_div(a, b) {
  if (typeof a === "number" && typeof b === "number")
    return b === 0 ? 0 : (a - (a % b)) / b;
  const x = nb(a), y = nb(b);
  return y === 0n ? 0 : nnorm(x / y);
}
export function lean_nat_mod(a, b) {
  if (typeof a === "number" && typeof b === "number") return b === 0 ? a : a % b;
  const x = nb(a), y = nb(b);
  return y === 0n ? nnorm(x) : nnorm(x % y);
}
export function lean_nat_dec_eq(a, b) { return a == b ? 1 : 0; }   // == 는 혼합 표현도 수학적 비교
export function lean_nat_dec_lt(a, b) { return a < b ? 1 : 0; }
export function lean_nat_dec_le(a, b) { return a <= b ? 1 : 0; }
export function lean_nat_land(a, b) {
  if (typeof a === "number" && typeof b === "number") {
    if (a < 4294967296 && b < 4294967296) return (a & b) >>> 0;
    return Number(BigInt(a) & BigInt(b)); // 결과 ≤ min(a,b) ≤ MAXN
  }
  return nnorm(nb(a) & nb(b));
}
export function lean_nat_lor(a, b) {
  if (typeof a === "number" && typeof b === "number" && a < 4294967296 && b < 4294967296)
    return (a | b) >>> 0;
  return nnorm(nb(a) | nb(b));
}
export function lean_nat_lxor(a, b) {
  if (typeof a === "number" && typeof b === "number" && a < 4294967296 && b < 4294967296)
    return (a ^ b) >>> 0;
  return nnorm(nb(a) ^ nb(b));
}
export function lean_nat_shiftl(a, b) {
  if (typeof a === "number" && typeof b === "number") {
    const r = a * 2 ** b; // 2^b는 정확한 거듭제곱, 참 결과 ≤ MAXN이면 r도 정확
    if (r <= MAXN) return r;
  }
  return nnorm(nb(a) << nb(b));
}
export function lean_nat_shiftr(a, b) {
  if (typeof a === "number" && typeof b === "number")
    return Math.floor(a / 2 ** b); // b ≥ 1024면 Infinity로 나눠 0 — 올바른 절단
  return nnorm(nb(a) >> nb(b));
}
export function lean_nat_pow(a, b) { return nnorm(nb(a) ** nb(b)); }
export function lean_nat_gcd(a, b) {
  if (typeof a === "number" && typeof b === "number") {
    while (b !== 0) { const t = a % b; a = b; b = t; }
    return a;
  }
  let x = nb(a), y = nb(b);
  while (y !== 0n) { const t = x % y; x = y; y = t; }
  return nnorm(x);
}
export function lean_nat_log2(a) {
  let r = 0;
  if (typeof a === "number") {
    while (a >= 2) { a = (a - (a % 2)) / 2; r++; }
  } else {
    let x = a;
    while (x >= 2n) { x >>= 1n; r++; }
  }
  return r;
}
export function lean_nat_repr(n) { return lean_mk_string(n.toString()); }

// ───────────────────────── Int (하이브리드; div/mod는 T-division, ediv/emod는 유클리드)
// JS의 %는 절단 나머지(부호는 피제수를 따름)라 T-division과 정확히 일치한다.

export function lean_int_add(a, b) {
  if (typeof a === "number" && typeof b === "number") {
    const r = a + b;
    if (r >= -MAXN && r <= MAXN) return r;
  }
  return nb(a) + nb(b);
}
export function lean_int_sub(a, b) {
  if (typeof a === "number" && typeof b === "number") {
    const r = a - b;
    if (r >= -MAXN && r <= MAXN) return r;
  }
  return nb(a) - nb(b);
}
export function lean_int_mul(a, b) {
  if (typeof a === "number" && typeof b === "number") {
    const r = a * b;
    if (r >= -MAXN && r <= MAXN) return r;
    return BigInt(a) * BigInt(b);
  }
  return inorm(nb(a) * nb(b));
}
export function lean_int_neg(a) {
  if (typeof a === "number") return a === 0 ? 0 : -a;
  return -a;
}
export function lean_int_div(a, b) {
  if (typeof a === "number" && typeof b === "number")
    return b === 0 ? 0 : (a - (a % b)) / b;
  const x = nb(a), y = nb(b);
  return y === 0n ? 0 : inorm(x / y);
}
export function lean_int_mod(a, b) {
  if (typeof a === "number" && typeof b === "number") return b === 0 ? a : a % b;
  const x = nb(a), y = nb(b);
  return y === 0n ? inorm(x) : inorm(x % y);
}
export function lean_int_ediv(a, b) {
  if (typeof a === "number" && typeof b === "number") {
    if (b === 0) return 0;
    const r = a % b;
    const q = (a - r) / b;
    return r < 0 ? (b > 0 ? q - 1 : q + 1) : q;
  }
  const x = nb(a), y = nb(b);
  if (y === 0n) return 0;
  const q = x / y, r = x % y;
  return inorm(r < 0n ? (y > 0n ? q - 1n : q + 1n) : q);
}
export function lean_int_emod(a, b) {
  if (typeof a === "number" && typeof b === "number") {
    if (b === 0) return a;
    const r = a % b;
    return r < 0 ? r + Math.abs(b) : r;
  }
  const x = nb(a), y = nb(b);
  if (y === 0n) return inorm(x);
  const r = x % y;
  return inorm(r < 0n ? r + (y < 0n ? -y : y) : r);
}
export function lean_int_dec_eq(a, b) { return a == b ? 1 : 0; }
export function lean_int_dec_lt(a, b) { return a < b ? 1 : 0; }
export function lean_int_dec_le(a, b) { return a <= b ? 1 : 0; }
export function lean_int_dec_nonneg(a) { return a >= 0 ? 1 : 0; }
export function lean_nat_to_int(n) { return n; }
export function lean_int_neg_succ_of_nat(n) {
  // -(n+1): n = 2^53-1이면 결과 -2^53이 안전 범위를 벗어나 BigInt가 정준
  if (typeof n === "number") return n === MAXN ? -MAXB - 1n : -n - 1;
  return -n - 1n;
}
export function lean_int_to_nat(a) { return a < 0 ? 0 : a; }
export function lean_nat_abs(a) {
  if (typeof a === "number") return a < 0 ? -a : a;
  return a < 0n ? -a : a;
}

// ───────────────────────── 고정폭 정수 (u8/u16/u32 = Number, u64 = BigInt, usize = 하이브리드)

export function lean_uint8_of_nat(n) {
  return typeof n === "number" ? n & 0xff : Number(n & 0xffn); // 256 | 2^32 → ToInt32 후 마스크도 정확
}
export function lean_uint8_to_nat(a) { return a; }
export function lean_uint16_of_nat(n) {
  return typeof n === "number" ? n & 0xffff : Number(n & 0xffffn);
}
export function lean_uint16_to_nat(a) { return a; }
export function lean_uint32_of_nat(n) {
  return typeof n === "number" ? n >>> 0 : Number(n & 0xffffffffn);
}
export function lean_uint32_to_nat(a) { return a; }
export function lean_uint64_of_nat(n) { return BigInt.asUintN(64, nb(n)); }
export function lean_uint64_to_nat(a) { return nnorm(a); }
export function lean_usize_of_nat(n) {
  return typeof n === "number" ? n : nnorm(BigInt.asUintN(64, n));
}
export function lean_usize_to_nat(a) { return a; }

export function lean_uint32_add(a, b) { return (a + b) >>> 0; }
export function lean_uint32_sub(a, b) { return (a - b) >>> 0; }
export function lean_uint32_mul(a, b) { return Math.imul(a, b) >>> 0; }
export function lean_uint32_div(a, b) { return b === 0 ? 0 : (a / b) >>> 0; }
export function lean_uint32_mod(a, b) { return b === 0 ? a : a % b; }
export function lean_uint32_dec_eq(a, b) { return a === b ? 1 : 0; }
export function lean_uint32_dec_lt(a, b) { return a < b ? 1 : 0; }
export function lean_uint32_dec_le(a, b) { return a <= b ? 1 : 0; }
export function lean_uint32_land(a, b) { return (a & b) >>> 0; }
export function lean_uint32_lor(a, b) { return (a | b) >>> 0; }
export function lean_uint32_lxor(a, b) { return (a ^ b) >>> 0; }
export function lean_uint32_shift_left(a, b) { return (a << (b & 31)) >>> 0; }
export function lean_uint32_shift_right(a, b) { return a >>> (b & 31); }

export function lean_uint64_add(a, b) { return BigInt.asUintN(64, a + b); }
export function lean_uint64_sub(a, b) { return BigInt.asUintN(64, a - b); }
export function lean_uint64_mul(a, b) { return BigInt.asUintN(64, a * b); }
export function lean_uint64_div(a, b) { return b === 0n ? 0n : a / b; }
export function lean_uint64_mod(a, b) { return b === 0n ? a : a % b; }
export function lean_uint64_dec_eq(a, b) { return a === b ? 1 : 0; }
export function lean_uint64_dec_lt(a, b) { return a < b ? 1 : 0; }
export function lean_uint64_dec_le(a, b) { return a <= b ? 1 : 0; }
export function lean_uint64_land(a, b) { return a & b; }
export function lean_uint64_lor(a, b) { return a | b; }
export function lean_uint64_lxor(a, b) { return a ^ b; }
export function lean_uint64_shift_left(a, b) { return BigInt.asUintN(64, a << (b & 63n)); }
export function lean_uint64_shift_right(a, b) { return a >> (b & 63n); }
export function lean_uint64_mix_hash(a, b) {
  // C 런타임과 동일할 필요는 없다 — HashMap 동작에는 결정적 해시면 충분
  return BigInt.asUintN(64, a * 33n + b);
}

export function lean_usize_add(a, b) {
  if (typeof a === "number" && typeof b === "number") {
    const r = a + b;
    if (r <= MAXN) return r;
  }
  return nnorm(BigInt.asUintN(64, nb(a) + nb(b)));
}
export function lean_usize_sub(a, b) {
  if (typeof a === "number" && typeof b === "number" && a >= b) return a - b;
  return nnorm(BigInt.asUintN(64, nb(a) - nb(b)));
}
export function lean_usize_mul(a, b) {
  if (typeof a === "number" && typeof b === "number") {
    const r = a * b;
    if (r <= MAXN) return r;
  }
  return nnorm(BigInt.asUintN(64, nb(a) * nb(b)));
}
export function lean_usize_div(a, b) {
  if (typeof a === "number" && typeof b === "number")
    return b === 0 ? 0 : (a - (a % b)) / b;
  const x = nb(a), y = nb(b);
  return y === 0n ? 0 : nnorm(x / y);
}
export function lean_usize_mod(a, b) {
  if (typeof a === "number" && typeof b === "number") return b === 0 ? a : a % b;
  const x = nb(a), y = nb(b);
  return y === 0n ? nnorm(x) : nnorm(x % y);
}
export function lean_usize_dec_eq(a, b) { return a == b ? 1 : 0; }
export function lean_usize_dec_lt(a, b) { return a < b ? 1 : 0; }
export function lean_usize_dec_le(a, b) { return a <= b ? 1 : 0; }
export function lean_usize_land(a, b) {
  if (typeof a === "number" && typeof b === "number") {
    if (a < 4294967296 && b < 4294967296) return (a & b) >>> 0;
    return Number(BigInt(a) & BigInt(b));
  }
  return nnorm(nb(a) & nb(b)); // HashMap의 hash &&& mask: big & small → small
}
export function lean_usize_lor(a, b) {
  if (typeof a === "number" && typeof b === "number" && a < 4294967296 && b < 4294967296)
    return (a | b) >>> 0;
  return nnorm(nb(a) | nb(b));
}
export function lean_usize_shift_left(a, b) {
  return nnorm(BigInt.asUintN(64, nb(a) << (nb(b) & 63n)));
}
export function lean_usize_shift_right(a, b) {
  return nnorm(nb(a) >> (nb(b) & 63n));
}

export function lean_uint8_dec_eq(a, b) { return a === b ? 1 : 0; }
export function lean_uint8_dec_lt(a, b) { return a < b ? 1 : 0; }
export function lean_uint8_dec_le(a, b) { return a <= b ? 1 : 0; }
export function lean_uint8_add(a, b) { return (a + b) & 0xff; }
export function lean_uint8_sub(a, b) { return (a - b) & 0xff; }
export function lean_uint8_mul(a, b) { return (a * b) & 0xff; }
export function lean_uint8_div(a, b) { return b === 0 ? 0 : Math.floor(a / b); }
export function lean_uint8_mod(a, b) { return b === 0 ? a : a % b; }
export function lean_uint8_land(a, b) { return a & b; }
export function lean_uint8_lor(a, b) { return a | b; }
export function lean_uint8_lxor(a, b) { return a ^ b; }
export function lean_uint8_shift_left(a, b) { return (a << (b & 7)) & 0xff; }
export function lean_uint8_shift_right(a, b) { return a >> (b & 7); }

export function lean_uint16_dec_eq(a, b) { return a === b ? 1 : 0; }
export function lean_uint16_dec_lt(a, b) { return a < b ? 1 : 0; }
export function lean_uint16_dec_le(a, b) { return a <= b ? 1 : 0; }
export function lean_uint16_add(a, b) { return (a + b) & 0xffff; }
export function lean_uint16_sub(a, b) { return (a - b) & 0xffff; }
export function lean_uint16_land(a, b) { return a & b; }
export function lean_uint16_lor(a, b) { return a | b; }
export function lean_uint16_lxor(a, b) { return a ^ b; }
export function lean_uint16_shift_left(a, b) { return (a << (b & 15)) & 0xffff; }
export function lean_uint16_shift_right(a, b) { return a >> (b & 15); }
export function lean_uint16_to_uint32(a) { return a; }
export function lean_uint16_to_uint64(a) { return BigInt(a); }
export function lean_uint32_to_uint16(a) { return a & 0xffff; }
export function lean_uint8_to_uint16(a) { return a; }
export function lean_uint16_to_uint8(a) { return a & 0xff; }

export function lean_uint64_xor(a, b) { return a ^ b; }

export function lean_bool_to_uint64(b) { return BigInt(b); }
export function lean_uint8_to_uint32(a) { return a; }
export function lean_uint8_to_uint64(a) { return BigInt(a); }
export function lean_uint32_to_uint64(a) { return BigInt(a); }
export function lean_uint32_to_usize(a) { return a; }
export function lean_uint64_to_uint32(a) { return Number(a & 0xffffffffn); }
export function lean_usize_to_uint32(a) {
  return typeof a === "number" ? a >>> 0 : Number(a & 0xffffffffn);
}
export function lean_usize_to_uint64(a) { return nb(a); }
export function lean_uint64_to_usize(a) { return nnorm(a); }

// ───────────────────────── Float (Number)

export function lean_float_add(a, b) { return a + b; }
export function lean_float_sub(a, b) { return a - b; }
export function lean_float_mul(a, b) { return a * b; }
export function lean_float_div(a, b) { return a / b; }
export function lean_float_negate(a) { return -a; }
export function lean_float_dec_eq(a, b) { return a === b ? 1 : 0; }
export function lean_float_dec_lt(a, b) { return a < b ? 1 : 0; }
export function lean_float_dec_le(a, b) { return a <= b ? 1 : 0; }
export function lean_float_of_nat(n) { return Number(n); }
export function lean_float_of_int(n) { return Number(n); }

// ───────────────────────── String (§4.3: String.Pos는 UTF-8 바이트 오프셋 — Number)

export function lean_string_dec_eq(a, b) {
  if (a.s !== null && b.s !== null) return a.s === b.s ? 1 : 0;
  // 미디코드 문자열은 바이트로 비교 — 디코드를 유발하지 않는다
  sbuf(a); sbuf(b);
  if (a.len !== b.len) return 0;
  const xa = a.buf, xb = b.buf, ia = a.off, ib = b.off, n = a.len;
  for (let k = 0; k < n; k++) if (xa[ia + k] !== xb[ib + k]) return 0;
  return 1;
}

export function lean_string_dec_lt(a, b) {
  // 유효한 UTF-8의 바이트 사전순 == 코드포인트 사전순 (JS UTF-16 문자열 비교는
  // 보조 평면에서 어긋나므로 s로는 비교하지 않는다)
  const xa = sbuf(a), xb = sbuf(b), ia = a.off, ib = b.off;
  const n = a.len < b.len ? a.len : b.len;
  for (let k = 0; k < n; k++) {
    const ca = xa[ia + k], cb = xb[ib + k];
    if (ca !== cb) return ca < cb ? 1 : 0;
  }
  return a.len < b.len ? 1 : 0;
}

export function lean_string_append(a, b) { return lean_mk_string(S(a) + S(b)); }
export function lean_string_push(a, c) { return lean_mk_string(S(a) + String.fromCodePoint(c)); }
export function lean_string_length(a) {
  // 코드포인트 수 = 연속 바이트(0b10xxxxxx)가 아닌 바이트 수
  const b = sbuf(a), j = a.off + a.len;
  let n = 0;
  for (let i = a.off; i < j; i++) if ((b[i] & 0xc0) !== 0x80) n++;
  return n;
}
export function lean_string_utf8_byte_size(a) { sbuf(a); return a.len; }
export function lean_string_hash(a) {
  const b = sbuf(a), j = a.off + a.len;
  let h = 7n;
  for (let i = a.off; i < j; i++) h = BigInt.asUintN(64, h * 31n + BigInt(b[i]));
  return h;
}

// 선두 바이트로 시퀀스 길이, 위치로 코드포인트 — 튜플 할당 없이 나눠 읽는다
function utf8_len(c0) {
  return c0 < 0x80 ? 1 : c0 < 0xe0 ? 2 : c0 < 0xf0 ? 3 : 4;
}

function utf8_cp(b, i) {
  // 잘못된 시퀀스는 C와 마찬가지로 신경 쓰지 않는다 (Lean String은 항상 유효)
  const c0 = b[i];
  if (c0 < 0x80) return c0;
  if (c0 < 0xe0) return ((c0 & 0x1f) << 6) | (b[i + 1] & 0x3f);
  if (c0 < 0xf0) return ((c0 & 0x0f) << 12) | ((b[i + 1] & 0x3f) << 6) | (b[i + 2] & 0x3f);
  return ((c0 & 0x07) << 18) | ((b[i + 1] & 0x3f) << 12) | ((b[i + 2] & 0x3f) << 6) | (b[i + 3] & 0x3f);
}

function utf8_slice_to_str(b, i, j) {
  if (j - i > 48) return UTF8_DEC.decode(b.subarray(i, j));
  // 짧은 조각은 TextDecoder 호출 오버헤드가 커서 수동 디코딩이 빠르다
  let s = "";
  while (i < j) {
    const cp = utf8_cp(b, i);
    i += utf8_len(b[i]);
    s += cp > 0xffff ? String.fromCodePoint(cp) : String.fromCharCode(cp);
  }
  return s;
}

export function lean_string_utf8_get(a, pos) {
  const b = sbuf(a);
  const i = Number(pos);
  if (i >= a.len) return 65; // C와 동일: 범위 밖은 'A'
  return utf8_cp(b, a.off + i);
}

export function lean_string_utf8_get_opt(a, pos) {
  const b = sbuf(a);
  const i = Number(pos);
  if (i >= a.len) return 0; // Option.none
  return { t: 1, rc: 1, n: 1, f0: utf8_cp(b, a.off + i) };
}

export function lean_string_utf8_get_bang(a, pos) {
  return lean_string_utf8_get(a, pos);
}

export function lean_string_utf8_get_fast(a, pos) {
  return lean_string_utf8_get(a, pos);
}

export function lean_string_get_byte_fast(a, pos) {
  return sbuf(a)[a.off + Number(pos)];
}

export function lean_string_utf8_set(a, pos, c) {
  // 바이트 오프셋 pos의 문자를 c로 교체. rc=1이면 제자리 의미론이지만 JS 문자열은
  // 불변이므로 새로 만든다 (관찰 동등).
  const b = sbuf(a);
  const i = Number(pos);
  if (i >= a.len) return a;
  const base = a.off;
  const len = utf8_len(b[base + i]);
  const head = utf8_slice_to_str(b, base, base + i);
  const tail = utf8_slice_to_str(b, base + i + len, base + a.len);
  a.rc--; // owned로 소비 (문자열은 자식이 없어 rc 0이어도 추가 해제 불필요)
  return lean_mk_string(head + String.fromCodePoint(c) + tail);
}

export function lean_string_utf8_next(a, pos) {
  const b = sbuf(a);
  const i = Number(pos);
  if (i >= a.len) return i + 1;
  return i + utf8_len(b[a.off + i]);
}

export function lean_string_utf8_next_fast(a, pos) {
  return lean_string_utf8_next(a, pos);
}

export function lean_string_utf8_prev(a, pos) {
  const b = sbuf(a), base = a.off;
  let i = Number(pos);
  if (i === 0 || i > a.len) return 0;
  i--;
  while (i > 0 && (b[base + i] & 0xc0) === 0x80) i--;
  return i;
}

export function lean_string_utf8_at_end(a, pos) {
  sbuf(a);
  return Number(pos) >= a.len ? 1 : 0;
}

export function lean_string_utf8_extract(a, start, stop) {
  sbuf(a);
  const i = Number(start), j = Number(stop);
  if (i >= j || i >= a.len) return lean_mk_string("");
  const jc = j < a.len ? j : a.len;
  // 무할당 부분 문자열: 부모 buf 공유 + 오프셋 산술만. 디코드는 S()로 미룬다.
  return mk_string_with_bytes(null, a.buf, a.off + i, jc - i);
}

// `String.Slice.trimAscii`의 fdecl 인트린식 (Externs.fdeclOverride).
// Lean 정의는 앞에서 skipWhile, 뒤에서 revSkipWhile을 돌며 그때마다 중간 Slice와
// Nat 위치 계산을 만들어낸다 (사전 1줄당 Slice 약 3개). 여기서는 바이트를 직접 훑는다.
//
// Slice 표현은 방출된 코드가 그대로 보여준다: 단일 생성자 `{t: 0, n: 3,
// f0: 문자열, f1: 시작 바이트 오프셋, f2: 끝 바이트 오프셋}` (오프셋은 Nat = 스칼라).
// 공백 술어도 방출된 skipWhile에서 그대로 가져왔다: ' '(32) · '\t'(9) · '\r'(13) · '\n'(10).
// 넷 다 ASCII라 바이트 비교로 충분하다 — 유효한 UTF-8에서 이 값의 바이트는
// 언제나 그 자체로 완결된 1바이트 문자다(이어지는 바이트는 0x80 이상).
//
// 소유권: `sl`은 owned. 결과가 문자열 참조를 이어받는다.
function is_ascii_space(c) { return c === 32 || c === 9 || c === 13 || c === 10; }

export function lean_emitjs_slice_trim_ascii(sl) {
  const s = sl.f0, b = sbuf(s), base = s.off;
  let i = Number(sl.f1), j = Number(sl.f2);
  while (i < j && is_ascii_space(b[base + i])) i++;
  while (j > i && is_ascii_space(b[base + j - 1])) j--;
  if (sl.rc === 1) {           // 전용이면 제자리 갱신 (오프셋은 스칼라라 RC 영향 없음)
    sl.f1 = i;
    sl.f2 = j;
    return sl;
  }
  sl.rc--;
  s.rc++;
  return { t: 0, rc: 1, n: 3, f0: s, f1: i, f2: j };
}

export function lean_string_data(a) {
  // String → List Char. 바이트-우선: 미디코드 문자열은 디코드 없이 바이트에서 직접
  // 코드포인트를 뽑는다. 코드포인트 Number 배열을 만든 뒤 뒤에서부터 cons한다.
  const cps = [];
  if (a.buf !== null) {
    const b = a.buf, j = a.off + a.len;
    for (let i = a.off; i < j; ) {
      cps.push(utf8_cp(b, i));
      i += utf8_len(b[i]);
    }
  } else {
    const s = a.s;
    for (let i = 0; i < s.length; ) {
      const cp = s.codePointAt(i);
      cps.push(cp);
      i += cp > 0xffff ? 2 : 1;
    }
  }
  let l = 0;
  for (let i = cps.length - 1; i >= 0; i--) l = { t: 1, rc: 1, n: 2, f0: cps[i], f1: l };
  return l;
}

export function lean_string_mk(l) {
  // List Char → String
  let s = "";
  while (typeof l === "object") {
    s += String.fromCodePoint(l.f0);
    l = l.f1;
  }
  return lean_mk_string(s);
}

export function lean_string_of_usize(n) { return lean_mk_string(n.toString()); }
export function lean_string_is_valid_pos(a, pos) {
  sbuf(a);
  const i = Number(pos);
  if (i === 0 || i === a.len) return 1;
  if (i > a.len) return 0;
  return (a.buf[a.off + i] & 0xc0) !== 0x80 ? 1 : 0;
}

export function lean_string_pushn(a, c, n) {
  return lean_mk_string(S(a) + String.fromCodePoint(c).repeat(Number(n)));
}

export function lean_string_posof(a, c) {
  // 첫 등장 위치의 바이트 오프셋, 없으면 endPos
  const b = sbuf(a), base = a.off;
  let i = 0;
  while (i < a.len) {
    if (utf8_cp(b, base + i) === c) return i;
    i += utf8_len(b[base + i]);
  }
  return a.len;
}

export function lean_string_offsetofpos(a, pos) {
  // 바이트 오프셋 pos까지의 코드포인트 수
  const b = sbuf(a), base = a.off;
  const end = Number(pos) < a.len ? Number(pos) : a.len;
  let i = 0, k = 0;
  while (i < end) {
    i += utf8_len(b[base + i]);
    k++;
  }
  return k;
}

export function lean_string_any(s, p) {
  // s는 borrowed, 술어 p는 owned — apply가 호출마다 참조를 소비하므로 매번 inc
  const str = S(s);
  for (let i = 0; i < str.length; ) {
    const cp = str.codePointAt(i);
    i += cp > 0xffff ? 2 : 1;
    p.rc++;
    if (lean_apply(p, [cp]) === 1) {
      lean_dec_ref(p);
      return 1;
    }
  }
  lean_dec_ref(p);
  return 0;
}

export function lean_string_isprefixof(a, b) {
  // 바이트 prefix = 코드포인트 prefix (유효 UTF-8) — 디코드 없이 비교
  const xa = sbuf(a), xb = sbuf(b);
  if (a.len > b.len) return 0;
  const ia = a.off, ib = b.off;
  for (let k = 0; k < a.len; k++) if (xa[ia + k] !== xb[ib + k]) return 0;
  return 1;
}

export function lean_string_compare(a, b) {
  // Ordering: lt=0, eq=1, gt=2 — UTF-8 바이트 사전순 (= 코드포인트 순)
  const xa = sbuf(a), xb = sbuf(b), ia = a.off, ib = b.off;
  const n = a.len < b.len ? a.len : b.len;
  for (let i = 0; i < n; i++) {
    if (xa[ia + i] !== xb[ib + i]) return xa[ia + i] < xb[ib + i] ? 0 : 2;
  }
  return a.len === b.len ? 1 : a.len < b.len ? 0 : 2;
}

export function lean_string_memcmp(lhs, rhs, lstart, rstart, len) {
  const a = sbuf(lhs), b = sbuf(rhs);
  const i = lhs.off + Number(lstart), j = rhs.off + Number(rstart), n = Number(len);
  for (let k = 0; k < n; k++) if (a[i + k] !== b[j + k]) return 0;
  return 1;
}

// ───────────────────────── ByteArray ({t:248, rc, f: [u8 Number]})
// 원소가 스칼라라 소유권 이동은 컨테이너 rc만 문제된다.

export function lean_byte_array_mk(a) { return { t: 248, rc: 1, f: a.f.slice() }; }
export function lean_byte_array_data(b) { return { t: 246, rc: 1, f: b.f.slice() }; }
export function lean_mk_empty_byte_array(_cap) { return { t: 248, rc: 1, f: [] }; }
export function lean_byte_array_size(b) { return b.f.length; }
export function lean_byte_array_fget(b, i) { return b.f[Number(i)]; }
export function lean_byte_array_uget(b, i) { return b.f[Number(i)]; }
export function lean_byte_array_push(b, v) {
  if (b.rc === 1) { b.f.push(v); return b; }
  b.rc--;
  return { t: 248, rc: 1, f: [...b.f, v] };
}
export function lean_byte_array_fset(b, i, v) {
  if (b.rc === 1) { b.f[Number(i)] = v; return b; }
  b.rc--;
  const f = b.f.slice();
  f[Number(i)] = v;
  return { t: 248, rc: 1, f };
}
export function lean_byte_array_uset(b, i, v) { return lean_byte_array_fset(b, i, v); }

export function lean_string_to_utf8(s) {
  const b = sbuf(s), o = s.off, n = s.len, f = new Array(n);
  for (let k = 0; k < n; k++) f[k] = b[o + k];
  return { t: 248, rc: 1, f };
}

export function lean_string_from_utf8(b) {
  const u8 = Uint8Array.from(b.f);
  return mk_string_with_bytes(null, u8, 0, u8.length);
}

export function lean_string_from_utf8_unchecked(b) { return lean_string_from_utf8(b); }

export function lean_string_validate_utf8(b) {
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(b.f));
    return 1;
  } catch { return 0; }
}

// ───────────────────────── Char (uint32 스칼라)

export function lean_char_of_nat(n) {
  const c = Number(n);
  return (c < 0xd800 || (c >= 0xe000 && c < 0x110000)) ? c : 0;
}
export function lean_char_to_nat(c) { return c; }
export function lean_char_utf8_size(c) {
  return c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
}

// ───────────────────────── Array ({t:246, rc, f}) — RC=1 제자리 갱신 fast path (§4.4)

// 공유 배열을 갱신하기 전 전용 사본을 만든다: 원소들이 새 배열에서도 참조되므로 inc,
// 원본 배열은 우리 참조 하나를 반납 (공유 상태에서만 오므로 rc가 0이 되지 않는다).
function ensure_exclusive_array(a) {
  if (a.rc === 1) return a;
  a.rc--;
  const f = a.f.slice();
  for (let i = 0; i < f.length; i++) {
    const c = f[i];
    if (typeof c === "object") c.rc++;
  }
  return { t: 246, rc: 1, f };
}

export function lean_mk_empty_array() { return { t: 246, rc: 1, f: [] }; }
export function lean_mk_empty_array_with_capacity(_cap) { return { t: 246, rc: 1, f: [] }; }
export function lean_array_get_size(a) { return a.f.length; }
export function lean_array_size(a) { return a.f.length; }

export function lean_mk_array(n, v) {
  const k = Number(n);
  if (typeof v === "object") {
    if (k === 0) lean_dec_ref(v); // v는 owned — 아무 데도 안 들어가면 소비
    else v.rc += k - 1; // k개 슬롯이 모두 v를 참조
  }
  return { t: 246, rc: 1, f: new Array(k).fill(v) };
}

export function lean_array_push(a, v) {
  a = ensure_exclusive_array(a);
  a.f.push(v);
  return a;
}

// Array.append (`Array.append._redArg`의 fdecl 인트린식): Lean 정의는 `bs.foldl push as`라
// 원소마다 fold 반복 + lean_array_push 호출이 든다. 벌크 연산 하나로 대체한다.
// 소유권은 그 IR의 차용 추론과 일치해야 한다: `a`는 owned, `b`는 **borrowed**
// (원소를 읽으며 inc하고 b 자체는 dec하지 않는다).
export function lean_array_append(a, b) {
  const bf = b.f, bn = bf.length;   // 길이는 먼저 확정 — a === b 별칭이어도 안전
  if (bn === 0) return a;
  for (let i = 0; i < bn; i++) {
    const c = bf[i];
    if (typeof c === "object") c.rc++;  // 원소는 결과 배열로 owned 반환
  }
  const af = a.f;
  if (a.rc === 1) {
    for (let i = 0; i < bn; i++) af.push(bf[i]);
    return a;
  }
  // 공유 배열: 최종 길이를 알므로 정확한 크기로 1회 할당해 채운다.
  // (`concat`은 이 크기대(원소 1~3개)에서 직접 채우기보다 3배 느리다 — 측정)
  a.rc--;
  const an = af.length, f = new Array(an + bn);
  for (let i = 0; i < an; i++) {
    const c = af[i];
    f[i] = c;
    if (typeof c === "object") c.rc++;
  }
  for (let i = 0; i < bn; i++) f[an + i] = bf[i];
  return { t: 246, rc: 1, f };
}

export function lean_array_pop(a) {
  a = ensure_exclusive_array(a);
  if (a.f.length > 0) {
    const last = a.f.pop();
    if (typeof last === "object") lean_dec_ref(last);
  }
  return a;
}

export function lean_array_uget(a, i) {
  const r = a.f[Number(i)];
  if (typeof r === "object") r.rc++; // 원소는 owned로 반환
  return r;
}
export function lean_array_fget(a, i) { return lean_array_uget(a, i); }
export function lean_array_fget_borrowed(a, i) { return a.f[Number(i)]; }
export function lean_array_uget_borrowed(a, i) { return a.f[Number(i)]; }
export function lean_array_get(dflt, a, i) {
  const k = Number(i);
  if (k < a.f.length) {
    lean_dec(dflt); // dflt는 owned — 원소를 돌려주는 경우 소비
    const r = a.f[k];
    if (typeof r === "object") r.rc++;
    return r;
  }
  return dflt;
}
export function lean_array_get_borrowed(_dflt, a, i) {
  const k = Number(i);
  return k < a.f.length ? a.f[k] : _dflt;
}
export function lean_array_to_list(a) { return lean_array_data(a); }
export function lean_list_to_array(l) { return lean_array_mk(l); }

function array_set(a, i, v) {
  a = ensure_exclusive_array(a);
  const old = a.f[i];
  if (typeof old === "object") lean_dec_ref(old); // 갈아끼워지는 옛 원소 소비
  a.f[i] = v;
  return a;
}

export function lean_array_uset(a, i, v) { return array_set(a, Number(i), v); }
export function lean_array_fset(a, i, v) { return array_set(a, Number(i), v); }
export function lean_array_set(a, i, v) {
  const k = Number(i);
  return k < a.f.length ? array_set(a, k, v) : a;
}

export function lean_array_fswap(a, i, j) {
  a = ensure_exclusive_array(a);
  const bi = Number(i), bj = Number(j);
  const x = a.f[bi];
  a.f[bi] = a.f[bj];
  a.f[bj] = x;
  return a;
}
export function lean_array_uswap(a, i, j) { return lean_array_fswap(a, i, j); }

export function lean_array_mk(l) {
  // List → Array (리스트는 owned로 소비: 셀이 죽으면 원소 참조가 배열로 "이동",
  // 셀이 공유 상태면 원소·다음 셀을 inc해 리스트 쪽 참조를 유지)
  const f = [];
  while (typeof l === "object") {
    const e = l.f0, next = l.f1;
    f.push(e);
    if (l.rc === 1) l.rc = 0;
    else {
      l.rc--;
      if (typeof e === "object") e.rc++;
      if (typeof next === "object") next.rc++;
    }
    l = next;
  }
  return { t: 246, rc: 1, f };
}

export function lean_array_data(a) {
  // Array → List (배열은 owned로 소비 — 죽으면 원소가 이동, 공유면 원소 inc)
  let l = 0;
  for (let i = a.f.length - 1; i >= 0; i--) l = { t: 1, rc: 1, n: 2, f0: a.f[i], f1: l };
  if (a.rc === 1) a.rc = 0;
  else {
    a.rc--;
    for (let i = 0; i < a.f.length; i++) {
      const c = a.f[i];
      if (typeof c === "object") c.rc++;
    }
  }
  return l;
}

// ───────────────────────── 플랫폼

export function lean_system_platform_nbits() { return 64; }
export function lean_system_platform_windows() { return 0; }
export function lean_system_platform_osx() { return 1; }
export function lean_system_platform_emscripten() { return 0; }

// ───────────────────────── ST.Ref ({t:251, rc, v})

export function lean_st_mk_ref(v) { return lean_io_result_mk_ok({ t: 251, rc: 1, v }); }
export function lean_st_ref_get(r) {
  const v = r.v;
  if (typeof v === "object") v.rc++; // 값은 owned로 반환, ref도 계속 보유
  return lean_io_result_mk_ok(v);
}
export function lean_st_ref_set(r, v) {
  lean_dec(r.v); // 갈아끼워지는 옛 값 소비
  r.v = v;
  return lean_io_result_mk_ok(0);
}
export function lean_st_ref_take(r) { const v = r.v; r.v = 0; return lean_io_result_mk_ok(v); }
export function lean_st_ref_swap(r, v) { const old = r.v; r.v = v; return lean_io_result_mk_ok(old); }
