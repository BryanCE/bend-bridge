// Every kind of type that can't cross into Bend (yet). The generator must
// report all of them at once, each with a fix, and write nothing.
import type { Nat } from "../../../../bend-ts/runtime.ts";

export class Customer { constructor(public name: string) {} }
export type Box<T> = { value: T };

export interface Everything {
  ok: Nat;                        // fine
  price: number;                  // plain number: which Bend number?
  meta: any;
  payload: unknown;
  big: bigint;
  tags: Map<string, Nat>;         // fine now (Bend Map)
  scores: Record<string, Nat>;    // fine now (Bend Map)
  pair: [Nat, string];            // fine now (generated record)
  byId: Map<number, Nat>;         // number keys
  seen: Set<string>;
  ro: ReadonlyMap<string, Nat>;
  optTuple: [Nat, string?];       // optional element
  restTuple: [Nat, ...string[]];  // rest element
  mixedIndex: { total: Nat; [k: string]: Nat };
  numIndex: { [k: number]: Nat };
  onDone: () => void;
  pending: Promise<Nat>;
  customer: Customer;
  boxed: Box<Nat>;
  slug: `ord_${string}`;
  id: symbol;
}

export type Shape = { w: Nat } | { r: Nat };  // no tag field
export type Mixed = string | { n: Nat };        // object + primitive
export type MaybeNum = Nat | null;              // a named type that is nullable
