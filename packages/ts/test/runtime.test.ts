// The runtime codecs on their own: what each accepts, what it builds for Bend,
// what comes back out, and the exact message for each kind of bad input.
import { describe, expect, test } from "bun:test";
import type { Decl } from "@bend-bridge/core";
import { generator } from "../src/runtime/cases.ts";
import * as rt from "../src/runtime/index.ts";
import { natPastMax } from "./fixtures/bend-stop.mjs";

const MAX = rt.NAT_MAX;

/** toBend's error message, or "ok" when it accepted. */
const err = (c: { readonly toBend: (v: unknown, path?: string) => unknown }, v: unknown): string => {
  try {
    c.toBend(v, "$");
    return "ok";
  } catch (e) {
    expect(e).toBeInstanceOf(rt.BridgeError);
    return (e as Error).message;
  }
};

describe("numbers", () => {
  test("Nat accepts 0..2^48-1 whole numbers only", () => {
    expect(rt.nat().toBend(0)).toBe(0);
    expect(rt.nat().toBend(MAX)).toBe(MAX);
    expect(err(rt.nat(), -1)).toBe("$: Nat must be 0..281474976710655, got -1");
    expect(err(rt.nat(), MAX + 1)).toBe("$: Nat must be 0..281474976710655, got 281474976710656");
    expect(err(rt.nat(), 1.5)).toBe("$: expected a whole number for Nat, got 1.5");
    expect(err(rt.nat(), NaN)).toBe("$: expected a whole number for Nat, got NaN");
    expect(err(rt.nat(), "1")).toBe('$: expected a Nat (number), got string "1"');
  });

  test("U32 stops at 2^32-1", () => {
    expect(rt.u32().toBend(2 ** 32 - 1)).toBe(2 ** 32 - 1);
    expect(err(rt.u32(), 2 ** 32)).toBe("$: U32 must be 0..4294967295, got 4294967296");
  });

  test("F32 rounds to single precision", () => {
    expect(rt.f32().toBend(0.1)).toBe(Math.fround(0.1));
  });

  test("Int: sign + magnitude, one form per number, symmetric range", () => {
    const int = rt.int();
    expect(int.toBend(0)).toEqual({ $: "IntPos", n: 0 });
    expect(int.toBend(5)).toEqual({ $: "IntPos", n: 5 });
    expect(int.toBend(-1)).toEqual({ $: "IntNeg", n: 0 });
    expect(int.toBend(-MAX)).toEqual({ $: "IntNeg", n: MAX - 1 });
    for (const v of [0, 1, -1, 42, -42, MAX, -MAX]) expect(int.fromBend(int.toBend(v))).toBe(v);
    expect(Object.is(int.fromBend(int.toBend(-0)), 0)).toBe(true); // no -0 comes back
    expect(err(int, -MAX - 1)).toBe("$: Int must be -281474976710655..281474976710655, got -281474976710656");
    expect(err(int, MAX + 1)).toBe("$: Int must be -281474976710655..281474976710655, got 281474976710656");
    expect(err(int, -0.5)).toBe("$: expected a whole number for Int, got -0.5");
    expect(err(int, null)).toBe("$: expected an Int (number), got null");
  });
});

describe("strings, booleans, dates", () => {
  test("messages name what arrived", () => {
    expect(err(rt.string(), 5)).toBe("$: expected a string, got number 5");
    expect(err(rt.bool(), "true")).toBe('$: expected a boolean, got string "true"');
    expect(err(rt.string(), undefined)).toBe("$: expected a string, got nothing (field missing)");
    expect(err(rt.string(), { a: 1, b: 2 })).toBe("$: expected a string, got an object with keys a, b");
    expect(err(rt.string(), [])).toBe("$: expected a string, got an array");
    expect(err(rt.string(), new Map())).toBe("$: expected a string, got a Map");
  });

  test("Date <-> milliseconds since 1970", () => {
    const d = new Date("2026-12-20T10:00:00Z");
    expect(rt.date().toBend(d)).toBe(d.getTime());
    expect(rt.date().fromBend(d.getTime())).toEqual(d);
    expect(err(rt.date(), new Date("1960-01-01"))).toBe("$: dates before 1970 cannot be a Bend Nat, got 1960-01-01T00:00:00.000Z");
    expect(err(rt.date(), "not a date")).toBe('$: expected a Date or ISO date string, got string "not a date"');
    expect(err(rt.date(), "1")).toBe('$: expected a Date or ISO date string, got string "1"');
    expect(rt.date().toBend(new Date(MAX))).toBe(MAX);
    expect(err(rt.date(), new Date(MAX + 1))).toBe(`$: dates after ${new Date(MAX).toISOString()} cannot be a Bend Nat, got ${new Date(MAX + 1).toISOString()}`);
  });
});

