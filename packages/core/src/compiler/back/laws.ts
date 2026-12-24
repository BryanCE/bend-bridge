/**
 * Laws in block form as Bend's, with a def for each side or condition that chooses or goes through a list.
 *
 * @module
 */
import { freshName, isBendName } from "../../bend-names.ts";
import { type BendDef, type BendLaw, type Expr, hypothesesOf } from "../../bend-term.ts";
import { TRANSLATION_ALIASES } from "../../bend-libraries.ts";
import { BOOL, type K } from "../../ir.ts";
import { calling } from "../../lower/terms.ts";
import { type BlockLaw, eachInside, type Exp } from "../block.ts";
import { scopeOf } from "../type-of.ts";
import { isFallback } from "./choices.ts";
import type { Module, Val, Var } from "./code.ts";
import { bendType, bound, type Cx, problem } from "./context.ts";
import { freshIn } from "./copies.ts";
import { defsOf } from "./functions.ts";
import { codeOf } from "./recur.ts";
import { valueIn } from "./values.ts";

/** Whether `e` holds a value that only a def can compute: Bend matches to choose, to read a part of a value and to go through a list, and only a def's body holds a `match`. */
const needsDef = (e: Exp): boolean => {
  if (e.e === "field" || e.e === "over" || e.e === "sort" || e.e === "series" || (e.e === "do" && !isFallback(e))) return true;
  let needs = false;
  const see = (x: Exp): void => { needs ||= needsDef(x); };
  // The two sides of a fallback are no part of the law but its value and what stands in for that.
  if (e.e === "do" && e.body.t === "match") see(e.body.on);
  else eachInside(e, { exp: see, term: () => undefined });
  return needs;
};

const inModule = (name: string): string => `${TRANSLATION_ALIASES.module}.${name}`;

/** `law` with the defs it calls, which go after the functions; undefined where the module has a new problem. */
export const lawOf = (module: Module, law: BlockLaw): { readonly law: BendLaw; readonly defs: readonly BendDef[] } | undefined => {
  const { problems } = module;
  const before = problems.length;
  const names = new Map<Var, string>();
  const used = new Set([law.name, ...hypothesesOf(law.given)]);
  const own: Module = { ...module, defName: (id) => { const name = module.defName(id); return name === undefined ? undefined : inModule(name); } };
  const cx: Cx = {
    module: own, host: law.name, ret: law.type, bodies: new Map(), scope: scopeOf(module.types, law.params), vars: new Map(), fresh: freshIn([law.lhs, law.rhs, ...law.given], law.params),
    labels: new Map(), heads: new Map(), stands: new Map(), beside: new Map(), self: (_, at) => problem(cx, at, `the law ${law.name} calls itself`, "call a function"), value: valueIn(law.name), code: codeOf,
  };
  const params = law.params.map((p) => {
    const x = bound(cx, p);
    const name = freshName(x.hint, used);
    names.set(x, name);
    used.add(name);
    return { name, type: bendType(cx, p.type) };
  });

  /** `v`, which chooses nothing and opens nothing. */
  const expr = (v: Val): Expr => {
    switch (v.v) {
      case "var": return { t: "var", name: names.get(v.of) ?? v.of.hint };
      case "closed": return v.expr;
      case "ctor": return { t: "ctor", ctor: v.ctor, args: v.args.map(expr) };
      case "def": return calling(v.fn, ...v.args.map(expr));
      case "part":
      case "run": throw new Error(`bend-bridge: a side of the law ${law.name} needs a def of its own`);
    }
  };
  const defs: BendDef[] = [];
  /** `e`, a side or condition of the law: a call of its own def `law.<law>.<place>` where it needs one. */
  const side = (e: Exp, type: K, place: string, what: string): Expr => {
    if (!needsDef(e)) return expr(cx.value({ ...cx, ret: type }, e));
    const name = `law.${law.name}.${place}`;
    defs.push(...defsOf(module, { id: name, name, doc: [`${what} of the law ${law.name}.`], params: law.params, ret: type, body: { t: "return", value: e, at: law.at }, at: law.at }, "side", name));
    return calling(inModule(name), ...params.map((p): Expr => ({ t: "var", name: p.name })));
  };

  const given = law.given.map((when, i) => side(when, BOOL, `given${i + 1}`, `Condition ${i + 1}`));
  const lhs = side(law.lhs, law.type, "left", "The left side");
  const rhs = side(law.rhs, law.type, "right", "The right side");
  if (!isBendName(law.name)) problems.push({ where: law.at, problem: `law name ${law.name} isn't a plain Bend name`, fix: "name the law with lowercase letters, digits and _" });
  if (problems.length > before) return undefined;
  return { law: { doc: law.doc, name: law.name, params, given, lhs, rhs, type: bendType(cx, law.type) }, defs };
};
