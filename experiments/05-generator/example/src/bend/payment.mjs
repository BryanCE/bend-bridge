function word_to_u32(w) {
  let x = 0;
  for (let i = 0; w.$ === "WCon"; i++) {
    x |= Number(w.head) << i;
    w = w.tail;
  }
  return x >>> 0;
}

function u32_to_word(x) {
  let w = {$: "WNil"};
  for (let i = 31; i >= 0; i--) {
    w = {$: "WCon", head: ((x >>> i) & 1) === 1, tail: w};
  }
  return w;
}

function cmp_new(a, b) {
  return {$: a < b ? "LT" : a === b ? "EQ" : "GT"};
}

function tup_new(a, b) {
  return {$: "Tuple", fst: a, snd: b};
}

function nat_divmod(a, b) {
  return tup_new(b && Math.trunc(a / b), b ? a % b : a);
}

function nat_chk(n) {
  if (n > 281474976710655) {
    throw "bend: a Nat past the largest immediate 2^48-1";
  }
  return n;
}

function nat_in(n) {
  if (!Number.isInteger(n) || n < 0 || n > 2 ** 53) {
    throw "bend: expected a Nat host number: an integer from 0 to 2^53";
  }
  return n;
}

function f32_show(x) {
  let s = "nan";
  for (let p = 1; x === x && p <= 9 && f32_round(s) !== x; p += 1) {
    s = String(Number(x.toExponential(p - 1)));
  }
  return (Object.is(x, -0) ? "-0" : s).replace("Infinity", "inf");
}

function f32_bits(x) {
  return new Uint32Array(new Float32Array([x]).buffer)[0];
}

function f32_from_bits(u) {
  return new Float32Array(new Uint32Array([u]).buffer)[0];
}

function f32_read(s) {
  const re = /^[\t\n\v\f\r ]*[+-]?((\d+(?:\.\d*)?|\.\d+)(e[+-]?\d+)?|inf(inity)?|nan)$/i;
  return re.test(s) ? {$: "Some", value: f32_round(
    s.replace(/inf\w*/i, "Infinity"))} : {$: "None"};
}

const f32_round = function f32_round(s) {
  const d = Number(s);
  const a = Math.abs(d);
  const f = Math.fround(a);
  const g = 2 * a - Math.min(f, 2 ** 128);
  if (g === f || Math.fround(g) !== g || g === Infinity) {
    return Math.sign(d) * f;
  }
  let k = 0;
  while (a * 2 ** k % 1 !== 0) {
    k += 1;
  }
  const [, i, r, e] = /(\d*)\.?(\d*)(?:e([+-]?\d+))?$/i.exec(s);
  const n = Number(e ?? 0) - r.length;
  const x = BigInt(i + r) * 2n ** BigInt(k) * 10n ** BigInt(Math.max(n, 0));
  const y = BigInt(a * 2 ** k) * 10n ** BigInt(Math.max(-n, 0));
  return Math.sign(d) * (x === y || x > y !== g > f ? f : g);
};

const char_new = function char_new(c) {
  return c < 55296 || c >= 57344 && c <= 1114111 ? String.fromCodePoint(c) : String.fromCharCode(56320, c >>> 22, c >>> 11 & 2047, c & 2047);
};

function char_len(s, at = 0) {
  return s[at] === "\uDC00" ? 4 : s.codePointAt(at) > 0xFFFF ? 2 : 1;
}

function char_code(s) {
  return s.length < 4 ? s.codePointAt(0)
    : (s.charCodeAt(1) << 22 | s.charCodeAt(2) << 11 | s.charCodeAt(3)) >>> 0;
}

function string_contains(s, p) {
  // A match starts at a Char, not inside a packed U32 code.
  for (let at = 0; at <= s.length; at += char_len(s, at)) {
    if (s.startsWith(p, at)) {
      return true;
    }
  }
  return false;
}

function str_out(s) {
  return s.replace(/\uDC00[^]{3}/gu, "\uFFFD");
}

function str_in(s) {
  return s.replace(/\p{Cs}/gu, "\uFFFD");
}

// Array
// =====

function array_new(d, v, lgs) {
  if (d > 31 - lgs) {
    throw "bend: an array past the deepest block class 31 (depth + log2 words per cell)";
  }
  return Array(2 ** d).fill(v);
}

function array_node(a, b) {
  if (a.length !== b.length) {
    throw "bend: runtime fail-stop";
  }
  return a.concat(b);
}

function array_rmw(a, i, f) {
  const old = a[i %= a.length];
  a[i] = f(old);
  return tup_new(a, old);
}

// Run
// ===

function run_tail(f, x) {
  return {$: "$JMP", f: f.j?.f === f ? f.j : f, x};
}

function run_clo(j) {
  const f = (x) => run_loop(j(x));
  f.j = j;
  j.f = f;
  return f;
}

function run_loop(r) {
  while (r !== null && typeof r === "object" && r.$ === "$JMP") {
    r = r.f(r.x);
  }
  return r;
}

function run_lib(f, n) {
  return (...a) => a.length < n ? run_lib((...b) => f(...a, ...b), n - a.length)
    : run_loop(f(...a));
}

// Effect
// ======

const $0eff = Object.create(null);
const io_file_append = new Set();

function io_eff(k, run) {
  if (arguments.length > 2) {
    throw new Error("bend: " + k + " takes no need: an effect that waits parks itself");
  }
  if (k in $0eff) {
    throw new Error("bend: two effects register " + k);
  }
  $0eff[k] = run;
}
// Program
// =======

function $int_Int_zero() {
  return {$: "IntPos", "n": 0};
}

function $int_Int_from_nat(_n_0) {
  return {$: "IntPos", "n": _n_0};
}

function $int_Int_neg(_x_0) {
  if (_x_0.$ === "IntPos") {
    const _t_0 = _x_0["n"];
    if (_t_0 == 0) {
      return {$: "IntPos", "n": 0};
    } else {
      const _p_0 = (_t_0 - 1);
      return {$: "IntNeg", "n": _p_0};
    }
  } else {
    const _n_0 = _x_0["n"];
    return {$: "IntPos", "n": nat_chk(_n_0 + 1)};
  }
}

function $int_Int_nat_sub_pick(_lt_0, _a_0, _b_0) {
  if (_lt_0) {
    const _x_0 = (_b_0 < _a_0 ? 0 : _b_0 - _a_0);
    return {$: "IntNeg", "n": (_x_0 < 1 ? 0 : _x_0 - 1)};
  } else {
    return {$: "IntPos", "n": (_a_0 < _b_0 ? 0 : _a_0 - _b_0)};
  }
}

function $int_Int_nat_sub(_a_0, _b_0) {
  return $int_Int_nat_sub_pick((_a_0 < _b_0), _a_0, _b_0);
}

function $int_Int_add(_x_0, _y_0) {
  if (_x_0.$ === "IntPos") {
    const _a_0 = _x_0["n"];
    if (_y_0.$ === "IntPos") {
      const _b_0 = _y_0["n"];
      return {$: "IntPos", "n": nat_chk(_b_0 + _a_0)};
    } else {
      const _b_1 = _y_0["n"];
      return $int_Int_nat_sub(_a_0, nat_chk(_b_1 + 1));
    }
  } else {
    const _a_1 = _x_0["n"];
    if (_y_0.$ === "IntNeg") {
      const _b_2 = _y_0["n"];
      return {$: "IntNeg", "n": nat_chk(nat_chk(_a_1 + _b_2) + 1)};
    } else {
      const _b_3 = _y_0["n"];
      return $int_Int_nat_sub(_b_3, nat_chk(_a_1 + 1));
    }
  }
}

function $int_Int_sub(_x_0, _y_0) {
  return $int_Int_add(_x_0, $$int_Int_neg(_y_0));
}

function $int_Int_mul(_x_0, _y_0) {
  if (_x_0.$ === "IntPos") {
    const _a_0 = _x_0["n"];
    if (_y_0.$ === "IntPos") {
      const _b_0 = _y_0["n"];
      return {$: "IntPos", "n": nat_chk(_b_0 * _a_0)};
    } else {
      const _b_1 = _y_0["n"];
      const _x_1 = nat_chk(_b_1 + 1);
      return $int_Int_neg({$: "IntPos", "n": nat_chk(_x_1 * _a_0)});
    }
  } else {
    const _a_1 = _x_0["n"];
    if (_y_0.$ === "IntNeg") {
      const _b_2 = _y_0["n"];
      const _x_2 = nat_chk(_b_2 + 1);
      const _x_3 = nat_chk(_a_1 + 1);
      return {$: "IntPos", "n": nat_chk(_x_2 * _x_3)};
    } else {
      const _b_3 = _y_0["n"];
      const _x_4 = nat_chk(_a_1 + 1);
      return $int_Int_neg({$: "IntPos", "n": nat_chk(_b_3 * _x_4)});
    }
  }
}