describe("arrays and optional values", () => {
  test("array <-> List, with the failing index in the path", () => {
    const a = rt.array(rt.nat());
    expect(a.toBend([1, 2])).toEqual({ $: "Con", head: 1, tail: { $: "Con", head: 2, tail: { $: "Nil" } } });
    expect(a.fromBend(a.toBend([3, 4, 5]))).toEqual([3, 4, 5]);
    expect(err(a, [1, -2])).toBe("$[1]: Nat must be 0..281474976710655, got -2");
    expect(err(a, { length: 0 })).toBe("$: expected an array, got an object with keys length");
  });

  test("nullable comes back as null, optional as undefined", () => {
    expect(rt.nullable(rt.nat()).fromBend({ $: "None" })).toBeNull();
    expect(rt.optional(rt.nat()).fromBend({ $: "None" })).toBeUndefined();
    expect(rt.nullable(rt.nat()).toBend(7)).toEqual({ $: "Some", value: 7 });
  });

  test("a required nullable refuses a missing value; an optional refuses null; nullish takes both", () => {
    expect(err(rt.nullable(rt.string()), undefined)).toBe("$: expected a string, got nothing (field missing)");
    expect(rt.nullable(rt.string()).toBend(null)).toEqual({ $: "None" });
    expect(err(rt.optional(rt.nat()), null)).toBe("$: expected a Nat (number), got null");
    expect(rt.optional(rt.nat()).toBend(undefined)).toEqual({ $: "None" });
    const n = rt.nullish(rt.string());
    expect(n.toBend(null)).toEqual({ $: "None" });
    expect(n.toBend(undefined)).toEqual({ $: "None" });
    expect(n.fromBend({ $: "None" })).toBeNull();
    expect(n.fromBend(n.toBend("a"))).toBe("a");
    const rec = rt.record<{ note: string | null }, { $: "R"; note: rt.BendMaybe<string> }>()({ ctor: "R", fields: { note: ["note", rt.nullable(rt.string())] } });
    expect(err(rec, {})).toBe("$.note: required field is missing");
  });

  test("a codec can refer to itself (the array is built before the codec exists)", () => {
    type Tree = { label: string; children: Tree[] };
    type BTree = { $: "Tree"; label: string; children: rt.BendList<BTree> };
    const Tree: rt.Codec<Tree, BTree> = rt.record<Tree, BTree>()({
      ctor: "Tree",
      fields: { label: ["label", rt.string()], children: ["children", rt.array(rt.lazy(() => Tree))] },
    });
    const t = { label: "a", children: [{ label: "b", children: [] }] };
    expect(Tree.fromBend(Tree.toBend(t))).toEqual(t);
  });
});

describe("tuples", () => {
  type Adj = [account: string, delta: rt.Int];
  type B = { $: "Adj"; v0: string; v1: rt.BendInt };
  const adj = rt.tuple<Adj, B>()("Adj", [rt.string(), rt.int()]);

  test("round trip", () => {
    expect(adj.toBend(["alice", -750])).toEqual({ $: "Adj", v0: "alice", v1: { $: "IntNeg", n: 749 } });
    expect(adj.fromBend(adj.toBend(["bob", 3]))).toEqual(["bob", 3]);
  });

  test("exact length, array only, item paths", () => {
    expect(err(adj, ["alice"])).toBe("$: expected exactly 2 items, got 1");
    expect(err(adj, ["alice", 1, 2])).toBe("$: expected exactly 2 items, got 3");
    expect(err(adj, [7, 1])).toBe("$[0]: expected a string, got number 7");
    expect(err(adj, { 0: "a", 1: 1 })).toBe("$: expected a 2-item array, got an object with keys 0, 1");
  });
});

