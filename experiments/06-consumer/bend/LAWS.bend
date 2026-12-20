import Base
import ./types.bend as T
import ./payment.bend as P

# Once refunded, no later event changes the payment.
law refunded_is_final:
  for +events: List<&2, T.PaymentEvent>
  for +n: Nat
  {P.replay(events, T.Refunded{n}) == T.Refunded{n} : T.PaymentState}

def refunded_is_final(events, n):
  match events:
    case Nil{}: {==}
    case e <> rest: refunded_is_final(rest, n)
