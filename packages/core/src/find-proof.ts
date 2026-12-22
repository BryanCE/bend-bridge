/**
 * The proof search: candidate proofs of a law, in a fixed order, until Bend accepts one. Nothing
 * here is trusted: every candidate is a Bend def, and Bend's checker decides.
 *
 * Pure: the caller runs Bend (`accepts`), which may take time, and writes the files. The search asks for many checks at once, and how many run is the caller's. Each step is a file under `search/`.
 *
 * @module
 */
import type { Lemma } from "./bend-read.ts";
import type { BendLaw } from "./bend-term.ts";
import type { Decl } from "./ir.ts";
import { contextOf } from "./search/context.ts";
import { reuseEarlier } from "./search/earlier.ts";
import { helpFor, turnsFor } from "./search/passes.ts";
import { shapesOf } from "./search/shapes.ts";
import { helpersFor, lastAnswer, lastHelpersFor, tableHelpersFor, unproven, withoutUnused, type Unproven } from "./search/turns.ts";

/**
 * How a proof goes. `method` is induction when an arm uses the law on a smaller value, cases when it splits and no arm does, else
 * computation. `on` has the law's parameters it splits, in the order the law declares them, each before the fields of it that are
 * split because a goal or a condition waited on them (`account`, `account.suspended`). `uses` has the lemmas and laws it rewrites with, as the proof
 * names them (`N.<lemma>`, `L.<law>`), in the order it first does.
 */
export type How = { readonly method: "computation" | "cases" | "induction"; readonly on: readonly string[]; readonly uses: readonly string[] };

/**
 * A proof bend-bridge found: the law, how the proof goes, and its body as Bend lines indented under the def. The
 * body calls every law, its own included, as `L.<law>`: every file a proof is checked in names them so.
 * `helps` is there when the search stated the law itself, and is the law it was stated for: such a
 * helper isn't one of the developer's laws, and the statements file needs it too.
 */
export type FoundProof = { readonly law: BendLaw; readonly body: readonly string[]; readonly how: How; readonly helps?: BendLaw };

/**
 * A case that makes a law false: what each parameter the search split is there, in the order the law declares them, and the two
 * sides, which are unequal for every value of the variables left. All as Bend prints them. `when` is empty for a law whose sides
 * are unequal with no split.
 */
export type Disproof = { readonly when: readonly { readonly param: string; readonly value: string }[]; readonly left: string; readonly right: string };

/**
 * What a search returns: the proofs found, each after the laws it uses, how many of the laws it was given have the proof from an
 * earlier search, the laws that are false, each with a case that shows it, and the laws still open, each with Bend's output for its
 * last attempt.
 */
export type Search = {
  readonly found: readonly FoundProof[];
  readonly reused: number;
  readonly refuted: readonly ({ readonly law: BendLaw } & Disproof)[];
  readonly open: readonly { readonly law: BendLaw; readonly output: string }[];
};

/** What a search is given. */
export type SearchInput = {
  readonly laws: readonly BendLaw[];
  readonly decls: ReadonlyMap<string, Decl>;
  /** Facts the search may rewrite with, as `lemmasOf` reads them, each named the way an attempt file refers to it. */
  readonly lemmas: readonly Lemma[];
  /**
   * The proofs an earlier search found, by law name, each after the laws it uses; empty when there are none. One is only a first
   * candidate: Bend checks it like any other.
   */
  readonly earlier: ReadonlyMap<string, FoundProof>;
  /**
   * Checks one candidate body for a law, in its own time: undefined when Bend accepts it, else Bend's output. The body may use the laws in `proven`
   * and the law itself as `L.<law>`, so the file it checks holds each of those with its proof, in order, above the law. It must put
   * every body of a law at the same line of that file for the same `proven`. The search also uses it to have Bend print a lemma.
   */
  readonly accepts: (law: BendLaw, body: readonly string[], proven: readonly FoundProof[]) => Promise<string | undefined>;
  /** The most candidates tried for one law in one turn, the one from `earlier` not counted. */
  readonly limit: number;
};

