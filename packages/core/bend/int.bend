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

def Int.abs(x: Int) -> Int:
  match x:
    case IntPos{n}: IntPos{n}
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

# a / b without its fraction, as JavaScript's Math.trunc(a / b): toward 0. 0 for b = 0.
def Int.div_trunc(x: Int, y: Int) -> Int:
  match x y:
    case IntPos{a} IntPos{b}: IntPos{Nat.div(a, b)}
    case IntNeg{a} IntNeg{b}: IntPos{Nat.div(1n+a, 1n+b)}
    case IntPos{a} IntNeg{b}: Int.neg(IntPos{Nat.div(a, 1n+b)})
    case IntNeg{a} IntPos{b}: Int.neg(IntPos{Nat.div(1n+a, b)})

# a / b rounded down, as JavaScript's Math.floor(a / b). -(a + 1) / b rounds down to -(a / b + 1), which is IntNeg{a / b}.
def Int.div_floor(x: Int, y: Int) -> Int:
  match x y:
    case IntPos{a} IntPos{b}: IntPos{Nat.div(a, b)}
    case IntNeg{a} IntNeg{b}: IntPos{Nat.div(1n+a, 1n+b)}
    case IntPos{0n} IntNeg{b}: IntPos{0n}
    case IntPos{1n+p} IntNeg{b}: IntNeg{Nat.div(p, 1n+b)}
    case IntNeg{a} IntPos{b}: IntNeg{Nat.div(a, b)}

# What Int.div_trunc leaves over, as JavaScript's a % b: it has the sign of a. a for b = 0.
def Int.rem(x: Int, y: Int) -> Int:
  match x y:
    case IntPos{a} IntPos{b}: IntPos{Nat.mod(a, b)}
    case IntNeg{a} IntNeg{b}: Int.neg(IntPos{Nat.mod(1n+a, 1n+b)})
    case IntPos{a} IntNeg{b}: IntPos{Nat.mod(a, 1n+b)}
    case IntNeg{a} IntPos{b}: Int.neg(IntPos{Nat.mod(1n+a, b)})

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

# The number as text, as JavaScript's String(n) writes it.
def Int.show(x: Int) -> String:
  match x:
    case IntPos{n}: Nat.show(n)
    case IntNeg{n}: SCon{'-', Nat.show(1n+n)}

# The position of the first match in a list, or -1 when there is none: what the
# list gives from whether its first item matches and what the `rest` of it gives.
# `rest` runs only when the first item doesn't match, as in Base's List.find.if.
def Int.position.next(found: Int) -> Int:
  match found:
    case IntPos{n}: IntPos{1n+n}
    case IntNeg{n}: IntNeg{n}

def Int.position.if(rest: Unit -> Int, hit: Bool) -> Int:
  match hit:
    case True{}: IntPos{0n}
    case False{}: Int.position.next(rest(Unit{}))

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

law Int.nat.add_succ:
  for a: Nat
  for b: Nat
  {Nat.add(a, 1n+b) == 1n+Nat.add(a, b) : Nat}

def Int.nat.add_succ(a, b):
  match a:
    case 0n: {==}
    case 1n+p:
      %Int.nat.add_succ(p, b) : {1n+Nat.add(p, 1n+b) == 1n+_ : Nat}
      {==}

law Int.nat.add_comm:
  for +a: Nat
  for +b: Nat
  {Nat.add(a, b) == Nat.add(b, a) : Nat}

def Int.nat.add_comm(a, b):
  match a:
    case 0n: Equal.sym(Nat, Nat.add(b, 0n), b, Int.nat.add_zero(b))
    case 1n+p:
      %Equal.sym(Nat, Nat.add(b, 1n+p), 1n+Nat.add(b, p), Int.nat.add_succ(b, p)) : {1n+Nat.add(p, b) == _ : Nat}
      %Int.nat.add_comm(p, b) : {1n+Nat.add(p, b) == 1n+_ : Nat}
      {==}

law Int.nat.add_assoc:
  for a: Nat
  for b: Nat
  for c: Nat
  {Nat.add(Nat.add(a, b), c) == Nat.add(a, Nat.add(b, c)) : Nat}

def Int.nat.add_assoc(a, b, c):
  match a:
    case 0n: {==}
    case 1n+p:
      %Int.nat.add_assoc(p, b, c) : {1n+Nat.add(Nat.add(p, b), c) == 1n+_ : Nat}
      {==}