function $int_Int_is_lt(_x_0, _y_0) {
  if (_x_0.$ === "IntPos") {
    const _a_0 = _x_0["n"];
    if (_y_0.$ === "IntPos") {
      const _b_0 = _y_0["n"];
      return (_a_0 < _b_0);
    } else {
      return false;
    }
  } else {
    const _a_1 = _x_0["n"];
    if (_y_0.$ === "IntNeg") {
      const _b_2 = _y_0["n"];
      return (_b_2 < _a_1);
    } else {
      return true;
    }
  }
}

function $int_Int_is_neg(_x_0) {
  if (_x_0.$ === "IntPos") {
    return false;
  } else {
    return true;
  }
}

function $int_Int_neg_neg(_x_0) {
  if (_x_0.$ === "IntPos") {
    const _t_0 = _x_0["n"];
    if (_t_0 == 0) {
      return null;
    } else {
      return null;
    }
  } else {
    return null;
  }
}

function $int_Int_lemma_lt_self($0) {
  for (;;) {
    {
      const _a_0 = $0;
      if (_a_0 == 0) {
        return null;
      } else {
        const _p_0 = (_a_0 - 1);
        $0 = _p_0;
        continue;
      }
    }
  }
}

function $int_Int_lemma_sub_self($0) {
  for (;;) {
    {
      const _a_0 = $0;
      if (_a_0 == 0) {
        return null;
      } else {
        const _p_0 = (_a_0 - 1);
        $0 = _p_0;
        continue;
      }
    }
  }
}

function $int_Int_nat_sub_self(_a_0) {
  return null;
}

function $int_Int_add_zero(_x_0) {
  if (_x_0.$ === "IntPos") {
    return null;
  } else {
    const _t_0 = _x_0["n"];
    if (_t_0 == 0) {
      return null;
    } else {
      return null;
    }
  }
}

function $int_Int_sub_self(_x_0) {
  if (_x_0.$ === "IntPos") {
    const _t_0 = _x_0["n"];
    if (_t_0 == 0) {
      return null;
    } else {
      return $int_Int_nat_sub_self(_t_0);
    }
  } else {
    const _n_0 = _x_0["n"];
    return $int_Int_nat_sub_self(nat_chk(_n_0 + 1));
  }
}

function $int_Int_mul_zero(_x_0) {
  if (_x_0.$ === "IntPos") {
    return null;
  } else {
    return null;
  }
}

function $types_bendts_map_from0(_kvs_0) {
  return $Map_from_list(_kvs_0);
}

function $types_bendts_map_from1(_kvs_0) {
  return $Map_from_list(_kvs_0);
}

function $step(_state_0, _event_0) {
  if (_state_0.$ === "Pending") {
    if (_event_0.$ === "Pay") {
      const _amt_0 = _event_0["amountCents"];
      return {$: "Paid", "amountCents": _amt_0};
    } else if (_event_0.$ === "Refund") {
      return {$: "Pending"};
    } else {
      return {$: "Failed"};
    }
  } else if (_state_0.$ === "Paid") {
    const _amt_1 = _state_0["amountCents"];
    if (_event_0.$ === "Pay") {
      return {$: "Paid", "amountCents": _amt_1};
    } else if (_event_0.$ === "Refund") {
      return {$: "Refunded", "amountCents": _amt_1};
    } else {
      return {$: "Paid", "amountCents": _amt_1};
    }
  } else if (_state_0.$ === "Refunded") {
    const _amt_2 = _state_0["amountCents"];
    return {$: "Refunded", "amountCents": _amt_2};
  } else {
    return {$: "Failed"};
  }
}

function $replay($0, $1) {
  for (;;) {
    {
      const _events_0 = $0;
      const _state_0 = $1;
      if (_events_0.$ === "Nil") {
        return _state_0;
      } else {
        const _e_0 = _events_0["head"];
        const _rest_0 = _events_0["tail"];
        $0 = _rest_0;
        $1 = $$step(_state_0, _e_0);
        continue;
      }
    }
  }
}

function $refundable(_state_0) {
  if (_state_0.$ === "Paid") {
    const _amt_0 = _state_0["amountCents"];
    return _amt_0;
  } else if (_state_0.$ === "Pending") {
    return 0;
  } else if (_state_0.$ === "Refunded") {
    return 0;
  } else {
    return 0;
  }
}

function $subtotal(_items_0) {
  if (_items_0.$ === "Nil") {
    return 0;
  } else {
    const _t_0 = _items_0["head"];
    const _priceCents_0 = _t_0["priceCents"];
    const _qty_0 = _t_0["qty"];
    const _rest_0 = _items_0["tail"];
    const _x_0 = nat_chk(_priceCents_0 * _qty_0);
    const _x_1 = $$subtotal(_rest_0);
    return nat_chk(_x_0 + _x_1);
  }
}

function $order_total(_order_0) {
  const _items_0 = _order_0["items"];
  return $subtotal(_items_0);
}

function $net(_deltas_0) {
  if (_deltas_0.$ === "Nil") {
    return $int_Int_zero();
  } else {
    const _d_0 = _deltas_0["head"];
    const _rest_0 = _deltas_0["tail"];
    return $int_Int_add(_d_0, $$net(_rest_0));
  }
}

function $map_value(_r_0) {
  const _v_0 = _r_0["snd"];
  return _v_0;
}

function $balance_of(_ledger_0, _account_0) {
  const _balances_0 = _ledger_0["balances"];
  return $map_value($$Map_get($$int_Int_zero(), _balances_0, _account_0));
}

function $adjust_balances(_r_0, _account_0, _delta_0) {
  const _m_0 = _r_0["fst"];
  const _old_0 = _r_0["snd"];
  return $Map_set(_m_0, _account_0, $$int_Int_add(_old_0, _delta_0));
}

function $apply_adjustment(_ledger_0, _adj_0) {
  const _balances_0 = _ledger_0["balances"];
  const _limits_0 = _ledger_0["limits"];
  const _account_0 = _adj_0["v0"];
  const _delta_0 = _adj_0["v1"];
  return {$: "Ledger", "balances": $$adjust_balances($$Map_get($$int_Int_zero(), _balances_0, _account_0), _account_0, _delta_0), "limits": _limits_0};
}

function $Map_from_list(_kvs_0) {
  return $Map_from_list_go(_kvs_0, {$: "MTip"});
}

function $Map_get(_d_0, _m_0, _key_0) {
  if (_m_0.$ === "MTip") {
    return {$: "Tuple", "fst": {$: "MTip"}, "snd": _d_0};
  } else if (_m_0.$ === "MLeaf") {
    const _k_0 = _m_0["key"];
    const _v_0 = _m_0["val"];
    return $Map_get_leaf(_d_0, _v_0, $$String_cmp(_key_0, _k_0));
  } else {
    const _pos_0 = _m_0["pos"];
    const _lo_0 = _m_0["lo"];
    const _hi_0 = _m_0["hi"];
    return $Map_get_go({$: "MNode", "pos": _pos_0, "lo": _lo_0, "hi": _hi_0}, _d_0, $$Map_bit(_key_0, _pos_0));
  }
}

function $Map_set(_m_0, _key_0, _x_0) {
  return $Map_set_go(_x_0, $$Map_seek(_m_0, _key_0));
}

function $Map_from_list_go($0, $1) {
  for (;;) {
    {
      const _kvs_0 = $0;
      const _m_0 = $1;
      if (_kvs_0.$ === "Nil") {
        return _m_0;
      } else {
        const _t_0 = _kvs_0["head"];
        const _k_0 = _t_0["fst"];
        const _v_0 = _t_0["snd"];
        const _t_1 = _kvs_0["tail"];
        $0 = _t_1;
        $1 = $$Map_set(_m_0, _k_0, _v_0);
        continue;
      }
    }
  }
}

function $Map_get_leaf(_d_0, _v_0, _r_0) {
  const _t_0 = _r_0["fst"];
  const _k2_0 = _t_0["snd"];
  const _t_1 = _r_0["snd"];
  if (_t_1.$ === "EQ") {
    return {$: "Tuple", "fst": {$: "MLeaf", "key": _k2_0, "val": _v_0}, "snd": _v_0};
  } else {
    return {$: "Tuple", "fst": {$: "MLeaf", "key": _k2_0, "val": _v_0}, "snd": _d_0};
  }
}

