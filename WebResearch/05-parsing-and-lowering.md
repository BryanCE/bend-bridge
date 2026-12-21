# From TypeScript source to provable functions

Survey and advice, checked 2026-12-21 against Bend 2.0.41 and the working tree of that day. `docs/PROVE-TS.md` holds the plan. This file does not replace it.

This file teaches the compiler techniques that turn ordinary TypeScript into small pure functions a person can read and prove things about, then uses them to review `packages/core/src/lower-host.ts` for `bend-ts`. The IR's shape is in [04](04-shared-verification-irs.md), how a law attaches to a function is in [06](06-attaching-laws-to-code.md), and prior translators are in [ts-to-bend-translation.md](../docs/research/ts-to-bend-translation.md). I point to those files instead of repeating them.

The developer writes the function once, in TypeScript, and the law names that function. Everything here serves that. The Bend below is what the tool generates. A developer should need to see it only when a proof fails, and then it has to look like their code.

How to read the Bend code: `import Base` is left out of every block. I ran every block with Bend 2.0.41. A block that starts with `# refused` is one Bend rejects, shown to make a rule visible. I checked that the TypeScript blocks parse, not that they type-check.

## Summary

1. **The shape is well known.** A place where control flow meets, or a loop, becomes a function. The variables that changed become its parameters. SSA, continuation-passing style and "join points" are three notations for that one idea ([Appel](https://www.cs.princeton.edu/~appel/papers/ssafun.pdf), [Kelsey](https://bernsteinbear.com/assets/img/kelsey-ssa-cps.pdf)).
2. **Copying the code after a branch is exponential, and `lower-host.ts` does it.** Twelve early returns gave 12,327 lines of Bend in [04](04-shared-verification-irs.md) and 16,386 in my version of the test. The same function took 72 lines with join functions and 37 with a catch-all arm.
3. **`lower-host.ts` also produces Bend that Bend rejects in two ordinary cases.** It nests `match` in source order, but Bend allows matches only in parameter order. It prints functions in source order, but Bend needs a function defined before it is used. I reproduced both by calling `lowerFunctions`, which reported no problems.
4. **An early exit from a loop must not be a helper that takes the recursive call as an argument.** Bend's JavaScript evaluates arguments first. That version visits the whole list, and it overflowed the stack at 100,000 items. Passing a `Step` value into the next iteration compiled to a flat loop.
5. **Proofs depend on the order of matches.** Two functions with the same answers and swapped matches needed different proofs. Keep the source's order, and treat a change to it as a breaking change.
6. **A `while` loop does not need an "out of fuel" result.** Fuel plus a proof that it is enough gives a total function. I checked one with `--verdict`.
7. **Name helpers after the source, never by number.** Use `total.for_x`, not `total.loop0`. Otherwise adding a loop above renames the helpers below it and breaks proofs that mention them.
8. **Full A-normal form is wrong for Bend.** Naming every intermediate result puts a `let` before a `match`, which Bend refuses.
9. **Keep reading TypeScript through its own checker.** A grammar alone cannot say which function `step(x)` calls, or whether `a + b` adds numbers or joins strings.

## 1. Words used throughout

- **Syntax tree (AST).** The program as nested nodes: an `if` node holding a condition node and two block nodes.
- **IR (intermediate representation).** A data structure between source and output. `host-ir.ts` is one.
- **Lowering.** Rewriting a program into a form with fewer features. `for...of` becomes recursion.
- **Pure function.** Its result depends only on its arguments, and it changes nothing.
- **Structural recursion.** Each recursive call gets a piece of an argument, found by pattern matching. It must end, because values are finite.
- **Affine.** A variable may be used at most once. Bend's `+x` lifts that limit for plain data.
- **Live variable.** A variable whose current value may still be read later.
- **Free variable.** One used in a function body but defined outside it.
- **Scrutinee.** The value a `match` inspects.
- **Tail position.** Where an expression is the function's result, with nothing left to do after it.

## 2. Getting the source

| Source | What you get | What is missing |
|---|---|---|
| tree-sitter | A syntax tree, even with errors in the file | Which declaration a name means, and every type |
| TypeScript's compiler API | Tree, resolved names, types, narrowing | Nothing we need |
| A language server | Answers about a position: hover text, definition location | A typed tree |

Tree-sitter is "a parser generator tool and an incremental parsing library" that aims to be useful "even in the presence of syntax errors" ([docs](https://tree-sitter.github.io/tree-sitter/)). That tolerance suits an editor. A prover should refuse a file that does not parse. GitHub tried to add name resolution without using each language's compiler, with [stack graphs](https://github.com/github/stack-graphs). The repository is archived, and its README says GitHub no longer supports it.

The language server protocol exchanges positions, ranges and display text ([spec](https://microsoft.github.io/language-server-protocol/specifications/lsp/3.17/specification/)). It is useful for showing our errors in an editor, not for reading functions.

### Why names and types decide it

```ts
import { step as advance } from "./payments.ts";
export const twice = (s: State, e: Event): State => advance(advance(s, e), e);
export const add = (a: Price, b: Price) => a + b;
```

A law about `step` must follow `advance` to `payments.ts#step`. The spelling says nothing. This is also what lets a law be tied to the real function with no second name for it.

In `add`, `Price` may be a number or a string, and `+` means a different thing for each. If it is a number, the tool also has to know which kind: `Nat`, `U32` or `Int`.

TypeScript's checker gives a symbol and a type for a node ([compiler API](https://github.com/microsoft/TypeScript/wiki/Using-the-Compiler-API)). `read-functions.ts` already resolves every name through it. Keep that. Tree-sitter has one possible use here, which is finding `law(` quickly in a watch mode.

## 3. The pipeline and small passes

The usual order, with this repo's names:

```text
parse -> resolve names -> check types      TypeScript
      -> refuse what we can't mean         packages/ts
      -> desugar to host IR                packages/ts
      -> lower, in steps                   packages/core
      -> print Bend                        packages/core
```

**Desugaring** replaces a convenience with a plainer form of the same meaning. `a ?? b` becomes a branch on whether `a` is missing, reading `a` once.

**Nanopass** is a style where each pass does one job, and the language after each pass is written down and enforced. Sarkar, Waddell and Dybvig say compilers built from a few large passes are hard to understand and maintain, and that a pass per task aligns the code with the compiler's logical structure. They warn that when the output grammar of a pass is only documentation, an unhandled case can slip through ([paper](https://gwern.net/doc/cs/lisp/2005-sarkar.pdf)).

In TypeScript the cheap version is one type per stage:

```ts
type Loop = { s: "each"; item: string; body: Surface[] };
type Set = { s: "set"; name: string; value: string };
type Return = { s: "return"; value: string };
type Surface = Loop | Set | Return;   // what the frontend may send
type NoLoops = Set | Return;          // after loops became functions
type NoSets = Return;                 // after assignment became parameters
declare function dropLoops(body: Surface[]): { body: NoLoops[]; helpers: unknown[] };
```

A pass that leaves a loop behind fails `tsc`. Each pass can be tested with a small input and output. Do not build fifteen passes. Section 13 lists five.

### Rewriting or interpreting

Everything above rewrites a program. The alternative is to write an **interpreter** in Bend for the host IR, store the program as data, and prove things about running it.

```bend
type Exp is Data:
  Arg{}
  Lit{n: Nat}
  Add{a: Exp, b: Exp}

def Exp.eval(e: Exp, +arg: Nat) -> Nat:
  match e:
    case Arg{}: arg
    case Lit{n}: n
    case Add{a, b}: Nat.add(Exp.eval(a, arg), Exp.eval(b, arg))

# what the translator would print for: (x) => x + x
def double(+x: Nat) -> Nat:
  Nat.add(x, x)

law same:
  for +x: Nat
  {Exp.eval(Add{Arg{}, Arg{}}, x) == double(x) : Nat}

def same(x):
  {==}
```

Three related ideas:

- **Partial evaluation** runs the parts of a program whose inputs are known and leaves code for the rest. The **first Futamura projection** says that specializing an interpreter to one program gives you a compiled version of that program ([Williams and Perugini](https://www.arxiv.org/pdf/1611.09906)). Above, evaluating `Exp.eval` on the fixed tree leaves `Nat.add(x, x)`.
- **Symbolic execution** runs a program with unknown inputs, recording a formula for each variable. Aeneas gets its functional output this way ([paper](https://arxiv.org/pdf/2206.07185)).
- **Abstract interpretation** runs a program on summaries, such as "this number is at least 1". It fits PROVE-TS.md's tracking of bounds and non-zero values, not the generation of code.

Rewriting should stay the main route, because people have to read the output. The interpreter has two good side jobs. Written in TypeScript, it is a reference for testing: the original, the interpreter and Bend should agree on the same inputs. Written in Bend, a generated `same` law would prove that a printed function matches its own IR. I checked that only for this toy. With loops the interpreter needs fuel, and the proof stops being `{==}`.

## 4. SSA, A-normal form, CPS and join points

### SSA: one name per value

**Static single assignment (SSA)** gives every assignment a fresh name. Where two paths meet, a **phi** picks the value from the path taken.

```ts
export function charge(big: boolean, total: number): number {
  let fee = 0;
  if (big) fee = 3;
  else fee = 1;
  return total + fee;
}
```

```text
entry:  if big goto a else b
a:      fee1 = 3;  goto join
b:      fee2 = 1;  goto join
join:   fee3 = phi(fee1, fee2);  return total + fee3
```

Appel's point is that `join` is a function and `fee3` is its parameter. The left side of a phi is the formal parameter, and each entry on the right is the argument at one call ([paper](https://www.cs.princeton.edu/~appel/papers/ssafun.pdf)). In Bend:

```bend
def charge.after_big(total: Nat, fee: Nat) -> Nat:
  Nat.add(total, fee)

def charge(big: Bool, total: Nat) -> Nat:
  match big:
    case True{}: charge.after_big(total, 3n)
    case False{}: charge.after_big(total, 1n)
```

`total` is a parameter because it is live and Bend helpers sit at the top level. Appel nests the functions so unchanged variables need not be passed. We cannot, so we pass every live variable.

TypeScript is structured, so no phi-placement algorithm is needed. After a branch, the parameters are the locals read later.

### A-normal form: name every intermediate result

**A-normal form (ANF)** requires each complex expression to be bound by a `let` or to be in tail position ([Might](https://matt.might.net/articles/a-normalization/), after [Flanagan et al.](https://doi.org/10.1145/155090.155113)). `f(g(x), h(y))` becomes `a = g(x); b = h(y); f(a, b)`. It fixes evaluation order and lets a value be computed once.

Bend breaks the usual rule:

```bend
# refused: 'xs' can't be matched in this position
def f(xs: List<&2, Nat>, k: Nat) -> Nat:
  a = Nat.mul(k, 2n)
  match xs:
    case Nil{}: a
    case x <> rest: Nat.add(a, x)
```

So name a result only in a straight stretch of code with no match after it. Otherwise pass it to a helper, where it is a parameter. A value used once can stay inline, because Bend is pure. Name it when it is used twice, since Bend runs repeated calls repeatedly.

### CPS: say what happens next

In **continuation-passing style (CPS)**, a function takes an extra argument, the **continuation**, which is a function for "the rest of the program". Kelsey gives translations between CPS and SSA in both directions and calls the correspondence exact, though some CPS programs have no SSA form ([paper](https://bernsteinbear.com/assets/img/kelsey-ssa-cps.pdf)).

```bend
# const y = x > 4 ? x : 0;  return y + extra
def fee.if_big(big: Bool, x: Nat, next: Nat -> Nat) -> Nat:
  match big:
    case True{}: next(x)
    case False{}: next(0n)

def fee(+x: Nat, extra: Nat) -> Nat:
  fee.if_big(Nat.is_gt(x, 4n), x, y => Nat.add(y, extra))
```

Bend accepts this, because each path calls `next` once. A continuation needed on every round of a loop would be called more than once, and Bend forbids that. A proof goal full of `y => ...` is also hard to read. Use CPS to think and named functions in the output.

### Join points: the fix for the exponential copy

A **join point** is code that several branches continue to. Maurer et al. describe the choice. Push the outer code into every branch and it may grow exponentially, or bind it to a name and jump to it. They made join points part of GHC's core language because treating them as ordinary functions let later passes destroy them ([paper](https://www.microsoft.com/en-us/research/wp-content/uploads/2016/11/join-points-pldi17.pdf)).

`lower-host.ts` takes the first choice today: `path` appends the rest of the block to every arm. Early returns are the common case:

```ts
type Method = "card" | "bank" | "gift";
type Zone = "eu" | "uk" | "us";
export function fee(method: Method, zone: Zone): number {
  if (method === "gift") return 0;
  if (zone === "eu") return 2;
  return 5;
}
```

Current output, with the second check printed once for `Card` and again for `Bank`:

```bend
type Method is Data:
  Card{}
  Bank{}
  Gift{}

type Zone is Data:
  Eu{}
  Uk{}
  Us{}

def fee(method: Method, zone: Zone) -> Nat:
  match method:
    case Card{}:
      match zone:
        case Eu{}: 2n
        case Uk{}: 5n
        case Us{}: 5n
    case Bank{}:
      match zone:
        case Eu{}: 2n
        case Uk{}: 5n
        case Us{}: 5n
    case Gift{}: 0n
```

Each further check multiplies again. With a **join function**, the rest exists once:

```bend
type Method is Data:
  Card{}
  Bank{}
  Gift{}

type Zone is Data:
  Eu{}
  Uk{}
  Us{}

def fee.after_method(zone: Zone) -> Nat:
  match zone:
    case Eu{}: 2n
    case Uk{}: 5n
    case Us{}: 5n

def fee(method: Method, zone: Zone) -> Nat:
  match method:
    case Card{}: fee.after_method(zone)
    case Bank{}: fee.after_method(zone)
    case Gift{}: 0n
```

There is a simpler form for this exact shape. Bend accepts a catch-all arm, `_`, so the cases that fall through can share one arm and need no helper:

```bend
type Method is Data:
  Card{}
  Bank{}
  Gift{}

type Zone is Data:
  Eu{}
  Uk{}
  Us{}

def fee(method: Method, zone: Zone) -> Nat:
  match method:
    case Gift{}: 0n
    case _:
      match zone:
        case Eu{}: 2n
        case _: 5n
```

That reads like the TypeScript. Inside `_`, the variable `method` is still usable and can be matched again. I checked both.

Lines of Bend for N early returns over three-case unions, blank lines included:

| Early returns | Today | Join functions | Catch-all arm |
|---|---|---|---|
| 2 | 18 | 12 | 7 |
| 4 | 66 | 24 | 13 |
| 8 | 1,026 | 48 | 25 |
| 12 | 16,386 | 72 | 37 |

"Today" is real `lowerFunctions` output, with five lines of file header. The other two columns come from a script that prints the proposed shape. Both 12-return files pass `--verdict` in about 0.2 s.

Which to use:

| After the branch | Print |
|---|---|
| Nothing falls through, or one constructor does | The rest inline |
| Several constructors fall through with nothing done first | One `_` arm holding the rest |
| Several arms do different work, then continue, as in `charge` | A join function |

An exhaustive `switch` with a `return` in each case should keep one arm per constructor.

## 5. Match order

General compiler texts will not warn you about this part.

**Matches follow the order of binders.** A binder is a parameter, or a field name bound by a pattern. Bend's guide says "Scrutinees follow binder order". From experiments: after you match one binder, you can no longer match any binder to its left. The fields of an opened value take that value's place in the order. After a `let`, an earlier binder cannot be matched.

```ts
type Way = "up" | "down";
export function move(state: Way, event: Way): number {
  if (event === "up") return state === "up" ? 1 : 2;
  return 3;
}
```

A direct translation is refused:

```bend
# refused: 'state' can't be matched in this position
type Way is Data:
  Up{}
  Down{}

def move(state: Way, event: Way) -> Nat:
  match event:
    case Up{}:
      match state:
        case Up{}: 1n
        case Down{}: 2n
    case Down{}: 3n
```

People write `switch (event.type)` first quite naturally, so this will happen. The repair is a helper, where the blocked variable is a fresh parameter:

```bend
type Way is Data:
  Up{}
  Down{}

def move.on_state(state: Way) -> Nat:
  match state:
    case Up{}: 1n
    case Down{}: 2n

def move(state: Way, event: Way) -> Nat:
  match event:
    case Up{}: move.on_state(state)
    case Down{}: 3n
```

**Proofs see the order.** These two functions agree on every input. The same law is `{==}` for the first and needs a case split for the second, because `later` is stuck until `q` is known.

```bend
type U is Data:
  A{}
  B{}

def early(p: U, q: U) -> Nat:
  match p:
    case A{}: 1n
    case B{}:
      match q:
        case A{}: 1n
        case B{}: 2n

def later.on_p(p: U) -> Nat:
  match p:
    case A{}: 1n
    case B{}: 2n

def later(p: U, q: U) -> Nat:
  match q:
    case A{}: 1n
    case B{}: later.on_p(p)

law early_a:
  for q: U
  {early(A{}, q) == 1n : Nat}

def early_a(q):
  {==}

law later_a:
  for q: U
  {later(A{}, q) == 1n : Nat}

def later_a(q):
  match q:
    case A{}: {==}
    case B{}: {==}
```

If the tool writes routine proofs itself, "split on the variables the function matches, in its order, then `{==}`" is the first thing to try.

Maranget's work on compiling patterns into decision trees is about choosing which value to test first, to get small and fast trees ([paper](http://moscova.inria.fr/~maranget/papers/ml05e-maranget.pdf)). Do not use those heuristics here. The developer's order is easier to read, and it does not move when an unrelated case is added.

## 6. Mutation to pure state

### Rebinding and state passing

Assigning to a local makes a new version of it. Straight code gets a new name, a branch passes it to the join function, and a loop passes it to the next iteration.

A function that changes its argument can return the new value, and the caller rebinds it. This is **state passing**.

```ts
type Cart = { total: number; count: number };
function addLine(cart: Cart, cents: number): void {
  cart.total += cents;
  cart.count += 1;
}
```

```bend
type Cart is Data:
  Cart{total: Nat, count: Nat}

def addLine(cart: Cart, cents: Nat) -> Cart:
  match cart:
    case Cart{total, count}: Cart{Nat.add(total, cents), 1n+count}
```

This is right only if nobody else holds the same `cart`. PROVE-TS.md refuses a changed parameter, and that is the right start. If it is allowed later, limit it to private helpers whose every caller passes a fresh local.

### Lean's `do` notation

Ullrich and de Moura gave Lean `let mut`, early `return`, `for`, `break` and `continue`, defined by translation to pure code, with a proof in Lean that the translation keeps the meaning ([paper](https://lean-lang.org/papers/do.pdf)). It is the closest single paper to this project. Two things to take from it:

- Each feature has its own rule. Mutation becomes a state layer and early return becomes an exception layer. Our versions are extra parameters and a `Step` value.
- A variable may be reassigned only in the `do` block that declared it, not inside a nested one. They found no way to carry the change back out that works in general. We should refuse `xs.forEach(x => { total += x })` for the same reason, with the fix "use `for...of`".

Bend's own `do` gives you the failure layer, for `?.` and missing values:

```bend
# if (price === undefined || fee === undefined) return undefined;  return price + fee
def pay(price: Maybe<&2, Nat>, fee: Maybe<&2, Nat>) -> Maybe<&2, Nat>:
  do Maybe<&2, Nat>:
    p : Nat <- price
    f : Nat <- fee
    return Nat.add(p, f)
```

### Nested updates and lenses

A **lens** is a pair: `get` reads a part of a value, and `put` returns the whole with that part replaced. Foster et al. ask two laws of it. Putting back what you got changes nothing, and getting after a put returns what you put ([paper](https://www.cis.upenn.edu/~bcpierce/papers/lenses-toplas-final.pdf)).

```ts
type Addr = { city: string; zip: string };
type User = { name: string; addr: Addr };
export const moveTo = (user: User, city: string): User =>
  ({ ...user, addr: { ...user.addr, city } });
```

```bend
type Addr is Data:
  Addr{city: String, zip: String}

type User is Data:
  User{name: String, addr: Addr}

def moveTo(user: User, city: String) -> User:
  match user:
    case User{name, addr}:
      match addr:
        case Addr{old, zip}: User{name, Addr{city, zip}}
```

Rebuild in place like this for one or two levels. For deeper paths, generate named `User.addr` and `User.set_addr` functions once per type, along with the get-after-put law. I checked that law for this type, and its proof is one match and `{==}`.

### Backward functions

A function can return a reference into its argument, and the caller can write through it. Aeneas translates such a function into its result plus a **backward function**: given the final value written through the reference, it returns the updated originals ([overview](https://github.com/AeneasVerif/aeneas/blob/main/documentation/aeneas-overview.md)).

```ts
type Box = { n: number };
const choose = (b: boolean, x: Box, y: Box): Box => (b ? x : y);
function bump(b: boolean, x: Box, y: Box): void { choose(b, x, y).n += 1; }
```

```bend
# a Box is just its number here
def choose(b: Bool, +x: Nat, +y: Nat) -> Nat & (Nat -> Nat & Nat):
  match b:
    case True{}: (x, z => (z, y))
    case False{}: (y, z => (x, z))

def bump.put_back(r: Nat & (Nat -> Nat & Nat)) -> Nat & Nat:
  match r:
    case (v, back): back(1n+v)

def bump(b: Bool, x: Nat, y: Nat) -> Nat & Nat:
  bump.put_back(choose(b, x, y))
```

It is sound in Aeneas because Rust's types prove that `x` and `y` are different memory. TypeScript has no such proof. `bump(true, p, p)` is legal, and this model gets it wrong. Refuse this form in `bend-ts`.

### Fresh locals: when is mutation safe?

Two names **alias** when they refer to the same object. A value **escapes** when something outside the function can still reach it. Choi et al. define escape by lifetime: the object may outlive the call ([paper](https://doi.org/10.1145/320384.320387)). Full escape analysis builds a graph of assignments between variables and searches it.

You do not need that machinery. A conservative check is enough, because refusing is always safe. Accept a change to `x` when all of these hold:

1. `x` was initialized in this function with a new container: a literal, or a copy such as `[...xs]`.
2. Before the change, `x` was not stored in another value, assigned to another name, captured by a function, or passed to a call we do not translate.
3. The change is to `x` itself. If it is deeper, every container on the path is new too.

The third rule catches this:

```ts
type Ledger = { balances: Record<string, number>; note: string };
export function credit(ledger: Ledger, who: string): Ledger {
  const next = { ...ledger };       // new outer object
  next.note = "credited";           // fine
  next.balances[who] = 1;           // changes the caller's balances: refuse
  return next;
}
```

## 7. Loops to recursion

### The basic shape

The **loop-carried variables** are the locals the body assigns that the next iteration, or the code after the loop, reads.

```ts
export function total(xs: number[]): number {
  let sum = 0;
  for (const x of xs) sum += x;
  return sum;
}
```

```bend
def total.for_x(xs: List<&2, Nat>, sum: Nat) -> Nat:
  match xs:
    case Nil{}: sum
    case x <> rest: total.for_x(rest, Nat.add(sum, x))

def total(xs: List<&2, Nat>) -> Nat:
  total.for_x(xs, 0n)
```

The list comes first because Bend reads arguments left to right and needs the shrinking one before any that change.

`sum` is an **accumulator**. A law about `total` usually needs a stronger law about `total.for_x` for any starting value. That is the **loop invariant** in a functional setting. Here is one in full:

```bend
def total.for_x(xs: List<&2, Nat>, sum: Nat) -> Nat:
  match xs:
    case Nil{}: sum
    case x <> rest: total.for_x(rest, Nat.add(sum, x))

law add_assoc:
  for a: Nat
  for +b: Nat
  for +c: Nat
  {Nat.add(Nat.add(a, b), c) == Nat.add(a, Nat.add(b, c)) : Nat}

def add_assoc(a, b, c):
  match a:
    case 0n: {==}
    case 1n+p:
      %add_assoc(p, b, c) : {1n+Nat.add(Nat.add(p, b), c) == 1n+_ : Nat}
      {==}

# starting from a + b is the same as adding a at the end
law sum_moves_out:
  for +xs: List<&2, Nat>
  for +a: Nat
  for +b: Nat
  {total.for_x(xs, Nat.add(a, b)) == Nat.add(a, total.for_x(xs, b)) : Nat}

def sum_moves_out(xs, a, b):
  match xs:
    case Nil{}: {==}
    case x <> rest:
      %Equal.sym(Nat, Nat.add(Nat.add(a, b), x), Nat.add(a, Nat.add(b, x)), add_assoc(a, b, x)) : {total.for_x(rest, _) == Nat.add(a, total.for_x(rest, Nat.add(b, x))) : Nat}
      sum_moves_out(rest, a, Nat.add(b, x))
```

No TypeScript developer should have to write that. Its form depends only on the loop being "add something to an accumulator", so it is a good candidate for a generated proof. It also names the helper, which is why helper names and parameter order must be stable.

### Early exit: the trap

```ts
export function firstOver(xs: number[], limit: number): number {
  let seen = 0;
  for (const x of xs) {
    if (x > limit) return x;
    seen += 1;
  }
  return seen;
}
```

The condition is a computed value, so Bend needs a helper to match on it. The obvious translation hands that helper the rest of the loop:

```bend
def firstOver.pick(over: Bool, x: Nat, rest_of_loop: Nat) -> Nat:
  match over:
    case True{}: x
    case False{}: rest_of_loop

# correct, but always visits the whole list
def firstOver.for_x(xs: List<&2, Nat>, seen: Nat, +limit: Nat) -> Nat:
  match xs:
    case Nil{}: seen
    case +x <> rest: firstOver.pick(Nat.is_gt(x, limit), x, firstOver.for_x(rest, 1n+seen, limit))
```

It gives the right answers and runs badly. A function of this shape compiled to JavaScript that computes the recursive call before calling `pick`. On a 100,000-item list whose first item matched, both Bun and Node threw `RangeError: Maximum call stack size exceeded`. The helper cannot call the loop itself, since that is mutual recursion, which Bend forbids.

The fix is to make the body a separate function that returns what to do next, and let the next iteration look at it:

```bend
type Step<-S: Data, -R: Data> is Data:
  Continue{state: S}
  Return{value: R}

def firstOver.body(over: Bool, x: Nat, seen: Nat) -> Step<Nat, Nat>:
  match over:
    case True{}: Return{x}
    case False{}: Continue{1n+seen}

def firstOver.for_x(xs: List<&2, Nat>, step: Step<Nat, Nat>, +limit: Nat) -> Nat:
  match xs step:
    case _ Return{v}: v
    case Nil{} Continue{seen}: seen
    case +x <> rest Continue{seen}: firstOver.for_x(rest, firstOver.body(Nat.is_gt(x, limit), x, seen), limit)

def firstOver(xs: List<&2, Nat>, limit: Nat) -> Nat:
  firstOver.for_x(xs, Continue{0n}, limit)
```

The recursive call is now in tail position. A function of this shape compiled to a `for (;;)` loop and handled the 100,000-item list. The list still comes first. Putting `step` first is refused, because it changes and does not shrink.

The body is not recursive, so laws about one iteration can be stated alone. Use this shape for any loop with an exit:

- `continue` is `Continue` with the current state.
- `break` is a third case, `Break{state}`. The code after the loop runs on it.
- A loop with no exit does not need `Step`.

### Nested loops

The inner loop returns a `Step` when the body can leave the outer one.

```ts
export function findPair(xs: number[], ys: number[], want: number): number {
  for (const x of xs) for (const y of ys) if (x + y === want) return x;
  return 0;
}
```

```bend
type Step<-S: Data, -R: Data> is Data:
  Continue{state: S}
  Return{value: R}

def findPair.body(hit: Bool, x: Nat) -> Step<Unit, Nat>:
  match hit:
    case True{}: Return{x}
    case False{}: Continue{Unit{}}

def findPair.for_y(ys: List<&2, Nat>, step: Step<Unit, Nat>, +x: Nat, +want: Nat) -> Step<Unit, Nat>:
  match ys step:
    case _ Return{v}: Return{v}
    case Nil{} Continue{s}: Continue{s}
    case y <> rest Continue{s}: findPair.for_y(rest, findPair.body(Nat.is_eq(Nat.add(x, y), want), x), x, want)

def findPair.for_x(xs: List<&2, Nat>, step: Step<Unit, Nat>, +ys: List<&2, Nat>, +want: Nat) -> Nat:
  match xs step:
    case _ Return{v}: v
    case Nil{} Continue{s}: 0n
    case x <> rest Continue{s}: findPair.for_x(rest, findPair.for_y(ys, Continue{s}, x, want), ys, want)

def findPair(xs: List<&2, Nat>, ys: List<&2, Nat>, want: Nat) -> Nat:
  findPair.for_x(xs, Continue{Unit{}}, ys, want)
```

Inner functions are printed first, since Bend needs a function before its use.

### Counted loops

For `for (let i = 0; i < n; i++) sum += i`, recurse on how many rounds are left and carry `i` upward:

```bend
def sumTo.for_i(left: Nat, +i: Nat, sum: Nat) -> Nat:
  match left:
    case 0n: sum
    case 1n+rest: sumTo.for_i(rest, 1n+i, Nat.add(sum, i))

def sumTo(n: Nat) -> Nat:
  sumTo.for_i(n, 0n, 0n)
```

`left` starts at `n - start`, which must not be negative. This holds only if the body changes neither `i` nor the bound. `i < xs.length` is read again each round, so a body that pushes to `xs` must be refused.

### While loops: fuel and measures

Some loops shrink nothing you can match on. Then you need a **decreasing measure**: a natural number that gets smaller every round. **Well-founded recursion** is recursion justified by such a measure and not by the shape of the data.

A structurally recursive language can encode it with **fuel**, an extra number that shrinks by one each round. Software Foundations builds an evaluator this way, then returns an option so that "ran out" is visible ([chapter](https://softwarefoundations.cis.upenn.edu/lf-current/ImpCEvalFun.html)):

```bend
# while (b !== 0) { [a, b] = [b, a % b] }  return a
def gcd.while_b(fuel: Nat, +a: Nat, +b: Nat) -> Maybe<&2, Nat>:
  match fuel b:
    case _ 0n: Some{a}
    case 0n 1n+p: None{}
    case 1n+rest 1n+p: gcd.while_b(rest, 1n+p, Nat.mod(a, 1n+p))

def gcd(a: Nat, +b: Nat) -> Maybe<&2, Nat>:
  gcd.while_b(1n+b, a, b)
```

Now every law about `gcd` has to deal with `None`. You can avoid that by also passing a proof that the fuel is enough. The empty case is then impossible, and the result type stays plain:

```bend
def Le(a: Nat, b: Nat) -> Type:
  match a b:
    case 0n _: Unit
    case 1n+p 0n: Empty
    case 1n+p 1n+q: Le(p, q)

def le_refl(n: Nat) -> Le(n, n):
  match n:
    case 0n: Unit{}
    case 1n+p: le_refl(p)

def le_down(a: Nat, b: Nat, h: Le(1n+a, b)) -> Le(a, b):
  match a b:
    case 0n _: Unit{}
    case 1n+p 0n:
      match h:
    case 1n+p 1n+q: le_down(p, q, h)

# while (n >= 2) { n = n - 2; k = k + 1 }  return k
def half.while_n(fuel: Nat, n: Nat, k: Nat, ok: Le(n, fuel)) -> Nat:
  match fuel n:
    case _ 0n: k
    case _ 1n: k
    case 0n 1n+1n+p:
      match ok:
    case 1n++f 1n+1n++p: half.while_n(f, p, 1n+k, le_down(p, f, ok))

def half(+n: Nat) -> Nat:
  half.while_n(n, n, 0n, le_refl(n))
```

`match ok:` with no cases tells Bend this point cannot be reached. The file passes `--verdict`. Bend refused an erased proof here, so `ok` is passed at run time, which costs a little.

Leroy recommends a related method in Coq: recurse on a proof that the argument is **accessible**, meaning every chain of smaller values from it ends ([paper](https://xavierleroy.org/publi/wf-recursion.pdf)). I did not try it in Bend. Whatever the encoding, prefer structural recursion where it exists. Lean's manual says functions defined by well-founded recursion are not necessarily equal to their results by computation alone, so proofs lose the easy steps ([manual](https://lean-lang.org/doc/reference/latest/Definitions/Recursive-Definitions/)).

### Loops as folds

A **fold** walks a list and combines items into one value. `map` and `filter` are folds that build a list. Meijer, Fokkinga and Paterson studied such recursion patterns because each comes with general laws ([paper](https://maartenfokkinga.github.io/utwente/mmf91m.pdf)).

```bend
def total(xs: List<&2, Nat>) -> Nat:
  List.foldl(~&2, ~Nat, ~Nat, ~(sum => x => Nat.add(sum, x)), xs, 0n)
```

A `for...of` without an exit could be printed this way if its body used no outer locals. I would not. The recursive form reads closer to the source, handles captured variables, and is what induction proofs open up. Recognizing loops as `map` or `filter` means keeping rules for many code patterns, a weakness Casper's authors see in rule-based translators ([paper](https://arxiv.org/pdf/1801.09802)). When the developer writes `.map` or `.reduce`, keep that structure. Do not try to discover it.

## 8. Rebuilding control flow: not needed

Some tools start from a **control-flow graph**, where code is blocks joined by jumps, and must rebuild `if`s and loops from it. Relooper, Stackifier and Ramsey's one-pass translation do that job ([Ramsey](https://www.cs.tufts.edu/~nr/pubs/relooper.pdf) compares them). TypeScript's syntax tree already has the structure and the names, so `bend-ts` needs none of them. Never read compiled JavaScript or a graph when the tree is available. The jumps TypeScript has are `break`, `continue`, labels and `switch` fallthrough. `Step` covers the first two, the frontend already expands fallthrough, and labels can be refused.

## 9. Closures and generics

A **closure** is a function value plus the locals it captured. Bend calls a closure at most once, and a template argument may not capture a local:

```bend
# refused: a template applied to closed ~ arguments (fee is a variable here)
def addFee(xs: List<Nat>, fee: Nat) -> List<Nat>:
  List.map(~Nat, ~Nat, ~(x => Nat.add(x, fee)), xs)
```

Three techniques remove closures.

**Specialization** makes a copy of `map` for this callback, with its captured locals as parameters. It is the right default for `xs.map(x => x + fee)`:

```bend
def addFee.map_x(xs: List<&2, Nat>, +fee: Nat) -> List<&2, Nat>:
  match xs:
    case Nil{}: Nil{}
    case x <> rest: Nat.add(x, fee) <> addFee.map_x(rest, fee)
```

The recursive call is not in tail position, so a very long list may exhaust the JavaScript stack. An accumulator and one reverse avoids that but is harder to prove things about. Decide this with a measurement on real list sizes.

**Lambda lifting** moves a local function to the top level and turns its free variables into parameters ([Johnsson](https://doi.org/10.1007/3-540-15975-4_37)). Use it for `const withFee = (x: number) => x + fee` when `withFee` is only called directly.

**Defunctionalization** replaces function values with data naming which function was meant, plus one `apply` function. Danvy and Nielsen describe it as replacing function types by an enumeration of the program's function abstractions ([paper](https://www.brics.dk/RS/01/23/)). It fits a choice made at run time:

```ts
export const rule = (flat: boolean, fee: number) =>
  flat ? (x: number) => x + fee : (x: number) => x + x;
```

```bend
type Rule is Data:
  Flat{fee: Nat}
  Twice{}

def Rule.apply(rule: Rule, +x: Nat) -> Nat:
  match rule:
    case Flat{fee}: Nat.add(x, fee)
    case Twice{}: Nat.add(x, x)
```

It needs every possible function to be visible, so refuse it at an exported boundary. Add it only when a real function needs it.

### Generics

**Monomorphization** emits one copy per concrete type. **Dictionary passing** emits one copy that takes the type's operations as an argument.

```ts
export function last<T>(xs: T[], fallback: T): T {
  for (const x of xs) fallback = x;
  return fallback;
}
```

Bend can express the generic version directly, because this code never looks inside a `T`:

```bend
def last.for_x(-A: Data, xs: List<&2, A>, fallback: A) -> A:
  match xs:
    case Nil{}: fallback
    case x <> rest: last.for_x(A, rest, x)
```

For code that needs an operation on `T`, such as `maxBy(xs, lt)`, a template is a dictionary fixed at compile time:

```bend
def maxBy(~lt: Nat -> Nat -> Bool, xs: List<&2, Nat>, +best: Nat) -> Nat:
  match xs:
    case Nil{}: best
    case +x <> rest: maxBy(~lt, rest, Bool.pick(Nat, lt(best, x), x, best))

def main() -> Nat:
  maxBy(~(a => b => Nat.is_lt(a, b)), [3n, 8n, 2n], 0n)
```

Start with one copy per concrete use, as PROVE-TS.md and [04](04-shared-verification-irs.md) say. The output is plain and the number kinds are known. A law then covers `last` at those types only, and the report must say so.

## 10. Affine targets

A plain Bend variable may be used once per path. `x + x` uses it twice, so `x` must be `+x`, and its type must be `Data`.

```bend
def double(+x: Nat) -> Nat:
  Nat.add(x, x)
```

Two match arms are separate paths, so the count is the maximum over arms and the sum within an expression. `usesOf` in `bend-term.ts` does this. Keep counting last, next to the printer. Every earlier pass changes how often names occur, so a mark placed early would be wrong by the time it is printed.

If a type is not `Data`, such as Bend's `Array` or a function, `+` cannot fix a second use. bend-bridge's generated types are all `Data`, so this cannot happen today.

## 11. Keeping output readable and stable

Proofs refer to functions by name, unfold them, and match in the same order they do. A small change in the source should therefore change little in the output. Ringer et al. survey the maintenance of large proofs as a field of its own ([QED at Large](https://arxiv.org/abs/2003.06458)). Dafny's docs describe proofs that fail after a small change, and advise small explicit lemmas ([Dafny](https://dafny.org/latest/VerificationOptimization/VerificationOptimization)).

The rules I would adopt:

1. **Name helpers from the source.** `f.for_x` for a loop over `x`, `f.while_b`, `f.after_method` for the code after a branch on `method`, `f.on_state` for a match moved because of binder order. When two clash, add the enclosing name: `f.for_x.for_y`. Fall back to a number only between true twins, counted inside their own parent.
2. **Fix the parameter order.** Shrinking argument, `step`, carried locals in declaration order, then unchanged locals in declaration order.
3. **Choose shapes by structure, not size.** A rule such as "copy if under 20 nodes" flips the output when one line is added. Section 4's table flips only when the structure changes.
4. **Keep names the developer wrote.** The current `event_amountCents` for an opened field is good.
5. **Print the same input the same way.** No hash or map order in names or layout.
6. **Say what may be relied on.** Developer laws name exported TypeScript functions only. A generated or hand-written invariant may name a loop helper. Nothing should name an `after_` or `on_` helper.

Take `total` and add a second loop above the first. `total.for_x` keeps its name. Under numbering, `loop0` would become `loop1`, and the proof about `loop0` would now be about another loop.

Adding a carried local does change `total.for_x`'s parameters, and its invariant breaks. That is honest, since the loop's state changed. The build should say "the loop over `x` in `total` now also carries `count`" before it shows any Bend error.

**Source maps** link positions in generated text to the original. The standard record holds a generated position, an original position and an optional name ([ECMA-426](https://tc39.es/ecma426/)). We need them for errors, not for a debugger, so a side table is enough:

```text
payments-ts.bend:14-17  total.for_x  case x <> rest   src/pay.ts:8:3-8:31  "for...of"
```

This table is what lets a failed proof point at a TypeScript line. Do not print line numbers into the Bend file. Every edit above a function would then change it.

## 12. Refusing well

Refusal is a normal result while the subset is small, so it is much of what users see. Rust's compiler guide advises small spans that still show the problem, plain wording, suggestions marked with how safe they are, and one message per error ([guide](https://rustc-dev-guide.rust-lang.org/diagnostics.html)).

```text
src/ledger.ts:5:3  this changes the caller's data
  5 |   next.balances[who] = 1;
    |   ^^^^^^^^^^^^^^^^^^^^^^
  `next` is a new object, but `next.balances` is still the one inside `ledger` (copied at line 3)
  fix: next.balances = { ...next.balances, [who]: 1 }
```

What makes a message good here:

- It uses TypeScript's words. "Bend matches must follow binder order" is our problem, never the user's.
- It shows the second place when the reason is elsewhere.
- Its fix is code to paste, when we know it is right.
- It stays quiet about consequences. After one bad expression, mark it and report nothing that depends on it. `lower-host.ts` does this with `HOLE`. But one missing `return` gives one message per arm, three in the repo's own test.
- It separates four causes: not translated yet, can never be translated, ambiguous, and a bug in our translator. Bend rejecting generated code is always the last one.

## 13. What this means for bend-bridge

### Keep

- Types and names resolved by TypeScript's checker, and a structured IR.
- `Scope` with its `plain` and `case` bindings. Knowing a variable's case and skipping a second match on it keeps output short.
- A matched value rebuilt from its fields.
- Use counting in `bend-term.ts`.
- Problems collected, not thrown, with where, why and fix.
- `Tail` separate from `Expr`. An `Expr` cannot hold a match, so `tsc` rejects a misplaced one.

### Change, in this order

**1. Stop copying the code after a branch.** In `block`, `path` appends `rest` to every arm. Use section 4's table:

- Constructors that no arm lists and that fall through share one `_` arm. This alone fixes early returns, and the output has the TypeScript's shape. `Arm` in `bend-term.ts` needs a catch-all form. `Scope` needs a third state, "one of these remaining cases", so a later branch on the same variable knows what is left.
- When several arms do work and then continue, emit `f.after_x(live...)`. `block` must then be able to add helper defs as well as return a tail.

**2. Respect match order.** I gave `lowerFunctions` a branch on the second parameter with a branch on the first inside it. It reported no problems, and Bend rejected the output. Keep an ordered list of the binders that can still be matched. Opening one removes everything to its left and puts its fields in its place. A `let` removes everything before it. When a scrutinee is not in the list, emit `f.on_x` with that scrutinee as the first parameter. `result`, which opens records for field reads, needs the same check.

Changes 1 and 2 share one operation: "make a top-level function from these statements and their live variables". Write it once. Loops use it too.

**3. Sort functions before printing.** I gave it `f` calling `g`, with `f` first. Again no problems, and Bend answered `expected : a def whose body is implemented before the def is used`. Any file with its helpers at the bottom hits this. Order functions by their calls, keeping source order between unrelated ones. On a cycle, refuse and show it: `isEven -> isOdd -> isEven`.

**4. Print `True{}` and `False{}`.** `literal` prints `True`, which Bend rejects as an undefined name. [01](01-bend2-as-target.md) found this, and I confirmed it.

**5. Give locals unique ids in the IR.** `var.name` is a string, and an inner `x` may shadow an outer one. Once locals exist, two variables will share a name. Use an id for identity and keep the name for printing.

**6. Let `field.of` and `branch.on` be values.** `order.customer.name` cannot be written today. 04 lists the other IR changes.

**7. Report one problem per cause.** Drop repeats with the same position and message.

### Add, in this order

1. `const`, `let` and assignment, by keeping each local's current value in `Scope`. Section 4 says when to print a Bend `let`.
2. `if` on a boolean. The condition is computed, so it becomes a helper whose first parameter is the `Bool`. Change 2's operation provides it.
3. `for...of` and counted loops, without exits.
4. `break`, `continue` and `return` in loops, through `Step`, in the form where the next iteration looks at it. Add a test that runs a 100,000-item list, so nobody brings back the eager form.
5. Callbacks to `map`, `filter` and similar, by specialization.
6. The fresh-local check and in-place updates.
7. `while` with a measure, using fuel plus a proof.
8. Defunctionalization, only when a real function needs it.

### The passes

| Pass | Work | After it, there is no |
|---|---|---|
| Check | Names, types, call cycles, unsafe mutation | function we would have to refuse later |
| Loops | To functions plus `Step` | loop, `break`, `continue` |
| Locals | To values and parameters | assignment |
| Branches | To one-level matches, `_` arms, join and reorder helpers | branch on a computed or blocked value |
| Print | To Bend text plus the position table | |

Today's file does the branch and field work in one walk of about 230 lines. That is fine for `step`. Split it when loops arrive, not before.

### Tests worth adding

- Send every fixture through Bend, not only a text comparison. That would catch changes 2, 3 and 4.
- Twelve early returns in a row, with a limit on output lines.
- Generate random small host IR programs. Core must either refuse them or produce Bend that checks.
- Stability: take a fixture, make an unrelated edit, and assert that the other functions print identically.

## Reading list, in order

1. Appel, [SSA is Functional Programming](https://www.cs.princeton.edu/~appel/papers/ssafun.pdf). Four pages. Read it first.
2. Might, [A-normalization](https://matt.might.net/articles/a-normalization/). Short, with code.
3. Maurer et al., [Compiling without Continuations](https://www.microsoft.com/en-us/research/wp-content/uploads/2016/11/join-points-pldi17.pdf), the introduction. It explains the copying problem in our code.
4. Ullrich and de Moura, ['do' Unchained](https://lean-lang.org/papers/do.pdf), sections 1 to 4. This is almost our problem.
5. Sarkar, Waddell and Dybvig, [A Nanopass Framework for Compiler Education](https://gwern.net/doc/cs/lisp/2005-sarkar.pdf). How to organize the code.
6. The Aeneas [overview](https://github.com/AeneasVerif/aeneas/blob/main/documentation/aeneas-overview.md). Loops, mutation and proofs in one real tool.
7. Software Foundations, [ImpCEvalFun](https://softwarefoundations.cis.upenn.edu/lf-current/ImpCEvalFun.html), then Leroy's [note on well-founded recursion](https://xavierleroy.org/publi/wf-recursion.pdf), before `while`.
8. Danvy and Nielsen, [Defunctionalization at Work](https://www.brics.dk/RS/01/23/), when closures come up.

## Open questions

1. Are proofs through `Step` loops pleasant in practice? I proved small facts, not a full invariant for a loop with an exit. Try `replay` first.
2. Which loop invariants can the tool write itself? "Add to an accumulator" looks regular enough. I wrote that one by hand.
3. Can the "fuel is enough" proof be generated for common measures such as `hi - lo`? I wrote the one for `n - 2` by hand.
4. Should an overflowed JavaScript stack become a `BendRuntimeError`? PROVE-TS.md says other throws pass through unchanged, so a `RangeError` would reach the app. I did not test the generated binding.
5. Would a Bend `same` law, comparing an IR interpreter with the printed function, stay cheap for real functions? If so, core's lowering would no longer have to be trusted.

## Contradictions with current docs

- **PROVE-TS.md, "Loops".** It names loops `f.loop0`, which changes under edits, while the same document asks for stable helper names. It also says exits return a `Step` without saying who inspects it. That detail decides whether early exit works.
- **PROVE-TS.md, "Early return".** It copies up to a size limit, then uses a continuation function. I recommend a rule based on structure, with `_` arms first. The code has no limit at all.
- **PROVE-TS.md and language-neutral-bridge.md, ANF.** The second says every argument becomes a variable or literal. Bend refuses the resulting `let` before a `match`.
- **PROVE-TS.md and ts-to-bend-translation.md, match rules.** They say `match` takes only parameters or bound names. They do not say that matches must follow binder order, or that functions must be printed before their callers.
- **language-neutral-bridge.md, open question on default arms.** Answered: Bend accepts `_`.

## What I checked, and how

- Run locally on Bend 2.0.41: every Bend block, the two `lowerFunctions` failures, the line counts and times, and the stack overflow. Every accepted block also passed `--verdict`.
- Searched as extracted text, reading the relevant passages and not every page: Appel, Kelsey, Ullrich and de Moura, Maurer, Ramsey, Sarkar, Danvy, Maranget, Foster, Meijer, Leroy, Casper, Aeneas, Williams and Perugini.
- From abstracts, summaries or secondary sources only: Flanagan et al. (the text extracted badly, so the definition comes from Might), Johnsson, Choi et al., and QED at Large.
- Unverified: the exact stack limit for `map`-shaped recursion, and the cost of passing `ok` at run time.

## Sources

Papers: [Appel 1998](https://www.cs.princeton.edu/~appel/papers/ssafun.pdf), [Kelsey 1995](https://bernsteinbear.com/assets/img/kelsey-ssa-cps.pdf), [Flanagan et al. 1993](https://doi.org/10.1145/155090.155113), [Maurer et al. 2017](https://www.microsoft.com/en-us/research/wp-content/uploads/2016/11/join-points-pldi17.pdf), [Ullrich and de Moura 2022](https://lean-lang.org/papers/do.pdf), [Sarkar et al. 2005](https://gwern.net/doc/cs/lisp/2005-sarkar.pdf), [Aeneas 2022](https://arxiv.org/pdf/2206.07185), [Foster et al. 2007](https://www.cis.upenn.edu/~bcpierce/papers/lenses-toplas-final.pdf), [Choi et al. 1999](https://doi.org/10.1145/320384.320387), [Leroy](https://xavierleroy.org/publi/wf-recursion.pdf), [Meijer et al.](https://maartenfokkinga.github.io/utwente/mmf91m.pdf), [Casper](https://arxiv.org/pdf/1801.09802), [Ramsey 2022](https://www.cs.tufts.edu/~nr/pubs/relooper.pdf), [Maranget 2008](http://moscova.inria.fr/~maranget/papers/ml05e-maranget.pdf), [Danvy and Nielsen 2001](https://www.brics.dk/RS/01/23/), [Johnsson 1985](https://doi.org/10.1007/3-540-15975-4_37), [Williams and Perugini](https://www.arxiv.org/pdf/1611.09906), [Ringer et al. 2020](https://arxiv.org/abs/2003.06458).

Docs and code: [tree-sitter](https://tree-sitter.github.io/tree-sitter/), [stack graphs](https://github.com/github/stack-graphs), [LSP 3.17](https://microsoft.github.io/language-server-protocol/specifications/lsp/3.17/specification/), [TypeScript compiler API](https://github.com/microsoft/TypeScript/wiki/Using-the-Compiler-API), [Might on ANF](https://matt.might.net/articles/a-normalization/), [Aeneas overview](https://github.com/AeneasVerif/aeneas/blob/main/documentation/aeneas-overview.md), [Lean recursion](https://lean-lang.org/doc/reference/latest/Definitions/Recursive-Definitions/), [Software Foundations](https://softwarefoundations.cis.upenn.edu/lf-current/ImpCEvalFun.html), [rustc diagnostics](https://rustc-dev-guide.rust-lang.org/diagnostics.html), [Dafny optimization](https://dafny.org/latest/VerificationOptimization/VerificationOptimization), [ECMA-426](https://tc39.es/ecma426/), and the Bend guide (`bend guide`).