describe("maps", () => {
  let calls = 0;
  const build: rt.MapBuilder = (list) => {
    calls++;
    const leaves: rt.BendMap<unknown>[] = [];
    for (let l = list; l.$ === "Con"; l = l.tail) leaves.push({ $: "MLeaf", key: l.head.fst, val: l.head.snd });
    return leaves.reduceRight<rt.BendMap<unknown>>((hi, lo) => ({ $: "MNode", pos: 0, lo, hi }), { $: "MTip" });
  };

  test("Record <-> Bend Map, built by Bend's compiled builder", () => {
    const m = rt.record_map(rt.int(), build);
    const before = calls;
    const b = m.toBend({ alice: -5, bob: 7 });
    expect(calls).toBe(before + 1);
    expect(m.fromBend(b)).toEqual({ alice: -5, bob: 7 });
  });

  test("__proto__ is an ordinary key on the way back", () => {
    const m = rt.record_map(rt.nat(), build);
    const out = m.fromBend({ $: "MLeaf", key: "__proto__", val: 1 });
    expect(Object.keys(out)).toEqual(["__proto__"]);
    expect(Object.getPrototypeOf(out)).toBe(Object.prototype);
  });

  test("a key named as something every object inherits crosses both ways, and isn't there when the record has none", () => {
    const m = rt.record_map(rt.nat(), build);
    const named: [string, number][] = [["__proto__", 1], ["toString", 2], ["constructor", 3], ["hasOwnProperty", 4]];
    for (const entries of [named, ...named.map((entry) => [entry])]) {
      const back = m.fromBend(m.toBend(Object.fromEntries(entries)));
      expect(new Map(Object.entries(back))).toEqual(new Map(entries));
    }
    expect(Object.keys(m.fromBend(m.toBend({})))).toEqual([]);
  });

  test("Map <-> Bend Map comes back as a Map", () => {
    const m = rt.js_map(rt.nat(), build);
    const back = m.fromBend(m.toBend(new Map([["a", 1]])));
    expect(back).toBeInstanceOf(Map);
    expect([...back]).toEqual([["a", 1]]);
  });

  test("messages", () => {
    const rec = rt.record_map(rt.int(), build);
    const map = rt.js_map(rt.nat(), build);
    expect(err(rec, new Map())).toBe("$: expected a plain object of string keys, got a Map");
    expect(err(rec, new Set(["a"]))).toBe("$: expected a plain object of string keys, got a Set");
    expect(err(rec, new Date(0))).toBe("$: expected a plain object of string keys, got a Date");
    const bare = Object.assign(Object.create(null) as Record<string, number>, { a: 1 });
    expect(rec.fromBend(rec.toBend(bare))).toEqual({ a: 1 });
    expect(err(rec, [])).toBe("$: expected a plain object of string keys, got an array");
    expect(err(rec, { alice: "5" })).toBe('$["alice"]: expected an Int (number), got string "5"');
    expect(err(map, { bob: 1 })).toBe("$: expected a Map, got an object with keys bob");
    expect(err(map, new Map([[1, 1]]))).toBe("$.keys: Map keys must be strings, got number 1");
    expect(err(map, new Map([["bob", -1]]))).toBe('$["bob"]: Nat must be 0..281474976710655, got -1');
  });
});

describe("unions, records, enums", () => {
  type Ev = { type: "pay"; amountCents: rt.Nat } | { type: "refund" };
  type BEv = { $: "Pay"; amountCents: number } | { $: "Refund" };
  const ev = rt.union<Ev, BEv>()("type", {
    pay: { ctor: "Pay", fields: { amountCents: ["amountCents", rt.nat()] } },
    refund: { ctor: "Refund" },
  });

  test("round trip, extra properties dropped", () => {
    expect(ev.toBend({ type: "pay", amountCents: 5, extra: true })).toEqual({ $: "Pay", amountCents: 5 });
    expect(ev.fromBend({ $: "Refund" })).toEqual({ type: "refund" });
  });

  test("messages", () => {
    expect(err(ev, { type: "refnud" })).toBe('$.type: expected one of "pay", "refund", got string "refnud"');
    expect(err(ev, { type: "pay" })).toBe("$.amountCents: required field is missing");
    expect(err(ev, "pay")).toBe('$: expected an object, got string "pay"');
  });

  test("enum", () => {
    type Cur = "usd" | "eur";
    const cur = rt.enumOf<Cur, { $: "Usd" } | { $: "Eur" }>()({ usd: "Usd", eur: "Eur" });
    expect(cur.toBend("eur")).toEqual({ $: "Eur" });
    expect(cur.fromBend({ $: "Usd" })).toBe("usd");
    expect(err(cur, "jpy")).toBe('$: expected one of "usd", "eur", got string "jpy"');
  });
});

