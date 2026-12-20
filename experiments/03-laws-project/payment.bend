# A payment's lifecycle as a pure reducer. The TS backend owns HTTP, the
# database and the clock; this file only decides the next state.
import Base

type Payment is Data:
  Pending{}
  Paid{amount: Nat}
  Refunded{amount: Nat}
  Failed{}

type Txn is Data:
  Pay{amount: Nat}
  Refund{}
  Decline{}

def step(state: Payment, event: Txn) -> Payment:
  match state:
    case Pending{}:
      match event:
        case Pay{amt}: Paid{amt}
        case Refund{}: Pending{}
        case Decline{}: Failed{}
    case Paid{+amt}:
      match event:
        case Pay{x}: Paid{amt}
        case Refund{}: Refunded{amt}
        case Decline{}: Paid{amt}
    case Refunded{amt}: Refunded{amt}
    case Failed{}: Failed{}

def replay(events: List<&2, Txn>, state: Payment) -> Payment:
  match events:
    case Nil{}: state
    case e <> rest: replay(rest, step(state, e))

def refundable(state: Payment) -> Nat:
  match state:
    case Paid{amt}: amt
    case Pending{}: 0n
    case Refunded{amt}: 0n
    case Failed{}: 0n