function $String_cmp(_a_0, _b_0) {
  if (_a_0 === "") {
    if (_b_0 === "") {
      return {$: "Tuple", "fst": {$: "Tuple", "fst": "", "snd": ""}, "snd": {$: "EQ"}};
    } else {
      const _h_0 = _b_0.slice(0, char_len(_b_0));
      const _t_0 = _b_0.slice(char_len(_b_0));
      return {$: "Tuple", "fst": {$: "Tuple", "fst": "", "snd": (_h_0 + _t_0)}, "snd": {$: "LT"}};
    }
  } else {
    const _h_1 = _a_0.slice(0, char_len(_a_0));
    const _t_1 = _a_0.slice(char_len(_a_0));
    if (_b_0 === "") {
      return {$: "Tuple", "fst": {$: "Tuple", "fst": (_h_1 + _t_1), "snd": ""}, "snd": {$: "GT"}};
    } else {
      const _h2_0 = _b_0.slice(0, char_len(_b_0));
      const _t2_0 = _b_0.slice(char_len(_b_0));
      return $String_cmp_fin(_t_1, _t2_0, $$Char_cmp(_h_1, _h2_0));
    }
  }
}

function $Map_get_go(_node_0, _d_0, _kb_0) {
  if (_node_0.$ === "MNode") {
    const _p_0 = _node_0["pos"];
    const _t_0 = _node_0["lo"];
    if (_t_0.$ === "MTip") {
      const _t_1 = _node_0["hi"];
      if (_t_1.$ === "MTip") {
        const _t_2 = _kb_0["snd"];
        if (!_t_2) {
          return {$: "Tuple", "fst": {$: "MNode", "pos": _p_0, "lo": {$: "MTip"}, "hi": {$: "MTip"}}, "snd": _d_0};
        } else {
          return {$: "Tuple", "fst": {$: "MNode", "pos": _p_0, "lo": {$: "MTip"}, "hi": {$: "MTip"}}, "snd": _d_0};
        }
      } else if (_t_1.$ === "MLeaf") {
        const _k_0 = _t_1["key"];
        const _v_0 = _t_1["val"];
        const _key2_1 = _kb_0["fst"];
        const _t_3 = _kb_0["snd"];
        if (!_t_3) {
          return {$: "Tuple", "fst": {$: "MNode", "pos": _p_0, "lo": {$: "MTip"}, "hi": {$: "MLeaf", "key": _k_0, "val": _v_0}}, "snd": _d_0};
        } else {
          return $Map_hi(_p_0, {$: "MTip"}, $$Map_get_leaf(_d_0, _v_0, $$String_cmp(_key2_1, _k_0)));
        }
      } else {
        const _q_0 = _t_1["pos"];
        const _a_0 = _t_1["lo"];
        const _b_0 = _t_1["hi"];
        const _key2_2 = _kb_0["fst"];
        const _t_4 = _kb_0["snd"];
        if (!_t_4) {
          return {$: "Tuple", "fst": {$: "MNode", "pos": _p_0, "lo": {$: "MTip"}, "hi": {$: "MNode", "pos": _q_0, "lo": _a_0, "hi": _b_0}}, "snd": _d_0};
        } else {
          return $Map_hi(_p_0, {$: "MTip"}, $$Map_get_go({$: "MNode", "pos": _q_0, "lo": _a_0, "hi": _b_0}, _d_0, $$Map_bit(_key2_2, _q_0)));
        }
      }
    } else if (_t_0.$ === "MLeaf") {
      const _k_1 = _t_0["key"];
      const _v_1 = _t_0["val"];
      const _t_5 = _node_0["hi"];
      if (_t_5.$ === "MTip") {
        const _key2_3 = _kb_0["fst"];
        const _t_6 = _kb_0["snd"];
        if (!_t_6) {
          return $Map_lo(_p_0, {$: "MTip"}, $$Map_get_leaf(_d_0, _v_1, $$String_cmp(_key2_3, _k_1)));
        } else {
          return {$: "Tuple", "fst": {$: "MNode", "pos": _p_0, "lo": {$: "MLeaf", "key": _k_1, "val": _v_1}, "hi": {$: "MTip"}}, "snd": _d_0};
        }
      } else if (_t_5.$ === "MLeaf") {
        const _k_2 = _t_5["key"];
        const _v_2 = _t_5["val"];
        const _key2_4 = _kb_0["fst"];
        const _t_7 = _kb_0["snd"];
        if (!_t_7) {
          return $Map_lo(_p_0, {$: "MLeaf", "key": _k_2, "val": _v_2}, $$Map_get_leaf(_d_0, _v_1, $$String_cmp(_key2_4, _k_1)));
        } else {
          return $Map_hi(_p_0, {$: "MLeaf", "key": _k_1, "val": _v_1}, $$Map_get_leaf(_d_0, _v_2, $$String_cmp(_key2_4, _k_2)));
        }
      } else {
        const _q_1 = _t_5["pos"];
        const _a_1 = _t_5["lo"];
        const _b_1 = _t_5["hi"];
        const _key2_5 = _kb_0["fst"];
        const _t_8 = _kb_0["snd"];
        if (!_t_8) {
          return $Map_lo(_p_0, {$: "MNode", "pos": _q_1, "lo": _a_1, "hi": _b_1}, $$Map_get_leaf(_d_0, _v_1, $$String_cmp(_key2_5, _k_1)));
        } else {
          return $Map_hi(_p_0, {$: "MLeaf", "key": _k_1, "val": _v_1}, $$Map_get_go({$: "MNode", "pos": _q_1, "lo": _a_1, "hi": _b_1}, _d_0, $$Map_bit(_key2_5, _q_1)));
        }
      }
    } else {
      const _q_2 = _t_0["pos"];
      const _a_2 = _t_0["lo"];
      const _b_2 = _t_0["hi"];
      const _t_9 = _node_0["hi"];
      if (_t_9.$ === "MTip") {
        const _key2_6 = _kb_0["fst"];
        const _t_10 = _kb_0["snd"];
        if (!_t_10) {
          return $Map_lo(_p_0, {$: "MTip"}, $$Map_get_go({$: "MNode", "pos": _q_2, "lo": _a_2, "hi": _b_2}, _d_0, $$Map_bit(_key2_6, _q_2)));
        } else {
          return {$: "Tuple", "fst": {$: "MNode", "pos": _p_0, "lo": {$: "MNode", "pos": _q_2, "lo": _a_2, "hi": _b_2}, "hi": {$: "MTip"}}, "snd": _d_0};
        }
      } else if (_t_9.$ === "MLeaf") {
        const _k_3 = _t_9["key"];
        const _v_3 = _t_9["val"];
        const _key2_7 = _kb_0["fst"];
        const _t_11 = _kb_0["snd"];
        if (!_t_11) {
          return $Map_lo(_p_0, {$: "MLeaf", "key": _k_3, "val": _v_3}, $$Map_get_go({$: "MNode", "pos": _q_2, "lo": _a_2, "hi": _b_2}, _d_0, $$Map_bit(_key2_7, _q_2)));
        } else {
          return $Map_hi(_p_0, {$: "MNode", "pos": _q_2, "lo": _a_2, "hi": _b_2}, $$Map_get_leaf(_d_0, _v_3, $$String_cmp(_key2_7, _k_3)));
        }
      } else {
        const _q_3 = _t_9["pos"];
        const _a_3 = _t_9["lo"];
        const _b_3 = _t_9["hi"];
        const _key2_8 = _kb_0["fst"];
        const _t_12 = _kb_0["snd"];
        if (!_t_12) {
          return $Map_lo(_p_0, {$: "MNode", "pos": _q_3, "lo": _a_3, "hi": _b_3}, $$Map_get_go({$: "MNode", "pos": _q_2, "lo": _a_2, "hi": _b_2}, _d_0, $$Map_bit(_key2_8, _q_2)));
        } else {
          return $Map_hi(_p_0, {$: "MNode", "pos": _q_2, "lo": _a_2, "hi": _b_2}, $$Map_get_go({$: "MNode", "pos": _q_3, "lo": _a_3, "hi": _b_3}, _d_0, $$Map_bit(_key2_8, _q_3)));
        }
      }
    }
  } else {
    return {$: "Tuple", "fst": _node_0, "snd": _d_0};
  }
}

function $Map_bit(_key_0, _pos_0) {
  return $Map_bit_at(_key_0, nat_divmod(_pos_0, 33));
}

function $Map_set_go(_x_0, _r_0) {
  const _m2_0 = _r_0["fst"];
  const _t_0 = _r_0["snd"];
  const _key2_0 = _t_0["fst"];
  const _t_1 = _t_0["snd"];
  if (_t_1.$ === "None") {
    return {$: "MLeaf", "key": _key2_0, "val": _x_0};
  } else {
    const _k_0 = _t_1["value"];
    const _ka_0 = _key2_0;
    return $Map_set_fin(_m2_0, _ka_0, _x_0, _ka_0, _k_0);
  }
}

