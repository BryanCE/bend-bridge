# @bend-bridge/ts

Tag a TypeScript function you already have with `@bend-ts`, write a law it must obey, and run
`bend-ts build`. The build fails until the function obeys the law, and bend-ts finds the proof for you.

It works by translating the function to [Bend 2](https://github.com/bendlang/bend), a language whose
compiler checks proofs. Your app keeps running your own TypeScript.

> Not affiliated with the Bend project. Requires Bend 2.0.40+ and TypeScript 7.1+.

## Quick start

**1. Install.** You need the `bend` binary ([install Bend 2](https://github.com/bendlang/bend)) and a
project with a `tsconfig.json`. [Requirements](#requirements) covers Windows and Node.

```sh
npm install @bend-bridge/ts
npm install -D typescript@^7.1
```

**2. Tag a function.** Put `@bend-ts` in its doc comment and export it. Write `Nat` where you mean a
whole number from 0 up. To the rest of your code it is a plain `number`.

```ts
// src/orders.ts
import type { Nat } from "@bend-bridge/ts";

/**
 * What goes back to the customer when the shop keeps part of the payment. Never below zero.
 * @bend-ts
 */
export function refundDue(paidCents: Nat, keptCents: Nat): Nat {
  if (paidCents >= keptCents) return paidCents - keptCents;
  return 0;
}
```

**3. Write a law beside it**, in `src/orders.laws.ts`. A law says two things are equal for every value
of its parameters.

```ts
// src/orders.laws.ts
import { eq, law, type Nat } from "@bend-bridge/ts";
import { refundDue } from "./orders.ts";

/** Keeping the whole payment leaves nothing to refund. */
export const keeping_everything_refunds_nothing = law((paid: Nat) => eq(refundDue(paid, paid), 0));
```

Import the function the way your project imports its own files. `"./orders.js"` works too.

**4. Build.** No config file is needed.

```sh
npx bend-ts build
```

**5. Read the report.** The end of the output says what was shown about each function:

```
refundDue (src/orders.ts:7)
  runs: your original TypeScript
  proven for its Bend translation: 1 law
    keeping_everything_refunds_nothing (src/orders.laws.ts:5): proven by bend-ts, by computation, using Nat.lemma.ge_self and Nat.lemma.sub_self; held on 200 sampled inputs, 3 of 3 case pairs
  compared with bend-ts's reading: agreed on 200 of 200 inputs
  compared with the translation: agreed on 200 of 200 inputs, 9 of 9 case pairs
  changes no law catches: 3
    takes the other side of the if
    returns paidCents where it returned 0
    returns keptCents where it returned 0
trusted, not proven: bend-ts's reading of your TypeScript, Bend 2.0.41 and its kernel check (--verdict)

bend-ts: done. ALL PROOFS CHECK (also --verdict, the Lean-proven kernel).
```

Look at "changes no law catches" first. bend-ts broke the function on purpose in several ways, and
these are the breaks your laws let through. One law is not enough here: `refundDue` could take the
wrong side of the `if` and still pass. A second law catches that one:

```ts
/** Keeping nothing refunds the whole payment. */
export const keeping_nothing_refunds_everything = law((paid: Nat) => eq(refundDue(paid, 0), paid));
```

**6. Break it.** Change `return paidCents - keptCents` to `return paidCents` and build again. The build
exits 1 with an input that breaks the law:

```
  - keeping_everything_refunds_nothing (src/orders.laws.ts:5): left side 1 isn't the right side 0
      on: 1

bend-ts: 1 law(s) don't hold for your TS, so they can't be proven (nothing was written; replay with BEND_TS_SEED=1)
```

Now drop the guard, so the body is only `return paidCents - keptCents;`. bend-ts refuses it before it
runs any law:

```
  - src/orders.ts:8
      paidCents - keptCents can go below zero, where JavaScript gives a negative number and Bend stops at 0
      fix: guard it: if (paidCents >= keptCents) { ... }
```

**7. Keep it checked.** Run `npx bend-ts check` in your app's build or CI. It exits 1 when a source, law,
proof or generated file has changed since the last `bend-ts build`.

[`examples/access`](../../examples/access) has ten functions and sixteen laws like these, all proven by
bend-ts.

### Laws with a condition

`implies` states a law that holds only when a condition does. This one is from `examples/access`:

```ts
/** A final order ignores every event. */
export const final_order_ignores_events = law((state: OrderState, event: OrderEvent) =>
  implies(isFinal(state), () => eq(next(state, event), state)));
```

### Laws about functions that throw

`throws` states that a call throws:

```ts
export function withdraw(balance: Nat, amount: Nat): Nat {
  if (amount > balance) throw new RangeError(`only ${balance} left`);
  return balance - amount;
}

export const too_much_throws = law((balance: Nat, amount: Nat) =>
  implies(amount > balance, () => throws(() => withdraw(balance, amount))));
```

In Bend, a function that can throw returns either that it threw or the value it returned, and so does every
function that calls it. Only whether it throws is proven and compared: the error's class and message are not
read. An `eq` whose two sides both throw holds.

## What a passing build claims

**The Bend translation is proven to obey the laws, and it agrees with the original TS on every input it
was compared on.**

It does not say your TypeScript is proven. JavaScript and Bend differ, and no theorem connects them.
The comparison ties the two on 200 generated inputs per function, or on every input where there are fewer.
Each law is compared too: on its own 200 inputs, bend-ts checks that your law holds, and that what it read as
the law has the same conditions and the same value on each side. Any difference stops the build.
The inputs include the numbers and strings your code is written with, and the numbers beside them. The report
says how many of the combinations of cases they covered.

JavaScript holds whole numbers exactly up to 2^53 - 1 (9007199254740991), on either side of 0, and rounds past
it, while a proof is about whole numbers of any size. So a law is proven of your TypeScript for every input
where each number it computes stays exact. bend-ts works out how large every result can get. Where your
conditions keep it in range, the law holds for every input. Where they don't, the report prints under the law
each operation that has to stay in range:

```
    totals_agree (src/cart.laws.ts:4): proven by bend-ts, by computation; held on 181 sampled inputs, 8 of 9 case pairs; 19 inputs were past the whole numbers JavaScript holds exactly (2^53 - 1) and were left out
      for every input where JavaScript holds this exactly, up to 2^53 - 1 (9007199254740991) on either side of 0:
        line.price * line.qty (src/cart.ts:7)
```

To make a law hold with no such line, bound the operands: `if (qty > 1000) { ... }` in the function, or
`implies(qty <= 1000, () => ...)` in the law.

Compiled Bend holds whole numbers up to 2^48 - 1, and `Int` down to -(2^48 - 1). An input that takes a
result past that is compared with bend-ts's reading of your code only, and the report counts those inputs.

You trust these parts, and nothing proves them:

- bend-ts's reading of your TypeScript, functions and laws, and its translation of that to Bend. The comparison tests
  each function's reading and translation, and each law's reading.
- the codecs that carry values between JavaScript and Bend
- Bend and its kernel check, `--verdict`
- your app, to leave its own readonly constants alone. TypeScript lets you pass a `Readonly` object to a function that changes it, and bend-ts doesn't look for that.

## What TypeScript it reads

| Form | Example |
|---|---|
| `switch` on a union's tag or a string-literal union | `switch (state.status) { case "open": ... }` |
| `switch` on a `string`, a `boolean`, a `Nat`, a `U32` or an `Int`, with a literal in each `case` and any `default` last | `switch (code) { case "a": case "b": return 1; default: return 0; }` |
| `if` on a tag or a boolean | `if (state.status !== "open") return 0;` |
| `typeof` on a union of `string`, `boolean` and one number type, in an `if`, a `switch`, `? :`, `&&` or `\|\|` | `if (typeof value === "string") return value;`, where `value` is a `string \| Nat` |
| a `Record<string, T>` read at any string, after `Object.hasOwn` says it has that key | `Object.hasOwn(stock, sku) ? stock[sku]! : 0`, `if (!Object.hasOwn(stock, sku)) return 0;` |
| `in` for a field that some cases of a union have and the others don't, or for a key of a `Record` that is written out | `"radius" in shape ? shape.radius : shape.side`, `"apple" in stock` |
| a tag test as a value | `return size !== "small";` |
| `&&`, `\|\|`, `!`, `===` and `!==` on booleans | `!a && (a \|\| b)`, `a !== b`, `on === false` |
| `cond ? a : b` | `n > LIMIT ? "large" : "small"` |
| `const`, `let` and assignment | `let k = n; if (k < 10) k += 1;` |
| a `let` with a type and no first value, given one on every path before it is read | `let label: string; if (n > 9) label = "many"; else label = "few";` |
| `??=` on a local or a field of a fresh local copy that may be absent, and `\|\|=` and `&&=` on a boolean | `label ??= "none";`, `next.nickname ??= next.name;`, `on \|\|= n > 9;` |
| `x++`, `++x`, `x--` and `--x` as all of what a local is given, a `return` or an argument, where the statement doesn't name `x` again | `const id = next++;`, `out.push(next++);` |
| locals given the items of an array literal together | `[a, b] = [b, a];` |
| object destructuring, with defaults for what may be `undefined`, and the rest of a record | `const { id } = order;`, `const { name, nickname = "friend" } = user;`, `const { id, ...rest } = item;` |
| a pattern inside an object or array pattern, where what it takes apart is always there or has a default | `const { ends: [first, last] } = range;`, `const [[a, b], c] = pairs;`, `const [{ id } = none] = items;` |
| a top-level constant: a literal, or a list or lookup table that is readonly at every depth, by its type or by `as const` | `const LIMIT = 100;`, `const PAID: readonly Plan[] = ["pro", "team"];`, `const SEATS = { free: 1, pro: 5 } as const;` with `SEATS[plan]`, `const EXTRA: Readonly<Partial<Record<Plan, Nat>>> = { pro: 5 };` with `EXTRA[plan] ?? 0` |
| field reads | `order.customer.name`, `f(n).total` |
| object literals, with one spread first | `{ ...order, total: 0 }` |
| `Object.assign` into a new object, except to make a `Record`, and `structuredClone` | `Object.assign({}, order, { total: 0 })`, `structuredClone(order)` |
| a field set on a fresh local copy | `const next = { ...order }; next.total = 0;` |
| array literals, with spreads, where TypeScript gives them an array type that bend-ts reads; an empty one, or one with a plain number in it, needs a typed place | `[a, b]`, `[first, ...rest]`, `[header, ...rows].join("\n")`, `const none: Nat[] = [];` |
| an array made from a count that a test bounds | `if (n <= 100) return Array.from({ length: n }, (_, i) => i);`, `if (n <= 100) return new Array<Nat>(n).fill(0);` |
| a list built with `push` or `unshift` on a fresh local array | `const out: Nat[] = []; for (const x of xs) { if (x > 0) out.push(x); }` |
| `pop`, `shift`, `splice`, `fill` and `length = 0` on a fresh local array | `const out = [...xs]; out.pop();`, `out.splice(i, 1, x);`, `out.fill(0);`, `out.length = 0;` |
| the item `pop` or `shift` gives, as all of what a local is given, a `return` or an argument, or before its `??`, where the statement doesn't name the array again | `const last = out.pop();`, `const first = out.shift() ?? 0;` |
| `toSpliced`, and `with` where a test says the array has that position | `xs.toSpliced(i, 1)`, `if (i < xs.length) return xs.with(i, x);` |
| `for...of` over an array, with each item's index from `entries` or `keys` | `for (const x of xs) last = x;`, `for (const [i, x] of xs.entries()) if (x > i) last = i;`, `for (const i of xs.keys()) last = i;` |
| `forEach` over an array, where `return` goes on to the next item, with the index as the second parameter | `xs.forEach((x) => { if (x > 0) out.push(x); });`, `xs.forEach((x, i) => { if (x > i) out.push(i); });` |
| a counted loop, up or down by one or by a literal step | `for (let i = 0; i < n; i++) on = !on;`, `for (let i = 0; i < xs.length; i += 2) out.push(xs[i] ?? 0);`, `for (let i = xs.length - 1; i >= 0; i--) out.push(xs[i] ?? 0);` |
| a `while` that counts a `let` local up or down by one, as its last statement, to a bound the body leaves alone | `let i = 0; while (i < n) { on = !on; i++; }`, `let i = n; while (i > 0) { on = !on; i--; }` |
| `break` and `continue` in a `for` or `for...of` loop | `if (x.done) break;` |
| `findIndex`, `indexOf`, `findLastIndex` and `lastIndexOf`, which give an `Int` | `xs.findIndex((x) => x > 5) !== -1`, `names.indexOf("ada")`, `xs.findLastIndex((x) => x > 5)`, `names.lastIndexOf("ada")` |
| `includes`, `indexOf` and `lastIndexOf` for an item of any type that `===` compares, one that may be absent included | `flags.includes(true)`, `roles.indexOf("owner")` |
| `toReversed`, and `reverse` on a copy or a fresh local array | `xs.toReversed()`, `[...xs].reverse()`, `const out = [...xs]; out.reverse();` |
| `toSorted`, and `sort` on a copy or a fresh local array, by the difference of a number of each item, with `\|\|` before what settles a tie | `xs.toSorted((a, b) => b - a)`, `[...users].sort((a, b) => a.age - b.age \|\| a.id - b.id)` |
| `flat`, with any literal depth, and `flatMap` | `orders.map((o) => o.lines).flat()`, `blocks.flat(2)`, `orders.flatMap((o) => o.lines)` |
| `some`, `every`, `filter`, `find`, `findLast`, `map`, `reduce`, `includes`, `concat`, `join`, `length` | `xs.some((x) => x > 5)`, `xs.findLast((x) => x > 5)`, `xs.map((x, i) => i)`, `xs.reduce((most, x) => Math.max(most, x), 0)`, `xs.concat(ys)`, `names.join(", ")` |
| a function a `const` local holds, called or passed to an array method | `const cap = (k: Nat): Nat => Math.min(k, limit); return cap(a) + cap(b);`, `const over = (k: Nat) => k > limit; return xs.filter(over);` |
| a top-level function passed to an array method by its name, except to `sort`, `toSorted` and `forEach` | `xs.filter(isBig)` |
| the item's index in a callback: the parameter after the item, for `some`, `every`, `filter`, `find`, `findIndex`, `map`, `flatMap` and `reduce` | `xs.filter((x, i) => x > i)`, `xs.reduce((most, x, i) => Math.max(most, i), 0)` |
| a `Set` of strings, numbers, booleans or string literals that a local holds and that never leaves the function: `has`, `add`, `size`, spread, `Array.from` and `for...of` | `const seen = new Set<string>(); for (const x of xs) { if (seen.has(x)) return true; seen.add(x); }`, `const seen = new Set(xs); return [...seen];` |
| the items of a new `Set`, with no local for it | `[...new Set(xs)]`, `Array.from(new Set(xs))` |
| a `Map` with string keys: `get`, `has`, `size`, and `set` on one that a local started with `new Map` | `const seen = new Map<string, Nat>(); for (const x of xs) { if (!seen.has(x)) seen.set(x, 1); } return seen.get(key) ?? 0;` |
| the keys or the values of a `Record<string, T>`, only through `length`, `some`, `every` or `includes`, with no index in the callback | `Object.keys(stock).length`, `Object.keys(stock).includes(sku)`, `Object.values(stock).some((n) => n > 2)` |
| tuples | `const next: Pair = [n, name];`, `pair[0]`, `const [count, label] = pair;` |
| an item taken apart by a pattern in a callback of `some`, `every`, `filter`, `find`, `findIndex`, `findLast`, `findLastIndex`, `map`, `flatMap`, `reduce`, `forEach`, `sort` and `toSorted`, with defaults | `log.filter(({ allowed }) => !allowed)`, `users.toSorted(({ age: a }, { age: b }) => a - b)` |
| `===` and `!==` between a value that may be absent and one that never is: a string, a number, a boolean or a string literal | `roleOf(doc, id) === "editor"`, `user.nickname !== name`, `user.verified === true` |
| optional values | `user.nickname ?? user.name`, `order.coupon?.percent`, `x === undefined ? 0 : x.total` |
| `Nat` arithmetic | `a + b`, `a - b`, `a * b`, `a % b`, `Math.floor(a / b)`, `Math.trunc(a / b)`, `Math.ceil(a / b)` |
| `Int` arithmetic and literals | `a + b`, `a - b`, `a * b`, `-a`, `a + 1`, `a % b`, `Math.floor(a / b)`, `Math.trunc(a / b)` |
| a power of a `Nat` or an `Int`, with a literal exponent from 0 to 8 | `n ** 2`, `Math.pow(n, 3)` |
| `Math.sign` on an `Int` or a `Nat` | `Math.sign(a - b)` |
| `Math.floor`, `Math.ceil`, `Math.trunc`, `Math.round` and `Number.isInteger` on a `Nat`, `U32` or `Int` | `Math.round(n)`, `Number.isInteger(n)` |
| `Math.min` and `Math.max` on two `Nat` values, or on one and the items of an array | `paid - Math.min(paid, max)`, `Math.max(0, ...xs)` |
| `Math.abs` on an `Int` or a `Nat` | `Math.abs(a - b)` |
| comparisons on `Nat`, `Int` and `U32` | `a < b`, `a === b` |
| a string literal, with any character but half of a surrogate pair | `"\n"`, `"\t"`, `'"'`, `"\\"`, `"café"`, `"😀"` |
| strings: `===`, `!==`, `+`, templates, `length`, `startsWith`, `endsWith`, `includes`, `trim`, `trimStart`, `trimEnd`, and `split` by a literal | `` `${first} ${last}` ``, `name.length <= 20`, `sku.startsWith("gift-")`, `line.trim().split(",")` |
| `replaceAll` and `replace` of one string literal by another with no `$` in it, and `concat` on a string | `slug.replaceAll("-", "_")`, `line.replace("\t", " ")`, `first.concat(" ", last)` |
| `<`, `<=`, `>` and `>=` on strings, in JavaScript's order | `a < b`, `name >= "m"` |
| the characters of a string, as an array | `[...name]`, `Array.from(name)` |
| `indexOf` and `lastIndexOf` on a string, only to ask whether a text is in it | `email.indexOf("@") !== -1`, `email.indexOf("@") < 0` |
| `repeat` on a string literal, and `padStart` and `padEnd` with one character, by a count with an upper bound | `"#".repeat(3)`, `if (n <= 1000) return "-".repeat(n);`, `code.padStart(4, "0")`, `name.padEnd(20)` |
| `slice` or `substring` that cuts off a string literal the string variable was just tested to start or end with | `tag.startsWith("#") ? tag.slice(1) : tag`, `if (!file.endsWith(".ts")) return file; return file.slice(0, -3);` |
| a `Nat`, `U32` or `Int` in text | `` `${n} item(s)` ``, `"at least " + n`, `String(n)`, `n.toString()` |
| calls to your own functions | `tier(state.totalCents, limit)` |
| a function that calls itself with `n - 1` for one of its `Nat` parameters, where a test before the call says `n` is not 0: an `if`, a `? :` or a `switch`. The other parameters may change. JavaScript itself runs out of stack some thousands of calls deep. | `if (n === 0) return on; return parity(n - 1, !on);`, `return n > 0 ? !isEven(n - 1) : true;`, `switch (n) { case 0: return 0; default: return 1 + count(n - 1); }` |
| default and optional parameters | `function seats(level: Level, extra: Nat = 0)` |
| generic functions, one translation per concrete type a law or caller uses | `first<string>(names)` |
| generic type aliases used at a concrete type | `Result<Nat>`, `Page<Order>` |
| string enums | `user.level === Level.Pro` |
| an item by position, with `noUncheckedIndexedAccess` on | `xs[0]`, `xs[xs.length - 1]`, `xs.at(-1)`, `const [first, ...rest] = xs`, `const [first = 0] = xs`, `xs.slice(1)`, `xs.slice()` |
| `!` on the first or last item of an array that a test before it says is not empty, and on any value that a test says is present | `xs.length > 0 ? xs[0]! : 0`, `if (xs.length === 0) return 0; return xs[xs.length - 1]!;`, `xs.length > 0 && xs.at(-1)! > 5` |
| `slice` and `at` by a literal position from the end | `xs.slice(0, -1)`, `history.past.slice(-2)`, `xs.filter((x) => x > 5).at(-1)` |

A function that a selected function calls is translated with it and needs no tag. Export every named
type your functions use, because the generated code names it. A type written inline in a signature,
such as `status: "open" | "closed"`, needs no name.

What it refuses, it refuses with the file, the line and a fix. The usual ones:

| Refused | Why | Do this |
|---|---|---|
| `a - b` that can go below zero | JavaScript gives a negative number, and Bend stops at 0. | `if (a >= b) { ... }` |
| `a / b` or `a % b` where `b` can be zero | JavaScript gives `NaN` or `Infinity`. | `if (b !== 0) { ... }` |
| `a / 2` | It can give a fraction. | `Math.floor(a / 2)` |
| a result that can pass 2^53 - 1, such as `a * b`, a running total in a loop or `n * fact(n - 1)` | JavaScript stops being exact there. | Bound the operands first: `if (x <= 1000000) { ... }` |
| `if (n)`, `name \|\| "none"` | bend-ts takes only a boolean as a condition, not truthiness. | Write the comparison: `n !== 0` |
| `try`, `catch` | Bend has no exceptions to catch. A `throw` itself is read. | Catch outside the proven function. |
| a call that can throw inside `xs.map(...)`, or after `&&`, `\|\|` or `??` | bend-ts has to know whether it threw before it goes on. | Call it in a statement of its own, in a `for...of` or an `if`. |
| `async`, `await` | Bend can't wait for anything. | Await outside, and pass the value in. |
| calls into npm or Node, and `Date.now()` | bend-ts reads only your own files. | Call it outside, and pass the result in. |
| a part of a string by position, or a position in one as a number: `s[0]`, `s.at(0)`, `s.charAt(0)`, `s.slice(1)`, `s.substring(1)`, `s.indexOf("@")` | JavaScript goes by UTF-16 units, and Bend has characters. | For `slice` and `substring`, test `s.startsWith("...")` first and cut by that length. Compute any other outside, and pass the result in. |
| `user.name = x` or `items.push(x)` on a parameter, or on a local that still shares the caller's object or array | The caller would see the change, and a proven function only returns. | Copy first: `const next = { ...user }; next.name = x;`, `const out = [...items]; out.push(x);` |
| `stock[sku]` or `sku in stock`, where `stock` is a `Record` and `sku` is any string | JavaScript also finds what every object has: `"constructor" in stock` is true. | Test `Object.hasOwn(stock, sku)` first, or make `stock` a `Map`. |
| a top-level `const` object or array that isn't readonly at every depth | Your app can change it while it runs. | Write `as const` after the value, or give it a type such as `Readonly<...>` or `readonly T[]`. |
| `eq(a, b)` in a law, where the type holds something that can be both `null` and `undefined`, at any depth | `eq` tells the two apart, and Bend has one absent value. | Let the type have only one of the two, or compare the parts that are never absent. |
| `Object.keys(stock)` or `Object.values(stock)` held in a local, looped over, mapped, joined or indexed | Bend lists a record's keys in another order than JavaScript. | Use it only through `.length`, `.some`, `.every` or `.includes`, or pass the keys or values in as an array. |
| `Object.entries(stock)` | It gives `[key, value]` pairs, and bend-ts has no type for a pair your types don't declare. | Use `Object.keys` or `Object.values` as above, or pass the entries in as an array of records. |
| `do...while`, a `for` with a step that isn't a literal, a `while` that doesn't count up or down by one, `break` or `continue` in a `while`, `as`, rest parameters | Not translated yet. | The message gives a fix for each. |

## When bend-ts can't find a proof

The search doesn't find every proof yet. This law is about a `replay` function, which runs `step` on
each event of a list. It is true because of a wider law, about two lists that may differ, and the search
does not state that law by itself. So the build stops:

```ts
/** Replaying a list of events twice over is replaying it, then replaying it again. */
export const replay_twice = law((events: PaymentEvent[], start: PaymentState) =>
  eq(replay([...events, ...events], start), replay(events, replay(events, start))),
);
```

It prints the law in Bend, Bend's last output, which is cut here, and a stub:

```
    # law replay_twice:
    #   for +events: List<&2, T.PaymentEvent>
    #   for +start: T.PaymentState
    #   {P.replay(List.append(&2, T.PaymentEvent, events, events), start) == P.replay(events, P.replay(events, start)) : T.PaymentState}
  Bend's output for the last attempt:
    ...
  prove it by hand: add it to bend/proofs.bend
    def L.replay_twice(events, start):
      {==}

  bend/proofs.bend doesn't exist yet; start it with:
    import Base
    import ../bend-ts/types.bend as T
    import ../bend-ts/int.bend as BendBridgeInt
    import ../bend-ts/proven-ts.bend as P
    import ../bend-ts/nat.bend as N
    import ../bend-ts/string.bend as S
    import ../bend-ts/list.bend as E
    import ../bend-ts/laws-ts.bend as L

bend-ts: bend-ts couldn't find a proof for: replay_twice
```

The build saves the proofs it did find, in `bend-ts/proofs-ts.bend`. The next build checks those first and
searches only for the rest. No file your app uses is written.

1. Check that the law is true. The search also stops here when a law is false on an input that the 200
   samples missed.
2. Write the wider law it follows from, above it in the laws file. bend-ts uses laws it has proved to
   prove the ones after them. Here that is the law for two lists:

   ```ts
   /** Replaying two lists of events at once is replaying one, then the other. */
   export const replay_in_two_parts = law((first: PaymentEvent[], second: PaymentEvent[], start: PaymentState) =>
     eq(replay([...first, ...second], start), replay(second, replay(first, start))),
   );
   ```

   The build finds both, and reports `replay_twice` as
   `proven by bend-ts, by computation, using replay_in_two_parts`.
3. Otherwise write the proof. Put the import lines and the stub in `bend/proofs.bend`, and replace
   `{==}` with the steps. The file can state laws of its own. Here it states the law for two lists and
   proves it by matching on the first list. With no events, both sides compute to the same state. With
   an event `e`, the law on the rest of the list, from the state after `e`, is the proof. The stub then
   calls that law with the same list twice:

```
law replay_in_two_parts:
  for +first: List<&2, T.PaymentEvent>
  for +second: List<&2, T.PaymentEvent>
  for +start: T.PaymentState
  {P.replay(List.append(&2, T.PaymentEvent, first, second), start) == P.replay(second, P.replay(first, start)) : T.PaymentState}

def replay_in_two_parts(first, second, start):
  match first:
    case Nil{}: {==}
    case Con{e, rest}: replay_in_two_parts(rest, second, P.step(start, e))

def L.replay_twice(events, start):
  replay_in_two_parts(events, events, start)
```

The next build reports `proven by your proof in bend/proofs.bend`. bend-ts never writes that file.

When Bend can show that a law is false, the build says so and gives the case. This one is from a
shipping function that refuses parcels going from north to east:

```
bend-ts: this law is false: every_parcel_is_sent (src/shipping.laws.ts:4)
  when from is T.North{}
  when to is T.East{}
  the left side is T.Refused{}
  the right side is T.Sent{grams, fragile}
  fix the function or the law
```

## Config, CLI and hand-written Bend

### Requirements

- **Bend.** bend-ts works fastest with Bend 2.0.41. It holds a copy of that version's checker, so the proof
  search doesn't start `bend` for each guess. With another version the search asks the one you installed, which
  is slower, and the build says so. The installed `bend` always decides what is proven. bend-ts looks for `bend` on PATH, then at `~/.bend/bin/bend`, or uses `BEND_BIN`. Bend runs on
  Linux and macOS. On Windows, install it in WSL and bend-ts runs it through `wsl.exe`. There `BEND_BIN`
  is its Linux path.
- **The CLI.** On Linux and macOS, `npx bend-ts` runs a native build, installed for your platform as an
  optional dependency. Elsewhere it runs on Node ^20.16 or >=22.3.
- **TypeScript.** bend-ts reads your types with your project's own TypeScript, the nearest one installed
  in the config's folder or a folder above it.
- **Running your functions.** The build runs them with `bun` when it is on PATH, else with Node 22.18 or
  newer. With Node, set `"importExtension": ".ts"` in `bend-ts.json`.

Only the build needs Bend. At run time your app needs nothing but this package.

### CLI

| Command | What it does |
|---|---|
| `bend-ts build [config]` | Tests, translates and proves, then writes the generated files and the report. With nothing changed since the last build, it ends at once. |
| `bend-ts build [config] --force` | Runs every step, whatever the last build left. The proofs it saved are still tried first. |
| `bend-ts check [config]` | Exits 1 when a source, law, proof or output changed since the last build. |
| `bend-ts --version`, `bend-ts --help` | |

`config` defaults to `./bend-ts.json`, which may be missing.

The generated inputs come from a seed, 1 by default, so the same code gives the same build. Set `BEND_TS_SEED`
to a whole number to try other inputs, or to replay a build that failed with that seed. Set `BEND_TS_TRACE=1` to have
`build` and `check` print what they asked of the disk and how long they waited for it.

"Nothing changed" covers your sources, those your `tsconfig.json` leaves out too, and the packages' types they
use, each `tsconfig.json` and `package.json` above them, the package manager's lock file, your Bend files,
`bend-ts.json`, the seed, the versions of Bend, TypeScript and bend-ts, and every file the last build wrote.

### Choose what to prove

Tag one exported function with `@bend-ts`, or list a file or a folder in `bend-ts.json` to select
every function it exports:

```json
{ "prove": ["src/payments.ts", "src/billing/**"] }
```

- Each selected function needs a law that calls it, a generic one too.
- The tag goes in the function's own doc comment. One in a plain comment, such as `// @bend-ts`, fails the build.
- A function or a law is exported under its own name, so `export default function pay` can't be selected.
- Every function a listed file exports is proven or refused, one it exports from another file too.
- Laws live only in `<file>.laws.ts` beside `<file>.ts`.
- A law is `export const name = law(...)`. `law` can come through a namespace, another name or another
  file of yours. A law written any other way, such as a default export or `claims.map(law)`, fails the
  build. So do two laws of one name.
- A file in your app's folder that your `tsconfig.json` leaves out fails the build when it is a laws
  file, tags a function, or uses `law`, also by an export of yours. So does a file that exports something, in a folder you listed.
- A law that calls a function you didn't select fails the build.
- A tag inside a listed file fails the build.

### Config fields

Without a `bend-ts.json`, `bend-ts build` uses the `tsconfig.json` in the folder you run it from and
proves every tagged function in that project. It reads the types those functions and their laws
mention, from whichever files declare them.

Add a `bend-ts.json` to change a default. Every field is optional, and paths are relative to the file's
folder.

| Field | Default | Set it when |
|---|---|---|
| `prove` | `[]` | You want every exported function of a file or folder proven, with no tags. |
| `types` | none | Your own Bend modules use types that no proven function or law mentions. It names one TS file, and bend-ts reads every type that file exports. |
| `modules` | `[]` | You write functions in Bend by hand. Each `{ "bend": path, "out": path }` is a Bend module to compile and bind, and `out` has no extension. |
| `laws` | none | You write laws in Bend by hand, each followed by its proof. |
| `proofs` | `bend/proofs.bend` | You keep your own proofs of TS laws in another file. The file may be missing. |
| `bendTypes` | `bend-ts/types.bend` | You want the generated Bend files in another folder. The other generated Bend files go beside this one. |
| `codecs` | `bend-ts/types.gen.ts` | You want the generated TS files in another folder. The compiled translation goes beside this one. |
| `importExtension` | `".js"` | You run TypeScript directly and need `".ts"` in the generated imports. |
| `verdict` | `true` | You want to skip the second check of the proofs, by Bend's Lean-proven kernel. That kernel has a fixed number of steps, so a build also stops on a true law that divides a literal near 10,000 or more, or writes one as text. |

### Generated files

The build writes to `bend-ts/`, except for two files in the folder of your config. `bend-ts.lock.json` records what
the build read and wrote: `bend-ts check` compares it with what is there now, and the next build uses it to skip
what didn't change. `bend-ts.report.json` is the report as JSON. Both are named after the config, so another config in
the same folder, such as `fast.json`, has `fast.lock.json` and `fast.report.json`. Give it other `bendTypes` and `codecs`.
A second build of the same config waits for the first.

| File in `bend-ts/` | What it holds |
|---|---|
| `types.bend`, `proven-ts.bend` | your types and functions in Bend |
| `laws-ts.bend`, `proofs-ts.bend` | your laws in Bend with the helper laws the search stated, and the proofs bend-ts found. Both are written even when a law stays open. |
| `check-ts.bend` | the entry Bend checks, which also imports your `bend/proofs.bend` |
| `nat.bend`, `string.bend`, `list.bend`, `int.bend` when you use `Int`, and `map.bend` when you read a map by key | bend-bridge's own lemmas, `Int` and map lookup |
| `types.gen.ts`, `proven.gen.ts`, `proven.mjs`, `proven.d.mts` | the codecs, and the compiled translation the build compares with your function |

The first build that creates `bend-ts/` puts a `.gitignore` in it, so git ignores the generated
files. To commit them, delete that `.gitignore`. bend-ts won't write it again.

### Call hand-written Bend

You can also write a function and its laws in Bend yourself, and call it from TypeScript with your own
types. bend-ts generates the Bend types from yours, compiles the module and checks every value at the
boundary.

**1. Your types** (`src/types.ts`). Write them as usual. The one change: say which Bend number
each number is.

```ts
import type { Nat } from "@bend-bridge/ts";

export type PaymentState =
  | { status: "pending" }
  | { status: "paid"; amountCents: Nat }
  | { status: "refunded"; amountCents: Nat };

export type PaymentEvent = { type: "pay"; amountCents: Nat } | { type: "refund" };
```

`Nat`, `Int`, `U32` and `F32` are plain numbers to your code: no casts, arithmetic works. They
only tell the generator, and tsc, which Bend number they are.

**2. Config** (`bend-ts.json`), which names your Bend files. [Config fields](#config-fields)
describes each one.

```json
{
  "types": "src/types.ts",
  "bendTypes": "bend/types.bend",
  "codecs": "src/bend/types.gen.ts",
  "laws": "bend/LAWS.bend",
  "modules": [{ "bend": "bend/payment.bend", "out": "src/bend/payment" }]
}
```

**3. Generate the Bend types:** `npx bend-ts build`. The first run writes `bend/types.bend`
with your types in Bend, such as `T.Pending{}` and `T.Paid{amountCents}`, and stops with:

```
bend-ts: your Bend types are ready in bend/types.bend; now write bend/LAWS.bend and bend/payment.bend
```

**4. The function that must be right** (`bend/payment.bend`):

```python
import Base
import ./types.bend as T

def step(state: T.PaymentState, event: T.PaymentEvent) -> T.PaymentState:
  match state:
    case T.Pending{}:
      match event:
        case T.Pay{amt}: T.Paid{amt}
        case T.Refund{}: T.Pending{}
    case T.Paid{+amt}:
      match event:
        case T.Pay{x}: T.Paid{amt}
        case T.Refund{}: T.Refunded{amt}
    case T.Refunded{amt}: T.Refunded{amt}

def replay(events: List<&2, T.PaymentEvent>, state: T.PaymentState) -> T.PaymentState:
  match events:
    case Nil{}: state
    case e <> rest: replay(rest, step(state, e))
```

**5. Laws, each with its proof right under it** (`bend/LAWS.bend`):

```python
import Base
import ./types.bend as T
import ./payment.bend as P

# Once refunded, no later event changes the payment.
law refunded_is_final:
  for +events: List<&2, T.PaymentEvent>
  for +n: Nat
  {P.replay(events, T.Refunded{n}) == T.Refunded{n} : T.PaymentState}

def refunded_is_final(events, n):
  match events:
    case Nil{}: {==}
    case e <> rest: refunded_is_final(rest, n)
```

**6. Build:** `npx bend-ts build`

```
[1] reading TS from src/types.ts: your types, @bend-ts functions and laws
    2 Bend types -> bend/types.bend
[4] proving bend/LAWS.bend with Bend 2.0.41
    ALL PROOFS CHECK (also --verdict, the Lean-proven kernel)
[5] compiling bend/payment.bend with Bend's own compiler
    -> src/bend/payment.mjs
    -> src/bend/payment.gen.ts: step, replay (1 law)
    codecs -> src/bend/types.gen.ts

bend-ts: done. ALL PROOFS CHECK (also --verdict, the Lean-proven kernel).
```

**7. Call it.** `payment.replay` takes and returns your types. Its doc comment shows the Bend
signature and every law proven about it.

```ts
import { payment } from "./bend/payment.gen.js";

payment.replay([{ type: "pay", amountCents: 5 }, { type: "refund" }], { status: "pending" });
// { status: "refunded", amountCents: 5 }
```

[`examples/payments`](../../examples/payments) is a complete app with laws in Bend and in
TypeScript. It has nested objects, dates, optional fields, signed numbers, maps and tuples.

### What goes in, what comes out

- **In:** your TS types. At run time each argument is treated as untrusted and checked
  completely before Bend sees it, so `JSON.parse(body) as Order` is safe to pass.
- **Out:** a fresh value of your TS type. It never shares memory with what you passed in.
- **Bad input:** throws `BridgeError` with the exact path, for example
  `replay(arg 0)[2].amountCents: required field is missing`.
- **A result too big for Bend's numbers** (past 2^48−1): throws `BendRuntimeError`. Bend stops; for Nat and Int it never returns a wrapped or wrong value. `U32` is Bend's 32-bit unsigned number and wraps on overflow, like C's `uint32_t`: use `Nat` when wrapping would be wrong.
- **Guarantee:** if a call returns, the proven Bend function ran on valid inputs, so every
  law proven about it holds for that Bend function on this call. What is proven is the Bend
  code: a TS function you ported to Bend by hand is as faithful as the port, so test it
  against the original.

### The build stops when

| What happened | What you see |
|---|---|
| A law isn't proven, or a change broke a proof | The failing proof step. No TS file is written. |
| A law has no proof at all | `this law has no proof: <name>` |
| TypeScript reports an error in a file bend-ts reads: your types file, a file with a selected function or a helper one calls, or a laws file | Each error, with its file and line, before any law runs. Nothing is written. |
| A TS law fails on your own function | The shrunk counterexample and its seed. Nothing is written. |
| A selected function has no law, a selection rule is broken, or a construct can't be translated | Each one, with where and the fix. Nothing is written. |
| Bend takes more than 30 minutes to check the finished proofs | `Bend took too long to check <file>`. The laws are neither proven nor false. No TS file is written. |
| A TS law is false in a case the generated inputs missed, and Bend shows it | `this law is false: <name> (<file>:<line>)`, the case, and what each side is there. No TS file is written. |
| bend-ts can't find a proof of a TS law | The law, Bend's last output, and the stub to prove by hand. No TS file is written, and the proofs found are kept for the next build. |
| bend-ts's reading or its translation disagrees with your TS | The input, both results, and which of the two is wrong. The TS side is put back as it was. |
| You added a case to a TS type | Bend refuses until your Bend code handles it (`this match doesn't cover …`) |
| You changed TS types but didn't rebuild | `tsc` fails in `types.gen.ts` |
| A type can't cross into Bend | Every such type listed at once, each with a fix. Nothing is written. |

### Types

| TypeScript | Bend | Notes |
|---|---|---|
| `boolean`, `string` | `Bool`, `String` | |
| `Nat` / `U32` / `F32` / `Int` | `Nat` / `U32` / `F32` / `Int` | Plain `number` is an error that asks which. `Int` is a signed whole number from −(2^48−1) to 2^48−1, with arithmetic and proven laws (`import ./int.bend as I`). `U32` wraps on overflow. Nothing can be proven about `F32`. |
| `"a" \| "b"` | one constructor per value | |
| objects, interfaces | a record type | Nested anonymous objects get named types. |
| discriminated unions | one constructor per case | Any tag field: `type`, `kind`, `status`… |
| `string \| Nat`, `Nat \| boolean`, `string \| Nat \| boolean` | one constructor per plain value | Stays a bare value in TypeScript. `typeof` tells the cases apart, so only one number type can be in it. |
| `T[]` | `List<T>` | |
| `T \| null`, `x?: T`, `x?: T \| null` | `Maybe<T>` | Comes back as `null` or a missing field, as your type says (`x?: T \| null` comes back as `null`). A required `T \| null` field that is missing is an error, and so is `null` in an `x?: T` field. |
| `[A, B]` (fixed length) | a generated record | |
| `Record<string, T>`, `Map<string, T>` | Bend `Map<T>` | Comes back as the same JS shape, with its keys in any order. A `Record` takes plain objects only (not a `Set`, `Date` or class instance). |
| `Date` | `Nat` (ms since 1970) | Also takes an ISO date string (`2026-12-20`). Dates before 1970 are rejected. |
| `any`, `unknown`, plain `number`, `bigint`, `Set`, number-keyed maps, optional/rest tuple elements, functions, `Promise`, classes, template literal types, symbols, open generics, untagged unions of objects | | Build error, with a fix for each. |

An exported alias of a map, array, nullable or number type (`type Balances = Record<string, Int>`)
is used inline wherever it appears; only objects, unions of objects or plain values, string literal unions and tuples become
Bend types. A type may refer to itself (`children: TreeNode[]`).

### API

```ts
import { eq, implies, law, throws, type Claim, type Law } from "@bend-bridge/ts"; // laws in TypeScript
import { BridgeError, BendRuntimeError, type Nat, type Int, type U32, type F32 } from "@bend-bridge/ts";
import { build, BuildError, buildProject, checkProject } from "@bend-bridge/ts/generator"; // run a build or a check from code
```

Generated files import the runtime by package name and each other with `.js` extensions
(standard for `"module": "nodenext"`). Set `"importExtension": ".ts"` in `bend-ts.json` if you
run TypeScript directly with `allowImportingTsExtensions`.

The compiled Bend module (`src/bend/payment.mjs`) is JavaScript, so `tsc` with an `outDir` does
not copy it. Copy each generated `.mjs` next to its compiled binding after `tsc`, for example
`cp src/bend/*.mjs dist/bend/`, or run your app from `src` with Bun or `tsx`.

### Limits

- Bend proves **Bend** code. A selected function is translated to Bend, which is what is proven.
  Your app runs your TS; the comparison ties the two on generated inputs, not on all of them.
  A function written in Bend by hand runs as written.
- A def is exposed to TS only if every parameter and its return type have a TS type, and no
  parameter is erased (`-x`) or a template (`~x`). The build lists every def it skipped, and why.
- Bend's compiled JS runs well for business logic. Very large strings and lists are slower than
  plain JS.

## License

MIT
