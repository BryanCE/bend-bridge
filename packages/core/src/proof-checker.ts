/**
 * What the proof search asks of a checker. Its answers are hints: the installed Bend decides what is proven.
 *
 * @module
 */
import type { BendOutcome } from "./bend-failure.ts";
import type { BendLaw, Param } from "./bend-term.ts";
import type { TranslationImports } from "./emit-translation.ts";
import type { FoundProof } from "./proof.ts";
import type { Files, StartBend } from "./workspace.ts";

/** Why a checker refused a proof. `line` in `outcome` counts from the first line of the proof's body, which is 0. `output` is Bend's own text. */
export type Refused = { readonly kind: "refused"; readonly outcome: BendOutcome; readonly output: string };

/** A checker's answer to one proof. */
export type CheckAnswer = { readonly kind: "accepted" } | Refused;

/** What is left to prove where a body has `?TODO`: the equality's two sides and its type, and what is in scope, as Bend prints them. `line` counts from the body's first line. */
export type OpenGoal = {
  readonly expected: string;
  readonly observed: string;
  readonly type: string;
  readonly context: readonly { readonly name: string; readonly type: string }[];
  readonly line: number;
};

/** The goals of a body with holes, in the order the holes are written; or why Bend refused the rest of it. */
export type GoalsAnswer = { readonly kind: "goals"; readonly goals: readonly OpenGoal[] } | Refused;

/** Checks proofs of laws against one translated module. `proven` are the laws a body may use as `L.<law>`, each after those it uses. */
export type ProofChecker = {
  readonly check: (law: BendLaw, body: readonly string[], proven: readonly FoundProof[]) => Promise<CheckAnswer>;
  /** What each `?TODO` in `body` still has to prove, all from one check. */
  readonly goals: (law: BendLaw, body: readonly string[], proven: readonly FoundProof[]) => Promise<GoalsAnswer>;
  /** The type of `term`, one line, over the variables in `scope`, as Bend prints it: computed. Undefined where Bend infers none: it knows no name in it, or it is a value such as `Nil{}`, which has many types. */
  readonly typeOf: (term: string, scope: readonly Param[], proven: readonly FoundProof[]) => Promise<string | undefined>;
  readonly close: () => Promise<void>;
};

/** What a checker is opened on. */
export type CheckerInput = {
  readonly files: Files;
  /** The installed bend: every check of the bend checker, and what the loaded one can't answer. */
  readonly bend: StartBend;
  /** The folder of the translated module, absolute. */
  readonly folder: string;
  /** The translated module and the libraries, as an import in `folder` names them. */
  readonly module: string;
  readonly imports: TranslationImports;
  /** The longest one check may take, in milliseconds. */
  readonly limit: number;
  /** How many checks of the installed bend may run at once. */
  readonly atOnce: number;
};