function $Map_seek(_m_0, _key_0) {
  if (_m_0.$ === "MTip") {
    return {$: "Tuple", "fst": {$: "MTip"}, "snd": {$: "Tuple", "fst": _key_0, "snd": {$: "None"}}};
  } else if (_m_0.$ === "MLeaf") {
    const _k_0 = _m_0["key"];
    const _v_0 = _m_0["val"];
    return {$: "Tuple", "fst": {$: "MLeaf", "key": _k_0, "val": _v_0}, "snd": {$: "Tuple", "fst": _key_0, "snd": {$: "Some", "value": _k_0}}};
  } else {
    const _pos_0 = _m_0["pos"];
    const _lo_0 = _m_0["lo"];
    const _hi_0 = _m_0["hi"];
    return $Map_seek_go({$: "MNode", "pos": _pos_0, "lo": _lo_0, "hi": _hi_0}, $$Map_bit(_key_0, _pos_0));
  }
}

function $String_cmp_fin(_t1_0, _t2_0, _hc_0) {
  const _t_0 = _hc_0["fst"];
  const _h1b_0 = _t_0["fst"];
  const _h2b_0 = _t_0["snd"];
  const _t_1 = _hc_0["snd"];
  if (_t_1.$ === "LT") {
    return {$: "Tuple", "fst": {$: "Tuple", "fst": (_h1b_0 + _t1_0), "snd": (_h2b_0 + _t2_0)}, "snd": {$: "LT"}};
  } else if (_t_1.$ === "EQ") {
    return $String_cmp_rec(_h1b_0, _h2b_0, $$String_cmp(_t1_0, _t2_0));
  } else {
    return {$: "Tuple", "fst": {$: "Tuple", "fst": (_h1b_0 + _t1_0), "snd": (_h2b_0 + _t2_0)}, "snd": {$: "GT"}};
  }
}

function $Char_cmp(_a_0, _b_0) {
  const _x_0 = char_code(_a_0);
  const _y_0 = char_code(_b_0);
  return {$: "Tuple", "fst": {$: "Tuple", "fst": _a_0, "snd": _b_0}, "snd": cmp_new(_x_0, _y_0)};
}

function $Map_hi(_p2_0, _lo_0, _r0_0) {
  const _hi2_0 = _r0_0["fst"];
  const _r_0 = _r0_0["snd"];
  return {$: "Tuple", "fst": {$: "MNode", "pos": _p2_0, "lo": _lo_0, "hi": _hi2_0}, "snd": _r_0};
}

function $Map_lo(_p2_0, _hi_0, _r0_0) {
  const _lo2_0 = _r0_0["fst"];
  const _r_0 = _r0_0["snd"];
  return {$: "Tuple", "fst": {$: "MNode", "pos": _p2_0, "lo": _lo2_0, "hi": _hi_0}, "snd": _r_0};
}

function $Map_bit_at(_key_0, _co_0) {
  const _ci_0 = _co_0["fst"];
  const _off_0 = _co_0["snd"];
  return $Map_bit_go(_key_0, _ci_0, _off_0);
}

function $Map_set_fin(_m_0, _key_0, _x_0, _keyb_0, _k_0) {
  return $Map_set_fin_go(_m_0, _key_0, _x_0, $$String_cmp(_keyb_0, _k_0));
}

function $Map_seek_go(_node_0, _kb_0) {
  if (_node_0.$ === "MNode") {
    const _p_0 = _node_0["pos"];
    const _t_0 = _node_0["lo"];
    if (_t_0.$ === "MTip") {
      const _t_1 = _node_0["hi"];
      if (_t_1.$ === "MTip") {
        const _key_0 = _kb_0["fst"];
        const _t_2 = _kb_0["snd"];
        if (!_t_2) {
          return {$: "Tuple", "fst": {$: "MNode", "pos": _p_0, "lo": {$: "MTip"}, "hi": {$: "MTip"}}, "snd": {$: "Tuple", "fst": _key_0, "snd": {$: "None"}}};
        } else {
          return {$: "Tuple", "fst": {$: "MNode", "pos": _p_0, "lo": {$: "MTip"}, "hi": {$: "MTip"}}, "snd": {$: "Tuple", "fst": _key_0, "snd": {$: "None"}}};
        }
      } else if (_t_1.$ === "MLeaf") {
        const _k_0 = _t_1["key"];
        const _v_0 = _t_1["val"];
        const _key_1 = _kb_0["fst"];
        const _t_3 = _kb_0["snd"];
        if (!_t_3) {
          return {$: "Tuple", "fst": {$: "MNode", "pos": _p_0, "lo": {$: "MTip"}, "hi": {$: "MLeaf", "key": _k_0, "val": _v_0}}, "snd": {$: "Tuple", "fst": _key_1, "snd": {$: "None"}}};
        } else {
          return {$: "Tuple", "fst": {$: "MNode", "pos": _p_0, "lo": {$: "MTip"}, "hi": {$: "MLeaf", "key": _k_0, "val": _v_0}}, "snd": {$: "Tuple", "fst": _key_1, "snd": {$: "Some", "value": _k_0}}};
        }
      } else {
        const _q_0 = _t_1["pos"];
        const _c_0 = _t_1["lo"];
        const _d_0 = _t_1["hi"];
        const _key_2 = _kb_0["fst"];
        const _t_4 = _kb_0["snd"];
        if (!_t_4) {
          return {$: "Tuple", "fst": {$: "MNode", "pos": _p_0, "lo": {$: "MTip"}, "hi": {$: "MNode", "pos": _q_0, "lo": _c_0, "hi": _d_0}}, "snd": {$: "Tuple", "fst": _key_2, "snd": {$: "None"}}};
        } else {
          return $Map_hi(_p_0, {$: "MTip"}, $$Map_seek_go({$: "MNode", "pos": _q_0, "lo": _c_0, "hi": _d_0}, $$Map_bit(_key_2, _q_0)));
        }
      }
    } else if (_t_0.$ === "MLeaf") {
      const _k_1 = _t_0["key"];
      const _v_1 = _t_0["val"];
      const _t_5 = _node_0["hi"];
      if (_t_5.$ === "MTip") {
        const _key_3 = _kb_0["fst"];
        const _t_6 = _kb_0["snd"];
        if (!_t_6) {
          return {$: "Tuple", "fst": {$: "MNode", "pos": _p_0, "lo": {$: "MLeaf", "key": _k_1, "val": _v_1}, "hi": {$: "MTip"}}, "snd": {$: "Tuple", "fst": _key_3, "snd": {$: "Some", "value": _k_1}}};
        } else {
          return {$: "Tuple", "fst": {$: "MNode", "pos": _p_0, "lo": {$: "MLeaf", "key": _k_1, "val": _v_1}, "hi": {$: "MTip"}}, "snd": {$: "Tuple", "fst": _key_3, "snd": {$: "None"}}};
        }
      } else if (_t_5.$ === "MLeaf") {
        const _k_2 = _t_5["key"];
        const _v_2 = _t_5["val"];
        const _key_4 = _kb_0["fst"];
        const _t_7 = _kb_0["snd"];
        if (!_t_7) {
          return {$: "Tuple", "fst": {$: "MNode", "pos": _p_0, "lo": {$: "MLeaf", "key": _k_1, "val": _v_1}, "hi": {$: "MLeaf", "key": _k_2, "val": _v_2}}, "snd": {$: "Tuple", "fst": _key_4, "snd": {$: "Some", "value": _k_1}}};
        } else {
          return {$: "Tuple", "fst": {$: "MNode", "pos": _p_0, "lo": {$: "MLeaf", "key": _k_1, "val": _v_1}, "hi": {$: "MLeaf", "key": _k_2, "val": _v_2}}, "snd": {$: "Tuple", "fst": _key_4, "snd": {$: "Some", "value": _k_2}}};
        }
      } else {
        const _q_1 = _t_5["pos"];
        const _c_1 = _t_5["lo"];
        const _d_1 = _t_5["hi"];
        const _key_5 = _kb_0["fst"];
        const _t_8 = _kb_0["snd"];
        if (!_t_8) {
          return {$: "Tuple", "fst": {$: "MNode", "pos": _p_0, "lo": {$: "MLeaf", "key": _k_1, "val": _v_1}, "hi": {$: "MNode", "pos": _q_1, "lo": _c_1, "hi": _d_1}}, "snd": {$: "Tuple", "fst": _key_5, "snd": {$: "Some", "value": _k_1}}};
        } else {
          return $Map_hi(_p_0, {$: "MLeaf", "key": _k_1, "val": _v_1}, $$Map_seek_go({$: "MNode", "pos": _q_1, "lo": _c_1, "hi": _d_1}, $$Map_bit(_key_5, _q_1)));
        }
      }
    } else {
      const _q_2 = _t_0["pos"];
      const _c_2 = _t_0["lo"];
      const _d_2 = _t_0["hi"];
      const _t_9 = _node_0["hi"];
      if (_t_9.$ === "MTip") {
        const _key_6 = _kb_0["fst"];
        const _t_10 = _kb_0["snd"];
        if (!_t_10) {
          return $Map_lo(_p_0, {$: "MTip"}, $$Map_seek_go({$: "MNode", "pos": _q_2, "lo": _c_2, "hi": _d_2}, $$Map_bit(_key_6, _q_2)));
        } else {
          return {$: "Tuple", "fst": {$: "MNode", "pos": _p_0, "lo": {$: "MNode", "pos": _q_2, "lo": _c_2, "hi": _d_2}, "hi": {$: "MTip"}}, "snd": {$: "Tuple", "fst": _key_6, "snd": {$: "None"}}};
        }
      } else if (_t_9.$ === "MLeaf") {
        const _k_3 = _t_9["key"];
        const _v_3 = _t_9["val"];
        const _key_7 = _kb_0["fst"];
        const _t_11 = _kb_0["snd"];
        if (!_t_11) {
          return $Map_lo(_p_0, {$: "MLeaf", "key": _k_3, "val": _v_3}, $$Map_seek_go({$: "MNode", "pos": _q_2, "lo": _c_2, "hi": _d_2}, $$Map_bit(_key_7, _q_2)));
        } else {
          return {$: "Tuple", "fst": {$: "MNode", "pos": _p_0, "lo": {$: "MNode", "pos": _q_2, "lo": _c_2, "hi": _d_2}, "hi": {$: "MLeaf", "key": _k_3, "val": _v_3}}, "snd": {$: "Tuple", "fst": _key_7, "snd": {$: "Some", "value": _k_3}}};
        }
      } else {
        const _q_3 = _t_9["pos"];
        const _c_3 = _t_9["lo"];
        const _d_3 = _t_9["hi"];
        const _key_8 = _kb_0["fst"];
        const _t_12 = _kb_0["snd"];
        if (!_t_12) {
          return $Map_lo(_p_0, {$: "MNode", "pos": _q_3, "lo": _c_3, "hi": _d_3}, $$Map_seek_go({$: "MNode", "pos": _q_2, "lo": _c_2, "hi": _d_2}, $$Map_bit(_key_8, _q_2)));
        } else {
          return $Map_hi(_p_0, {$: "MNode", "pos": _q_2, "lo": _c_2, "hi": _d_2}, $$Map_seek_go({$: "MNode", "pos": _q_3, "lo": _c_3, "hi": _d_3}, $$Map_bit(_key_8, _q_3)));
        }
      }
    }
  } else {
    const _key_9 = _kb_0["fst"];
    return {$: "Tuple", "fst": _node_0, "snd": {$: "Tuple", "fst": _key_9, "snd": {$: "None"}}};
  }
}

