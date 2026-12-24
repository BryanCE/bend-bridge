# Compiler techniques for the middle of bend-ts

Research only: not a task, a decision or a direction. The plan is docs/PROVE-TS.md, and it wins.

This covers the step between a frontend's host IR and the Bend text: what the compiler texts do there, which of
our bugs each technique ends, and what changes when the target is a pure, total language.
`WebResearch/05` explains SSA, ANF, CPS and join points from the beginning, and `WebResearch/04` covers how small
the IR should be. This file starts where they stop.

Line numbers are of the working tree on top of commit `9a355ff`. "Inferred" marks a conclusion of mine that no
source states. The Bend in the worked example follows the shapes bend-ts prints today, but no Bend checker has
read it.

## What the reading comes to

1. **Most of the parts are here already, in the wrong order.** Lowering's `Scope` maps each host variable to its
   current Bend name (`lower/scope.ts:35`). That is the "current definition" table of
   [Braun et al.](https://c9x.me/compile/bib/braun13cc.pdf), section 2.1, so lowering is an SSA construction.
   But `opened` and `direct` (`host-ir.ts:687` and `785`) run before it, on names that can still change. The copy
   bug is in that gap.
2. **Two analyses are proper data-flow analyses**: `cases-left.ts` and `ranges/`. The reader has a third,
   `read/tested.ts`, which answers the same questions from syntax and text positions. The switch bug is there.
3. **The four bugs have three causes.** The copy bug and the switch bug come from facts attached to a name or to a
   place in the syntax, where they belong to a value. The doubling comes from copying the code after a branch first
   and sharing it late. The refused `5 + "text"` comes from one parameter, `want`, with two meanings.
4. **One textbook step does not carry over.** "Each block is a function" fails for a block inside a loop, because
   Bend has no mutual recursion. Today's `next` parameter is the right repair.
5. **Knowing which loop parameters change would help the proof search now.** SSA gives exactly that, and the
   search gives up today because it can't tell (`search/helper-laws.ts:289`).

## 1. SSA: every assignment makes a new name

**What it does.** Each assignment gets a name of its own, and where two paths meet, a new name takes whichever
value arrived. A name then means one value everywhere it is visible.

**Sources.** [SSA-based Compiler Design](https://pfalcon.github.io/ssabook/latest/book-full.pdf) (2018 draft):
section 1.1 for the definition, 2.3 for "a definition comes before every use", 2.4 for the pruned form. Braun et
al., sections 2 and 3. [Appel](https://www.cs.princeton.edu/~appel/papers/ssafun.pdf) for blocks as functions.
Cooper and Torczon, *Engineering a Compiler*, 2nd edition, section 9.3
([contents](https://shop.elsevier.com/books/engineering-a-compiler/cooper/978-0-12-088478-0)). Appel, *Modern
Compiler Implementation*, chapter 19 ([contents](https://www.cs.princeton.edu/~appel/modern/toc.html)).

**The bug it ends.** `held = u`, where `u` is a narrowed `let`, read a later value of `u`. The check is at
`host-ir.ts:808`. `direct` drops a copy and uses the original's name, unless the function sets either one
anywhere. The narrowed value has a second name, `"u present"`, which was not in the set of assigned names, so the
check missed it. `isSetBy` (`659`) now looks through that second name.

The check is still a question about names, over the whole function. Braun's section 3.1 shows why the question
goes away: a copy adds no instruction. The table entry for `held` points at the value `u` has at that moment. A
later assignment to `u` makes another value, and `held` still points at the first.

**In Bend.** A block with parameters is a function with parameters, and the arguments of a jump are the arguments
of the call (Appel, sections 1 and 2). Four things follow.

- *Loops.* The loop header is a function, and a new round is a call of it. Bend needs that call to shrink its
  first argument, so the list left or the rounds left goes first. SSA does not find that argument. The loop's own
  form in the IR does, which is a reason to keep loops as a construct.
- *Early return.* It is the block's value. Nothing calls the code after it.
- *Break.* It is a call of the exit block, from inside the loop.
- *Nesting.* Appel nests functions so that a variable which does not change needs no parameter. The SSA book calls
  removing such parameters "lambda-dropping" (section 6.2.2). Bend has no nested defs, so every value a block reads
  has to be a parameter. A Bend def therefore has two kinds of parameter, those that vary by path and those only
  passed along. Textbook SSA counts only the first kind.

**Which algorithm.** Braun's works from the syntax tree, needs no dominance information and gives pruned form.
It is also minimal where control flow is reducible, which structured TypeScript always is (sections 3.2 and 4).
[Cytron et al.](https://www.cs.utexas.edu/~pingali/CS380C/2010/papers/ssaCytron.pdf) (sections 4.2, 5.1 and 5.2)
start from a control-flow graph and dominance frontiers.
[Cooper, Harvey and Kennedy](https://www.cs.tufts.edu/~nr/cs257/archive/keith-cooper/dom14.pdf) compute those with
a simple loop, faster than the classic algorithm on graphs of the size compilers meet. We need neither unless a
frontend sends a graph: Go with `goto`, or Java from bytecode. Go and Java source without `goto` is structured,
labelled `break` included.

**Cost in proof search.** Parameters are the cost, not names. The search reads a loop def's signature: `LOOPS`
(`helper-laws.ts:67`) says how many first parameters give the round, and everything after them counts as carried.

- `addedHelpers` (`289`) and `raisedHelpers` (`225`) skip a loop with two carried parameters of the type it
  returns. The doc comment gives the reason: "nothing says which it adds to, and which it only reads".
- `limit` in a loop that only compares with it is such a second parameter. SSA says it never changes.
- An unpruned form would add parameters nobody reads, and those two helper laws would stop working in more places.
- Braun makes the same point for CPS (section 5.2): removing a parameter later means fixing every caller, so do not
  add it in the first place.

**Code it replaces.** `holdersOf`, `looksInside`, `presentOf`, `around`, `sourceName`, `isInside`, `movedTo`,
`isSetBy`, `opened` and `direct`: about 200 of the 829 lines of `host-ir.ts`. Also `rebind`, `joined` and `met` in
`lower/defs.ts` and part of `lower/scope.ts`, about 100 lines. The new pass is perhaps 250 lines. The gain is one
place for the rule, not a much smaller codebase.

**How a mistake is caught.** A checker after the pass: each name bound once, every use under its binding, every
jump with as many arguments as the block has parameters, and of the right types. Then run the new form on the
inputs the build already draws, and compare it with the form before.

## 2. Join points: the code after a branch, written once

**What it does.** The code after a branch becomes a named block, and each arm ends by jumping to it. What differs
between the arms goes in as arguments.

**Sources.** [Maurer et al.](https://simon.peytonjones.org/assets/pdfs/compiling-without-continuations.pdf),
sections 1 to 5, 7 and 8. [Kelsey](https://bernsteinbear.com/assets/img/kelsey-ssa-cps.pdf), sections 3 to 6. SSA
book, sections 6.1.2 and 6.1.3.

**The bug it ends.** Code doubles with each branch when the rest depends on which case was found. Today
`branches.ts:78` copies the rest into each arm. Past 64 copies on a path (`COPIES`, line 38), or 256 in the function,
`sharedRest` (`defs.ts:214`) writes one def instead. That def is found again by comparing `JSON.stringify` of what
is known (line 221), and more than 64 combinations are refused (line 207). A function whose copies call the function
itself is refused past 1,024.

With blocks from the start, nothing has to be found again. The rest is one block because the source has it once.
Copying becomes a deliberate step, taken for a reason.

**In Bend.** There are two kinds of block.

- *A block that does not lead back to a loop header.* It is an ordinary def, written before its callers. This is
  what `f.after_x` is.
- *A block inside a loop that goes on to the next round.* It can't call the loop's def: the loop calls the block, so
  that would be mutual recursion. The block takes the rest of the loop as a function, `next`, and calls it at most
  once on each path. `loops.ts:101-106` does this for the loop's body, and any block in the body can take the same
  parameter. This is Kelsey's continuation argument, used for the one jump Bend can't express.

The second kind may also remove the 1,024 limit (inferred). A block in a function that calls itself could take
`f(rest)` as a function parameter, as `f.step_n` does today. It works only where the recursive call's shrinking
argument is known before the block, and where each such function is used at most once on a path. No Bend program has
tested it.

Maurer's other lesson is about order. GHC recognised join points only in its back end, and passes before that could
destroy them (section 2). Making them a construct of the language let its internal checker name each pass that broke
one (section 7). They also
have to stay in tail position (section 3). So: make blocks part of the IR, and turn them into defs last.

**Cost in proof search.** A shared block forgets which arm it came from.

- If the block needs the case, it matches the value again, and the proof has to split again there. A copy already
  has the case known.
- The search does not know which argument an `after` def matches. `MATCHES_FIRST` (`openings.ts:18`) lists `if`,
  `pick`, `is`, `on`, `when` and `cases`. For any other def, `awaited` (`openings.ts:33`) treats every argument as a
  candidate, and an arm has only three splits to spend (`MAX_OPENINGS`).
- So each def should carry which parameter it matches first. Lowering knows it when it writes the def.
- A def that is not stuck costs little, because Bend computes through the call.

This is why "always share" is wrong for us, though it is right for a compiler that wants small code. Copy when
the arm's case settles a branch in the rest and the copy is small. Share otherwise.

**Code it replaces.** `sharedRest`, `partsOnRoute`, `knownOf`, `SharedRest` and three limits: about 80 lines in
`defs.ts` and 40 in `branches.ts`. On the reader's side, `bodyFrom` (`statements.ts:284`) copies the clauses a
`switch` falls through to, and `falseAfter` (`265`) reads a body once for each side of an `||`. Both are join points
too.

**How a mistake is caught.** The checker again: jumps only in tail position, and no block except a loop header
reaches itself. A size test: `n` branches in a row print a number of defs that grows with `n`, not with `2^n`.

## 3. A new name in each arm for what the test showed

**What it does.** SSA makes a new name where paths meet. This extension also makes one where they part, so in the
arm where `x` is present there is a name whose type is the plain one.

**Sources.** SSA book, chapter 13: 13.1.4 for the σ-function, "the dual of a φ-function". Its introduction calls
the version that splits at tests e-SSA.
[Møller and Schwartzbach](https://cs.au.dk/~amoeller/spa/spa.pdf), section 7.1, get the same effect with an
`assert(E)` at the start of each arm.
[Tobin-Hochstadt and Felleisen 2008](https://arxiv.org/pdf/1106.2575) (sections 2.1 and 4.2 to 4.3) and
[2010](https://www2.ccs.neu.edu/racket/pubs/icfp10-thf.pdf) (sections 3, 4 and 7.1) do it in a type system and call
it occurrence typing.

**The bug it ends.** This is the other half of `held = u`. `"u present"` is a σ-name written as text, and it stays
tied to the name `u` instead of the value. The 2010 paper has the same trap and a cruder way out: Typed Racket finds
every assigned variable and turns narrowing off for it (section 7.1), because a test proves nothing about a variable
that changes later. With a new name for each assignment, a test on one value can't be undone by another assignment,
so nothing has to be turned off.

Mutable fields stay a problem for all of these. Section 7.1 shows a test through one alias broken by a write through
another. Our refusal of writes to shared objects, in `fresh.ts` and `assignments.ts`, is still needed.

**In Bend.** This is the best fit of all. A `match` arm already binds new variables, as in `case Some{x}`. The
σ-name is that binder.

Today `opened` moves the statements after the branch into the one arm that goes on (`host-ir.ts:770`), so the
binder is in scope. With blocks that move is not needed: the arm jumps and passes the narrowed value as an argument.
Moving the code in is still better when only one arm goes on, because it saves a def.

**Cost in proof search.** None when the arm holds the code. When a block takes the narrowed value, its type is
plainer than before, so there is one split less.

**Code it replaces.** The `" present"` functions counted in part 1. In the reader, some of the six fact stores in
`Scope` (`context.ts:54`), mainly `opened` and `left`. How much depends on what TypeScript's checker needs while a
value is read (see "What I am unsure of").

**How a mistake is caught.** Types. An arm's binder has the narrower type, and a wrong narrowing gives a jump whose
argument has the wrong type. Bend is a second check on the same thing.

## 4. Data-flow analysis: what is known at each point

**What it does.** One pass walks the program and keeps what is known at each point: it joins what two paths know
where they meet, and repeats a loop until nothing changes. Abstract interpretation is the same idea with a proof
that the answers are safe.

**Sources.** Møller and Schwartzbach: 5.1 and 5.3 for the method, 5.4 for live variables, 6.2 for widening, 7.1 and
7.2 for tests and relations, 8.4 for function summaries, 12.3 for soundness. *Compilers: Principles, Techniques, and
Tools*, 2nd edition, sections 9.2 and 9.3
([contents](https://www.ida.liu.se/~TDDE66/lectures/Compilers-TOC.pdf)).

**The bug it ends.** A test followed by an early return, inside a `switch` clause, was not recognised.
`saidBefore` (`tested.ts:28`) looks at the statements before this one in the same list. It accepted a block as that
list, not a clause. The clause is now in the condition.

The question is still about the shape of the syntax. Each of these is a new shape to add: a guard inside a nested
block, a guard where both arms of an outer `if` test the same thing, a `while` that ends only when the key exists.
In a data-flow pass a `return` gives "no path gets here", and the join ignores that path. The clause, the block and
the loop need no code of their own.

`mayChange` (`tested.ts:161`) then asks whether anything written between the test and the use, by text position, can
change a variable. On SSA values that question has no meaning.

**In Bend.** Nothing changes, because analysis happens before printing. Two rules matter.

- The first join must drop unreachable paths. `cases-left.ts:39` and `ranges/walk.ts` do.
- Widen only at loop headers (section 6.2). `LOOP_ROUNDS = 3` (`walk.ts:16`) does that, with a cap from the number
  of rounds.

**Where facts live.** The SSA book keeps one fact for each variable (sections 8.2 and 13.1), which is fast. It also
says where that fails: facts about more than one value, such as available expressions, do not fit (section 8.2.4).
Ours are often about two values: `a >= b`, "`stock` has `key`", "`i` is inside `xs`". So keep facts per point, as
`Path` in `ranges/path.ts` does, with SSA names as the keys. `keyOf` (`path.ts:182`) already keys facts by value, so
that part carries over.

**Cost in proof search.** None directly. A fact can remove an arm before it is printed, and fewer arms make a
smaller proof.

**Code it replaces.** `saidBefore`, `saidAround`, `holdingAt`, `madeOf`, `isSame`, `mayChange` and `isSaid`: about
110 of the 212 lines of `tested.ts`. The tables that read a comparison stay, as the facts a test gives. The state
handling in `cases-left.ts` can move into the walk that `ranges/` has, about 60 lines. `usesBefore` and `readAgain`
in `fresh.ts` ask about liveness by text position. Section 5.4 is the standard answer, but they also decide aliasing,
so I do not count them.

**How a mistake is caught.** A fact that is too weak refuses good code, and a test shows it. A fact that is too
strong is worse: it lets `a - b` go below zero. While the build runs a function on its inputs, it can check that
every claimed fact holds at its point. The values are there already. No run proves a fact, but this looks at each one
200 times in every build.

## 5. Bidirectional typing: "is a" and "must be a"

**What it does.** Reading an expression has two modes. In one the expression says which type it has, and in the
other the place says which type it must have and the reader checks that.

**Sources.** [Dunfield and Krishnaswami](https://arxiv.org/pdf/1908.05839): 3.1 for mode correctness, 4 for the
recipe, 4.4 for the rule that joins the modes, 4.6.1 for a best type, 6.4 for both at once, 8.2 for `case`.

**The bug it ends.** `5 + "text"` was refused because a hint was taken for a requirement. `want` is documented twice
in `context.ts`: "the type its place expects" (line 107), and "for `operand`, `want` only types a literal" (line
110). It is passed through more than 200 places under `read/`. `values.ts:163` still patches one of them by hand: a
place for text says nothing of which number a literal is.

The paper's rule is that only one place compares the two types (section 4.4): read the expression, get its type, then
compare that with the type required. `value` (`values.ts:58`) does this. The trouble is that `operand` takes the same
parameter and means something else by it.

**What fits here.**

- `typeOf(e)` takes no type and gives one.
- `check(e, k)` takes a type that must hold.
- A literal is what needs the hint. `5` can be a `Nat`, an `Int` or a float, and our kinds never mix, so it has no
  best type in the sense of 4.6.1. Give it a type of its own, "a whole number, kind not chosen yet", and choose the
  kind when it meets a typed value or a `check` (inferred). Then no hint has to travel.
- `+` reads both sides with `typeOf` and then decides between adding and joining text.
- `?:` has a rule for each mode (section 4.1). Without a required type, both arms say theirs and the two are joined.
- Where a hint is really wanted, make it a third thing with its own type, `Hint`, so passing it as a requirement is
  a compile error. Section 6.4 describes systems that take one type and give another, so this is a known design.

**In Bend.** Bend checks in the same two modes, so an optional value checked against `Maybe<&2, Nat>` prints with no
annotation. Nothing else changes.

**Cost in proof search.** None.

**Code it replaces.** Few lines, in many places. It is the least related to the other techniques and can happen at
any time. The number of `want` parameters would fall, because `typeOf` does not take one.

**How a mistake is caught.** TypeScript's compiler finds a hint used as a requirement once they are two types.
TypeScript also knows each expression's type, so the build can compare its answer with ours.

## 6. Translation validation: check each run of the compiler

**What it does.** It does not prove the compiler right. It checks, each time, that this output means the same as this
input.

**Sources.** [Pnueli, Shtrichman and Siegel 1998](https://cs.nyu.edu/home/people/in_memoriam/pnueli/transval-icalp98.html),
sections 1 and 3. This is the ICALP paper. I found no free copy of the earlier TACAS paper, "Translation Validation"
([DOI](https://doi.org/10.1007/BFb0054170)), and did not read it.
[Necula 2000](https://people.eecs.berkeley.edu/~necula/Papers/tv_pldi00.pdf), sections 2 to 6.

**The problem it ends.** `docs/DESIGN.md` says that nothing proves the reader and the translator. They are compared on
200 inputs, and a false law can get through there. Item 5 of the plan, the certificate, is translation validation with
Bend as the checker.

**What Necula did.** He compared the program before and after each pass of GCC. The check needs a list of matching
points in the two programs, with the equations that hold at each (section 2). He had to guess that list, because GCC
did not write it down, and most of the difficulty and the false alarms are there (sections 5.2 and 6). He recommends
that the compiler write it. In his tests, about 3% of the checks on the loop pass could not be settled, and validating a
pass took about four times as long as the pass.

**In Bend.** We write the compiler, so we can write the list (inferred).

- Each block and each loop header is one matching point.
- Its equation is a lemma: running this block of the IR on these values gives what `f.for_x` gives on them.
- The lemma for a block that is no loop follows by computing. The lemma for a loop is an induction on the argument
  that shrinks.
- The proof has the shape of the program, so it is written out, not searched for.

The IR interpreter has to be total too. It needs its own shrinking argument, and in a loop that is the same list. A
small IR in SSA form makes the interpreter small: values, `match`, jump, loop. That is the best reason to finish the
earlier parts before item 5.

**What it leaves trusted.** The reader, since the certificate starts from the IR. Also the interpreter in Bend, which
has to say what TypeScript means.

**Cost in proof search.** None, if the lemma is generated. It costs checking time, and I have no figure for Bend.

**Code it replaces.** None. It adds the interpreter and a proof writer.

**How a mistake is caught.** It is the catch. Until it exists, a cheaper form does much of the job: run every form of
the program between passes on the same inputs. `run-host.ts` runs only the form after `opened` (line 562), so a bug
in `opened` changes what we call "the reading", and the build blames the reader.

## 7. Dominance

**What it does.** Block A dominates block B when every way to B goes through A. It says where a definition is visible
and where paths with different values first meet.

**Sources.** Cytron et al., 4.1 to 4.3. Cooper, Harvey and Kennedy, whole paper. *Engineering a Compiler*, 9.2.1 and
9.3.2. SSA book, 6.2.3: a function can be nested in another exactly when its block is dominated by the other's.

**The problem it ends.** None today. In a structured IR, dominance is nesting: a block sees what the statements
around it bind.

**In Bend.** A def takes its values as parameters, so dominance has no use in the output. It is the rule the checker
in part 1 enforces: a use lies under its binding.

**Cost, code, mistakes.** No cost and nothing replaced. If a graph frontend comes, build the dominator tree with
Cooper, Harvey and Kennedy and check it against the slow definition on random graphs.

## Proposed passes, in order

Each pass is one function from one form to the next. The invariant is what a checker tests after it, in every build.
Bidirectional reading is inside pass 1.

| Pass | Takes | Gives | Checked after it |
|---|---|---|---|
| 1. Read | TypeScript | Host IR: statements, `set`, `break`, `return` | Every name and call resolved, every value has a kind |
| 2. Outcomes | Host IR | Host IR with no `throw` | No call that can throw is left unhandled |
| 3. Name | Host IR | Block IR: `let`, `match`, `loop`, `block`, `jump` | One binding for each name, each use under its binding, jump arguments match in number and type, no `set` |
| 4. Know | Block IR | The same, with facts at each point | Each fact holds on every run of the build's inputs; each subtraction, division and `xs[i]` has the fact it needs |
| 5. Tidy | Block IR and facts | Block IR with no dead arm, dead parameter or parameter that is always one value | The checks of 3, and the search's "changes each round" list for each loop |
| 6. Copy or share | Block IR | The same, with chosen blocks copied into their jumps | The checks of 3, and a size bound that grows with the source |
| 7. Recur | Block IR | Loops and self calls as recursion on a named argument; blocks that go back take `next` | No recursion through two blocks, the shrinking argument first, `next` used at most once on a path |
| 8. Order | Block IR | The same, where every `match` is on a parameter, in order | No computed value matched, no `match` after a `let` |
| 9. Lift | Block IR | Defs with a role, a first matched parameter and a changing or fixed mark on each parameter | Every def closed and written before its first use |
| 10. Print | Defs | Bend text | Bend accepts it |

After every pass from 3 to 9 an interpreter can run the result on the build's inputs and compare. The first pass that
differs is the one with the bug.

Block IR keeps nesting and keeps loops. It is Maurer's language with only what we need, and not a control-flow graph.
A graph would lose the argument a loop goes over, and pass 7 would have to find it again.

Today's code maps onto this with parts moved. `opened` and `direct` become 3. `cases-left`, `ranges/` and most of
`tested.ts` become 4. `branches.ts` splits into 6 and 8. `loops.ts`, `self-calls.ts` and `child-calls.ts` become 7.
`defs.ts` becomes 9.

## One function through every pass

It has a narrowed `let`, a copy of it, two early returns and a loop.

```ts
export function firstPast(steps: number[], from: number | undefined, limit: number): number {
  let at = from;
  if (at === undefined) return 0;
  const start = at;
  for (const step of steps) {
    if (at > limit) return start;
    at += step;
  }
  return at;
}
```

**1. Read.** The host IR has the same statements. All numbers are `Nat`, and `at` is an optional `Nat`.

**2. Outcomes.** No `throw`, so nothing changes.

**3. Name.** The table starts as `steps`, `from`, `limit`.

- `let at = from` adds no code. `at` now points at `from`.
- The test on `at` becomes a `match` on `from`. In the `some` arm there is a new value, `at1`, of type `Nat`. `at`
  points at `at1`.
- `const start = at` adds no code. `start` points at `at1`. This is the step that was wrong: by name, `start` would
  have become `at`, and would have read the later value.
- The loop sets `at`, so its header gets a parameter, `at2`. It arrives as `at1` first and as `at3` from each round.
  `limit` and `at1` are used in the loop and are not set, so they are not parameters.

```
fn firstPast(steps, from, limit)
  match from
    none -> return 0
    some at1 ->
      loop each step of steps, with at2 = at1
        if gt(at2, limit) then return at1
        else jump again(add(at2, step))
      after -> return at2
```

`at2` is a plain `Nat`, though the developer declared `at` as optional. A name has the type of its value. The
type of the variable matters only where a plain and an absent value meet.

**4. Know.** In the `else` side, `at2 <= limit`. After the loop, nothing about `limit`. `add(at2, step)` can pass
2^53 - 1, so the operation is on the report's list of limits. No subtraction and no `xs[i]`, so nothing to refuse.

**5. Tidy.** `at2` changes. `limit` and `at1` are fixed. The loop def's record says so.

**6. Copy or share.** No code follows a branch that two arms reach. The block after the loop is one `return`, so it
stays where the list ends.

**7. Recur.** The loop recurses on `steps`. Its body has a computed test, which needs a def, and that def goes back to
the loop. So the body takes `next`.

```
loop for_step(steps; at2; fixed limit, at1)
  []           -> return at2
  step <> rest -> body_step(step, at2, limit, at1, next = for_step(rest))
body_step(step, at2, limit, at1, next)
  if gt(at2, limit) then return at1 else next(add(at2, step), limit, at1)
```

**8. Order.** `gt(at2, limit)` is computed, so it becomes the first parameter of a def that matches it.

**9 and 10. Lift and print.** Every value a def reads is a parameter now, `limit` and `at1` too.

```bend
def firstPast.if_at_limit(past: Bool, step: Nat, at: Nat, limit: Nat, start: Nat, next: Nat -> Nat -> Nat -> Nat) -> Nat:
  match past:
    case True{}: start
    case False{}: next(Nat.add(at, step), limit, start)

def firstPast.body_step(step: Nat, +at: Nat, +limit: Nat, start: Nat, next: Nat -> Nat -> Nat -> Nat) -> Nat:
  firstPast.if_at_limit(Nat.is_gt(at, limit), step, at, limit, start, next)

def firstPast.for_step(steps: List<&2, Nat>, at: Nat, limit: Nat, start: Nat) -> Nat:
  match steps:
    case Nil{}: at
    case step <> rest: firstPast.body_step(step, at, limit, start, firstPast.for_step(rest))

def firstPast(steps: List<&2, Nat>, from: Maybe<&2, Nat>, limit: Nat) -> Nat:
  match from:
    case None{}: 0n
    case Some{+start}: firstPast.for_step(steps, start, limit, start)
```

The Bend is close to what bend-ts prints today for such a loop, so existing proofs should mostly survive. The mark
from pass 5 is what is new. `for_step` has three `Nat` parameters after its list and returns a `Nat`, so
`addedHelpers` and `raisedHelpers` skip it today. With the mark they see one that changes.

By hand on `steps = [5, 9]`, `from = 4`, `limit = 8`: 4 is not past 8, so `at` is 9. 9 is past 8, so the answer is
`start`, 4. The TypeScript gives 4. With the copy bug the answer is 9.

## Where the sources and our documents disagree

- **When to copy.** `PROVE-TS.md` says copy up to a size limit, in "Early return" and in item 2. `WebResearch/05`
  says decide by structure, so an edit that adds a line does not change a def's shape. The code counts copies.
  Maurer copies what is small and shares the rest. For proofs the structure rule looks best, with size as a second
  condition for the copies.
- **How to leave a loop.** `PROVE-TS.md` and `WebResearch/05` use a `Step` value. The code passes `next`. Both avoid
  mutual recursion. The search understands `next` (`stuckLoops`, `helper-laws.ts:76`) and has nothing for `Step`. I
  would keep `next`, unless the certificate turns out easier with `Step`.
- **SSA or CPS.** Kelsey shows that the two are the same once continuations are used only as jumps (section 6).
  Maurer argues against CPS because programs get harder to read and rewrite (section 8). Our output is read by
  people and by the search, so jumps should stay jumps, and `next` should appear only where Bend forces it.
- **Which construction.** Cytron needs a graph and dominance. Braun needs neither, and measured about the same speed
  (section 6.1). For structured source, Braun is less code.
- **One fact for each variable, or for each point.** The SSA book prefers the first, and says itself that it does not
  cover every problem. Møller and Schwartzbach use the second. Our facts relate two values, so the second.
- **Narrowing and assignment.** Typed Racket turns narrowing off for any variable that is assigned. TypeScript
  narrows until the next assignment, and developers rely on that. SSA names agree with TypeScript.

## What I am unsure of

- **How much the reader can stop knowing.** `tested.ts` decides during reading whether `xs[i]` is optional. If pass 4
  decides, the reader has to emit "read, needs a proof of inside" and give it a type before the proof exists. I think
  that works. I did not trace every caller.
- **Whether `readUntold` goes away.** It reads code twice to learn whether a test matters (`narrowing.ts:96`). With
  dead parameters removed in pass 5, the answer may come for free. I have not checked the cases it was written for.
- **Existing proofs.** Defs that change shape need new proofs. The search finds them again, but a law proven today
  could stay open. Only a full run of the examples says how many.
- **The `next` idea for functions that call themselves** (part 2). It follows from Bend's rules as I understand them.
  It needs one Bend file to settle.
- **The cost of the certificate.** I have no measurement of an IR interpreter in Bend, or of checking one lemma for
  each block.
- **Line estimates.** They come from reading, not from doing it. The number of lines that stay but change is larger
  than the number that goes.
- **Section numbers of the SSA book.** They are from the free draft of June 2018. The printed book (Springer, 2022)
  may number them differently.
