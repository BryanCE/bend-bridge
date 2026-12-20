import Base
import ./payment.bend as P
import ./LAWS.bend as Laws

def Laws.refunded_is_final(events, n):
  match events:
    case Nil{}:
      {==}
    case e <> rest:
      Laws.refunded_is_final(rest, n)

def Laws.failed_is_final(events):
  match events:
    case Nil{}:
      {==}
    case e <> rest:
      Laws.failed_is_final(rest)

def Laws.first_pay_wins(a, b):
  {==}

def Laws.nothing_left_after_refund(events, n):
  # refundable applied to both sides of refunded_is_final; the right side computes to 0n.
  Equal.cong(P.Payment, Nat, P.refundable, P.replay(events, P.Refunded{n}), P.Refunded{n}, Laws.refunded_is_final(events, n))