law Int.nat_sub_self:
  for +a: Nat
  {Int.nat_sub(a, a) == IntPos{0n} : Int}

def Int.nat_sub_self(a):
  %Equal.sym(Bool, Nat.is_lt(a, a), False{}, Int.nat.lt_self(a)) : {Int.nat_sub.pick(_, a, a) == IntPos{0n} : Int}
  %Equal.sym(Nat, Nat.sub(a, a), 0n, Int.nat.sub_self(a)) : {IntPos{_} == IntPos{0n} : Int}
  {==}

law Int.nat.sub_zero:
  for a: Nat
  {Nat.sub(a, 0n) == a : Nat}

def Int.nat.sub_zero(a):
  match a:
    case 0n: {==}
    case 1n+p: {==}

# How Int.nat_sub and Int.add go together. Taking 1 from both numbers leaves
# their difference, so each law about both is an induction on the two of them.

law Int.nat_sub_zero:
  for a: Nat
  {Int.nat_sub(a, 0n) == IntPos{a} : Int}

def Int.nat_sub_zero(a):
  match a:
    case 0n: {==}
    case 1n+p: {==}

law Int.nat_sub.pick_succ:
  for lt: Bool
  for +a: Nat
  for +b: Nat
  {Int.nat_sub.pick(lt, 1n+a, 1n+b) == Int.nat_sub.pick(lt, a, b) : Int}

def Int.nat_sub.pick_succ(lt, a, b):
  match lt:
    case True{}: {==}
    case False{}: {==}

law Int.nat_sub_succ:
  for +a: Nat
  for +b: Nat
  {Int.nat_sub(1n+a, 1n+b) == Int.nat_sub(a, b) : Int}

def Int.nat_sub_succ(a, b):
  Int.nat_sub.pick_succ(Nat.is_lt(a, b), a, b)

law Int.nat_sub_add:
  for +a: Nat
  for +b: Nat
  for +c: Nat
  {Int.add(Int.nat_sub(a, b), IntPos{c}) == Int.nat_sub(Nat.add(c, a), b) : Int}

def Int.nat_sub_add(a, b, c):
  match a b:
    case 0n 0n: Equal.sym(Int, Int.nat_sub(Nat.add(c, 0n), 0n), IntPos{Nat.add(c, 0n)}, Int.nat_sub_zero(Nat.add(c, 0n)))
    case 1n+p 0n: Equal.sym(Int, Int.nat_sub(Nat.add(c, 1n+p), 0n), IntPos{Nat.add(c, 1n+p)}, Int.nat_sub_zero(Nat.add(c, 1n+p)))
    case 0n 1n+q:
      %Equal.sym(Nat, Nat.sub(q, 0n), q, Int.nat.sub_zero(q)) : {Int.add(IntNeg{_}, IntPos{c}) == Int.nat_sub(Nat.add(c, 0n), 1n+q) : Int}
      %Equal.sym(Nat, Nat.add(c, 0n), c, Int.nat.add_zero(c)) : {Int.nat_sub(c, 1n+q) == Int.nat_sub(_, 1n+q) : Int}
      {==}
    case 1n+p 1n+q:
      %Equal.sym(Int, Int.nat_sub(1n+p, 1n+q), Int.nat_sub(p, q), Int.nat_sub_succ(p, q)) : {Int.add(_, IntPos{c}) == Int.nat_sub(Nat.add(c, 1n+p), 1n+q) : Int}
      %Equal.sym(Nat, Nat.add(c, 1n+p), 1n+Nat.add(c, p), Int.nat.add_succ(c, p)) : {Int.add(Int.nat_sub(p, q), IntPos{c}) == Int.nat_sub(_, 1n+q) : Int}
      %Equal.sym(Int, Int.nat_sub(1n+Nat.add(c, p), 1n+q), Int.nat_sub(Nat.add(c, p), q), Int.nat_sub_succ(Nat.add(c, p), q)) : {Int.add(Int.nat_sub(p, q), IntPos{c}) == _ : Int}
      Int.nat_sub_add(p, q, c)

law Int.nat_sub_sub:
  for +a: Nat
  for +b: Nat
  for +c: Nat
  {Int.add(Int.nat_sub(a, b), IntNeg{c}) == Int.nat_sub(a, Nat.add(b, 1n+c)) : Int}

