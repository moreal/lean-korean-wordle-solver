// runtime.js — Lean 4 EmitJS 백엔드의 런타임 (EMIT_JS_PLAN.md §4)
//
// 값 표현 3분법 (§4.1):
//   - 필드 없는 생성자 / 박싱된 작은 스칼라  → Number
//   - Nat / Int / UInt64 / USize            → BigInt
//   - 힙 객체 (ctor/클로저/문자열/배열/…)    → { t, rc, ... }
//     · ctor    { t: cidx, rc, f: [fields] }
//     · closure { t: -1, rc, fn, arity, args }
//     · string  { t: 249, rc, s: jsString, b: Uint8Array|null }   (§4.3)
//     · array   { t: 246, rc, f: [elems] }
//     · ref     { t: 251, rc, v }
//     · handle  { t: 254, rc, h: {...} }
//
// RC는 에뮬레이션한다 (§4.4): inc/dec는 rc 증감만, 해제는 GC 몫.
// rc === 1 이면 배열/문자열 제자리 갱신 fast path를 탄다.
// persistent(닫힌 항)는 rc = Infinity — 항상 "공유됨"으로 판정된다.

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
  if (tag(res) === 0) return res.f[0];
  throw new Error("initializer failed: " + what + ": " + io_error_str(res.f[0]));
}

// ───────────────────────── 객체 모델

export function tag(x) {
  return typeof x === "object" ? x.t : Number(x);
}

export function lean_mk_string(s) {
  return { t: 249, rc: 1, s, b: null };
}

function str_bytes(o) {
  if (o.b === null) o.b = new TextEncoder().encode(o.s);
  return o.b;
}

export function lean_mark_persistent(o) {
  if (typeof o !== "object" || o === null || o.rc === Infinity) return;
  o.rc = Infinity;
  if (o.f) for (const x of o.f) lean_mark_persistent(x);
  if (o.args) for (const x of o.args) lean_mark_persistent(x);
  if (o.v !== undefined) lean_mark_persistent(o.v);
}

export function lean_is_exclusive(o) {
  return typeof o === "object" && o.rc === 1;
}

// ───────────────────────── 클로저 적용 (§4.5)

export function lean_apply(c, args) {
  for (;;) {
    const have = c.args.length + args.length;
    if (have === c.arity) return c.fn(...c.args, ...args);
    if (have < c.arity)
      return { t: -1, rc: 1, fn: c.fn, arity: c.arity, args: [...c.args, ...args] };
    const need = c.arity - c.args.length;
    const r = c.fn(...c.args, ...args.slice(0, need));
    args = args.slice(need);
    c = r;
  }
}

// ───────────────────────── IO 결과 (EST.Out: ok/error 각 1필드)

export function lean_io_result_mk_ok(v) {
  return { t: 0, rc: 1, f: [v] };
}
export function lean_io_result_mk_error(e) {
  return { t: 1, rc: 1, f: [e] };
}

function io_error_str(e) {
  // IO.Error의 정확한 렌더링 대신 최선의 근사: 첫 문자열 필드를 찾는다
  if (typeof e === "object" && e.f) {
    for (const x of e.f) {
      if (typeof x === "object" && x.s !== undefined) return x.s;
      if (typeof x === "object" && x.f) {
        const inner = io_error_str(x);
        if (inner !== "<unknown IO.Error>") return inner;
      }
    }
  }
  return "<unknown IO.Error>";
}

export function lean_io_result_show_error(res) {
  host.stderr("uncaught IO error: " + io_error_str(res.f[0]) + "\n");
}

function mk_user_error(msg) {
  // IO.Error.userError는 마지막 생성자(문자열 1필드) — cidx는 IOError.lean 정의 순서에 따름
  return { t: 18, rc: 1, f: [lean_mk_string(msg)] };
}

export function lean_mk_io_user_error(s) {
  return { t: 18, rc: 1, f: [s] };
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
  return {
    t: 0, rc: 1,
    f: [
      mk_closure((_w) => lean_io_result_mk_ok(0), 1), // flush
      mk_closure((_n, _w) => lean_io_result_mk_error(mk_user_error("Stream.read: not supported")), 2),
      mk_closure((_b, _w) => lean_io_result_mk_error(mk_user_error("Stream.write: not supported")), 2),
      mk_closure((_w) => {
        if (fd !== 0) return lean_io_result_mk_error(mk_user_error("getLine on output stream"));
        return lean_io_result_mk_ok(lean_mk_string(host.getLine()));
      }, 1), // getLine
      mk_closure((s, _w) => {
        (fd === 2 ? host.stderr : host.stdout)(s.s);
        return lean_io_result_mk_ok(0);
      }, 2), // putStr
      mk_closure((_w) => (host.isTty(fd) ? 1 : 0), 1), // isTty : BaseIO — 값 직접 반환
    ],
  };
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
    const fd = _fs().openSync(path.s, flags);
    return lean_io_result_mk_ok({ t: 254, rc: 1, h: { fd, buf: Buffer.alloc(0), eof: false } });
  } catch (e) {
    return lean_io_result_mk_error(mk_user_error(`failed to open '${path.s}': ${e.message}`));
  }
}