function $String_cmp_rec(_h1b_0, _h2b_0, _rr_0) {
  const _t_0 = _rr_0["fst"];
  const _t1b_0 = _t_0["fst"];
  const _t2b_0 = _t_0["snd"];
  const _r_0 = _rr_0["snd"];
  return {$: "Tuple", "fst": {$: "Tuple", "fst": (_h1b_0 + _t1b_0), "snd": (_h2b_0 + _t2b_0)}, "snd": _r_0};
}

function $Map_bit_go(_key_0, _ci_0, _off_0) {
  if (_key_0 === "") {
    return {$: "Tuple", "fst": "", "snd": false};
  } else {
    const _c_0 = _key_0.slice(0, char_len(_key_0));
    const _t_0 = _key_0.slice(char_len(_key_0));
    if (_ci_0 == 0) {
      return $Map_bit_go_chr(_t_0, $$Map_bit_chr(_c_0, _off_0));
    } else {
      const _j_0 = (_ci_0 - 1);
      return $Map_bit_go_rec(_c_0, $$Map_bit_go(_t_0, _j_0, _off_0));
    }
  }
}

function $Map_set_fin_go(_m_0, _key_0, _x_0, _r_0) {
  const _t_0 = _r_0["fst"];
  const _keyb2_0 = _t_0["fst"];
  const _k2_0 = _t_0["snd"];
  const _t_1 = _r_0["snd"];
  if (_t_1.$ === "EQ") {
    return $Map_put(_m_0, _key_0, _x_0);
  } else {
    return $Map_ins(_m_0, _key_0, _x_0, $$Map_diff(_keyb2_0, _k2_0));
  }
}

function $Map_bit_go_chr(_t_0, _r_0) {
  const _c2_0 = _r_0["fst"];
  const _b_0 = _r_0["snd"];
  return {$: "Tuple", "fst": (_c2_0 + _t_0), "snd": _b_0};
}

function $Map_bit_chr(_c_0, _off_0) {
  const _x_0 = char_code(_c_0);
  if (_off_0 == 0) {
    return {$: "Tuple", "fst": _c_0, "snd": true};
  } else {
    const _b_0 = (_off_0 - 1);
    return {$: "Tuple", "fst": _c_0, "snd": $$Map_bit_u(_x_0, (31 < _b_0 ? 0 : 31 - _b_0))};
  }
}

function $Map_bit_go_rec(_c_0, _r_0) {
  const _t2_0 = _r_0["fst"];
  const _b_0 = _r_0["snd"];
  return {$: "Tuple", "fst": (_c_0 + _t2_0), "snd": _b_0};
}

function $Map_put(_m_0, _key_0, _x_0) {
  if (_m_0.$ === "MTip") {
    return {$: "MLeaf", "key": _key_0, "val": _x_0};
  } else if (_m_0.$ === "MLeaf") {
    const _k_0 = _m_0["key"];
    return {$: "MLeaf", "key": _k_0, "val": _x_0};
  } else {
    const _pos_0 = _m_0["pos"];
    const _lo_0 = _m_0["lo"];
    const _hi_0 = _m_0["hi"];
    return $Map_put_go({$: "MNode", "pos": _pos_0, "lo": _lo_0, "hi": _hi_0}, _x_0, $$Map_bit(_key_0, _pos_0));
  }
}

function $Map_ins(_m_0, _key_0, _x_0, _p_0) {
  if (_m_0.$ === "MTip") {
    return {$: "MLeaf", "key": _key_0, "val": _x_0};
  } else if (_m_0.$ === "MLeaf") {
    const _k_0 = _m_0["key"];
    const _v_0 = _m_0["val"];
    return $Map_ins_splice(_p_0, _key_0, _x_0, {$: "MLeaf", "key": _k_0, "val": _v_0});
  } else {
    const _pos_0 = _m_0["pos"];
    const _lo_0 = _m_0["lo"];
    const _hi_0 = _m_0["hi"];
    return $Map_ins_go({$: "MNode", "pos": _pos_0, "lo": _lo_0, "hi": _hi_0}, _x_0, _p_0, $$Map_bit(_key_0, _pos_0), (_pos_0 < _p_0));
  }
}

function $Map_diff(_a_0, _b_0) {
  if (_a_0 === "") {
    return 0;
  } else {
    const _h_0 = _a_0.slice(0, char_len(_a_0));
    const _t_0 = _a_0.slice(char_len(_a_0));
    if (_b_0 === "") {
      return 0;
    } else {
      const _y_0 = _b_0.slice(0, char_len(_b_0));
      const _yt_0 = _b_0.slice(char_len(_b_0));
      return $Map_diff_fin(_t_0, _yt_0, $$Map_diff_step(_h_0, _y_0));
    }
  }
}

function $Map_bit_u(_x_0, _k_0) {
  const _x_1 = (_k_0 >= 32 ? 0 : (_x_0 >>> _k_0) >>> 0);
  const _x_2 = ((_x_1 & 1) >>> 0);
  return (_x_2 !== 0);
}

