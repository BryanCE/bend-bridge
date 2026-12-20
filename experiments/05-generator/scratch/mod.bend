import Base
import ./types.bend as T

def pay(s: T.PaymentState, amt: Nat) -> T.PaymentState:
  match s:
    case T.Pending{}: T.Paid{amt}
    case T.Paid{amountCents}: T.Paid{amountCents}

def first(xs: List<&2, T.Color>) -> Maybe<&2, T.Color>:
  match xs:
    case Nil{}: None{}
    case h <> t: Some{h}
