# The certificate: the source as IR data, and a proof that the interpreter,
# run on that data, gives what the generated Bend function gives.
import Base
import ./ir.bend as I
import ./pay.bend as P

# Encoders, generated from the types.
def enc_state(s: P.State) -> I.V:
  match s:
    case P.Pending{}: I.VObj{"pending", I.VNil{}}
    case P.Paid{a}: I.VObj{"paid", I.VCons{"amountCents", I.VNum{a}, I.VNil{}}}
    case P.Refunded{a}: I.VObj{"refunded", I.VCons{"amountCents", I.VNum{a}, I.VNil{}}}
    case P.Failed{}: I.VObj{"failed", I.VNil{}}

def enc_event(e: P.PayEvent) -> I.V:
  match e:
    case P.Pay{a}: I.VObj{"pay", I.VCons{"amountCents", I.VNum{a}, I.VNil{}}}
    case P.Refund{}: I.VObj{"refund", I.VNil{}}
    case P.Decline{}: I.VObj{"decline", I.VNil{}}

def enc_events(es: List<&2, P.PayEvent>) -> I.V:
  match es:
    case Nil{}: I.VNil{}
    case e <> rest: I.VCons{"", enc_event(e), enc_events(rest)}

# step, as IR data (what the TS reader produced).
def step_ir() -> I.S:
  I.If{"state", "pending",
    I.If{"event", "pay", I.Ret{I.Make{"paid", I.ECons{"amountCents", I.Field{"event", "amountCents"}, I.ENil{}}}}, I.End{},
    I.If{"event", "refund", I.Ret{I.Var{"state"}}, I.End{},
    I.Ret{I.Make{"failed", I.ENil{}}}}},
    I.End{},
  I.If{"state", "paid",
    I.If{"event", "refund", I.Ret{I.Make{"refunded", I.ECons{"amountCents", I.Field{"state", "amountCents"}, I.ENil{}}}}, I.End{},
    I.Ret{I.Var{"state"}}},
    I.End{},
  I.Ret{I.Make{"failed", I.ENil{}}}}}

def step_env(s: P.State, e: P.PayEvent) -> I.V:
  I.VCons{"state", enc_state(s), I.VCons{"event", enc_event(e), I.VNil{}}}

law step_ok:
  for s: P.State
  for e: P.PayEvent
  {I.run(step_ir(), I.VNil{}, step_env(s, e)) == I.Gave{enc_state(P.step(s, e))} : I.R}

def step_ok(s, e):
  match s e:
    case P.Pending{} P.Pay{b}: {==}
    case P.Pending{} P.Refund{}: {==}
    case P.Pending{} P.Decline{}: {==}
    case P.Paid{a} P.Pay{b}: {==}
    case P.Paid{a} P.Refund{}: {==}
    case P.Paid{a} P.Decline{}: {==}
    case P.Refunded{a} P.Pay{b}: {==}
    case P.Refunded{a} P.Refund{}: {==}
    case P.Refunded{a} P.Decline{}: {==}
    case P.Failed{} P.Pay{b}: {==}
    case P.Failed{} P.Refund{}: {==}
    case P.Failed{} P.Decline{}: {==}