/**
 * Try to prove each law.
 *
 * First comes one attempt for each proof in `earlier` whose law still says the same, its helper laws before it. Bend accepts it, and the
 * law is found, or the law is searched for like the rest.
 *
 * Candidates, in order, at most `limit` per law and turn:
 * 1. `{==}`
 * 2. a split on one parameter, then on two, every arm `{==}`
 * 3. induction on a `Nat` parameter, then on a list, then on a list with its head split into its cases, then on a declared type that has
 *    fields of its own type, such as a tree
 * 4. each of those inductions with one other parameter split too
 * 5. all of these again, where an arm whose `{==}` is refused rewrites its goal's left side with a lemma first, up to three times
 * 6. all of these again, where the rewrite is with a law found before this one, else a lemma, on either side
 *
 * Where several lemmas or laws apply to a goal, each is tried on it before a rewrite is added after the first.
 *
 * In steps 5 and 6, after those, a goal is brought to normal form in one attempt: each lemma or law that only simplifies, leaving less to compute (`search/simplify.ts`), is used
 * wherever it applies on the sides that step rewrites, until none does. Then, where its sides are the same but for the order and the grouping of the terms of some sums or their like
 * (`Nat` sums, products, minimums and maximums, `Int` sums), those are all sorted, in that same attempt. Where Bend computes further after it and still refuses, the goal it then has is brought there too.
 * Each fact in hand (an induction hypothesis, a condition a split kept, one of the law's conditions) is brought to that normal form too, by the same lemmas, before it rewrites that goal or settles a comparison in it. Where the goal has a fact's left side
 * but for the order and the grouping of its terms, or with other terms among them, those are brought together first: `length(append(xs, ys)) == n` rewrites `1n+(length(ys) + length(xs))` to `1n+n`.
 * A goal that this neither closes nor rewrites with a fact, nor leaves with one of those, has no such attempt.
 *
 * An induction arm calls the law on its first smaller value, passing the law's hypotheses on. When Bend refuses that, its goal is rewritten
 * with the law on each smaller value, a list's tail or every field of a declared type that is of that type, and what is left is an arm
 * like any other: `{==}`, then the rewrites below. A type that refers to itself only through a list, an optional field or another
 * declared type gets no induction.
 * It may call the law on a smaller value with any values for the other parameters, and tries, beside those it has, the ones its goal gives the loop, or another def, that the law is about, once its splits are made:
 * the next round's, such as a counted loop's next index. That is the whole proof where the goal is that loop, and else one more fact in hand: `loop(rest, max(at, x)) >= max(at, x)` gives `loop(rest, max(at, x)) >= at`.
 * Where the goal has the loop short of those values, as `loop(rest)` handed to the body, a helper law about a condition is told what the law says of the rest for every value of them, as they come only on one side of its split.
 * An arm whose `{==}` is refused where one of the law's conditions is false is closed by refuting that hypothesis. Where Bend can't
 * compute a condition, the arm's goal is rewritten with what the hypothesis says of it, at every place the goal has that condition; in
 * steps 5 and 6, also after up to two lemmas that bring the goal to have it.
 *
 * Every comparison of two `Nat`s in an arm's goal, whether it is all of a side or a part of it, as in `a < b && c < d`, is settled where it can be (`search/order.ts`): by a fact in hand (an induction hypothesis,
 * a condition a split kept, one of the law's conditions), however either is spelled, as `low <= high` makes `low > high` false, else in steps 5 and 6 by a lemma, from as many facts as it takes, as `a <= b` gives
 * `a <= 1n+b` and nothing need be known for `min(a, b) <= a`. What such a lemma takes may itself be by one, as `at <= max(at, x)` is. The goal is rewritten with what all of them compute to, in one attempt, and computed again. Each fact is read as Bend computes it in that arm: a condition
 * `!isEmpty(slot)` says `start < end` once `slot` is split.
 *
 * An arm whose `{==}` is refused with two sides that can never be equal, where every condition is true, shows the law is false:
 * the law is refuted, and has no more candidates or turns.
 *
 * Every open law has a turn, all of them at once, each against the proofs found before that pass began. Their results are taken in the laws' order, by one rule: a law that found its proof keeps it, and one that didn't keeps what its turn learned (the
 * candidates refused, the attempts used, the helper laws tried) only where no law before it in the pass found a proof. Else its turn is dropped, and it has it again in the next pass, with that proof in hand. So what is found never depends on which check ends first.
 * While a pass finds a law, those left open have another, which is step 6 alone. The laws get their helper laws, below, at once too, by the same rule: the first law in order that one is found for is taken, and what the laws after it did is dropped.
 *
 * When no turn finds a law any more, one still open whose last goal is stuck on a loop gets helper laws, "the loop from `c` gives
 * `c`", each proven by induction on the rounds left: the loop's list, or a counted loop's `Nat`. Where the loop gives back another type than constants it carries, as a record built once it ends from two counters, the goal gets a helper law
 * that says it for every value of those, proven by that induction too: `stats(notes).notes == notes.length` reads neither counter. After those come helper laws for each goal Bend refused, simplest shape first, that is stuck
 * on a condition an `if` or a `pick` asks for and Bend can't compute: the goal for either value of the condition, given that the condition has that value, proven by a split on it. It is told the law's
 * conditions too, then what the law says of smaller values where that takes none of them, each with the value in place of the condition: one that waited on it computes, and refutes the side where it is false. A condition that holds another `if` whose condition the goal also asks for outside it, and an arm that is already
 * closed, get no helper law. A law gets at most three helper
 * laws, those of its helper laws among them, and each has a turn of its own. One about a condition, or about what another call gives, gets helper laws in turn, of the same kind first, then, for one about a condition, those of 2 below, then, for its goals simplest shape first,
 * the goal for each value of a call it is stuck on (3 below), and that goal alone (4 below), by induction on any list a def goes over: what the helper law is told is about the whole list, so it
 * can't do that induction itself. One still not found has a turn that splits further, as below, with the attempts it has left, and helper laws for the goals of that. One that is found is a law like the others, and the open laws have their turns again; one that
 * isn't is dropped.
 *
 * When no helper law is found either, each open law has a turn that splits further, with the attempts its last turn left: step 6 again, where an arm with nothing left to try
 * is split on the first variable its goal waits on, else one of its conditions, else the goal each of its rewrites left, a Bool, a union, a set of string literals, an optional, a record or a list, and each side has all its endings again,
 * up to three such splits deep, the opening of a record not counted. A list is split into empty and one with a first item, where it is read by position or its length is compared with a
 * number written out; never where a loop goes over it, which leaves the loop waiting on the rest. While one of these turns finds a law, the open laws have all their turns again.
 *
 * When none of that finds a law, one still open gets the last kinds of helper law, out of its three, in this order:
 * 1. for a goal stuck on a loop that carries two or more constants, "the loop from `c` gives `c`" with all of them kept
 * 2. for a goal where a translated def is given a call, such as `insert(x, sort(rest))` in an induction arm, that goal for any value in place of the call, proven by
 *    induction on it or a split of it. The call must be on both sides, those of the comparison where the goal is one, which one fact in hand may bring about: a rewrite with it, read either way, or, where the
 *    goal is an inequality, the smaller of two numbers in place of the larger. What it says is `insert(x, ys).length == 1 + ys.length` for every list `ys`, or `insert(x, ys).length <= 1 + ys.length`,
 *    and an order lemma then takes that to the goal's own bound. A goal with no variable of the call outside it, where no fact in hand has one either, is stated too, as `loop(sort(xs), from) >= from` is for any list. A condition its own proof is stuck on gets a helper law too
 * 3. for a goal stuck on a call Bend can't compute, innermost first, the goal for each value of that call, given that the call has that value: a comparison or another
 *    condition, a union or an optional that a translated def gives and another def waits on, or a list it gives that is read by position. A condition put together with `&&` or `||` that is the whole of what a
 *    call is given is split as one, before the comparisons in it one by one: either value of it lets the call compute
 * 4. the goal alone, for a list, a counted loop's `Nat` or a value of a type that has fields of its own type, where a def goes over it and it is a field of a record the proof split: a law about `note.tags` is proven by induction on that
 * field. It is told the facts in hand that say nothing of what it goes over, and where the goal's sides differ only inside a constructor they share, as in one field of a record, it is about that place alone.
 * 5. those of 2 where the goal has the call on both sides as it is, or where the fact is put in place of a constant such as `True{}`
 * What a call gives is read from its def's type, computed by Bend where that type is itself a call, as the type of a def that walks a declared type is.
 * None of 2 to 5 is stated while the goal has a truth table, below, not tried yet. One that is found gives the open laws all their turns again.
 *
 * After even those, one still open with a goal whose sides are the same but for how they put at most four terms together with `&&`, `||`
 * and `!` gets the helper law that the two are equal whatever those terms are, as one of its three. It is stated only where the
 * truth table says so, and proven by a split on every variable. It too gives the open laws all their turns again.
 */