function $Map_put_go(_node_0, _x_0, _kb_0) {
  if (_node_0.$ === "MNode") {
    const _p_0 = _node_0["pos"];
    const _t_0 = _node_0["lo"];
    if (_t_0.$ === "MTip") {
      const _t_1 = _node_0["hi"];
      if (_t_1.$ === "MTip") {
        const _key_0 = _kb_0["fst"];
        const _t_2 = _kb_0["snd"];
        if (!_t_2) {
          return {$: "MNode", "pos": _p_0, "lo": {$: "MLeaf", "key": _key_0, "val": _x_0}, "hi": {$: "MTip"}};
        } else {
          return {$: "MNode", "pos": _p_0, "lo": {$: "MTip"}, "hi": {$: "MLeaf", "key": _key_0, "val": _x_0}};
        }
      } else if (_t_1.$ === "MLeaf") {
        const _k_0 = _t_1["key"];
        const _v_0 = _t_1["val"];
        const _key_1 = _kb_0["fst"];
        const _t_3 = _kb_0["snd"];
        if (!_t_3) {
          return {$: "MNode", "pos": _p_0, "lo": {$: "MLeaf", "key": _key_1, "val": _x_0}, "hi": {$: "MLeaf", "key": _k_0, "val": _v_0}};
        } else {
          return {$: "MNode", "pos": _p_0, "lo": {$: "MTip"}, "hi": {$: "MLeaf", "key": _k_0, "val": _x_0}};
        }
      } else {
        const _q_0 = _t_1["pos"];
        const _c_0 = _t_1["lo"];
        const _d_0 = _t_1["hi"];
        const _key_2 = _kb_0["fst"];
        const _t_4 = _kb_0["snd"];
        if (!_t_4) {
          return {$: "MNode", "pos": _p_0, "lo": {$: "MLeaf", "key": _key_2, "val": _x_0}, "hi": {$: "MNode", "pos": _q_0, "lo": _c_0, "hi": _d_0}};
        } else {
          return {$: "MNode", "pos": _p_0, "lo": {$: "MTip"}, "hi": $$Map_put_go({$: "MNode", "pos": _q_0, "lo": _c_0, "hi": _d_0}, _x_0, $$Map_bit(_key_2, _q_0))};
        }
      }
    } else if (_t_0.$ === "MLeaf") {
      const _k_1 = _t_0["key"];
      const _v_1 = _t_0["val"];
      const _t_5 = _node_0["hi"];
      if (_t_5.$ === "MTip") {
        const _key_3 = _kb_0["fst"];
        const _t_6 = _kb_0["snd"];
        if (!_t_6) {
          return {$: "MNode", "pos": _p_0, "lo": {$: "MLeaf", "key": _k_1, "val": _x_0}, "hi": {$: "MTip"}};
        } else {
          return {$: "MNode", "pos": _p_0, "lo": {$: "MLeaf", "key": _k_1, "val": _v_1}, "hi": {$: "MLeaf", "key": _key_3, "val": _x_0}};
        }
      } else if (_t_5.$ === "MLeaf") {
        const _k_2 = _t_5["key"];
        const _v_2 = _t_5["val"];
        const _t_7 = _kb_0["snd"];
        if (!_t_7) {
          return {$: "MNode", "pos": _p_0, "lo": {$: "MLeaf", "key": _k_1, "val": _x_0}, "hi": {$: "MLeaf", "key": _k_2, "val": _v_2}};
        } else {
          return {$: "MNode", "pos": _p_0, "lo": {$: "MLeaf", "key": _k_1, "val": _v_1}, "hi": {$: "MLeaf", "key": _k_2, "val": _x_0}};
        }
      } else {
        const _q_1 = _t_5["pos"];
        const _c_1 = _t_5["lo"];
        const _d_1 = _t_5["hi"];
        const _key_5 = _kb_0["fst"];
        const _t_8 = _kb_0["snd"];
        if (!_t_8) {
          return {$: "MNode", "pos": _p_0, "lo": {$: "MLeaf", "key": _k_1, "val": _x_0}, "hi": {$: "MNode", "pos": _q_1, "lo": _c_1, "hi": _d_1}};
        } else {
          return {$: "MNode", "pos": _p_0, "lo": {$: "MLeaf", "key": _k_1, "val": _v_1}, "hi": $$Map_put_go({$: "MNode", "pos": _q_1, "lo": _c_1, "hi": _d_1}, _x_0, $$Map_bit(_key_5, _q_1))};
        }
      }
    } else {
      const _q_2 = _t_0["pos"];
      const _c_2 = _t_0["lo"];
      const _d_2 = _t_0["hi"];
      const _t_9 = _node_0["hi"];
      if (_t_9.$ === "MTip") {
        const _key_6 = _kb_0["fst"];
        const _t_10 = _kb_0["snd"];
        if (!_t_10) {
          return {$: "MNode", "pos": _p_0, "lo": $$Map_put_go({$: "MNode", "pos": _q_2, "lo": _c_2, "hi": _d_2}, _x_0, $$Map_bit(_key_6, _q_2)), "hi": {$: "MTip"}};
        } else {
          return {$: "MNode", "pos": _p_0, "lo": {$: "MNode", "pos": _q_2, "lo": _c_2, "hi": _d_2}, "hi": {$: "MLeaf", "key": _key_6, "val": _x_0}};
        }
      } else if (_t_9.$ === "MLeaf") {
        const _k_3 = _t_9["key"];
        const _v_3 = _t_9["val"];
        const _key_7 = _kb_0["fst"];
        const _t_11 = _kb_0["snd"];
        if (!_t_11) {
          return {$: "MNode", "pos": _p_0, "lo": $$Map_put_go({$: "MNode", "pos": _q_2, "lo": _c_2, "hi": _d_2}, _x_0, $$Map_bit(_key_7, _q_2)), "hi": {$: "MLeaf", "key": _k_3, "val": _v_3}};
        } else {
          return {$: "MNode", "pos": _p_0, "lo": {$: "MNode", "pos": _q_2, "lo": _c_2, "hi": _d_2}, "hi": {$: "MLeaf", "key": _k_3, "val": _x_0}};
        }
      } else {
        const _q_3 = _t_9["pos"];
        const _c_3 = _t_9["lo"];
        const _d_3 = _t_9["hi"];
        const _key_8 = _kb_0["fst"];
        const _t_12 = _kb_0["snd"];
        if (!_t_12) {
          return {$: "MNode", "pos": _p_0, "lo": $$Map_put_go({$: "MNode", "pos": _q_2, "lo": _c_2, "hi": _d_2}, _x_0, $$Map_bit(_key_8, _q_2)), "hi": {$: "MNode", "pos": _q_3, "lo": _c_3, "hi": _d_3}};
        } else {
          return {$: "MNode", "pos": _p_0, "lo": {$: "MNode", "pos": _q_2, "lo": _c_2, "hi": _d_2}, "hi": $$Map_put_go({$: "MNode", "pos": _q_3, "lo": _c_3, "hi": _d_3}, _x_0, $$Map_bit(_key_8, _q_3))};
        }
      }
    }
  } else {
    return _node_0;
  }
}

function $Map_ins_splice(_p_0, _key_0, _x_0, _rest_0) {
  return $Map_ins_splice_bit(_x_0, _rest_0, _p_0, $$Map_bit(_key_0, _p_0));
}

