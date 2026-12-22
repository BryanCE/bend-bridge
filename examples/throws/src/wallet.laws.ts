import { eq, implies, law, throws, type Nat } from "@bend-bridge/ts";
import { firstBig, label, withdraw, withdrawTwice } from "./wallet.ts";

export const closed_throws = law((amount: Nat) => throws(() => withdraw({ status: "closed" }, amount)));
export const too_much_throws = law((balance: Nat, amount: Nat) => implies(amount > balance, () => throws(() => withdraw({ status: "open", balance }, amount))));
export const takes_the_amount = law((balance: Nat, amount: Nat) => implies(balance >= amount, () => eq(withdraw({ status: "open", balance }, amount), balance - amount)));
export const nothing_twice = law((balance: Nat) => eq(withdrawTwice({ status: "open", balance }, 0, 0), balance));
export const closed_twice = law((a: Nat, b: Nat) => throws(() => withdrawTwice({ status: "closed" }, a, b)));
export const none_in_nothing = law((limit: Nat) => throws(() => firstBig([], limit)));
export const open_label = law((balance: Nat) => eq(label({ status: "open", balance }), "open"));
