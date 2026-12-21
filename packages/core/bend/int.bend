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

def Int.is_le(x: Int, y: Int) -> Bool:
  match x y:
    case IntPos{a} IntPos{b}: Nat.is_le(a, b)
    case IntNeg{a} IntNeg{b}: Nat.is_le(b, a)
    case IntNeg{a} IntPos{b}: True{}
    case IntPos{a} IntNeg{b}: False{}

def Int.is_eq(x: Int, y: Int) -> Bool:
  match x y:
    case IntPos{a} IntPos{b}: Nat.is_eq(a, b)
    case IntNeg{a} IntNeg{b}: Nat.is_eq(a, b)
    case IntNeg{a} IntPos{b}: False{}
    case IntPos{a} IntNeg{b}: False{}

def Int.is_ne(x: Int, y: Int) -> Bool:
  Bool.not(Int.is_eq(x, y))

def Int.is_gt(x: Int, y: Int) -> Bool:
  Int.is_lt(y, x)

def Int.is_ge(x: Int, y: Int) -> Bool:
  Int.is_le(y, x)

def Int.is_neg(x: Int) -> Bool:
  match x:
    case IntPos{n}: False{}
    case IntNeg{n}: True{}

# --- laws, proven here, so every project that uses Int gets them ---------------

# 0 and -1 are the first of each form, and different numbers.
law Int.zero_is_not_minus_one:
  {Int.is_eq(IntPos{0n}, IntNeg{0n}) == False{} : Bool}

def Int.zero_is_not_minus_one():
  {==}

# --- what the lemmas below need about the Nat inside an Int ---------------------

law Int.nat.lt_self:
  for a: Nat
  {Nat.is_lt(a, a) == False{} : Bool}

def Int.nat.lt_self(a):
  match a:
    case 0n: {==}
    case 1n+p: Int.nat.lt_self(p)

law Int.nat.le_self:
  for a: Nat
  {Nat.is_le(a, a) == True{} : Bool}

def Int.nat.le_self(a):
  match a:
    case 0n: {==}
    case 1n+p: Int.nat.le_self(p)

law Int.nat.eq_self:
  for a: Nat
  {Nat.is_eq(a, a) == True{} : Bool}

def Int.nat.eq_self(a):
  match a:
    case 0n: {==}
    case 1n+p: Int.nat.eq_self(p)

law Int.nat.sub_self:
  for a: Nat
  {Nat.sub(a, a) == 0n : Nat}

def Int.nat.sub_self(a):
  match a:
    case 0n: {==}
    case 1n+p: Int.nat.sub_self(p)

law Int.nat.add_zero:
  for a: Nat
  {Nat.add(a, 0n) == a : Nat}

def Int.nat.add_zero(a):
  match a:
    case 0n: {==}
    case 1n+p:
      %Int.nat.add_zero(p) : {1n+Nat.add(p, 0n) == 1n+_ : Nat}
      {==}

law Int.nat_sub_self:
  for +a: Nat
  {Int.nat_sub(a, a) == IntPos{0n} : Int}

def Int.nat_sub_self(a):
  %Equal.sym(Bool, Nat.is_lt(a, a), False{}, Int.nat.lt_self(a)) : {Int.nat_sub.pick(_, a, a) == IntPos{0n} : Int}
  %Equal.sym(Nat, Nat.sub(a, a), 0n, Int.nat.sub_self(a)) : {IntPos{_} == IntPos{0n} : Int}
  {==}

# --- lemmas, each stated left to right as a rewrite -----------------------------

law Int.lemma.lt_self:
  for x: Int
  {Int.is_lt(x, x) == False{} : Bool}

def Int.lemma.lt_self(x):
  match x:
    case IntPos{n}: Int.nat.lt_self(n)
    case IntNeg{n}: Int.nat.lt_self(n)

law Int.lemma.le_self:
  for x: Int
  {Int.is_le(x, x) == True{} : Bool}

def Int.lemma.le_self(x):
  match x:
    case IntPos{n}: Int.nat.le_self(n)
    case IntNeg{n}: Int.nat.le_self(n)

law Int.lemma.eq_self:
  for x: Int
  {Int.is_eq(x, x) == True{} : Bool}

def Int.lemma.eq_self(x):
  match x:
    case IntPos{n}: Int.nat.eq_self(n)
    case IntNeg{n}: Int.nat.eq_self(n)

law Int.lemma.gt_self:
  for x: Int
  {Int.is_gt(x, x) == False{} : Bool}

def Int.lemma.gt_self(x):
  Int.lemma.lt_self(x)

law Int.lemma.ge_self:
  for x: Int
  {Int.is_ge(x, x) == True{} : Bool}

def Int.lemma.ge_self(x):
  Int.lemma.le_self(x)

law Int.lemma.ne_self:
  for +x: Int
  {Int.is_ne(x, x) == False{} : Bool}

def Int.lemma.ne_self(x):
  %Equal.sym(Bool, Int.is_eq(x, x), True{}, Int.lemma.eq_self(x)) : {Bool.not(_) == False{} : Bool}
  {==}

law Int.lemma.add_zero_right:
  for x: Int
  {Int.add(x, IntPos{0n}) == x : Int}

def Int.lemma.add_zero_right(x):
  match x:
    case IntPos{n}: {==}
    case IntNeg{n}:
      match n:
        case 0n: {==}
        case 1n+p: {==}

law Int.lemma.add_zero_left:
  for x: Int
  {Int.add(IntPos{0n}, x) == x : Int}

def Int.lemma.add_zero_left(x):
  match x:
    case IntPos{n}:
      %Int.nat.add_zero(n) : {IntPos{Nat.add(n, 0n)} == IntPos{_} : Int}
      {==}
    case IntNeg{n}:
      match n:
        case 0n: {==}
        case 1n+p: {==}

law Int.lemma.sub_self:
  for x: Int
  {Int.sub(x, x) == IntPos{0n} : Int}

def Int.lemma.sub_self(x):
  match x:
    case IntPos{n}:
      match n:
        case 0n: {==}
        case 1n+p: Int.nat_sub_self(1n+p)
    case IntNeg{n}: Int.nat_sub_self(1n+n)

law Int.lemma.sub_zero:
  for x: Int
  {Int.sub(x, IntPos{0n}) == x : Int}

def Int.lemma.sub_zero(x):
  Int.lemma.add_zero_right(x)

law Int.lemma.mul_zero_right:
  for x: Int
  {Int.mul(x, IntPos{0n}) == IntPos{0n} : Int}

def Int.lemma.mul_zero_right(x):
  match x:
    case IntPos{n}: {==}
    case IntNeg{n}: {==}

law Int.lemma.mul_one_right:
  for x: Int
  {Int.mul(x, IntPos{1n}) == x : Int}

def Int.lemma.mul_one_right(x):
  match x:
    case IntPos{n}:
      %Int.nat.add_zero(n) : {IntPos{Nat.add(n, 0n)} == IntPos{_} : Int}
      {==}
    case IntNeg{n}:
      %Int.nat.add_zero(n) : {IntNeg{Nat.add(n, 0n)} == IntNeg{_} : Int}
      {==}

law Int.lemma.neg_neg:
  for x: Int
  {Int.neg(Int.neg(x)) == x : Int}

def Int.lemma.neg_neg(x):
  match x:
    case IntPos{n}:
      match n:
        case 0n: {==}
        case 1n+p: {==}
    case IntNeg{n}: {==}