def Int.nat_sub_sub(a, b, c):
  match a b:
    case 0n 0n: {==}
    case 1n+p 0n: {==}
    case 0n 1n+q:
      %Equal.sym(Nat, Nat.sub(q, 0n), q, Int.nat.sub_zero(q)) : {Int.add(IntNeg{_}, IntNeg{c}) == IntNeg{Nat.sub(Nat.add(q, 1n+c), 0n)} : Int}
      %Equal.sym(Nat, Nat.sub(Nat.add(q, 1n+c), 0n), Nat.add(q, 1n+c), Int.nat.sub_zero(Nat.add(q, 1n+c))) : {IntNeg{1n+Nat.add(q, c)} == IntNeg{_} : Int}
      %Equal.sym(Nat, Nat.add(q, 1n+c), 1n+Nat.add(q, c), Int.nat.add_succ(q, c)) : {IntNeg{1n+Nat.add(q, c)} == IntNeg{_} : Int}
      {==}
    case 1n+p 1n+q:
      %Equal.sym(Int, Int.nat_sub(1n+p, 1n+q), Int.nat_sub(p, q), Int.nat_sub_succ(p, q)) : {Int.add(_, IntNeg{c}) == Int.nat_sub(1n+p, 1n+Nat.add(q, 1n+c)) : Int}
      %Equal.sym(Int, Int.nat_sub(1n+p, 1n+Nat.add(q, 1n+c)), Int.nat_sub(p, Nat.add(q, 1n+c)), Int.nat_sub_succ(p, Nat.add(q, 1n+c))) : {Int.add(Int.nat_sub(p, q), IntNeg{c}) == _ : Int}
      Int.nat_sub_sub(p, q, c)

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

law Int.lemma.add_comm:
  for x: Int
  for y: Int
  {Int.add(x, y) == Int.add(y, x) : Int}

def Int.lemma.add_comm(x, y):
  match x y:
    case IntPos{+a} IntPos{+b}: Equal.cong(Nat, Int, n => IntPos{n}, Nat.add(b, a), Nat.add(a, b), Int.nat.add_comm(b, a))
    case IntNeg{+a} IntNeg{+b}: Equal.cong(Nat, Int, n => IntNeg{1n+n}, Nat.add(a, b), Nat.add(b, a), Int.nat.add_comm(a, b))
    case IntPos{a} IntNeg{b}: {==}
    case IntNeg{a} IntPos{b}: {==}

law Int.lemma.add_assoc:
  for x: Int
  for y: Int
  for z: Int
  {Int.add(Int.add(x, y), z) == Int.add(x, Int.add(y, z)) : Int}

