# The function a lowering would generate from payments.ts, plus a loop over it.
import Base

type State is Data:
  Pending{}
  Paid{amt: Nat}
  Refunded{amt: Nat}
  Failed{}

type PayEvent is Data:
  Pay{amt: Nat}
  Refund{}
  Decline{}

def step(state: State, event: PayEvent) -> State:
  match state:
    case Pending{}:
      match event:
        case Pay{a}: Paid{a}
        case Refund{}: Pending{}
        case Decline{}: Failed{}
    case Paid{+a}:
      match event:
        case Pay{b}: Paid{a}
        case Refund{}: Refunded{a}
        case Decline{}: Paid{a}
    case Refunded{a}: Refunded{a}
    case Failed{}: Failed{}

def replay(events: List<&2, PayEvent>, state: State) -> State:
  match events:
    case Nil{}: state
    case e <> rest: replay(rest, step(state, e))
