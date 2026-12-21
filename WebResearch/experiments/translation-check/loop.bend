# replay(events, state) { for (const e of events) state = step(state, e); return state }
import Base
import ./ir.bend as I
import ./pay.bend as P
import ./cert.bend as C

def loop_ir() -> I.S:
  I.Loop{"e",
    I.Call{"state", C.step_ir(), I.ECons{"state", I.Var{"state"}, I.ECons{"event", I.Var{"e"}, I.ENil{}}}, I.End{}},
    I.Ret{I.Var{"state"}}}

def replay_ir() -> I.S:
  I.For{I.Var{"events"}, loop_ir()}

# The loop invariant: any list left, any state, whatever e and events hold.
def loop_env(s: P.State, w: I.V, x: I.V) -> I.V:
  I.VCons{"state", C.enc_state(s), I.VCons{"events", w, I.VCons{"e", x, I.VNil{}}}}

law loop_ok:
  for +es: List<&2, P.PayEvent>
  for +s: P.State
  for +w: I.V
  for +x: I.V
  {I.run(loop_ir(), C.enc_events(es), loop_env(s, w, x)) == I.Gave{C.enc_state(P.replay(es, s))} : I.R}

def loop_ok(es, s, w, x):
  match es:
    case Nil{}: {==}
    case +e <> +rest:
      match e s:
        case P.Pay{+b} P.Pending{}: loop_ok(rest, P.Paid{b}, w, C.enc_event(P.Pay{b}))
        case P.Refund{} P.Pending{}: loop_ok(rest, P.Pending{}, w, C.enc_event(P.Refund{}))
        case P.Decline{} P.Pending{}: loop_ok(rest, P.Failed{}, w, C.enc_event(P.Decline{}))
        case P.Pay{+b} P.Paid{+a}: loop_ok(rest, P.Paid{a}, w, C.enc_event(P.Pay{b}))
        case P.Refund{} P.Paid{+a}: loop_ok(rest, P.Refunded{a}, w, C.enc_event(P.Refund{}))
        case P.Decline{} P.Paid{+a}: loop_ok(rest, P.Paid{a}, w, C.enc_event(P.Decline{}))
        case P.Pay{+b} P.Refunded{+a}: loop_ok(rest, P.Refunded{a}, w, C.enc_event(P.Pay{b}))
        case P.Refund{} P.Refunded{+a}: loop_ok(rest, P.Refunded{a}, w, C.enc_event(P.Refund{}))
        case P.Decline{} P.Refunded{+a}: loop_ok(rest, P.Refunded{a}, w, C.enc_event(P.Decline{}))
        case P.Pay{+b} P.Failed{}: loop_ok(rest, P.Failed{}, w, C.enc_event(P.Pay{b}))
        case P.Refund{} P.Failed{}: loop_ok(rest, P.Failed{}, w, C.enc_event(P.Refund{}))
        case P.Decline{} P.Failed{}: loop_ok(rest, P.Failed{}, w, C.enc_event(P.Decline{}))

law replay_ok:
  for +es: List<&2, P.PayEvent>
  for +s: P.State
  {I.run(replay_ir(), I.VNil{}, loop_env(s, C.enc_events(es), I.VErr{})) == I.Gave{C.enc_state(P.replay(es, s))} : I.R}

def replay_ok(es, s):
  loop_ok(es, s, C.enc_events(es), I.VErr{})
