import Base
import ./payment.bend as P

# Once refunded, no later event of any kind changes the payment.
law refunded_is_final:
  for +events: List<&2, P.Txn>
  for +n: Nat
  {P.replay(events, P.Refunded{n}) == P.Refunded{n} : P.Payment}

# Once failed, no later event changes it either.
law failed_is_final:
  for +events: List<&2, P.Txn>
  {P.replay(events, P.Failed{}) == P.Failed{} : P.Payment}

# A second Pay never overwrites the first amount.
law first_pay_wins:
  for a: Nat
  for b: Nat
  {P.step(P.step(P.Pending{}, P.Pay{a}), P.Pay{b}) == P.Paid{a} : P.Payment}

# After a refund, nothing is left to refund.
law nothing_left_after_refund:
  for +events: List<&2, P.Txn>
  for +n: Nat
  {P.refundable(P.replay(events, P.Refunded{n})) == 0n : Nat}