function $Map_ins_go(_node_0, _x_0, _p_0, _kb_0, _t_0) {
  if (_node_0.$ === "MNode") {
    const _q_0 = _node_0["pos"];
    const _t_1 = _node_0["lo"];
    if (_t_1.$ === "MTip") {
      const _t_2 = _node_0["hi"];
      if (_t_2.$ === "MTip") {
        const _key_0 = _kb_0["fst"];
        const _t_3 = _kb_0["snd"];
        if (!_t_3) {
          if (!_t_0) {
            return $Map_ins_splice(_p_0, _key_0, _x_0, {$: "MNode", "pos": _q_0, "lo": {$: "MTip"}, "hi": {$: "MTip"}});
          } else {
            return {$: "MNode", "pos": _q_0, "lo": {$: "MLeaf", "key": _key_0, "val": _x_0}, "hi": {$: "MTip"}};
          }
        } else {
          if (!_t_0) {
            return $Map_ins_splice(_p_0, _key_0, _x_0, {$: "MNode", "pos": _q_0, "lo": {$: "MTip"}, "hi": {$: "MTip"}});
          } else {
            return {$: "MNode", "pos": _q_0, "lo": {$: "MTip"}, "hi": {$: "MLeaf", "key": _key_0, "val": _x_0}};
          }
        }
      } else if (_t_2.$ === "MLeaf") {
        const _k_0 = _t_2["key"];
        const _v_0 = _t_2["val"];
        const _key_1 = _kb_0["fst"];
        const _t_4 = _kb_0["snd"];
        if (!_t_4) {
          if (!_t_0) {
            return $Map_ins_splice(_p_0, _key_1, _x_0, {$: "MNode", "pos": _q_0, "lo": {$: "MTip"}, "hi": {$: "MLeaf", "key": _k_0, "val": _v_0}});
          } else {
            return {$: "MNode", "pos": _q_0, "lo": {$: "MLeaf", "key": _key_1, "val": _x_0}, "hi": {$: "MLeaf", "key": _k_0, "val": _v_0}};
          }
        } else {
          if (!_t_0) {
            return $Map_ins_splice(_p_0, _key_1, _x_0, {$: "MNode", "pos": _q_0, "lo": {$: "MTip"}, "hi": {$: "MLeaf", "key": _k_0, "val": _v_0}});
          } else {
            return {$: "MNode", "pos": _q_0, "lo": {$: "MTip"}, "hi": $$Map_ins_splice(_p_0, _key_1, _x_0, {$: "MLeaf", "key": _k_0, "val": _v_0})};
          }
        }
      } else {
        const _r_0 = _t_2["pos"];
        const _c_0 = _t_2["lo"];
        const _d_0 = _t_2["hi"];
        const _key_2 = _kb_0["fst"];
        const _t_5 = _kb_0["snd"];
        if (!_t_5) {
          if (!_t_0) {
            return $Map_ins_splice(_p_0, _key_2, _x_0, {$: "MNode", "pos": _q_0, "lo": {$: "MTip"}, "hi": {$: "MNode", "pos": _r_0, "lo": _c_0, "hi": _d_0}});
          } else {
            return {$: "MNode", "pos": _q_0, "lo": {$: "MLeaf", "key": _key_2, "val": _x_0}, "hi": {$: "MNode", "pos": _r_0, "lo": _c_0, "hi": _d_0}};
          }
        } else {
          if (!_t_0) {
            return $Map_ins_splice(_p_0, _key_2, _x_0, {$: "MNode", "pos": _q_0, "lo": {$: "MTip"}, "hi": {$: "MNode", "pos": _r_0, "lo": _c_0, "hi": _d_0}});
          } else {
            return {$: "MNode", "pos": _q_0, "lo": {$: "MTip"}, "hi": $$Map_ins_go({$: "MNode", "pos": _r_0, "lo": _c_0, "hi": _d_0}, _x_0, _p_0, $$Map_bit(_key_2, _r_0), (_r_0 < _p_0))};
          }
        }
      }
    } else if (_t_1.$ === "MLeaf") {
      const _k_1 = _t_1["key"];
      const _v_1 = _t_1["val"];
      const _t_6 = _node_0["hi"];
      if (_t_6.$ === "MTip") {
        const _key_3 = _kb_0["fst"];
        const _t_7 = _kb_0["snd"];
        if (!_t_7) {
          if (!_t_0) {
            return $Map_ins_splice(_p_0, _key_3, _x_0, {$: "MNode", "pos": _q_0, "lo": {$: "MLeaf", "key": _k_1, "val": _v_1}, "hi": {$: "MTip"}});
          } else {
            return {$: "MNode", "pos": _q_0, "lo": $$Map_ins_splice(_p_0, _key_3, _x_0, {$: "MLeaf", "key": _k_1, "val": _v_1}), "hi": {$: "MTip"}};
          }
        } else {
          if (!_t_0) {
            return $Map_ins_splice(_p_0, _key_3, _x_0, {$: "MNode", "pos": _q_0, "lo": {$: "MLeaf", "key": _k_1, "val": _v_1}, "hi": {$: "MTip"}});
          } else {
            return {$: "MNode", "pos": _q_0, "lo": {$: "MLeaf", "key": _k_1, "val": _v_1}, "hi": {$: "MLeaf", "key": _key_3, "val": _x_0}};
          }
        }
      } else if (_t_6.$ === "MLeaf") {
        const _k_2 = _t_6["key"];
        const _v_2 = _t_6["val"];
        const _key_4 = _kb_0["fst"];
        const _t_8 = _kb_0["snd"];
        if (!_t_8) {
          if (!_t_0) {
            return $Map_ins_splice(_p_0, _key_4, _x_0, {$: "MNode", "pos": _q_0, "lo": {$: "MLeaf", "key": _k_1, "val": _v_1}, "hi": {$: "MLeaf", "key": _k_2, "val": _v_2}});
          } else {
            return {$: "MNode", "pos": _q_0, "lo": $$Map_ins_splice(_p_0, _key_4, _x_0, {$: "MLeaf", "key": _k_1, "val": _v_1}), "hi": {$: "MLeaf", "key": _k_2, "val": _v_2}};
          }
        } else {
          if (!_t_0) {
            return $Map_ins_splice(_p_0, _key_4, _x_0, {$: "MNode", "pos": _q_0, "lo": {$: "MLeaf", "key": _k_1, "val": _v_1}, "hi": {$: "MLeaf", "key": _k_2, "val": _v_2}});
          } else {
            return {$: "MNode", "pos": _q_0, "lo": {$: "MLeaf", "key": _k_1, "val": _v_1}, "hi": $$Map_ins_splice(_p_0, _key_4, _x_0, {$: "MLeaf", "key": _k_2, "val": _v_2})};
          }
        }
      } else {
        const _r_1 = _t_6["pos"];
        const _c_1 = _t_6["lo"];
        const _d_1 = _t_6["hi"];
        const _key_5 = _kb_0["fst"];
        const _t_9 = _kb_0["snd"];
        if (!_t_9) {
          if (!_t_0) {
            return $Map_ins_splice(_p_0, _key_5, _x_0, {$: "MNode", "pos": _q_0, "lo": {$: "MLeaf", "key": _k_1, "val": _v_1}, "hi": {$: "MNode", "pos": _r_1, "lo": _c_1, "hi": _d_1}});
          } else {
            return {$: "MNode", "pos": _q_0, "lo": $$Map_ins_splice(_p_0, _key_5, _x_0, {$: "MLeaf", "key": _k_1, "val": _v_1}), "hi": {$: "MNode", "pos": _r_1, "lo": _c_1, "hi": _d_1}};
          }
        } else {
          if (!_t_0) {
            return $Map_ins_splice(_p_0, _key_5, _x_0, {$: "MNode", "pos": _q_0, "lo": {$: "MLeaf", "key": _k_1, "val": _v_1}, "hi": {$: "MNode", "pos": _r_1, "lo": _c_1, "hi": _d_1}});
          } else {
            return {$: "MNode", "pos": _q_0, "lo": {$: "MLeaf", "key": _k_1, "val": _v_1}, "hi": $$Map_ins_go({$: "MNode", "pos": _r_1, "lo": _c_1, "hi": _d_1}, _x_0, _p_0, $$Map_bit(_key_5, _r_1), (_r_1 < _p_0))};
          }
        }
      }
    } else {
      const _r_2 = _t_1["pos"];
      const _c_2 = _t_1["lo"];
      const _d_2 = _t_1["hi"];
      const _t_10 = _node_0["hi"];
      if (_t_10.$ === "MTip") {
        const _key_6 = _kb_0["fst"];
        const _t_11 = _kb_0["snd"];
        if (!_t_11) {
          if (!_t_0) {
            return $Map_ins_splice(_p_0, _key_6, _x_0, {$: "MNode", "pos": _q_0, "lo": {$: "MNode", "pos": _r_2, "lo": _c_2, "hi": _d_2}, "hi": {$: "MTip"}});
          } else {
            return {$: "MNode", "pos": _q_0, "lo": $$Map_ins_go({$: "MNode", "pos": _r_2, "lo": _c_2, "hi": _d_2}, _x_0, _p_0, $$Map_bit(_key_6, _r_2), (_r_2 < _p_0)), "hi": {$: "MTip"}};
          }
        } else {
          if (!_t_0) {
            return $Map_ins_splice(_p_0, _key_6, _x_0, {$: "MNode", "pos": _q_0, "lo": {$: "MNode", "pos": _r_2, "lo": _c_2, "hi": _d_2}, "hi": {$: "MTip"}});
          } else {
            return {$: "MNode", "pos": _q_0, "lo": {$: "MNode", "pos": _r_2, "lo": _c_2, "hi": _d_2}, "hi": {$: "MLeaf", "key": _key_6, "val": _x_0}};
          }
        }
      } else if (_t_10.$ === "MLeaf") {
        const _k_3 = _t_10["key"];
        const _v_3 = _t_10["val"];
        const _key_7 = _kb_0["fst"];
        const _t_12 = _kb_0["snd"];
        if (!_t_12) {
          if (!_t_0) {
            return $Map_ins_splice(_p_0, _key_7, _x_0, {$: "MNode", "pos": _q_0, "lo": {$: "MNode", "pos": _r_2, "lo": _c_2, "hi": _d_2}, "hi": {$: "MLeaf", "key": _k_3, "val": _v_3}});
          } else {
            return {$: "MNode", "pos": _q_0, "lo": $$Map_ins_go({$: "MNode", "pos": _r_2, "lo": _c_2, "hi": _d_2}, _x_0, _p_0, $$Map_bit(_key_7, _r_2), (_r_2 < _p_0)), "hi": {$: "MLeaf", "key": _k_3, "val": _v_3}};
          }
        } else {
          if (!_t_0) {
            return $Map_ins_splice(_p_0, _key_7, _x_0, {$: "MNode", "pos": _q_0, "lo": {$: "MNode", "pos": _r_2, "lo": _c_2, "hi": _d_2}, "hi": {$: "MLeaf", "key": _k_3, "val": _v_3}});
          } else {
            return {$: "MNode", "pos": _q_0, "lo": {$: "MNode", "pos": _r_2, "lo": _c_2, "hi": _d_2}, "hi": $$Map_ins_splice(_p_0, _key_7, _x_0, {$: "MLeaf", "key": _k_3, "val": _v_3})};
          }
        }
      } else {
        const _r_3 = _t_10["pos"];
        const _c_3 = _t_10["lo"];
        const _d_3 = _t_10["hi"];
        const _key_8 = _kb_0["fst"];
        const _t_13 = _kb_0["snd"];
        if (!_t_13) {
          if (!_t_0) {
            return $Map_ins_splice(_p_0, _key_8, _x_0, {$: "MNode", "pos": _q_0, "lo": {$: "MNode", "pos": _r_2, "lo": _c_2, "hi": _d_2}, "hi": {$: "MNode", "pos": _r_3, "lo": _c_3, "hi": _d_3}});
          } else {
            return {$: "MNode", "pos": _q_0, "lo": $$Map_ins_go({$: "MNode", "pos": _r_2, "lo": _c_2, "hi": _d_2}, _x_0, _p_0, $$Map_bit(_key_8, _r_2), (_r_2 < _p_0)), "hi": {$: "MNode", "pos": _r_3, "lo": _c_3, "hi": _d_3}};
          }
        } else {
          if (!_t_0) {
            return $Map_ins_splice(_p_0, _key_8, _x_0, {$: "MNode", "pos": _q_0, "lo": {$: "MNode", "pos": _r_2, "lo": _c_2, "hi": _d_2}, "hi": {$: "MNode", "pos": _r_3, "lo": _c_3, "hi": _d_3}});
          } else {
            return {$: "MNode", "pos": _q_0, "lo": {$: "MNode", "pos": _r_2, "lo": _c_2, "hi": _d_2}, "hi": $$Map_ins_go({$: "MNode", "pos": _r_3, "lo": _c_3, "hi": _d_3}, _x_0, _p_0, $$Map_bit(_key_8, _r_3), (_r_3 < _p_0))};
          }
        }
      }
    }
  } else {
    return _node_0;
  }
}

