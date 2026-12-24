# The compiler

bend-bridge is a compiler with many front ends and one core. A front end turns one language's source into the **source form**. The core turns that into Bend,
finds the proofs and has Bend check them. The core is the same for TypeScript, Go, Java and any other language.

```
TypeScript reader ─┐
Go reader ─────────┼─> source form ─> core passes ─> Bend ─> proof search ─> Bend's checker
Java reader ───────┘
```

The evidence behind each technique is in [research/compiler-techniques.md](research/compiler-techniques.md).

## The rule that keeps it shared

A front end **states** what the source says. The core **decides** what follows from it.

| A front end does | A front end never does |
|---|---|
| Parse, with the language's own compiler | Track which value a variable holds |
| Resolve every name and type | Work out what a test, an early return or a `switch` shows |
| Pick the operation with the source's exact meaning (`int32` addition that wraps, exact addition) | Decide whether a subtraction, division or index is safe |
| Refuse what the source form has no way to say | Refuse a program because of its control flow |
| Run the original function for the comparison | Follow copies, aliases or changes in place |

Logic of the second column found in a front end is a bug, and its fix is in the core. Every pass is tested on TypeScript and Go cases from [cases/](../cases/).

## The forms

**1. Source form.** Data with a version number, and no code: a front end in any language writes it as JSON. It has declared types, functions and laws. A function is
nested statements over mutable variables: `let`, `set` of a variable or of a place in one, `if`, `switch`, `each`, `count`, `while`, `break` and `continue` with
the loop they are for, `return`, `throw`. Every expression has a type and a source position.

- An operation that has no answer for some inputs is written with what the source does there: `throws`, or `never` where the source's meaning can't be kept. Division by zero, an index past the end, a
  missing key and a number out of range are all of this kind.
- `known(value, case)` is how a front end passes on what its own type checker narrowed: the value, used as that case. The core has to show it from the tests around
  it. Where it can't, that is an operation with no answer for the other cases, handled as above.
- Nothing in it belongs to one language. How a host spells a value (`null` or a missing key, a record or a `Map`) is in the front end's own table for its codecs.

**2. Block form.** Every name is bound once and never changes. Terms: `let`, `match`, `if`, `loop` with parameters, `block` with parameters (a join point), `jump`, `return`. It keeps nesting and
loops, so recursion always has an argument that gets smaller.

**3. Defs.** Bend functions, each with its role, the parameter it matches first, and which parameters change from round to round. The proof search reads those marks, never a name.

## The passes

| Pass | From | To | Checked after it |
|---|---|---|---|
| 1. Outcomes | source | source with no `throw` | no call that can throw is unhandled |
| 2. Places | source | source where only whole variables are set | a value changed in place has no other live name |
| 3. Name (SSA) | source | block | one binding per name, every use under it, jumps match their blocks |
| 4. Know (data flow) | block | block with facts at each point | every fact holds on every input the build runs; every partial operation has the fact it needs |
| 5. Tidy | block | block with no dead arm, dead parameter or parameter that is always one value | as 3 |
| 6. Copy or share | block | block with small blocks copied into their jumps | as 3; the size grows with the source, not with the number of paths |
| 7. Recur | block | block where loops are recursion on a named argument | no recursion through two blocks |
| 8. Order | block | block where each `match` is on a parameter, in order | no computed value is matched |
| 9. Lift | block | defs | every def is closed and written before its first use |

Rules for every pass:

- One function from one form to the next, in one file, with no state shared between passes.
- Each form has one checker and one interpreter. In every build the checker runs after each pass, and the interpreter runs each form on the build's inputs. The first pass whose results differ is
  the one with the bug, and the build says so.
- Facts belong to a point in the program, not to a variable, since many relate two values (`a >= b`, "the map has this key").
- An arm is dead only by a fact pass 4 recorded. A dead arm is never given a made-up value unless Bend needs one there, and the interpreter stops if it is ever reached.
- What a pass can't do is refused with the source position, the reason and the fix. Nothing is dropped without a message.

## What a language needs

1. A reader, written in whatever language gives it the real compiler's syntax tree and types.
2. An SDK: how a developer writes laws and marks functions.
3. A runner that calls the original functions on the inputs the core gives, for the comparison.
4. Its cases under `cases/<language>`.
