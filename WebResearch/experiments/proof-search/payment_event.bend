# The functions that must be right, written over the types generated from
# src/types.ts (bend/types.bend). Everything else stays in TypeScript.
import Base
import ./types.bend as T
import ./int.bend as I

def step.pay(s: T.PaymentState, x: Nat) -> T.PaymentState:
  match s:
    case T.Pending{}: T.Paid{x}
    case T.Paid{a}: T.Paid{a}
    case T.Refunded{a}: T.Refunded{a}
    case T.Failed{}: T.Failed{}

def step.refund(s: T.PaymentState) -> T.PaymentState:
  match s:
    case T.Pending{}: T.Pending{}
    case T.Paid{a}: T.Refunded{a}
    case T.Refunded{a}: T.Refunded{a}
    case T.Failed{}: T.Failed{}

def step.decline(s: T.PaymentState) -> T.PaymentState:
  match s:
    case T.Pending{}: T.Failed{}
    case T.Paid{a}: T.Paid{a}
    case T.Refunded{a}: T.Refunded{a}
    case T.Failed{}: T.Failed{}

def step(state: T.PaymentState, event: T.PaymentEvent) -> T.PaymentState:
  match event:
    case T.Pay{x}: step.pay(state, x)
    case T.Refund{}: step.refund(state)
    case T.Decline{}: step.decline(state)

def replay(events: List<&2, T.PaymentEvent>, state: T.PaymentState) -> T.PaymentState:
  match events:
    case Nil{}: state
    case e <> rest: replay(rest, step(state, e))

def refundable(state: T.PaymentState) -> Nat:
  match state:
    case T.Paid{amt}: amt
    case T.Pending{}: 0n
    case T.Refunded{amt}: 0n
    case T.Failed{}: 0n

def subtotal(items: List<&2, T.LineItem>) -> Nat:
  match items:
    case Nil{}: 0n
    case T.LineItem{sku, priceCents, qty} <> rest:
      Nat.add(Nat.mul(priceCents, qty), subtotal(rest))

def order_total(order: T.Order) -> Nat:
  match order:
    case T.Order{id, currency, items, coupon, giftNote, createdAt, expedited}:
      subtotal(items)

# --- ledger: Int, Map and a tuple --------------------------------------------

def net(deltas: List<&2, I.Int>) -> I.Int:
  match deltas:
    case Nil{}: I.Int.zero()
    case d <> rest: I.Int.add(d, net(rest))

def map_value(r: Map<&2, I.Int> & I.Int) -> I.Int:
  match r:
    case (m, v): v

def balance_of(ledger: T.Ledger, account: String) -> I.Int:
  match ledger:
    case T.Ledger{balances, limits}:
      map_value(Map.get(I.Int, I.Int.zero(), balances, account))

# Map.get hands the map back with the value, so the map is used once.
def adjust_balances(r: Map<&2, I.Int> & I.Int, account: String, delta: I.Int) -> Map<&2, I.Int>:
  match r:
    case (m, old): Map.set(&2, I.Int, m, account, I.Int.add(old, delta))

def apply_adjustment(ledger: T.Ledger, adj: T.Adjustment) -> T.Ledger:
  match ledger:
    case T.Ledger{balances, limits}:
      match adj:
        case T.Adjustment{+account, delta}:
          T.Ledger{adjust_balances(Map.get(I.Int, I.Int.zero(), balances, account), account, delta), limits}