describe("a union tagged by a boolean", () => {
  type Result = { ok: true; seats: rt.Nat } | { ok: false; reason: string };
  type BResult = { $: "ResultTrue"; seats: number } | { $: "ResultFalse"; reason: string };
  const result = rt.union<Result, BResult>()("ok", {
    true: { tag: true, ctor: "ResultTrue", fields: { seats: ["seats", rt.nat()] } },
    false: { tag: false, ctor: "ResultFalse", fields: { reason: ["reason", rt.string()] } },
  });

  test("round trips both cases, with the tag a boolean", () => {
    for (const [host, bend] of [[{ ok: true, seats: 3 }, { $: "ResultTrue", seats: 3 }], [{ ok: false, reason: "full" }, { $: "ResultFalse", reason: "full" }]] as const) {
      expect(result.toBend(host)).toEqual(bend);
      expect(result.fromBend(bend)).toEqual(host);
    }
  });

  test("messages", () => {
    expect(err(result, { ok: "true", seats: 3 })).toBe('$.ok: expected one of true, false, got string "true"');
    expect(err(result, { seats: 3 })).toBe("$.ok: expected one of true, false, got nothing (field missing)");
  });

  test("a spec that leaves the boolean out, or names the other one, is a type error", () => {
    const seats = ["seats", rt.nat()] as const;
    const reason = ["reason", rt.string()] as const;
    // @ts-expect-error the tag is missing
    rt.union<Result, BResult>()("ok", { true: { ctor: "ResultTrue", fields: { seats } }, false: { tag: false, ctor: "ResultFalse", fields: { reason } } });
    // @ts-expect-error the tag is the other case's
    rt.union<Result, BResult>()("ok", { true: { tag: false, ctor: "ResultTrue", fields: { seats } }, false: { tag: false, ctor: "ResultFalse", fields: { reason } } });
  });

  test("is generated in both cases, which its values are told apart by", () => {
    const decl: Decl = {
      kind: "union", name: "Result", bendName: "Result", tsExpr: "$App.Result", tagKey: "ok",
      cases: [{ tag: true, ctor: "ResultTrue", fields: [{ ts: "seats", bend: "seats", type: { k: "num", bend: "Nat" } }] }, { tag: false, ctor: "ResultFalse", fields: [] }],
    };
    const g = generator(new Map([["Result", decl]]), false);
    const k = { k: "ref", name: "Result" } as const;
    const shapes = g.shapes(k, () => 0.5);
    expect(shapes).toMatchObject([{ ok: true }, { ok: false }]);
    expect(shapes.map((v) => g.shapeOf(v, k))).toEqual([0, 1]);
    expect(g.shapeOf({ ok: "true", seats: 1 }, k)).toBe(-1);
  });
});