export async function findProofs(input: SearchInput): Promise<Search> {
  const context = contextOf(input);
  const { found, ways } = context;
  const reused = await reuseEarlier(input, context);
  const refuted: ({ readonly law: BendLaw } & Disproof)[] = [];
  let open: readonly Unproven[] = input.laws.filter((law) => !reused.has(law)).map((law) => unproven(context, law, shapesOf(law, ways)));
  /** Give every open law a turn; whether one was found. */
  const turns = async (deeper: boolean): Promise<boolean> => {
    const before = found.length;
    const pass = await turnsFor(context, open, deeper);
    open = pass.open;
    refuted.push(...pass.refuted);
    return found.length > before;
  };
  /** Try the helper laws `helpers` gives for every open law; whether one was found. */
  const helped = async (helpers: Parameters<typeof helpFor>[2]): Promise<boolean> => {
    const pass = await helpFor(context, open, helpers);
    open = pass.open;
    return pass.isHelped;
  };
  while ((await turns(false)) || (await helped(helpersFor)) || (await turns(true)) || (await helped(lastHelpersFor)) || (await helped((_, o) => tableHelpersFor(o))));
  return { found: withoutUnused(found), reused: reused.size, refuted, open: open.map((o) => ({ law: o.law, output: lastAnswer(o)?.output ?? "" })) };
}
