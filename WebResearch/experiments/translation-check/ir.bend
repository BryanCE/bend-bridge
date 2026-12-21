# A tiny host IR as Bend data, and an interpreter for it.
import Base

# A host value. An object is a tag and a chain of named fields.
type V is Data:
  VNum{n: Nat}
  VObj{tag: String, fields: V}
  VNil{}
  VCons{name: String, val: V, rest: V}
  VErr{}

# An expression. Args is a chain, like fields.
type E is Data:
  Var{x: String}
  Field{x: String, f: String}
  Make{tag: String, args: E}
  Num{n: Nat}
  ENil{}
  ECons{name: String, e: E, rest: E}

# A statement chain; each statement holds what runs after it.
type S is Data:
  End{}
  Ret{e: E}
  Set{x: String, e: E, next: S}
  If{x: String, tag: String, yes: S, no: S, next: S}
  Call{x: String, body: S, args: E, next: S}
  For{xs: E, loop: S}
  Loop{x: String, body: S, next: S}

# How a statement chain ends: fell out with an environment, or returned.
type R is Data:
  Fell{env: V}
  Gave{v: V}

def pickv(c: Bool, a: V, b: V) -> V:
  match c:
    case True{}: a
    case False{}: b

def pickr(c: Bool, a: R, b: R) -> R:
  match c:
    case True{}: a
    case False{}: b

def get(env: V, +x: String) -> V:
  match env:
    case VCons{k, v, rest}: pickv(String.eq(k, x), v, get(rest, x))
    case VNil{}: VErr{}
    case VNum{n}: VErr{}
    case VObj{t, f}: VErr{}
    case VErr{}: VErr{}

def set(env: V, +x: String, +v: V) -> V:
  match env:
    case VCons{+k, +w, +rest}: pickv(String.eq(k, x), VCons{k, v, rest}, VCons{k, w, set(rest, x, v)})
    case VNil{}: VCons{x, v, VNil{}}
    case VNum{n}: VErr{}
    case VObj{t, f}: VErr{}
    case VErr{}: VErr{}

def fields(v: V) -> V:
  match v:
    case VObj{t, f}: f
    case VNum{n}: VErr{}
    case VNil{}: VErr{}
    case VCons{k, w, r}: VErr{}
    case VErr{}: VErr{}

def has_tag(v: V, t: String) -> Bool:
  match v:
    case VObj{u, f}: String.eq(u, t)
    case VNum{n}: False{}
    case VNil{}: False{}
    case VCons{k, w, r}: False{}
    case VErr{}: False{}

def eval(e: E, +env: V) -> V:
  match e:
    case Var{x}: get(env, x)
    case Field{x, f}: get(fields(get(env, x)), f)
    case Make{t, args}: VObj{t, eval(args, env)}
    case Num{n}: VNum{n}
    case ENil{}: VNil{}
    case ECons{k, a, r}: VCons{k, eval(a, env), eval(r, env)}

# Run k where r fell out; a returned value skips it.
def then(r: R, k: V -> R) -> R:
  match r:
    case Fell{env}: k(env)
    case Gave{v}: Gave{v}

# Give k a call's result; a body that fell out has none.
def result(r: R, k: V -> R) -> R:
  match r:
    case Fell{env}: Gave{VErr{}}
    case Gave{v}: k(v)

# vs is the rest of the list a Loop walks; other statements ignore it.
def run(+s: S, vs: V, +env: V) -> R:
  match s:
    case End{}: Fell{env}
    case Ret{e}: Gave{eval(e, env)}
    case Set{x, e, next}: run(next, VNil{}, set(env, x, eval(e, env)))
    case If{x, t, yes, no, next}:
      then(pickr(has_tag(get(env, x), t), run(yes, VNil{}, env), run(no, VNil{}, env)), env2 => run(next, VNil{}, env2))
    case Call{x, body, args, next}:
      result(run(body, VNil{}, eval(args, env)), v => run(next, VNil{}, set(env, x, v)))
    case For{xs, loop}: run(loop, eval(xs, env), env)
    case Loop{x, body, next}:
      match vs:
        case VCons{k, v, rest}:
          then(run(body, VNil{}, set(env, x, v)), env2 => run(Loop{x, body, next}, rest, env2))
        case VNil{}: run(next, VNil{}, env)
        case VNum{n}: Gave{VErr{}}
        case VObj{t, f}: Gave{VErr{}}
        case VErr{}: Gave{VErr{}}