function handle_getline(h) {
  for (;;) {
    const nl = h.buf.indexOf(10);
    if (nl >= 0) {
      const line = h.buf.subarray(0, nl + 1).toString("utf8");
      h.buf = h.buf.subarray(nl + 1);
      return line;
    }
    if (h.eof) {
      const line = h.buf.toString("utf8");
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
    return lean_io_result_mk_ok(lean_mk_string(handle_getline(hobj.h)));
  } catch (e) {
    return lean_io_result_mk_error(mk_user_error(e.message));
  }
}

export function lean_io_prim_handle_put_str(hobj, s) {
  try {
    const buf = Buffer.from(s.s, "utf8");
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
  host.stderr(msg.s + "\n");
  return dflt;
}
export function lean_panic_fn_borrowed(dflt, msg) { return lean_panic_fn(dflt, msg); }

// ───────────────────────── Nat (전부 BigInt, §4.2)

export function lean_nat_add(a, b) { return a + b; }
export function lean_nat_sub(a, b) { return a > b ? a - b : 0n; }
export function lean_nat_mul(a, b) { return a * b; }
export function lean_nat_div(a, b) { return b === 0n ? 0n : a / b; }
export function lean_nat_mod(a, b) { return b === 0n ? a : a % b; }
export function lean_nat_dec_eq(a, b) { return a === b ? 1 : 0; }
export function lean_nat_dec_lt(a, b) { return a < b ? 1 : 0; }
export function lean_nat_dec_le(a, b) { return a <= b ? 1 : 0; }
export function lean_nat_land(a, b) { return a & b; }
export function lean_nat_lor(a, b) { return a | b; }
export function lean_nat_lxor(a, b) { return a ^ b; }
export function lean_nat_shiftl(a, b) { return a << b; }
export function lean_nat_shiftr(a, b) { return a >> b; }
export function lean_nat_pow(a, b) { return a ** b; }
export function lean_nat_gcd(a, b) { while (b !== 0n) { const t = a % b; a = b; b = t; } return a; }
export function lean_nat_log2(a) { let r = 0n; while (a >= 2n) { a >>= 1n; r++; } return r; }
export function lean_nat_repr(n) { return lean_mk_string(n.toString()); }

// ───────────────────────── Int (BigInt; div/mod는 T-division, ediv/emod는 유클리드)

export function lean_int_add(a, b) { return a + b; }
export function lean_int_sub(a, b) { return a - b; }
export function lean_int_mul(a, b) { return a * b; }
export function lean_int_neg(a) { return -a; }
export function lean_int_div(a, b) { return b === 0n ? 0n : a / b; }
export function lean_int_mod(a, b) { return b === 0n ? a : a % b; }
export function lean_int_ediv(a, b) {
  if (b === 0n) return 0n;
  const q = a / b, r = a % b;
  return r < 0n ? (b > 0n ? q - 1n : q + 1n) : q;
}
export function lean_int_emod(a, b) {
  if (b === 0n) return a;
  const r = a % b;
  return r < 0n ? r + (b < 0n ? -b : b) : r;
}
export function lean_int_dec_eq(a, b) { return a === b ? 1 : 0; }
export function lean_int_dec_lt(a, b) { return a < b ? 1 : 0; }
export function lean_int_dec_le(a, b) { return a <= b ? 1 : 0; }
export function lean_int_dec_nonneg(a) { return a >= 0n ? 1 : 0; }
export function lean_nat_to_int(n) { return n; }
export function lean_int_neg_succ_of_nat(n) { return -n - 1n; }
export function lean_int_to_nat(a) { return a < 0n ? 0n : a; }
export function lean_nat_abs(a) { return a < 0n ? -a : a; }

// ───────────────────────── 고정폭 정수 (u8/u16/u32 = Number, u64/usize = BigInt)

export function lean_uint8_of_nat(n) { return Number(n & 0xffn); }
export function lean_uint8_to_nat(a) { return BigInt(a); }
export function lean_uint16_of_nat(n) { return Number(n & 0xffffn); }
export function lean_uint16_to_nat(a) { return BigInt(a); }
export function lean_uint32_of_nat(n) { return Number(n & 0xffffffffn); }
export function lean_uint32_to_nat(a) { return BigInt(a); }
export function lean_uint64_of_nat(n) { return BigInt.asUintN(64, n); }
export function lean_uint64_to_nat(a) { return a; }
export function lean_usize_of_nat(n) { return BigInt.asUintN(64, n); }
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

export function lean_usize_add(a, b) { return BigInt.asUintN(64, a + b); }
export function lean_usize_sub(a, b) { return BigInt.asUintN(64, a - b); }
export function lean_usize_mul(a, b) { return BigInt.asUintN(64, a * b); }
export function lean_usize_div(a, b) { return b === 0n ? 0n : a / b; }
export function lean_usize_mod(a, b) { return b === 0n ? a : a % b; }
export function lean_usize_dec_eq(a, b) { return a === b ? 1 : 0; }
export function lean_usize_dec_lt(a, b) { return a < b ? 1 : 0; }
export function lean_usize_dec_le(a, b) { return a <= b ? 1 : 0; }
export function lean_usize_land(a, b) { return a & b; }
export function lean_usize_lor(a, b) { return a | b; }
export function lean_usize_shift_left(a, b) { return BigInt.asUintN(64, a << (b & 63n)); }
export function lean_usize_shift_right(a, b) { return a >> (b & 63n); }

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
export function lean_uint32_to_usize(a) { return BigInt(a); }
export function lean_uint64_to_uint32(a) { return Number(a & 0xffffffffn); }
export function lean_usize_to_uint32(a) { return Number(a & 0xffffffffn); }
export function lean_usize_to_uint64(a) { return a; }
export function lean_uint64_to_usize(a) { return a; }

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

// ───────────────────────── String (§4.3: String.Pos는 UTF-8 바이트 오프셋)

export function lean_string_dec_eq(a, b) { return a.s === b.s ? 1 : 0; }

export function lean_string_dec_lt(a, b) {
  // 코드포인트(= UTF-8 바이트) 사전순. JS UTF-16 비교는 보조 평면에서 어긋나므로 직접 순회.
  const xa = [...a.s], xb = [...b.s];
  const n = Math.min(xa.length, xb.length);
  for (let i = 0; i < n; i++) {
    const ca = xa[i].codePointAt(0), cb = xb[i].codePointAt(0);
    if (ca !== cb) return ca < cb ? 1 : 0;
  }
  return xa.length < xb.length ? 1 : 0;
}

export function lean_string_append(a, b) { return lean_mk_string(a.s + b.s); }
export function lean_string_push(a, c) { return lean_mk_string(a.s + String.fromCodePoint(c)); }
export function lean_string_length(a) { return BigInt([...a.s].length); }
export function lean_string_utf8_byte_size(a) { return BigInt(str_bytes(a).length); }
export function lean_string_hash(a) {
  let h = 7n;
  for (const byte of str_bytes(a)) h = BigInt.asUintN(64, h * 31n + BigInt(byte));
  return h;
}

function utf8_decode_at(b, i) {
  // (codepoint, seqLen) — 잘못된 시퀀스는 C와 마찬가지로 신경 쓰지 않는다 (Lean String은 항상 유효)
  const c0 = b[i];
  if (c0 < 0x80) return [c0, 1];
  if (c0 < 0xe0) return [((c0 & 0x1f) << 6) | (b[i + 1] & 0x3f), 2];
  if (c0 < 0xf0) return [((c0 & 0x0f) << 12) | ((b[i + 1] & 0x3f) << 6) | (b[i + 2] & 0x3f), 3];
  return [((c0 & 0x07) << 18) | ((b[i + 1] & 0x3f) << 12) | ((b[i + 2] & 0x3f) << 6) | (b[i + 3] & 0x3f), 4];
}

export function lean_string_utf8_get(a, pos) {
  const b = str_bytes(a);
  const i = Number(pos);
  if (i >= b.length) return 65; // C와 동일: 범위 밖은 'A'
  return utf8_decode_at(b, i)[0];
}

export function lean_string_utf8_get_opt(a, pos) {
  const b = str_bytes(a);
  const i = Number(pos);
  if (i >= b.length) return 0; // Option.none
  return { t: 1, rc: 1, f: [utf8_decode_at(b, i)[0]] };
}

export function lean_string_utf8_get_bang(a, pos) {
  return lean_string_utf8_get(a, pos);
}

export function lean_string_utf8_get_fast(a, pos) {
  return lean_string_utf8_get(a, pos);
}

export function lean_string_get_byte_fast(a, pos) {
  return str_bytes(a)[Number(pos)];
}

export function lean_string_utf8_set(a, pos, c) {
  // 바이트 오프셋 pos의 문자를 c로 교체. rc=1이면 제자리 의미론이지만 JS 문자열은
  // 불변이므로 새로 만든다 (관찰 동등).
  const b = str_bytes(a);
  const i = Number(pos);
  if (i >= b.length) return a;
  const len = utf8_decode_at(b, i)[1];
  const head = new TextDecoder().decode(b.subarray(0, i));
  const tail = new TextDecoder().decode(b.subarray(i + len));
  if (a.rc !== 1) a.rc--;
  return lean_mk_string(head + String.fromCodePoint(c) + tail);
}

export function lean_string_utf8_next(a, pos) {
  const b = str_bytes(a);
  const i = Number(pos);
  if (i >= b.length) return pos + 1n;
  return pos + BigInt(utf8_decode_at(b, i)[1]);
}

export function lean_string_utf8_next_fast(a, pos) {
  return lean_string_utf8_next(a, pos);
}

export function lean_string_utf8_prev(a, pos) {
  const b = str_bytes(a);
  let i = Number(pos);
  if (i === 0 || i > b.length) return 0n;
  i--;
  while (i > 0 && (b[i] & 0xc0) === 0x80) i--;
  return BigInt(i);
}

export function lean_string_utf8_at_end(a, pos) {
  return Number(pos) >= str_bytes(a).length ? 1 : 0;
}

export function lean_string_utf8_extract(a, start, stop) {
  const b = str_bytes(a);
  const i = Number(start), j = Number(stop);
  if (i >= j || i >= b.length) return lean_mk_string("");
  return lean_mk_string(new TextDecoder().decode(b.subarray(i, Math.min(j, b.length))));
}

export function lean_string_data(a) {
  // String → List Char (뒤에서부터 cons)
  let l = 0;
  const cs = [...a.s];
  for (let i = cs.length - 1; i >= 0; i--) l = { t: 1, rc: 1, f: [cs[i].codePointAt(0), l] };
  return l;
}

export function lean_string_mk(l) {
  // List Char → String
  let s = "";
  while (typeof l === "object") {
    s += String.fromCodePoint(l.f[0]);
    l = l.f[1];
  }
  return lean_mk_string(s);
}

export function lean_string_of_usize(n) { return lean_mk_string(n.toString()); }
export function lean_string_is_valid_pos(a, pos) {
  const b = str_bytes(a);
  const i = Number(pos);
  if (i === 0 || i === b.length) return 1;
  if (i > b.length) return 0;
  return (b[i] & 0xc0) !== 0x80 ? 1 : 0;
}

export function lean_string_pushn(a, c, n) {
  return lean_mk_string(a.s + String.fromCodePoint(c).repeat(Number(n)));
}

export function lean_string_posof(a, c) {
  // 첫 등장 위치의 바이트 오프셋, 없으면 endPos
  const b = str_bytes(a);
  let i = 0;
  while (i < b.length) {
    const [cp, len] = utf8_decode_at(b, i);
    if (cp === c) return BigInt(i);
    i += len;
  }
  return BigInt(b.length);
}

export function lean_string_offsetofpos(a, pos) {
  // 바이트 오프셋 pos까지의 코드포인트 수
  const b = str_bytes(a);
  const end = Math.min(Number(pos), b.length);
  let i = 0, k = 0n;
  while (i < end) {
    i += utf8_decode_at(b, i)[1];
    k++;
  }
  return k;
}

export function lean_string_compare(a, b) {
  // Ordering: lt=0, eq=1, gt=2 — UTF-8 바이트 사전순 (= 코드포인트 순)
  const xa = str_bytes(a), xb = str_bytes(b);
  const n = Math.min(xa.length, xb.length);
  for (let i = 0; i < n; i++) {
    if (xa[i] !== xb[i]) return xa[i] < xb[i] ? 0 : 2;
  }
  return xa.length === xb.length ? 1 : xa.length < xb.length ? 0 : 2;
}

export function lean_string_memcmp(lhs, rhs, lstart, rstart, len) {
  const a = str_bytes(lhs), b = str_bytes(rhs);
  const i = Number(lstart), j = Number(rstart), n = Number(len);
  for (let k = 0; k < n; k++) if (a[i + k] !== b[j + k]) return 0;
  return 1;
}

// ───────────────────────── ByteArray ({t:248, rc, f: [u8 Number]})

export function lean_byte_array_mk(a) { return { t: 248, rc: 1, f: a.f.slice() }; }
export function lean_byte_array_data(b) { return { t: 246, rc: 1, f: b.f.slice() }; }
export function lean_mk_empty_byte_array(_cap) { return { t: 248, rc: 1, f: [] }; }
export function lean_byte_array_size(b) { return BigInt(b.f.length); }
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
  return { t: 248, rc: 1, f: [...str_bytes(s)] };
}

export function lean_string_from_utf8(b) {
  return lean_mk_string(new TextDecoder().decode(Uint8Array.from(b.f)));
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
export function lean_char_to_nat(c) { return BigInt(c); }
export function lean_char_utf8_size(c) {
  return c < 0x80 ? 1n : c < 0x800 ? 2n : c < 0x10000 ? 3n : 4n;
}

// ───────────────────────── Array ({t:246, rc, f}) — RC=1 제자리 갱신 fast path (§4.4)

export function lean_mk_empty_array() { return { t: 246, rc: 1, f: [] }; }
export function lean_mk_empty_array_with_capacity(_cap) { return { t: 246, rc: 1, f: [] }; }
export function lean_array_get_size(a) { return BigInt(a.f.length); }
export function lean_array_size(a) { return BigInt(a.f.length); }
export function lean_mk_array(n, v) { return { t: 246, rc: 1, f: new Array(Number(n)).fill(v) }; }

export function lean_array_push(a, v) {
  if (a.rc === 1) { a.f.push(v); return a; }
  a.rc--;
  return { t: 246, rc: 1, f: [...a.f, v] };
}

export function lean_array_pop(a) {
  if (a.rc === 1) { a.f.pop(); return a; }
  a.rc--;
  return { t: 246, rc: 1, f: a.f.slice(0, -1) };
}

export function lean_array_uget(a, i) { return a.f[Number(i)]; }
export function lean_array_fget(a, i) { return a.f[Number(i)]; }
export function lean_array_fget_borrowed(a, i) { return a.f[Number(i)]; }
export function lean_array_uget_borrowed(a, i) { return a.f[Number(i)]; }
export function lean_array_get(_dflt, a, i) {
  const k = Number(i);
  return k < a.f.length ? a.f[k] : _dflt;
}
export function lean_array_get_borrowed(_dflt, a, i) { return lean_array_get(_dflt, a, i); }
export function lean_array_to_list(a) { return lean_array_data(a); }
export function lean_list_to_array(l) { return lean_array_mk(l); }

function array_set(a, i, v) {
  if (a.rc === 1) { a.f[i] = v; return a; }
  a.rc--;
  const f = [...a.f];
  f[i] = v;
  return { t: 246, rc: 1, f };
}

export function lean_array_uset(a, i, v) { return array_set(a, Number(i), v); }
export function lean_array_fset(a, i, v) { return array_set(a, Number(i), v); }
export function lean_array_set(a, i, v) {
  const k = Number(i);
  return k < a.f.length ? array_set(a, k, v) : a;
}

export function lean_array_fswap(a, i, j) {
  const x = a.f[Number(i)], y = a.f[Number(j)];
  a = array_set(a, Number(i), y);
  return array_set(a, Number(j), x);
}
export function lean_array_uswap(a, i, j) { return lean_array_fswap(a, i, j); }

export function lean_array_mk(l) {
  // List → Array
  const f = [];
  while (typeof l === "object") { f.push(l.f[0]); l = l.f[1]; }
  return { t: 246, rc: 1, f };
}

export function lean_array_data(a) {
  // Array → List
  let l = 0;
  for (let i = a.f.length - 1; i >= 0; i--) l = { t: 1, rc: 1, f: [a.f[i], l] };
  return l;
}

// ───────────────────────── 플랫폼

export function lean_system_platform_nbits() { return 64n; }
export function lean_system_platform_windows() { return 0; }
export function lean_system_platform_osx() { return 1; }
export function lean_system_platform_emscripten() { return 0; }

// ───────────────────────── ST.Ref ({t:251, rc, v})

export function lean_st_mk_ref(v) { return lean_io_result_mk_ok({ t: 251, rc: 1, v }); }
export function lean_st_ref_get(r) { return lean_io_result_mk_ok(r.v); }
export function lean_st_ref_set(r, v) { r.v = v; return lean_io_result_mk_ok(0); }
export function lean_st_ref_take(r) { const v = r.v; r.v = 0; return lean_io_result_mk_ok(v); }
export function lean_st_ref_swap(r, v) { const old = r.v; r.v = v; return lean_io_result_mk_ok(old); }