def Int.lemma.add_assoc(x, y, z):
  match x y z:
    case IntPos{a} IntPos{b} IntPos{c}:
      %Int.nat.add_assoc(c, b, a) : {IntPos{_} == IntPos{Nat.add(Nat.add(c, b), a)} : Int}
      {==}
    case IntPos{+a} IntPos{+b} IntNeg{+c}:
      %Int.lemma.add_comm(Int.nat_sub(b, 1n+c), IntPos{a}) : {Int.nat_sub(Nat.add(b, a), 1n+c) == _ : Int}
      %Int.nat.add_comm(a, b) : {Int.nat_sub(_, 1n+c) == Int.add(Int.nat_sub(b, 1n+c), IntPos{a}) : Int}
      Equal.sym(Int, Int.add(Int.nat_sub(b, 1n+c), IntPos{a}), Int.nat_sub(Nat.add(a, b), 1n+c), Int.nat_sub_add(b, 1n+c, a))
    case IntPos{+a} IntNeg{+b} IntPos{+c}:
      %Int.lemma.add_comm(Int.nat_sub(c, 1n+b), IntPos{a}) : {Int.add(Int.nat_sub(a, 1n+b), IntPos{c}) == _ : Int}
      %Equal.sym(Int, Int.add(Int.nat_sub(c, 1n+b), IntPos{a}), Int.nat_sub(Nat.add(a, c), 1n+b), Int.nat_sub_add(c, 1n+b, a)) : {Int.add(Int.nat_sub(a, 1n+b), IntPos{c}) == _ : Int}
      %Int.nat.add_comm(c, a) : {Int.add(Int.nat_sub(a, 1n+b), IntPos{c}) == Int.nat_sub(_, 1n+b) : Int}
      Int.nat_sub_add(a, 1n+b, c)
    case IntPos{+a} IntNeg{+b} IntNeg{+c}:
      %Int.nat.add_succ(b, c) : {Int.add(Int.nat_sub(a, 1n+b), IntNeg{c}) == Int.nat_sub(a, 1n+_) : Int}
      Int.nat_sub_sub(a, 1n+b, c)
    case IntNeg{+a} IntPos{+b} IntPos{+c}: Int.nat_sub_add(b, 1n+a, c)
    case IntNeg{+a} IntPos{+b} IntNeg{+c}:
      %Int.lemma.add_comm(Int.nat_sub(b, 1n+c), IntNeg{a}) : {Int.add(Int.nat_sub(b, 1n+a), IntNeg{c}) == _ : Int}
      %Equal.sym(Int, Int.add(Int.nat_sub(b, 1n+c), IntNeg{a}), Int.nat_sub(b, Nat.add(1n+c, 1n+a)), Int.nat_sub_sub(b, 1n+c, a)) : {Int.add(Int.nat_sub(b, 1n+a), IntNeg{c}) == _ : Int}
      %Int.nat.add_comm(1n+a, 1n+c) : {Int.add(Int.nat_sub(b, 1n+a), IntNeg{c}) == Int.nat_sub(b, _) : Int}
      Int.nat_sub_sub(b, 1n+a, c)
    case IntNeg{+a} IntNeg{+b} IntPos{+c}:
      %Int.lemma.add_comm(Int.nat_sub(c, 1n+b), IntNeg{a}) : {Int.nat_sub(c, 2n+Nat.add(a, b)) == _ : Int}
      %Equal.sym(Int, Int.add(Int.nat_sub(c, 1n+b), IntNeg{a}), Int.nat_sub(c, Nat.add(1n+b, 1n+a)), Int.nat_sub_sub(c, 1n+b, a)) : {Int.nat_sub(c, 2n+Nat.add(a, b)) == _ : Int}
      %Int.nat.add_comm(1n+a, 1n+b) : {Int.nat_sub(c, 2n+Nat.add(a, b)) == Int.nat_sub(c, _) : Int}
      %Equal.sym(Nat, Nat.add(a, 1n+b), 1n+Nat.add(a, b), Int.nat.add_succ(a, b)) : {Int.nat_sub(c, 2n+Nat.add(a, b)) == Int.nat_sub(c, 1n+_) : Int}
      {==}
    case IntNeg{+a} IntNeg{+b} IntNeg{+c}:
      %Equal.sym(Nat, Nat.add(a, 1n+Nat.add(b, c)), 1n+Nat.add(a, Nat.add(b, c)), Int.nat.add_succ(a, Nat.add(b, c))) : {IntNeg{2n+Nat.add(Nat.add(a, b), c)} == IntNeg{1n+_} : Int}
      Equal.cong(Nat, Int, n => IntNeg{2n+n}, Nat.add(Nat.add(a, b), c), Nat.add(a, Nat.add(b, c)), Int.nat.add_assoc(a, b, c))

law Int.fact.add_left_comm:
  for +x: Int
  for +y: Int
  for +z: Int
  {Int.add(x, Int.add(y, z)) == Int.add(y, Int.add(x, z)) : Int}

def Int.fact.add_left_comm(x, y, z):
  %Int.lemma.add_assoc(y, x, z) : {Int.add(x, Int.add(y, z)) == _ : Int}
  %Int.lemma.add_comm(x, y) : {Int.add(x, Int.add(y, z)) == Int.add(_, z) : Int}
  Equal.sym(Int, Int.add(Int.add(x, y), z), Int.add(x, Int.add(y, z)), Int.lemma.add_assoc(x, y, z))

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

law Int.lemma.abs_zero:
  {Int.abs(IntPos{0n}) == IntPos{0n} : Int}

def Int.lemma.abs_zero():
  {==}

law Int.lemma.abs_neg:
  for x: Int
  {Int.abs(Int.neg(x)) == Int.abs(x) : Int}

def Int.lemma.abs_neg(x):
  match x:
    case IntPos{n}:
      match n:
        case 0n: {==}
        case 1n+p: {==}
    case IntNeg{n}: {==}
