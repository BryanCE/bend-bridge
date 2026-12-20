# Each law, with its proof right under it. `bend LAWS.bend` checks them all;
# bend-ts runs that (and --verdict) before writing any TS code.
import Base
import ./types.bend as T
import ./int.bend as I
import ./payment.bend as P

# Once refunded, no later event of any kind changes the payment.
law refunded_is_final:
  for +events: List<&2, T.PaymentEvent>
  for +n: Nat
  {P.replay(events, T.Refunded{n}) == T.Refunded{n} : T.PaymentState}

def refunded_is_final(events, n):
  match events:
    case Nil{}: {==}
    case e <> rest: refunded_is_final(rest, n)

# Once failed, no later event changes it either.
law failed_is_final:
  for +events: List<&2, T.PaymentEvent>
  {P.replay(events, T.Failed{}) == T.Failed{} : T.PaymentState}

def failed_is_final(events):
  match events:
    case Nil{}: {==}
    case e <> rest: failed_is_final(rest)

# A second pay never overwrites the first amount.
law first_pay_wins:
  for a: Nat
  for b: Nat
  {P.step(P.step(T.Pending{}, T.Pay{a}), T.Pay{b}) == T.Paid{a} : T.PaymentState}

def first_pay_wins(a, b):
  {==}

# After a refund, nothing is left to refund.
law nothing_left_after_refund:
  for +events: List<&2, T.PaymentEvent>
  for +n: Nat
  {P.refundable(P.replay(events, T.Refunded{n})) == 0n : Nat}

def nothing_left_after_refund(events, n):
  Equal.cong(T.PaymentState, Nat, P.refundable, P.replay(events, T.Refunded{n}), T.Refunded{n}, refunded_is_final(events, n))

# An empty cart costs nothing.
law empty_cart_is_free:
  {P.subtotal([]) == 0n : Nat}

def empty_cart_is_free():
  {==}

# Each line adds exactly price × quantity.
law line_adds_price_times_qty:
  for sku: String
  for p: Nat
  for q: Nat
  for +rest: List<&2, T.LineItem>
  {P.subtotal(T.LineItem{sku, p, q} <> rest) == Nat.add(Nat.mul(p, q), P.subtotal(rest)) : Nat}

def line_adds_price_times_qty(sku, p, q, rest):
  {==}

# No adjustments: the net change is zero.
law net_of_nothing_is_zero:
  {P.net([]) == I.Int.zero() : I.Int}

def net_of_nothing_is_zero():
  {==}

# A charge and its exact reversal cancel out.
law charge_and_reversal_cancel:
  for +c: I.Int
  {P.net([c, I.Int.neg(c)]) == I.Int.zero() : I.Int}

def charge_and_reversal_cancel(c):
  # net([c, -c]) is c + (-c + 0); drop the + 0 (Int.add_zero), then c - c = 0 (Int.sub_self).
  %Equal.sym(I.Int, I.Int.add(I.Int.neg(c), I.Int.zero()), I.Int.neg(c), I.Int.add_zero(I.Int.neg(c))) : {I.Int.add(c, _) == I.Int.zero() : I.Int}
  I.Int.sub_self(c)