function $Map_diff_fin(_xt_0, _yt_0, _rc_0) {
  const _r_0 = _rc_0["fst"];
  const _t_0 = _rc_0["snd"];
  if (_t_0) {
    const _x_0 = $$Map_diff(_xt_0, _yt_0);
    return nat_chk(33 + _x_0);
  } else {
    return _r_0;
  }
}

function $Map_diff_step(_x_0, _y_0) {
  const _cx_0 = char_code(_x_0);
  const _cy_0 = char_code(_y_0);
  return {$: "Tuple", "fst": $$Map_diff_chr(((_cx_0 ^ _cy_0) >>> 0)), "snd": (_cx_0 === _cy_0)};
}

function $Map_ins_splice_bit(_x_0, _rest_0, _pb_0, _kb_0) {
  const _key2_0 = _kb_0["fst"];
  const _t_0 = _kb_0["snd"];
  if (!_t_0) {
    return {$: "MNode", "pos": _pb_0, "lo": {$: "MLeaf", "key": _key2_0, "val": _x_0}, "hi": _rest_0};
  } else {
    return {$: "MNode", "pos": _pb_0, "lo": _rest_0, "hi": {$: "MLeaf", "key": _key2_0, "val": _x_0}};
  }
}

function $Map_diff_chr(_x_0) {
  const _x_1 = $$Map_msb_u(32, _x_0);
  return (33 < _x_1 ? 0 : 33 - _x_1);
}

function $Map_msb_u(_n_0, _x_0) {
  if (_n_0 == 0) {
    return 0;
  } else {
    const _p_0 = (_n_0 - 1);
    return $Map_msb_u_if(_p_0, _x_0, (_x_0 === 0));
  }
}

function $Map_msb_u_if(_p_0, _x2_0, _z_0) {
  if (_z_0) {
    return 0;
  } else {
    const _x_0 = $$Map_msb_u(_p_0, ((_x2_0 >>> 1) >>> 0));
    return nat_chk(1 + _x_0);
  }
}

const $$int_Int_neg = $int_Int_neg;
const $$step = $step;
const $$subtotal = $subtotal;
const $$net = $net;
const $$int_Int_zero = $int_Int_zero;
const $$Map_get = $Map_get;
const $$int_Int_add = $int_Int_add;
const $$adjust_balances = $adjust_balances;
const $$String_cmp = $String_cmp;
const $$Map_bit = $Map_bit;
const $$Map_seek = $Map_seek;
const $$Map_set = $Map_set;
const $$Char_cmp = $Char_cmp;
const $$Map_get_leaf = $Map_get_leaf;
const $$Map_get_go = $Map_get_go;
const $$Map_seek_go = $Map_seek_go;
const $$Map_bit_chr = $Map_bit_chr;
const $$Map_bit_go = $Map_bit_go;
const $$Map_diff = $Map_diff;
const $$Map_bit_u = $Map_bit_u;
const $$Map_diff_step = $Map_diff_step;
const $$Map_put_go = $Map_put_go;
const $$Map_ins_splice = $Map_ins_splice;
const $$Map_ins_go = $Map_ins_go;
const $$Map_diff_chr = $Map_diff_chr;
const $$Map_msb_u = $Map_msb_u;export default {
  "int:Int.zero": run_lib(() => run_loop($int_Int_zero()), 0),
  "int:Int.from_nat": run_lib((a0) => run_loop($int_Int_from_nat(nat_in(a0))), 1),
  "int:Int.neg": run_lib((a0) => run_loop($int_Int_neg(a0)), 1),
  "int:Int.nat_sub.pick": run_lib((a0,a1,a2) => run_loop($int_Int_nat_sub_pick(a0,nat_in(a1),nat_in(a2))), 3),
  "int:Int.nat_sub": run_lib((a0,a1) => run_loop($int_Int_nat_sub(nat_in(a0),nat_in(a1))), 2),
  "int:Int.add": run_lib((a0,a1) => run_loop($int_Int_add(a0,a1)), 2),
  "int:Int.sub": run_lib((a0,a1) => run_loop($int_Int_sub(a0,a1)), 2),
  "int:Int.mul": run_lib((a0,a1) => run_loop($int_Int_mul(a0,a1)), 2),
  "int:Int.is_lt": run_lib((a0,a1) => run_loop($int_Int_is_lt(a0,a1)), 2),
  "int:Int.is_neg": run_lib((a0) => run_loop($int_Int_is_neg(a0)), 1),
  "int:Int.neg_neg": run_lib((a0) => run_loop($int_Int_neg_neg(a0)), 1),
  "int:Int.lemma.lt_self": run_lib((a0) => run_loop($int_Int_lemma_lt_self(nat_in(a0))), 1),
  "int:Int.lemma.sub_self": run_lib((a0) => run_loop($int_Int_lemma_sub_self(nat_in(a0))), 1),
  "int:Int.nat_sub_self": run_lib((a0) => run_loop($int_Int_nat_sub_self(nat_in(a0))), 1),
  "int:Int.add_zero": run_lib((a0) => run_loop($int_Int_add_zero(a0)), 1),
  "int:Int.sub_self": run_lib((a0) => run_loop($int_Int_sub_self(a0)), 1),
  "int:Int.mul_zero": run_lib((a0) => run_loop($int_Int_mul_zero(a0)), 1),
  "types:bendts.map_from0": run_lib((a0) => run_loop($types_bendts_map_from0(a0)), 1),
  "types:bendts.map_from1": run_lib((a0) => run_loop($types_bendts_map_from1(a0)), 1),
  "step": run_lib((a0,a1) => run_loop($step(a0,a1)), 2),
  "replay": run_lib((a0,a1) => run_loop($replay(a0,a1)), 2),
  "refundable": run_lib((a0) => run_loop($refundable(a0)), 1),
  "subtotal": run_lib((a0) => run_loop($subtotal(a0)), 1),
  "order_total": run_lib((a0) => run_loop($order_total(a0)), 1),
  "net": run_lib((a0) => run_loop($net(a0)), 1),
  "map_value": run_lib((a0) => run_loop($map_value(a0)), 1),
  "balance_of": run_lib((a0,a1) => run_loop($balance_of(a0,str_in(a1))), 2),
  "adjust_balances": run_lib((a0,a1,a2) => run_loop($adjust_balances(a0,str_in(a1),a2)), 3),
  "apply_adjustment": run_lib((a0,a1) => run_loop($apply_adjustment(a0,a1)), 2),
};