describe("one of several plain values", () => {
  type Mark = string | rt.Nat | boolean;
  type BMark = { $: "MarkString"; value: string } | { $: "MarkNumber"; value: number } | { $: "MarkBoolean"; value: boolean };
  const text = { ctor: "MarkString", value: rt.string() } as const;
  const count = { ctor: "MarkNumber", value: rt.nat() } as const;
  const flag = { ctor: "MarkBoolean", value: rt.bool() } as const;
  const mark = rt.either<Mark, BMark>()({ string: text, number: count, boolean: flag });

  test("crosses bare, and comes back bare, by its typeof", () => {
    for (const [host, bend] of [["", { $: "MarkString", value: "" }], [7, { $: "MarkNumber", value: 7 }], [false, { $: "MarkBoolean", value: false }]] as const) {
      expect(mark.toBend(host)).toEqual(bend);
      expect(mark.fromBend(bend)).toBe(host);
    }
    const signed = rt.nullable(rt.either<rt.Int | boolean, { $: "N"; value: rt.BendInt } | { $: "B"; value: boolean }>()({ number: { ctor: "N", value: rt.int() }, boolean: { ctor: "B", value: rt.bool() } }));
    for (const host of [-3, true, null]) expect(signed.fromBend(signed.toBend(host))).toBe(host);
  });

  test("messages", () => {
    expect(err(mark, null)).toBe("$: expected a string or number or boolean, got null");
    expect(err(mark, 1.5)).toBe("$: expected a whole number for Nat, got 1.5");
    expect(() => mark.fromBend({ $: "Other", value: 1 } as never)).toThrow("where one of several plain values was expected");
  });

  test("a spec that leaves a value out, has one too many or swaps two is a type error", () => {
    // @ts-expect-error a boolean has no case
    rt.either<Mark, BMark>()({ string: text, number: count });
    // @ts-expect-error the type has no boolean
    rt.either<string | rt.Nat, Exclude<BMark, { $: "MarkBoolean" }>>()({ string: text, number: count, boolean: flag });
    // @ts-expect-error the string's constructor holds the number
    rt.either<Mark, BMark>()({ string: { ctor: "MarkNumber", value: rt.string() }, number: count, boolean: flag });
  });

  test("is generated in each case, and made smaller within it", () => {
    const decl: Decl = {
      kind: "either", name: "Mark", bendName: "Mark", tsExpr: "$App.Mark",
      cases: [{ is: "string", ctor: "MarkString", type: { k: "string" } }, { is: "number", ctor: "MarkNumber", type: { k: "num", bend: "Nat" } }],
    };
    const g = generator(new Map([["Mark", decl]]), false);
    const k = { k: "ref", name: "Mark" } as const;
    const shapes = g.shapes(k, () => 0.5);
    expect(shapes.map((x) => typeof x)).toEqual(["string", "number"]);
    expect(shapes.map((x) => g.shapeOf(x, k))).toEqual([0, 1]);
    expect(g.shapeOf(true, k)).toBe(-1);
    expect([g.smaller("ab", k), g.smaller(2, k)]).toEqual([["", "b"], [0, 1]]);
  });
});

describe("bind", () => {
  const double = rt.bind("double", (n: number) => n * 2, [rt.nat()], rt.nat());

  test("checks every argument and the count", () => {
    expect(double(21)).toBe(42);
    expect(() => double(-1)).toThrow("double(arg 0): Nat must be 0..281474976710655, got -1");
    expect(() => (double as (...a: unknown[]) => unknown)(1, 2)).toThrow("double: expected 1 arguments, got 2");
  });

  test("a string thrown by Bend's runtime becomes BendRuntimeError", () => {
    // oxlint-disable-next-line typescript/only-throw-error -- Bend's compiled runtime throws strings; this stands in for it.
    const f = rt.bind("big", (_n: number): number => { throw "bend: a Nat past the largest immediate 2^48-1"; }, [rt.nat()], rt.nat());
    try {
      f(1);
      throw new Error("expected a throw");
    } catch (e) {
      expect(e).toBeInstanceOf(rt.BendRuntimeError);
      expect((e as Error).message).toBe("big: Bend stopped: a Nat past the largest immediate 2^48-1");
    }
  });

  test("an Int result past -(2^48-1) is a BendRuntimeError, never a wrong number", () => {
    // Int.add(-(2^48-1), -1) in Bend returns IntNeg{2^48-1}: a valid Nat, but -2^48 is outside Int.
    const add = rt.bind("add", (_a: rt.BendInt, _b: rt.BendInt): rt.BendInt => ({ $: "IntNeg", n: MAX }), [rt.int(), rt.int()], rt.int());
    expect(() => add(-MAX, -1)).toThrow(rt.BendRuntimeError);
    expect(() => add(-MAX, -1)).toThrow("add: Bend stopped: an Int result -281474976710656 is past -281474976710655");
  });
});

