# bend-bridge Int: a signed whole number, which Bend's Base library doesn't have.
#
#   IntPos{n}  is  n         (0, 1, 2, ...)
#   IntNeg{n}  is  -(n + 1)  (-1, -2, ...)
#
# so every integer has exactly one form (there is no "-0"), and equality of
# Ints is equality of the numbers. TS side: the `Int` brand, a whole number
# from -(2^48-1) to 2^48-1 (symmetric, so no step needs a Nat past 2^48-1).
import Base

type Int is Data:
  IntPos{n: Nat}
  IntNeg{n: Nat}

def Int.zero() -> Int:
  IntPos{0n}

def Int.from_nat(n: Nat) -> Int:
  IntPos{n}

def Int.neg(x: Int) -> Int:
  match x:
    case IntPos{n}:
      match n:
        case 0n: IntPos{0n}
        case 1n+p: IntNeg{p}
    case IntNeg{n}: IntPos{1n+n}

# a - b for two naturals, as an Int. Built from Base's Nat.is_lt / Nat.sub,
# which Bend compiles to one JS operation each, so this is O(1) at run time.
def Int.nat_sub.pick(lt: Bool, a: Nat, b: Nat) -> Int:
  match lt:
    case True{}: IntNeg{Nat.sub(Nat.sub(b, a), 1n)}
    case False{}: IntPos{Nat.sub(a, b)}

def Int.nat_sub(+a: Nat, +b: Nat) -> Int:
  Int.nat_sub.pick(Nat.is_lt(a, b), a, b)

def Int.add(x: Int, y: Int) -> Int:
  match x y:
    case IntPos{a} IntPos{b}: IntPos{Nat.add(b, a)}
    case IntNeg{a} IntNeg{b}: IntNeg{1n+Nat.add(a, b)}
    case IntPos{a} IntNeg{b}: Int.nat_sub(a, 1n+b)
    case IntNeg{a} IntPos{b}: Int.nat_sub(b, 1n+a)

def Int.sub(x: Int, y: Int) -> Int:
  Int.add(x, Int.neg(y))

def Int.mul(x: Int, y: Int) -> Int:
  match x y:
    case IntPos{a} IntPos{b}: IntPos{Nat.mul(b, a)}
    case IntNeg{a} IntNeg{b}: IntPos{Nat.mul(1n+b, 1n+a)}
    case IntPos{a} IntNeg{b}: Int.neg(IntPos{Nat.mul(1n+b, a)})
    case IntNeg{a} IntPos{b}: Int.neg(IntPos{Nat.mul(b, 1n+a)})

def Int.is_lt(x: Int, y: Int) -> Bool:
  match x y:
    case IntPos{a} IntPos{b}: Nat.is_lt(a, b)
    case IntNeg{a} IntNeg{b}: Nat.is_lt(b, a)
    case IntNeg{a} IntPos{b}: True{}
    case IntPos{a} IntNeg{b}: False{}

def Int.is_neg(x: Int) -> Bool:
  match x:
    case IntPos{n}: False{}
    case IntNeg{n}: True{}

# --- laws, proven here, so every project that uses Int gets them ---------------

law Int.neg_neg:
  for x: Int
  {Int.neg(Int.neg(x)) == x : Int}

def Int.neg_neg(x):
  match x:
    case IntPos{n}:
      match n:
        case 0n: {==}
        case 1n+p: {==}
    case IntNeg{n}: {==}

law Int.lemma.lt_self:
  for a: Nat
  {Nat.is_lt(a, a) == False{} : Bool}

def Int.lemma.lt_self(a):
  match a:
    case 0n: {==}
    case 1n+p: Int.lemma.lt_self(p)

law Int.lemma.sub_self:
  for a: Nat
  {Nat.sub(a, a) == 0n : Nat}

def Int.lemma.sub_self(a):
  match a:
    case 0n: {==}
    case 1n+p: Int.lemma.sub_self(p)

law Int.nat_sub_self:
  for +a: Nat
  {Int.nat_sub(a, a) == IntPos{0n} : Int}

def Int.nat_sub_self(a):
  %Equal.sym(Bool, Nat.is_lt(a, a), False{}, Int.lemma.lt_self(a)) : {Int.nat_sub.pick(_, a, a) == IntPos{0n} : Int}
  %Equal.sym(Nat, Nat.sub(a, a), 0n, Int.lemma.sub_self(a)) : {IntPos{_} == IntPos{0n} : Int}
  {==}

law Int.add_zero:
  for x: Int
  {Int.add(x, Int.zero()) == x : Int}

def Int.add_zero(x):
  match x:
    case IntPos{a}: {==}
    case IntNeg{a}:
      match a:
        case 0n: {==}
        case 1n+q: {==}

law Int.sub_self:
  for x: Int
  {Int.sub(x, x) == Int.zero() : Int}

def Int.sub_self(x):
  match x:
    case IntPos{n}:
      match n:
        case 0n: {==}
        case 1n+p: Int.nat_sub_self(1n+p)
    case IntNeg{n}: Int.nat_sub_self(1n+n)

law Int.mul_zero:
  for x: Int
  {Int.mul(x, Int.zero()) == Int.zero() : Int}

def Int.mul_zero(x):
  match x:
    case IntPos{a}: {==}
    case IntNeg{a}: {==}