describe("R3: only what the TS type allows crosses", () => {
  test("decoding refuses a shape the binding doesn't declare (#2)", () => {
    expect(() => rt.int().fromBend({ $: "Amount", value: 5 } as never)).toThrow("bend-ts: Bend returned an object with keys $, value where an Int was expected");
    expect(() => rt.nat().fromBend(-1)).toThrow("where a Nat was expected");
    expect(() => rt.nullable(rt.nat()).fromBend({ $: "Nope" } as never)).toThrow("where a Maybe was expected");
    expect(() => rt.array(rt.nat()).fromBend({ $: "Con", head: 1, tail: { $: "Oops" } } as never)).toThrow("where a List was expected");
    const r = rt.record<{ a: string }, { $: "R"; a: string }>()({ ctor: "R", fields: { a: ["a", rt.string()] } });
    expect(() => r.fromBend({ $: "S", a: "x" } as never)).toThrow("where R was expected");
  });

  test("a required key must be present; an optional one may be absent (#3)", () => {
    const req = rt.record<{ text: string | undefined }, { $: "M"; text: rt.BendMaybe<string> }>()({ ctor: "M", fields: { text: ["text", rt.optional(rt.string())] } });
    expect(err(req, {})).toBe("$.text: required field is missing");
    const back = req.fromBend(req.toBend({ text: undefined }));
    expect(Object.hasOwn(back, "text")).toBe(true);
    const opt = rt.record<{ text?: string }, { $: "M"; text: rt.BendMaybe<string> }>()({ ctor: "M", fields: { text: ["text", rt.optional(rt.string()), "optional"] } });
    expect(Object.hasOwn(opt.fromBend(opt.toBend({})), "text")).toBe(false);
  });

  test("dates must exist, and a Date's own timestamp is used (#6, #7)", () => {
    expect(err(rt.date(), "2025-02-29")).toBe('$: expected a Date or ISO date string, got string "2025-02-29"');
    expect(err(rt.date(), "2026-13-01")).toBe('$: expected a Date or ISO date string, got string "2026-13-01"');
    expect(err(rt.date(), "2026-01-01T24:00")).toBe('$: expected a Date or ISO date string, got string "2026-01-01T24:00"');
    expect(rt.date().toBend("2024-02-29")).toBe(Date.UTC(2024, 1, 29));
    expect(rt.date().toBend(Object.assign(new Date(0), { getTime: () => 1.5 }))).toBe(0);
    expect(err(rt.date(), Object.create(Date.prototype))).toBe("$: expected a Date or ISO date string, got a Date");
  });

  test("a value that contains itself is refused with its path; a shared subtree is fine (#9)", () => {
    const loop: unknown[] = [];
    loop.push(loop);
    expect(err(rt.array(rt.array(rt.nat())), loop)).toBe("$[0]: this value contains itself (a cycle); Bend values can't");
    type Node = { children: Node[] };
    const node: rt.Codec<Node, { $: "N"; children: rt.BendList<unknown> }> = rt.record<Node, { $: "N"; children: rt.BendList<unknown> }>()({ ctor: "N", fields: { children: ["children", rt.array(rt.lazy(() => node)) as never] } });
    const n: Node = { children: [] };
    n.children.push(n);
    expect(err(node, n)).toBe("$.children[0]: this value contains itself (a cycle); Bend values can't");
    const leaf: Node = { children: [] };
    expect(node.fromBend(node.toBend({ children: [leaf, leaf] }))).toEqual({ children: [{ children: [] }, { children: [] }] });
  });

  test("__proto__ is ordinary data: enum values, fields and tags (#14)", () => {
    const mode = rt.enumOf<"__proto__" | "cash", { $: "Proto" } | { $: "Cash" }>()({ ["__proto__"]: "Proto", cash: "Cash" });
    expect(mode.fromBend(mode.toBend("__proto__"))).toBe("__proto__");
    const r = rt.record<{ __proto__: string }, { $: "R"; p: string }>()({ ctor: "R", fields: { ["__proto__"]: ["p", rt.string()] } });
    const back = r.fromBend({ $: "R", p: "x" });
    expect(Object.hasOwn(back, "__proto__")).toBe(true);
    expect(Object.getPrototypeOf(back)).toBe(Object.prototype);
  });

  test("text must be valid Unicode both ways: Bend reads strings by code point", () => {
    expect(err(rt.string(), "a\ud800b")).toBe("$: this string has a lone UTF-16 surrogate, so it isn't valid Unicode text (Bend reads strings by code point)");
    expect(rt.string().toBend("a\ud83d\ude00b")).toBe("a\ud83d\ude00b");
    expect(() => rt.string().fromBend("\udc00abc")).toThrow("a String result holds a Char that isn't a Unicode character");
    const f = rt.bind("s", (x: string): string => x, [rt.string()], rt.string());
    expect(() => (rt.bind("t", (): string => "\udc00abc", [], rt.string()))()).toThrow(rt.BendRuntimeError);
    expect(f("ok")).toBe("ok");
  });

  test("readonly arrays round-trip (#16)", () => {
    const ro: rt.Codec<readonly string[], rt.BendList<string>> = rt.readonly_array(rt.string());
    expect(ro.fromBend(ro.toBend(["a", "b"]))).toEqual(["a", "b"]);
  });

  test("a tuple spec whose items don't match the tuple fails tsc (#10)", () => {
    // @ts-expect-error: the second item is Int | null now, and an Int codec no longer fits it
    rt.tuple<[string, rt.Int | null], { $: "A"; v0: string; v1: rt.BendInt }>()("A", [rt.string(), rt.int()]);
    expect(true).toBe(true);
  });
});

describe("app values are read as own data, one walk per call (R4 C1)", () => {
  /** A stand-in for Bend's compiled Map builder: one leaf per entry, in order. */
  const build: rt.MapBuilder = (list) => {
    const leaves: rt.BendMap<unknown>[] = [];
    for (let l = list; l.$ === "Con"; l = l.tail) leaves.push({ $: "MLeaf", key: l.head.fst, val: l.head.snd });
    return leaves.reduceRight<rt.BendMap<unknown>>((hi, lo) => ({ $: "MNode", pos: 0, lo, hi }), { $: "MTip" });
  };
  type Note = { toString?: string; text: string };
  const note = rt.record<Note, { $: "Note"; s: rt.BendMaybe<string>; text: string }>()({
    ctor: "Note",
    fields: { toString: ["s", rt.optional(rt.string()), "optional"], text: ["text", rt.string()] },
  });
  type Ev = { type: "pay"; cents: rt.Nat } | { type: "refund" };
  const ev = rt.union<Ev, { $: "Pay"; cents: number } | { $: "Refund" }>()("type", {
    pay: { ctor: "Pay", fields: { cents: ["cents", rt.nat()] } },
    refund: { ctor: "Refund" },
  });

  test("an overridden Map method can't change what crosses; a fake Map is refused (#5)", () => {
    const m = rt.js_map(rt.nat(), build);
    const tricky = Object.assign(new Map([["usd", 50]]), { entries: () => new Map().entries(), keys: () => [1][Symbol.iterator]() });
    expect(m.fromBend(m.toBend(tricky))).toEqual(new Map([["usd", 50]]));
    expect(err(m, Object.create(Map.prototype))).toBe("$: expected a Map, got a Map");
  });

  test("keys and tags come from the object itself, never its prototype (#7)", () => {
    const back: unknown = note.fromBend(note.toBend(JSON.parse('{"text":"hi"}')));
    expect(back).toEqual({ text: "hi" });
    expect(err(ev, Object.create({ type: "refund" }))).toBe('$.type: expected one of "pay", "refund", got nothing (field missing)');
    expect(err(note, Object.create({ text: "inherited" }))).toBe("$.text: required field is missing (it is inherited; only the object's own data properties cross)");
  });

  test("a getter is refused, never run (P1 #7)", () => {
    let ran = false;
    const v = { get text(): string { ran = true; return "x"; } };
    expect(err(note, v)).toBe("$.text: is a getter; only plain data properties cross into Bend (a getter would run app code)");
    expect(ran).toBe(false);
  });

  test("a Record's hidden (non-enumerable) entries cross; a symbol key is refused (#8)", () => {
    const m = rt.record_map(rt.nat(), build);
    expect(m.fromBend(m.toBend(Object.defineProperty({}, "usd", { value: 50 })))).toEqual({ usd: 50 });
    expect(err(m, { [Symbol("s")]: 1 })).toBe("$: has the symbol key Symbol(s); a Bend Map has string keys only");
    expect(err(m, Object.defineProperty({}, "usd", { value: -1 }))).toBe('$["usd"]: Nat must be 0..281474976710655, got -1');
  });

  test("a cyclic Bend result is refused, not walked forever (#10)", () => {
    const l: { $: "Con"; head: number; tail: unknown } = { $: "Con", head: 1, tail: undefined };
    l.tail = l;
    expect(() => rt.array(rt.nat()).fromBend(l as never)).toThrow("bend-ts: Bend returned");
    const node: { $: "MNode"; pos: number; lo: unknown; hi: unknown } = { $: "MNode", pos: 0, lo: { $: "MTip" }, hi: undefined };
    node.hi = node;
    expect(() => rt.record_map(rt.nat(), build).fromBend(node as never)).toThrow("bend-ts: Bend returned");
  });

  test("deep input is a BridgeError at its path, never a stack overflow (#11)", () => {
    type Tree = { children: Tree[] };
    const tree: rt.Codec<Tree, { $: "T"; children: rt.BendList<unknown> }> = rt.record<Tree, { $: "T"; children: rt.BendList<unknown> }>()({ ctor: "T", fields: { children: ["children", rt.array(rt.lazy(() => tree)) as never] } });
    const deep: unknown = JSON.parse('{"children":['.repeat(20_000) + "null" + "]}".repeat(20_000));
    expect(err(tree, deep)).toContain(`this value is nested deeper than ${rt.MAX_DEPTH} levels`);
    let ok: Tree = { children: [] };
    for (let i = 0; i < rt.MAX_DEPTH / 2 - 1; i++) ok = { children: [ok] };
    expect(tree.fromBend(tree.toBend(ok))).toEqual(ok);
  });

  test("a map key that isn't text is refused coming back too (#29)", () => {
    expect(() => rt.js_map(rt.nat(), build).fromBend({ $: "MLeaf", key: "\udc00", val: 1 })).toThrow("a Map key result holds a Char that isn't a Unicode character");
    expect(() => rt.record_map(rt.nat(), build).fromBend({ $: "MLeaf", key: "\udc00", val: 1 })).toThrow("a Map key result holds a Char");
  });

  test("separate calls never share a cycle check (#30)", () => {
    const inner = rt.bind("inner", (x: { $: "A"; a: string }) => x, [rt.record<{ a: string }, { $: "A"; a: string }>()({ ctor: "A", fields: { a: ["a", rt.string()] } })], rt.record<{ a: string }, { $: "A"; a: string }>()({ ctor: "A", fields: { a: ["a", rt.string()] } }));
    const v = { a: "ok" };
    // A builder that calls back into another binding with the same object while the outer call has it open.
    const reentrant: rt.MapBuilder = (list) => {
      expect(inner(v).a).toBe("ok");
      return build(list);
    };
    const outer = rt.record_map(rt.record<{ a: string }, { $: "A"; a: string }>()({ ctor: "A", fields: { a: ["a", rt.string()] } }), reentrant);
    expect(() => outer.toBend({ k: v })).not.toThrow();
  });

  test("an ISO date with an expanded year, as Date.toISOString writes it, is accepted (#26)", () => {
    const d = new Date("+010000-01-01T00:00:00.000Z");
    expect(rt.date().toBend(d.toISOString())).toBe(d.getTime());
    expect(rt.date().toBend(d)).toBe(d.getTime());
  });

  test("only Bend's own stops are BendRuntimeError; any other throw goes up as it is (P1 #3)", () => {
    const stop = rt.bind("stop", natPastMax, [], rt.nat());
    expect(() => stop()).toThrow(rt.BendRuntimeError);
    const broken = new TypeError("not a function");
    const fault = rt.bind("fault", (): number => { throw broken; }, [], rt.nat());
    expect(() => fault()).toThrow(broken);
  });

  test("an enum spec narrower than its TS type fails tsc (#9)", () => {
    // @ts-expect-error: Mode is string now, so the two-value spec no longer covers it
    rt.enumOf<string, { $: "Cash" } | { $: "Card" }>()({ cash: "Cash", card: "Card" });
    expect(true).toBe(true);
  });
});
