# bend-bridge Nat: lemmas about Base's Nat, each proven.
#
# Bend only evaluates: it doesn't know that a + b == b + a, or that a < a is
# false. Each law here is one such fact, stated left to right as a rewrite.
# The Nat.fact.* laws are steps for the proofs here, not rewrites for a goal.
import Base

# --- division rounded up -------------------------------------------------------

# What a remainder adds to a division that is rounded up: nothing for 0, else one.
def Nat.div_ceil.extra(rest: Nat) -> Nat:
  match rest:
    case 0n: 0n
    case 1n+p: 1n

# a / b, rounded up. 0 for b = 0 and a = 0, and 1 for b = 0 and any other a.
def Nat.div_ceil(+a: Nat, +b: Nat) -> Nat:
  Nat.add(Nat.div(a, b), Nat.div_ceil.extra(Nat.mod(a, b)))

# --- a value against itself ----------------------------------------------------

law Nat.lemma.eq_self:
  for a: Nat
  {Nat.is_eq(a, a) == True{} : Bool}

def Nat.lemma.eq_self(a):
  match a:
    case 0n: {==}
    case 1n+p: Nat.lemma.eq_self(p)

law Nat.lemma.ne_self:
  for a: Nat
  {Nat.is_ne(a, a) == False{} : Bool}

def Nat.lemma.ne_self(a):
  match a:
    case 0n: {==}
    case 1n+p: Nat.lemma.ne_self(p)

law Nat.lemma.lt_self:
  for a: Nat
  {Nat.is_lt(a, a) == False{} : Bool}

def Nat.lemma.lt_self(a):
  match a:
    case 0n: {==}
    case 1n+p: Nat.lemma.lt_self(p)

law Nat.lemma.gt_self:
  for a: Nat
  {Nat.is_gt(a, a) == False{} : Bool}

def Nat.lemma.gt_self(a):
  match a:
    case 0n: {==}
    case 1n+p: Nat.lemma.gt_self(p)

law Nat.lemma.le_self:
  for a: Nat
  {Nat.is_le(a, a) == True{} : Bool}

def Nat.lemma.le_self(a):
  match a:
    case 0n: {==}
    case 1n+p: Nat.lemma.le_self(p)

law Nat.lemma.ge_self:
  for a: Nat
  {Nat.is_ge(a, a) == True{} : Bool}

def Nat.lemma.ge_self(a):
  match a:
    case 0n: {==}
    case 1n+p: Nat.lemma.ge_self(p)

# --- a value against zero ------------------------------------------------------

law Nat.lemma.lt_zero:
  for a: Nat
  {Nat.is_lt(a, 0n) == False{} : Bool}

def Nat.lemma.lt_zero(a):
  match a:
    case 0n: {==}
    case 1n+p: {==}

law Nat.lemma.ge_zero:
  for a: Nat
  {Nat.is_ge(a, 0n) == True{} : Bool}

def Nat.lemma.ge_zero(a):
  match a:
    case 0n: {==}
    case 1n+p: {==}

law Nat.lemma.zero_le:
  for a: Nat
  {Nat.is_le(0n, a) == True{} : Bool}

def Nat.lemma.zero_le(a):
  match a:
    case 0n: {==}
    case 1n+p: {==}

law Nat.lemma.zero_gt:
  for a: Nat
  {Nat.is_gt(0n, a) == False{} : Bool}

def Nat.lemma.zero_gt(a):
  match a:
    case 0n: {==}
    case 1n+p: {==}

# --- how the comparisons relate ------------------------------------------------

law Nat.lemma.gt_flip:
  for a: Nat
  for b: Nat
  {Nat.is_gt(a, b) == Nat.is_lt(b, a) : Bool}

def Nat.lemma.gt_flip(a, b):
  match a b:
    case 0n 0n: {==}
    case 0n 1n+q: {==}
    case 1n+p 0n: {==}
    case 1n+p 1n+q: Nat.lemma.gt_flip(p, q)

law Nat.lemma.ge_flip:
  for a: Nat
  for b: Nat
  {Nat.is_ge(a, b) == Nat.is_le(b, a) : Bool}

def Nat.lemma.ge_flip(a, b):
  match a b:
    case 0n 0n: {==}
    case 0n 1n+q: {==}
    case 1n+p 0n: {==}
    case 1n+p 1n+q: Nat.lemma.ge_flip(p, q)

law Nat.lemma.ge_not_lt:
  for a: Nat
  for b: Nat
  {Nat.is_ge(a, b) == Bool.not(Nat.is_lt(a, b)) : Bool}

def Nat.lemma.ge_not_lt(a, b):
  match a b:
    case 0n 0n: {==}
    case 0n 1n+q: {==}
    case 1n+p 0n: {==}
    case 1n+p 1n+q: Nat.lemma.ge_not_lt(p, q)

law Nat.lemma.le_not_gt:
  for a: Nat
  for b: Nat
  {Nat.is_le(a, b) == Bool.not(Nat.is_gt(a, b)) : Bool}

def Nat.lemma.le_not_gt(a, b):
  match a b:
    case 0n 0n: {==}
    case 0n 1n+q: {==}
    case 1n+p 0n: {==}
    case 1n+p 1n+q: Nat.lemma.le_not_gt(p, q)

law Nat.lemma.ne_not_eq:
  for a: Nat
  for b: Nat
  {Nat.is_ne(a, b) == Bool.not(Nat.is_eq(a, b)) : Bool}

def Nat.lemma.ne_not_eq(a, b):
  {==}

law Nat.fact.gt_not_le:
  for a: Nat
  for b: Nat
  {Nat.is_gt(a, b) == Bool.not(Nat.is_le(a, b)) : Bool}

def Nat.fact.gt_not_le(a, b):
  match a b:
    case 0n 0n: {==}
    case 0n 1n+q: {==}
    case 1n+p 0n: {==}
    case 1n+p 1n+q: Nat.fact.gt_not_le(p, q)

law Nat.fact.lt_not_le:
  for a: Nat
  for b: Nat
  {Nat.is_lt(a, b) == Bool.not(Nat.is_le(b, a)) : Bool}

def Nat.fact.lt_not_le(a, b):
  match a b:
    case 0n 0n: {==}
    case 0n 1n+q: {==}
    case 1n+p 0n: {==}
    case 1n+p 1n+q: Nat.fact.lt_not_le(p, q)

law Nat.fact.le_not_lt:
  for a: Nat
  for b: Nat
  {Nat.is_le(a, b) == Bool.not(Nat.is_lt(b, a)) : Bool}

def Nat.fact.le_not_lt(a, b):
  match a b:
    case 0n 0n: {==}
    case 0n 1n+q: {==}
    case 1n+p 0n: {==}
    case 1n+p 1n+q: Nat.fact.le_not_lt(p, q)

# --- addition ------------------------------------------------------------------

law Nat.lemma.add_zero:
  for a: Nat
  {Nat.add(a, 0n) == a : Nat}

def Nat.lemma.add_zero(a):
  match a:
    case 0n: {==}
    case 1n+p:
      %Nat.lemma.add_zero(p) : {1n+Nat.add(p, 0n) == 1n+_ : Nat}
      {==}

law Nat.lemma.zero_add:
  for a: Nat
  {Nat.add(0n, a) == a : Nat}

def Nat.lemma.zero_add(a):
  {==}

law Nat.lemma.add_succ:
  for a: Nat
  for b: Nat
  {Nat.add(a, 1n+b) == 1n+Nat.add(a, b) : Nat}

def Nat.lemma.add_succ(a, b):
  match a:
    case 0n: {==}
    case 1n+p:
      %Nat.lemma.add_succ(p, b) : {1n+Nat.add(p, 1n+b) == 1n+_ : Nat}
      {==}

law Nat.lemma.add_comm:
  for +a: Nat
  for +b: Nat
  {Nat.add(a, b) == Nat.add(b, a) : Nat}

def Nat.lemma.add_comm(a, b):
  match a:
    case 0n: Equal.sym(Nat, Nat.add(b, 0n), b, Nat.lemma.add_zero(b))
    case 1n+p:
      %Equal.sym(Nat, Nat.add(b, 1n+p), 1n+Nat.add(b, p), Nat.lemma.add_succ(b, p)) : {1n+Nat.add(p, b) == _ : Nat}
      %Nat.lemma.add_comm(p, b) : {1n+Nat.add(p, b) == 1n+_ : Nat}
      {==}

law Nat.lemma.add_assoc:
  for a: Nat
  for b: Nat
  for c: Nat
  {Nat.add(Nat.add(a, b), c) == Nat.add(a, Nat.add(b, c)) : Nat}

def Nat.lemma.add_assoc(a, b, c):
  match a:
    case 0n: {==}
    case 1n+p:
      %Nat.lemma.add_assoc(p, b, c) : {1n+Nat.add(Nat.add(p, b), c) == 1n+_ : Nat}
      {==}

law Nat.fact.add_left_comm:
  for +a: Nat
  for +b: Nat
  for +c: Nat
  {Nat.add(a, Nat.add(b, c)) == Nat.add(b, Nat.add(a, c)) : Nat}

def Nat.fact.add_left_comm(a, b, c):
  %Nat.lemma.add_assoc(b, a, c) : {Nat.add(a, Nat.add(b, c)) == _ : Nat}
  %Nat.lemma.add_comm(a, b) : {Nat.add(a, Nat.add(b, c)) == Nat.add(_, c) : Nat}
  Equal.sym(Nat, Nat.add(Nat.add(a, b), c), Nat.add(a, Nat.add(b, c)), Nat.lemma.add_assoc(a, b, c))

# --- subtraction ---------------------------------------------------------------

law Nat.lemma.sub_self:
  for a: Nat
  {Nat.sub(a, a) == 0n : Nat}

def Nat.lemma.sub_self(a):
  match a:
    case 0n: {==}
    case 1n+p: Nat.lemma.sub_self(p)

law Nat.lemma.sub_zero:
  for a: Nat
  {Nat.sub(a, 0n) == a : Nat}

def Nat.lemma.sub_zero(a):
  match a:
    case 0n: {==}
    case 1n+p: {==}

law Nat.lemma.zero_sub:
  for a: Nat
  {Nat.sub(0n, a) == 0n : Nat}

def Nat.lemma.zero_sub(a):
  {==}

# Adding b and taking it away again gives a back.

law Nat.lemma.add_sub:
  for a: Nat
  for b: Nat
  {Nat.sub(Nat.add(b, a), b) == a : Nat}

def Nat.lemma.add_sub(a, b):
  match b:
    case 0n: Nat.lemma.sub_zero(a)
    case 1n+p: Nat.lemma.add_sub(a, p)

law Nat.lemma.sub_add_cancel:
  for +a: Nat
  for +b: Nat
  {Nat.sub(Nat.add(a, b), b) == a : Nat}

def Nat.lemma.sub_add_cancel(a, b):
  %Nat.lemma.add_comm(b, a) : {Nat.sub(_, b) == a : Nat}
  Nat.lemma.add_sub(a, b)

# --- multiplication ------------------------------------------------------------

law Nat.lemma.zero_mul:
  for a: Nat
  {Nat.mul(0n, a) == 0n : Nat}

def Nat.lemma.zero_mul(a):
  {==}

law Nat.lemma.mul_zero:
  for a: Nat
  {Nat.mul(a, 0n) == 0n : Nat}

def Nat.lemma.mul_zero(a):
  match a:
    case 0n: {==}
    case 1n+p: Nat.lemma.mul_zero(p)

law Nat.lemma.one_mul:
  for a: Nat
  {Nat.mul(1n, a) == a : Nat}

def Nat.lemma.one_mul(a):
  Nat.lemma.add_zero(a)

law Nat.lemma.mul_one:
  for a: Nat
  {Nat.mul(a, 1n) == a : Nat}

def Nat.lemma.mul_one(a):
  match a:
    case 0n: {==}
    case 1n+p:
      %Nat.lemma.mul_one(p) : {1n+Nat.mul(p, 1n) == 1n+_ : Nat}
      {==}

law Nat.lemma.mul_succ:
  for +a: Nat
  for +b: Nat
  {Nat.mul(a, 1n+b) == Nat.add(a, Nat.mul(a, b)) : Nat}

def Nat.lemma.mul_succ(a, b):
  match a:
    case 0n: {==}
    case 1n+p:
      %Equal.sym(Nat, Nat.mul(p, 1n+b), Nat.add(p, Nat.mul(p, b)), Nat.lemma.mul_succ(p, b)) : {1n+Nat.add(b, _) == 1n+Nat.add(p, Nat.add(b, Nat.mul(p, b))) : Nat}
      %Nat.fact.add_left_comm(b, p, Nat.mul(p, b)) : {1n+Nat.add(b, Nat.add(p, Nat.mul(p, b))) == 1n+_ : Nat}
      {==}

law Nat.lemma.mul_comm:
  for +a: Nat
  for +b: Nat
  {Nat.mul(a, b) == Nat.mul(b, a) : Nat}

def Nat.lemma.mul_comm(a, b):
  match a:
    case 0n: Equal.sym(Nat, Nat.mul(b, 0n), 0n, Nat.lemma.mul_zero(b))
    case 1n+p:
      %Equal.sym(Nat, Nat.mul(b, 1n+p), Nat.add(b, Nat.mul(b, p)), Nat.lemma.mul_succ(b, p)) : {Nat.add(b, Nat.mul(p, b)) == _ : Nat}
      %Nat.lemma.mul_comm(p, b) : {Nat.add(b, Nat.mul(p, b)) == Nat.add(b, _) : Nat}
      {==}

law Nat.fact.add_mul:
  for +a: Nat
  for +b: Nat
  for +c: Nat
  {Nat.mul(Nat.add(a, b), c) == Nat.add(Nat.mul(a, c), Nat.mul(b, c)) : Nat}

def Nat.fact.add_mul(a, b, c):
  match a:
    case 0n: {==}
    case 1n+p:
      %Equal.sym(Nat, Nat.mul(Nat.add(p, b), c), Nat.add(Nat.mul(p, c), Nat.mul(b, c)), Nat.fact.add_mul(p, b, c)) : {Nat.add(c, _) == Nat.add(Nat.add(c, Nat.mul(p, c)), Nat.mul(b, c)) : Nat}
      Equal.sym(Nat, Nat.add(Nat.add(c, Nat.mul(p, c)), Nat.mul(b, c)), Nat.add(c, Nat.add(Nat.mul(p, c), Nat.mul(b, c))), Nat.lemma.add_assoc(c, Nat.mul(p, c), Nat.mul(b, c)))

law Nat.lemma.mul_assoc:
  for +a: Nat
  for +b: Nat
  for +c: Nat
  {Nat.mul(Nat.mul(a, b), c) == Nat.mul(a, Nat.mul(b, c)) : Nat}

def Nat.lemma.mul_assoc(a, b, c):
  match a:
    case 0n: {==}
    case 1n+p:
      %Nat.lemma.mul_assoc(p, b, c) : {Nat.mul(Nat.add(b, Nat.mul(p, b)), c) == Nat.add(Nat.mul(b, c), _) : Nat}
      Nat.fact.add_mul(b, Nat.mul(p, b), c)

law Nat.fact.mul_left_comm:
  for +a: Nat
  for +b: Nat
  for +c: Nat
  {Nat.mul(a, Nat.mul(b, c)) == Nat.mul(b, Nat.mul(a, c)) : Nat}

def Nat.fact.mul_left_comm(a, b, c):
  %Nat.lemma.mul_assoc(b, a, c) : {Nat.mul(a, Nat.mul(b, c)) == _ : Nat}
  %Nat.lemma.mul_comm(a, b) : {Nat.mul(a, Nat.mul(b, c)) == Nat.mul(_, c) : Nat}
  Equal.sym(Nat, Nat.mul(Nat.mul(a, b), c), Nat.mul(a, Nat.mul(b, c)), Nat.lemma.mul_assoc(a, b, c))

# --- minimum and maximum -------------------------------------------------------

law Nat.lemma.min_self:
  for a: Nat
  {Nat.min(a, a) == a : Nat}

def Nat.lemma.min_self(a):
  match a:
    case 0n: {==}
    case 1n+p:
      Equal.cong(Nat, Nat, n => 1n+n, Nat.min(p, p), p, Nat.lemma.min_self(p))

law Nat.lemma.max_self:
  for a: Nat
  {Nat.max(a, a) == a : Nat}

def Nat.lemma.max_self(a):
  match a:
    case 0n: {==}
    case 1n+p:
      Equal.cong(Nat, Nat, n => 1n+n, Nat.max(p, p), p, Nat.lemma.max_self(p))

law Nat.lemma.min_succ:
  for a: Nat
  {Nat.min(a, 1n+a) == a : Nat}

def Nat.lemma.min_succ(a):
  match a:
    case 0n: {==}
    case 1n+p:
      Equal.cong(Nat, Nat, n => 1n+n, Nat.min(p, 1n+p), p, Nat.lemma.min_succ(p))

law Nat.lemma.succ_min:
  for a: Nat
  {Nat.min(1n+a, a) == a : Nat}

def Nat.lemma.succ_min(a):
  match a:
    case 0n: {==}
    case 1n+p:
      Equal.cong(Nat, Nat, n => 1n+n, Nat.min(1n+p, p), p, Nat.lemma.succ_min(p))

law Nat.lemma.max_succ:
  for a: Nat
  {Nat.max(a, 1n+a) == 1n+a : Nat}

def Nat.lemma.max_succ(a):
  match a:
    case 0n: {==}
    case 1n+p:
      Equal.cong(Nat, Nat, n => 1n+n, Nat.max(p, 1n+p), 1n+p, Nat.lemma.max_succ(p))

law Nat.lemma.succ_max:
  for a: Nat
  {Nat.max(1n+a, a) == 1n+a : Nat}

def Nat.lemma.succ_max(a):
  match a:
    case 0n: {==}
    case 1n+p:
      Equal.cong(Nat, Nat, n => 1n+n, Nat.max(1n+p, p), 1n+p, Nat.lemma.succ_max(p))

law Nat.lemma.min_zero:
  for a: Nat
  {Nat.min(a, 0n) == 0n : Nat}

def Nat.lemma.min_zero(a):
  match a:
    case 0n: {==}
    case 1n+p: {==}

law Nat.lemma.zero_min:
  for a: Nat
  {Nat.min(0n, a) == 0n : Nat}

def Nat.lemma.zero_min(a):
  {==}

law Nat.lemma.max_zero:
  for a: Nat
  {Nat.max(a, 0n) == a : Nat}

def Nat.lemma.max_zero(a):
  match a:
    case 0n: {==}
    case 1n+p: {==}

law Nat.lemma.zero_max:
  for a: Nat
  {Nat.max(0n, a) == a : Nat}

def Nat.lemma.zero_max(a):
  {==}

law Nat.lemma.min_comm:
  for a: Nat
  for b: Nat
  {Nat.min(a, b) == Nat.min(b, a) : Nat}

def Nat.lemma.min_comm(a, b):
  match a b:
    case 0n 0n: {==}
    case 0n 1n+q: {==}
    case 1n+p 0n: {==}
    case 1n+p 1n+q:
      Equal.cong(Nat, Nat, n => 1n+n, Nat.min(p, q), Nat.min(q, p), Nat.lemma.min_comm(p, q))

law Nat.lemma.min_assoc:
  for a: Nat
  for b: Nat
  for c: Nat
  {Nat.min(Nat.min(a, b), c) == Nat.min(a, Nat.min(b, c)) : Nat}

def Nat.lemma.min_assoc(a, b, c):
  match a b c:
    case 0n _ _: {==}
    case 1n+p 0n _: {==}
    case 1n+p 1n+q 0n: {==}
    case 1n+p 1n+q 1n+r:
      Equal.cong(Nat, Nat, n => 1n+n, Nat.min(Nat.min(p, q), r), Nat.min(p, Nat.min(q, r)), Nat.lemma.min_assoc(p, q, r))

law Nat.fact.min_left_comm:
  for +a: Nat
  for +b: Nat
  for +c: Nat
  {Nat.min(a, Nat.min(b, c)) == Nat.min(b, Nat.min(a, c)) : Nat}

def Nat.fact.min_left_comm(a, b, c):
  %Nat.lemma.min_assoc(b, a, c) : {Nat.min(a, Nat.min(b, c)) == _ : Nat}
  %Nat.lemma.min_comm(a, b) : {Nat.min(a, Nat.min(b, c)) == Nat.min(_, c) : Nat}
  Equal.sym(Nat, Nat.min(Nat.min(a, b), c), Nat.min(a, Nat.min(b, c)), Nat.lemma.min_assoc(a, b, c))

law Nat.lemma.min_again:
  for +a: Nat
  for +b: Nat
  {Nat.min(Nat.min(a, b), b) == Nat.min(a, b) : Nat}

def Nat.lemma.min_again(a, b):
  %Equal.sym(Nat, Nat.min(Nat.min(a, b), b), Nat.min(a, Nat.min(b, b)), Nat.lemma.min_assoc(a, b, b)) : {_ == Nat.min(a, b) : Nat}
  Equal.cong(Nat, Nat, n => Nat.min(a, n), Nat.min(b, b), b, Nat.lemma.min_self(b))

law Nat.lemma.max_comm:
  for a: Nat
  for b: Nat
  {Nat.max(a, b) == Nat.max(b, a) : Nat}

def Nat.lemma.max_comm(a, b):
  match a b:
    case 0n 0n: {==}
    case 0n 1n+q: {==}
    case 1n+p 0n: {==}
    case 1n+p 1n+q:
      Equal.cong(Nat, Nat, n => 1n+n, Nat.max(p, q), Nat.max(q, p), Nat.lemma.max_comm(p, q))

law Nat.lemma.max_assoc:
  for a: Nat
  for b: Nat
  for c: Nat
  {Nat.max(Nat.max(a, b), c) == Nat.max(a, Nat.max(b, c)) : Nat}

def Nat.lemma.max_assoc(a, b, c):
  match a b c:
    case 0n _ _: {==}
    case 1n+p 0n _: {==}
    case 1n+p 1n+q 0n: {==}
    case 1n+p 1n+q 1n+r:
      Equal.cong(Nat, Nat, n => 1n+n, Nat.max(Nat.max(p, q), r), Nat.max(p, Nat.max(q, r)), Nat.lemma.max_assoc(p, q, r))

law Nat.fact.max_left_comm:
  for +a: Nat
  for +b: Nat
  for +c: Nat
  {Nat.max(a, Nat.max(b, c)) == Nat.max(b, Nat.max(a, c)) : Nat}

def Nat.fact.max_left_comm(a, b, c):
  %Nat.lemma.max_assoc(b, a, c) : {Nat.max(a, Nat.max(b, c)) == _ : Nat}
  %Nat.lemma.max_comm(a, b) : {Nat.max(a, Nat.max(b, c)) == Nat.max(_, c) : Nat}
  Equal.sym(Nat, Nat.max(Nat.max(a, b), c), Nat.max(a, Nat.max(b, c)), Nat.lemma.max_assoc(a, b, c))

law Nat.lemma.max_again:
  for +a: Nat
  for +b: Nat
  {Nat.max(Nat.max(a, b), b) == Nat.max(a, b) : Nat}

def Nat.lemma.max_again(a, b):
  %Equal.sym(Nat, Nat.max(Nat.max(a, b), b), Nat.max(a, Nat.max(b, b)), Nat.lemma.max_assoc(a, b, b)) : {_ == Nat.max(a, b) : Nat}
  Equal.cong(Nat, Nat, n => Nat.max(a, n), Nat.max(b, b), b, Nat.lemma.max_self(b))

# --- order and arithmetic together ---------------------------------------------

law Nat.lemma.le_add_right:
  for +a: Nat
  for +b: Nat
  {Nat.is_le(a, Nat.add(a, b)) == True{} : Bool}

def Nat.lemma.le_add_right(a, b):
  match a:
    case 0n: Nat.lemma.zero_le(b)
    case 1n+p: Nat.lemma.le_add_right(p, b)

law Nat.lemma.le_add_left:
  for +a: Nat
  for +b: Nat
  {Nat.is_le(a, Nat.add(b, a)) == True{} : Bool}

def Nat.lemma.le_add_left(a, b):
  %Nat.lemma.add_comm(a, b) : {Nat.is_le(a, _) == True{} : Bool}
  Nat.lemma.le_add_right(a, b)

law Nat.lemma.gt_add_right:
  for +a: Nat
  for +b: Nat
  {Nat.is_gt(a, Nat.add(a, b)) == False{} : Bool}

def Nat.lemma.gt_add_right(a, b):
  %Equal.sym(Bool, Nat.is_gt(a, Nat.add(a, b)), Bool.not(Nat.is_le(a, Nat.add(a, b))), Nat.fact.gt_not_le(a, Nat.add(a, b))) : {_ == False{} : Bool}
  %Equal.sym(Bool, Nat.is_le(a, Nat.add(a, b)), True{}, Nat.lemma.le_add_right(a, b)) : {Bool.not(_) == False{} : Bool}
  {==}

law Nat.lemma.lt_add_succ:
  for +a: Nat
  for +b: Nat
  {Nat.is_lt(a, Nat.add(a, 1n+b)) == True{} : Bool}

def Nat.lemma.lt_add_succ(a, b):
  match a:
    case 0n: {==}
    case 1n+p: Nat.lemma.lt_add_succ(p, b)

law Nat.fact.sub_le_add:
  for +a: Nat
  for +b: Nat
  for +c: Nat
  {Nat.is_le(Nat.sub(a, b), Nat.add(c, a)) == True{} : Bool}

def Nat.fact.sub_le_add(a, b, c):
  match a b:
    case 0n _: Nat.lemma.zero_le(Nat.add(c, 0n))
    case 1n+p 0n: Nat.lemma.le_add_left(1n+p, c)
    case 1n+p 1n+q:
      %Equal.sym(Nat, Nat.add(c, 1n+p), 1n+Nat.add(c, p), Nat.lemma.add_succ(c, p)) : {Nat.is_le(Nat.sub(p, q), _) == True{} : Bool}
      Nat.fact.sub_le_add(p, q, 1n+c)

law Nat.lemma.sub_le:
  for +a: Nat
  for +b: Nat
  {Nat.is_le(Nat.sub(a, b), a) == True{} : Bool}

def Nat.lemma.sub_le(a, b):
  Nat.fact.sub_le_add(a, b, 0n)

law Nat.lemma.sub_gt:
  for +a: Nat
  for +b: Nat
  {Nat.is_gt(Nat.sub(a, b), a) == False{} : Bool}

def Nat.lemma.sub_gt(a, b):
  %Equal.sym(Bool, Nat.is_gt(Nat.sub(a, b), a), Bool.not(Nat.is_le(Nat.sub(a, b), a)), Nat.fact.gt_not_le(Nat.sub(a, b), a)) : {_ == False{} : Bool}
  %Equal.sym(Bool, Nat.is_le(Nat.sub(a, b), a), True{}, Nat.lemma.sub_le(a, b)) : {Bool.not(_) == False{} : Bool}
  {==}

law Nat.lemma.ge_sub:
  for +a: Nat
  for +b: Nat
  {Nat.is_ge(a, Nat.sub(a, b)) == True{} : Bool}

def Nat.lemma.ge_sub(a, b):
  %Equal.sym(Bool, Nat.is_ge(a, Nat.sub(a, b)), Nat.is_le(Nat.sub(a, b), a), Nat.lemma.ge_flip(a, Nat.sub(a, b))) : {_ == True{} : Bool}
  Nat.lemma.sub_le(a, b)

law Nat.lemma.min_le_left:
  for +a: Nat
  for +b: Nat
  {Nat.is_le(Nat.min(a, b), a) == True{} : Bool}

def Nat.lemma.min_le_left(a, b):
  match a b:
    case 0n 0n: {==}
    case 0n 1n+q: {==}
    case 1n+p 0n: {==}
    case 1n+p 1n+q: Nat.lemma.min_le_left(p, q)

law Nat.lemma.min_le_right:
  for +a: Nat
  for +b: Nat
  {Nat.is_le(Nat.min(a, b), b) == True{} : Bool}

def Nat.lemma.min_le_right(a, b):
  match a b:
    case 0n 0n: {==}
    case 0n 1n+q: {==}
    case 1n+p 0n: {==}
    case 1n+p 1n+q: Nat.lemma.min_le_right(p, q)

law Nat.lemma.le_max_left:
  for +a: Nat
  for +b: Nat
  {Nat.is_le(a, Nat.max(a, b)) == True{} : Bool}

def Nat.lemma.le_max_left(a, b):
  match a b:
    case 0n 0n: {==}
    case 0n 1n+q: {==}
    case 1n+p 0n: Nat.lemma.le_self(p)
    case 1n+p 1n+q: Nat.lemma.le_max_left(p, q)

law Nat.lemma.le_max_right:
  for +a: Nat
  for +b: Nat
  {Nat.is_le(b, Nat.max(a, b)) == True{} : Bool}

def Nat.lemma.le_max_right(a, b):
  match a b:
    case 0n 0n: {==}
    case 0n 1n+q: Nat.lemma.le_self(q)
    case 1n+p 0n: {==}
    case 1n+p 1n+q: Nat.lemma.le_max_right(p, q)

# --- order from facts ----------------------------------------------------------

# Each of these takes proofs after its numbers, and says what follows from them.
# A fact that is false, as 1n+a <= 0n is, proves any goal.
law Nat.lemma.le_succ:
  for +a: Nat
  for +b: Nat
  for h: {Nat.is_le(a, b) == True{} : Bool}
  {Nat.is_le(a, 1n+b) == True{} : Bool}

def Nat.lemma.le_succ(a, b, h):
  match a b:
    case 0n _: {==}
    case 1n+p 0n:
      %h : {Bool.pick(Bool, _, Nat.is_le(p, 0n), True{}) == True{} : Bool}
      {==}
    case 1n+p 1n+q: Nat.lemma.le_succ(p, q, h)

law Nat.lemma.lt_succ:
  for +a: Nat
  for +b: Nat
  for h: {Nat.is_lt(a, b) == True{} : Bool}
  {Nat.is_lt(a, 1n+b) == True{} : Bool}

def Nat.lemma.lt_succ(a, b, h):
  match a b:
    case 0n _: {==}
    case 1n+p 0n:
      %h : {Bool.pick(Bool, _, Nat.is_lt(p, 0n), True{}) == True{} : Bool}
      {==}
    case 1n+p 1n+q: Nat.lemma.lt_succ(p, q, h)

law Nat.lemma.le_of_lt:
  for +a: Nat
  for +b: Nat
  for h: {Nat.is_lt(a, b) == True{} : Bool}
  {Nat.is_le(a, b) == True{} : Bool}

def Nat.lemma.le_of_lt(a, b, h):
  match a b:
    case 0n 0n: {==}
    case 0n 1n+q: {==}
    case 1n+p 0n: h
    case 1n+p 1n+q: Nat.lemma.le_of_lt(p, q, h)

law Nat.lemma.le_of_eq:
  for +a: Nat
  for +b: Nat
  for h: {Nat.is_eq(a, b) == True{} : Bool}
  {Nat.is_le(a, b) == True{} : Bool}

def Nat.lemma.le_of_eq(a, b, h):
  match a b:
    case 0n 0n: {==}
    case 0n 1n+q: {==}
    case 1n+p 0n: h
    case 1n+p 1n+q: Nat.lemma.le_of_eq(p, q, h)

law Nat.lemma.le_trans:
  for +a: Nat
  for +b: Nat
  for +c: Nat
  for h1: {Nat.is_le(a, b) == True{} : Bool}
  for h2: {Nat.is_le(b, c) == True{} : Bool}
  {Nat.is_le(a, c) == True{} : Bool}

def Nat.lemma.le_trans(a, b, c, h1, h2):
  match a b c:
    case 0n _ _: Nat.lemma.zero_le(c)
    case 1n+p 0n _:
      %h1 : {Bool.pick(Bool, _, Nat.is_le(1n+p, c), True{}) == True{} : Bool}
      {==}
    case 1n+p 1n+q 0n: h2
    case 1n+p 1n+q 1n+r: Nat.lemma.le_trans(p, q, r, h1, h2)

law Nat.lemma.lt_of_lt_of_le:
  for +a: Nat
  for +b: Nat
  for +c: Nat
  for h1: {Nat.is_lt(a, b) == True{} : Bool}
  for h2: {Nat.is_le(b, c) == True{} : Bool}
  {Nat.is_lt(a, c) == True{} : Bool}

def Nat.lemma.lt_of_lt_of_le(a, b, c, h1, h2):
  match a b c:
    case 0n 0n _:
      %h1 : {Bool.pick(Bool, _, Nat.is_lt(0n, c), True{}) == True{} : Bool}
      {==}
    case 0n 1n+q 0n: h2
    case 0n 1n+q 1n+r: {==}
    case 1n+p 0n _:
      %h1 : {Bool.pick(Bool, _, Nat.is_lt(1n+p, c), True{}) == True{} : Bool}
      {==}
    case 1n+p 1n+q 0n: h2
    case 1n+p 1n+q 1n+r: Nat.lemma.lt_of_lt_of_le(p, q, r, h1, h2)

law Nat.lemma.lt_of_le_of_lt:
  for +a: Nat
  for +b: Nat
  for +c: Nat
  for h1: {Nat.is_le(a, b) == True{} : Bool}
  for h2: {Nat.is_lt(b, c) == True{} : Bool}
  {Nat.is_lt(a, c) == True{} : Bool}

def Nat.lemma.lt_of_le_of_lt(a, b, c, h1, h2):
  match a b c:
    case 0n 0n 0n: h2
    case 0n 1n+q 0n: h2
    case 0n 0n 1n+r: {==}
    case 0n 1n+q 1n+r: {==}
    case 1n+p 0n _:
      %h1 : {Bool.pick(Bool, _, Nat.is_lt(1n+p, c), True{}) == True{} : Bool}
      {==}
    case 1n+p 1n+q 0n: h2
    case 1n+p 1n+q 1n+r: Nat.lemma.lt_of_le_of_lt(p, q, r, h1, h2)

law Nat.lemma.le_of_lt_of_le:
  for +a: Nat
  for +b: Nat
  for +c: Nat
  for h1: {Nat.is_lt(a, b) == True{} : Bool}
  for h2: {Nat.is_le(b, c) == True{} : Bool}
  {Nat.is_le(a, c) == True{} : Bool}

def Nat.lemma.le_of_lt_of_le(a, b, c, h1, h2):
  Nat.lemma.le_trans(a, b, c, Nat.lemma.le_of_lt(a, b, h1), h2)

law Nat.lemma.min_sub_lt:
  for +a: Nat
  for +b: Nat
  for +c: Nat
  for h: {Nat.is_lt(0n, b) == True{} : Bool}
  {Nat.is_lt(Nat.min(a, Nat.sub(b, 1n+c)), b) == True{} : Bool}

def Nat.lemma.min_sub_lt(a, b, c, h):
  match b:
    case 0n:
      %h : {Bool.pick(Bool, _, Nat.is_lt(Nat.min(a, Nat.sub(0n, 1n+c)), 0n), True{}) == True{} : Bool}
      {==}
    case 1n+q:
      %Nat.lemma.add_comm(q, 1n) : {Nat.is_lt(Nat.min(a, Nat.sub(1n+q, 1n+c)), _) == True{} : Bool}
      Nat.lemma.lt_of_le_of_lt(Nat.min(a, Nat.sub(q, c)), q, Nat.add(q, 1n), Nat.lemma.le_trans(Nat.min(a, Nat.sub(q, c)), Nat.sub(q, c), q, Nat.lemma.min_le_right(a, Nat.sub(q, c)), Nat.lemma.sub_le(q, c)), Nat.lemma.lt_add_succ(q, 0n))

# --- division and remainder ----------------------------------------------------

# Base divides by counting: Nat.divmod.go(n, m, d, r) has n left to count, m more
# before the divisor 1n+m+r is full again, d times full so far, and r since the last.
# The Nat.lemma.divmod_* laws say what that count comes to from any step of it.
# A division by 0 doesn't count: it gives 0, and the whole number as the remainder.

# The remainder a count ends with is less than the divisor.
law Nat.lemma.divmod_mod_le:
  for +n: Nat
  for +m: Nat
  for +d: Nat
  for +r: Nat
  {Nat.is_le(Nat.mod.go(Nat.divmod.go(n, m, d, r)), Nat.add(m, r)) == True{} : Bool}

def Nat.lemma.divmod_mod_le(n, m, d, r):
  match n m:
    case 0n _: Nat.lemma.le_add_left(r, m)
    case 1n+p 0n:
      %Nat.lemma.add_zero(r) : {Nat.is_le(Nat.mod.go(Nat.divmod.go(p, r, 1n+d, 0n)), _) == True{} : Bool}
      Nat.lemma.divmod_mod_le(p, r, 1n+d, 0n)
    case 1n+p 1n+q:
      %Nat.lemma.add_succ(q, r) : {Nat.is_le(Nat.mod.go(Nat.divmod.go(p, q, d, 1n+r)), _) == True{} : Bool}
      Nat.lemma.divmod_mod_le(p, q, d, 1n+r)

# The quotient times the divisor, and the remainder, are all that was counted and all that was left to count.
law Nat.lemma.divmod_sum:
  for +n: Nat
  for +m: Nat
  for +d: Nat
  for +r: Nat
  {Nat.add(Nat.mul(Nat.div.go(Nat.divmod.go(n, m, d, r)), 1n+Nat.add(m, r)), Nat.mod.go(Nat.divmod.go(n, m, d, r))) == Nat.add(Nat.mul(d, 1n+Nat.add(m, r)), Nat.add(n, r)) : Nat}

def Nat.lemma.divmod_sum(n, m, d, r):
  match n m:
    case 0n _: {==}
    case 1n+p 0n:
      %Nat.lemma.add_comm(1n+Nat.add(p, r), Nat.mul(d, 1n+r)) : {Nat.add(Nat.mul(Nat.div.go(Nat.divmod.go(p, r, 1n+d, 0n)), 1n+r), Nat.mod.go(Nat.divmod.go(p, r, 1n+d, 0n))) == _ : Nat}
      %Equal.sym(Nat, Nat.add(Nat.add(p, r), Nat.mul(d, 1n+r)), Nat.add(p, Nat.add(r, Nat.mul(d, 1n+r))), Nat.lemma.add_assoc(p, r, Nat.mul(d, 1n+r))) : {Nat.add(Nat.mul(Nat.div.go(Nat.divmod.go(p, r, 1n+d, 0n)), 1n+r), Nat.mod.go(Nat.divmod.go(p, r, 1n+d, 0n))) == 1n+_ : Nat}
      %Nat.lemma.add_comm(Nat.add(r, Nat.mul(d, 1n+r)), p) : {Nat.add(Nat.mul(Nat.div.go(Nat.divmod.go(p, r, 1n+d, 0n)), 1n+r), Nat.mod.go(Nat.divmod.go(p, r, 1n+d, 0n))) == 1n+_ : Nat}
      %Nat.lemma.add_zero(p) : {Nat.add(Nat.mul(Nat.div.go(Nat.divmod.go(p, r, 1n+d, 0n)), 1n+r), Nat.mod.go(Nat.divmod.go(p, r, 1n+d, 0n))) == Nat.add(Nat.mul(1n+d, 1n+r), _) : Nat}
      %Nat.lemma.add_zero(r) : {Nat.add(Nat.mul(Nat.div.go(Nat.divmod.go(p, r, 1n+d, 0n)), 1n+_), Nat.mod.go(Nat.divmod.go(p, r, 1n+d, 0n))) == Nat.add(Nat.mul(1n+d, 1n+_), Nat.add(p, 0n)) : Nat}
      Nat.lemma.divmod_sum(p, r, 1n+d, 0n)
    case 1n+p 1n+q:
      %Nat.lemma.add_succ(p, r) : {Nat.add(Nat.mul(Nat.div.go(Nat.divmod.go(p, q, d, 1n+r)), 2n+Nat.add(q, r)), Nat.mod.go(Nat.divmod.go(p, q, d, 1n+r))) == Nat.add(Nat.mul(d, 2n+Nat.add(q, r)), _) : Nat}
      %Nat.lemma.add_succ(q, r) : {Nat.add(Nat.mul(Nat.div.go(Nat.divmod.go(p, q, d, 1n+r)), 1n+_), Nat.mod.go(Nat.divmod.go(p, q, d, 1n+r))) == Nat.add(Nat.mul(d, 1n+_), Nat.add(p, 1n+r)) : Nat}
      Nat.lemma.divmod_sum(p, q, d, 1n+r)

# Counting one whole divisor adds one to the quotient.
law Nat.lemma.divmod_div_full:
  for m: Nat
  for d: Nat
  for r: Nat
  {Nat.div.go(Nat.divmod.go(1n+m, m, d, r)) == 1n+d : Nat}

def Nat.lemma.divmod_div_full(m, d, r):
  match m:
    case 0n: {==}
    case 1n+p: Nat.lemma.divmod_div_full(p, d, 1n+r)

# Counting one whole divisor leaves no remainder.
law Nat.lemma.divmod_mod_full:
  for m: Nat
  for d: Nat
  for r: Nat
  {Nat.mod.go(Nat.divmod.go(1n+m, m, d, r)) == 0n : Nat}

def Nat.lemma.divmod_mod_full(m, d, r):
  match m:
    case 0n: {==}
    case 1n+p: Nat.lemma.divmod_mod_full(p, d, 1n+r)

# Counting by one adds all that is left to count to the quotient.
law Nat.lemma.divmod_div_one:
  for +n: Nat
  for +d: Nat
  {Nat.div.go(Nat.divmod.go(n, 0n, d, 0n)) == Nat.add(n, d) : Nat}

def Nat.lemma.divmod_div_one(n, d):
  match n:
    case 0n: {==}
    case 1n+p:
      %Nat.lemma.add_succ(p, d) : {Nat.div.go(Nat.divmod.go(p, 0n, 1n+d, 0n)) == _ : Nat}
      Nat.lemma.divmod_div_one(p, 1n+d)

# Counting by one leaves no remainder.
law Nat.lemma.divmod_mod_one:
  for n: Nat
  for d: Nat
  {Nat.mod.go(Nat.divmod.go(n, 0n, d, 0n)) == 0n : Nat}

def Nat.lemma.divmod_mod_one(n, d):
  match n:
    case 0n: {==}
    case 1n+p: Nat.lemma.divmod_mod_one(p, 1n+d)

law Nat.lemma.mod_zero_left:
  for b: Nat
  {Nat.mod(0n, b) == 0n : Nat}

def Nat.lemma.mod_zero_left(b):
  match b:
    case 0n: {==}
    case 1n+q: {==}

law Nat.lemma.div_zero_left:
  for b: Nat
  {Nat.div(0n, b) == 0n : Nat}

def Nat.lemma.div_zero_left(b):
  match b:
    case 0n: {==}
    case 1n+q: {==}

law Nat.lemma.div_one:
  for +a: Nat
  {Nat.div(a, 1n) == a : Nat}

def Nat.lemma.div_one(a):
  %Nat.lemma.add_zero(a) : {Nat.div(a, 1n) == _ : Nat}
  Nat.lemma.divmod_div_one(a, 0n)

law Nat.lemma.mod_one:
  for a: Nat
  {Nat.mod(a, 1n) == 0n : Nat}

def Nat.lemma.mod_one(a):
  Nat.lemma.divmod_mod_one(a, 0n)

law Nat.lemma.mod_self:
  for a: Nat
  {Nat.mod(a, a) == 0n : Nat}

def Nat.lemma.mod_self(a):
  match a:
    case 0n: {==}
    case 1n+p: Nat.lemma.divmod_mod_full(p, 0n, 0n)

law Nat.lemma.div_self:
  for a: Nat
  for h: {Nat.is_lt(0n, a) == True{} : Bool}
  {Nat.div(a, a) == 1n : Nat}

def Nat.lemma.div_self(a, h):
  match a:
    case 0n:
      %h : {Nat.div(0n, 0n) == Bool.pick(Nat, _, 1n, 0n) : Nat}
      {==}
    case 1n+p: Nat.lemma.divmod_div_full(p, 0n, 0n)

law Nat.lemma.div_ceil_self:
  for +a: Nat
  for h: {Nat.is_lt(0n, a) == True{} : Bool}
  {Nat.div_ceil(a, a) == 1n : Nat}

def Nat.lemma.div_ceil_self(a, h):
  %Equal.sym(Nat, Nat.mod(a, a), 0n, Nat.lemma.mod_self(a)) : {Nat.add(Nat.div(a, a), Nat.div_ceil.extra(_)) == 1n : Nat}
  %Equal.sym(Nat, Nat.div(a, a), 1n, Nat.lemma.div_self(a, h)) : {Nat.add(_, 0n) == 1n : Nat}
  {==}

law Nat.lemma.divmod_mod_lt:
  for +n: Nat
  for +m: Nat
  for +d: Nat
  {Nat.is_lt(Nat.mod.go(Nat.divmod.go(n, m, d, 0n)), 1n+m) == True{} : Bool}

def Nat.lemma.divmod_mod_lt(n, m, d):
  %Nat.lemma.add_zero(m) : {Nat.is_lt(Nat.mod.go(Nat.divmod.go(n, m, d, 0n)), 1n+_) == True{} : Bool}
  %Nat.lemma.add_comm(Nat.add(m, 0n), 1n) : {Nat.is_lt(Nat.mod.go(Nat.divmod.go(n, m, d, 0n)), _) == True{} : Bool}
  Nat.lemma.lt_of_le_of_lt(Nat.mod.go(Nat.divmod.go(n, m, d, 0n)), Nat.add(m, 0n), Nat.add(Nat.add(m, 0n), 1n), Nat.lemma.divmod_mod_le(n, m, d, 0n), Nat.lemma.lt_add_succ(Nat.add(m, 0n), 0n))

law Nat.lemma.mod_lt:
  for +a: Nat
  for +b: Nat
  for h: {Nat.is_lt(0n, b) == True{} : Bool}
  {Nat.is_lt(Nat.mod(a, b), b) == True{} : Bool}

def Nat.lemma.mod_lt(a, b, h):
  match b:
    case 0n:
      %h : {Bool.pick(Bool, _, Nat.is_lt(Nat.mod(a, 0n), 0n), True{}) == True{} : Bool}
      {==}
    case 1n+q:
      %Nat.lemma.add_zero(q) : {Nat.is_lt(Nat.mod(a, 1n+q), 1n+_) == True{} : Bool}
      %Nat.lemma.add_comm(Nat.add(q, 0n), 1n) : {Nat.is_lt(Nat.mod(a, 1n+q), _) == True{} : Bool}
      Nat.lemma.lt_of_le_of_lt(Nat.mod(a, 1n+q), Nat.add(q, 0n), Nat.add(Nat.add(q, 0n), 1n), Nat.lemma.divmod_mod_le(a, q, 0n, 0n), Nat.lemma.lt_add_succ(Nat.add(q, 0n), 0n))

law Nat.lemma.div_mod:
  for +a: Nat
  for +b: Nat
  for h: {Nat.is_lt(0n, b) == True{} : Bool}
  {Nat.add(Nat.mul(Nat.div(a, b), b), Nat.mod(a, b)) == a : Nat}

def Nat.lemma.div_mod(a, b, h):
  match b:
    case 0n: {==}
    case 1n+q:
      %Nat.lemma.add_zero(a) : {Nat.add(Nat.mul(Nat.div(a, 1n+q), 1n+q), Nat.mod(a, 1n+q)) == _ : Nat}
      %Nat.lemma.add_zero(q) : {Nat.add(Nat.mul(Nat.div(a, 1n+q), 1n+_), Nat.mod(a, 1n+q)) == Nat.add(a, 0n) : Nat}
      Nat.lemma.divmod_sum(a, q, 0n, 0n)

law Nat.lemma.mod_le:
  for +a: Nat
  for +b: Nat
  {Nat.is_le(Nat.mod(a, b), a) == True{} : Bool}

def Nat.lemma.mod_le(a, b):
  match b:
    case 0n: Nat.lemma.le_self(a)
    case 1n+q:
      %Nat.lemma.div_mod(a, 1n+q, {==}) : {Nat.is_le(Nat.mod(a, 1n+q), _) == True{} : Bool}
      Nat.lemma.le_add_left(Nat.mod(a, 1n+q), Nat.mul(Nat.div(a, 1n+q), 1n+q))

law Nat.lemma.div_le:
  for +a: Nat
  for +b: Nat
  {Nat.is_le(Nat.div(a, b), a) == True{} : Bool}

def Nat.lemma.div_le(a, b):
  match b:
    case 0n: Nat.lemma.zero_le(a)
    case 1n+q:
      %Nat.lemma.div_mod(a, 1n+q, {==}) : {Nat.is_le(Nat.div(a, 1n+q), _) == True{} : Bool}
      %Equal.sym(Nat, Nat.mul(Nat.div(a, 1n+q), 1n+q), Nat.add(Nat.div(a, 1n+q), Nat.mul(Nat.div(a, 1n+q), q)), Nat.lemma.mul_succ(Nat.div(a, 1n+q), q)) : {Nat.is_le(Nat.div(a, 1n+q), Nat.add(_, Nat.mod(a, 1n+q))) == True{} : Bool}
      %Equal.sym(Nat, Nat.add(Nat.add(Nat.div(a, 1n+q), Nat.mul(Nat.div(a, 1n+q), q)), Nat.mod(a, 1n+q)), Nat.add(Nat.div(a, 1n+q), Nat.add(Nat.mul(Nat.div(a, 1n+q), q), Nat.mod(a, 1n+q))), Nat.lemma.add_assoc(Nat.div(a, 1n+q), Nat.mul(Nat.div(a, 1n+q), q), Nat.mod(a, 1n+q))) : {Nat.is_le(Nat.div(a, 1n+q), _) == True{} : Bool}
      Nat.lemma.le_add_right(Nat.div(a, 1n+q), Nat.add(Nat.mul(Nat.div(a, 1n+q), q), Nat.mod(a, 1n+q)))

# --- booleans ------------------------------------------------------------------

law Nat.lemma.not_not:
  for b: Bool
  {Bool.not(Bool.not(b)) == b : Bool}

def Nat.lemma.not_not(b):
  match b:
    case True{}: {==}
    case False{}: {==}

law Nat.fact.false_of_not:
  for b: Bool
  for h: {Bool.not(b) == True{} : Bool}
  {b == False{} : Bool}

def Nat.fact.false_of_not(b, h):
  match b:
    case True{}: Equal.sym(Bool, False{}, True{}, h)
    case False{}: {==}

law Nat.fact.true_of_not:
  for b: Bool
  for h: {Bool.not(b) == False{} : Bool}
  {b == True{} : Bool}

def Nat.fact.true_of_not(b, h):
  match b:
    case True{}: {==}
    case False{}: Equal.sym(Bool, True{}, False{}, h)

# --- forms the kernel computes cheaply -----------------------------------------
#
# Bend's Lean-proven kernel, --verdict, has a fixed number of steps. A number that a def binds before a match and uses in
# more than one arm costs it a walk of the whole number, so Base's Nat.sub, Nat.div, Nat.mod and Nat.show, which do that at
# every step, cost it the square of the number. These do it once per digit at most, so they cost it in line with the number.
# They are for proofs only: code calls Base's, which compile to the machine's own subtraction and division.

def Nat.cheap.sub.go(b: Nat, a: Nat) -> Nat:
  match b a:
    case 0n _: a
    case 1n+q 0n: 0n
    case 1n+q 1n+p: Nat.cheap.sub.go(q, p)

def Nat.cheap.sub(a: Nat, b: Nat) -> Nat:
  Nat.cheap.sub.go(b, a)

# One count of Nat.divmod.go: what is left of this divisor, the quotient and the remainder so far.
def Nat.cheap.divmod.count(m: Nat, d: Nat, r: Nat) -> Nat & (Nat & Nat):
  match m:
    case 0n: (r, (1n+d, 0n))
    case 1n+q: (q, (d, 1n+r))

def Nat.cheap.divmod.step(s: Nat & (Nat & Nat)) -> Nat & (Nat & Nat):
  (m, dr) = s
  (d, r) = dr
  Nat.cheap.divmod.count(m, d, r)

def Nat.cheap.divmod.end(s: Nat & (Nat & Nat)) -> Nat & Nat:
  (m, dr) = s
  dr

def Nat.cheap.divmod.go(n: Nat, s: Nat & (Nat & Nat)) -> Nat & Nat:
  match n:
    case 0n: Nat.cheap.divmod.end(s)
    case 1n+p: Nat.cheap.divmod.go(p, Nat.cheap.divmod.step(s))

def Nat.cheap.divmod(a: Nat, b: Nat) -> Nat & Nat:
  match b:
    case 0n: (0n, a)
    case 1n+q: Nat.cheap.divmod.go(a, (q, (0n, 0n)))

def Nat.cheap.div(a: Nat, b: Nat) -> Nat:
  Nat.div.go(Nat.cheap.divmod(a, b))

def Nat.cheap.mod(a: Nat, b: Nat) -> Nat:
  Nat.mod.go(Nat.cheap.divmod(a, b))

# Base's Nat.show.fin and Nat.show.go as one def: the digits of 10q + r in front of `text`, at most 1 + f of them.
def Nat.cheap.show.go(f: Nat, qr: Nat & Nat, text: String) -> String:
  match f:
    case 0n:
      (q, r) = qr
      SCon{Chr{U32.from_nat(Nat.add(48n, r))}, text}
    case 1n+g:
      (q, r) = qr
      match q:
        case 0n: SCon{Chr{U32.from_nat(Nat.add(48n, r))}, text}
        case 1n+p: Nat.cheap.show.go(g, Nat.cheap.divmod(1n+p, 10n), SCon{Chr{U32.from_nat(Nat.add(48n, r))}, text})

def Nat.cheap.show(+n: Nat) -> String:
  Nat.cheap.show.go(n, Nat.cheap.divmod(n, 10n), SNil{})

# Each op is its cheap form, for every number: a proof about a large literal rewrites with these before it computes.
law Nat.fact.sub_cheap:
  for a: Nat
  for b: Nat
  {Nat.sub(a, b) == Nat.cheap.sub(a, b) : Nat}

def Nat.fact.sub_cheap(a, b):
  match a b:
    case 0n 0n: {==}
    case 0n 1n+q: {==}
    case 1n+p 0n: {==}
    case 1n+p 1n+q: Nat.fact.sub_cheap(p, q)

law Nat.fact.divmod_go_cheap:
  for n: Nat
  for m: Nat
  for d: Nat
  for r: Nat
  {Nat.divmod.go(n, m, d, r) == Nat.cheap.divmod.go(n, (m, (d, r))) : Nat & Nat}

def Nat.fact.divmod_go_cheap(n, m, d, r):
  match n m:
    case 0n _: {==}
    case 1n+p 0n: Nat.fact.divmod_go_cheap(p, r, 1n+d, 0n)
    case 1n+p 1n+q: Nat.fact.divmod_go_cheap(p, q, d, 1n+r)

law Nat.fact.divmod_cheap:
  for a: Nat
  for b: Nat
  {Nat.divmod(a, b) == Nat.cheap.divmod(a, b) : Nat & Nat}

def Nat.fact.divmod_cheap(a, b):
  match b:
    case 0n: {==}
    case 1n+q: Nat.fact.divmod_go_cheap(a, q, 0n, 0n)

law Nat.fact.div_cheap:
  for +a: Nat
  for +b: Nat
  {Nat.div(a, b) == Nat.cheap.div(a, b) : Nat}

def Nat.fact.div_cheap(a, b):
  %Nat.fact.divmod_cheap(a, b) : {Nat.div(a, b) == Nat.div.go(_) : Nat}
  {==}

law Nat.fact.mod_cheap:
  for +a: Nat
  for +b: Nat
  {Nat.mod(a, b) == Nat.cheap.mod(a, b) : Nat}

def Nat.fact.mod_cheap(a, b):
  %Nat.fact.divmod_cheap(a, b) : {Nat.mod(a, b) == Nat.mod.go(_) : Nat}
  {==}

law Nat.fact.show_go_cheap:
  for f: Nat
  for qr: Nat & Nat
  for +text: String
  {Nat.show.fin(f, text, Nat.show.put(qr)) == Nat.cheap.show.go(f, qr, text) : String}

def Nat.fact.show_go_cheap(f, qr, text):
  match f:
    case 0n:
      (q, r) = qr
      match q:
        case 0n: {==}
        case 1n+p: {==}
    case 1n+g:
      (q, +r) = qr
      match q:
        case 0n: {==}
        case 1n++p:
          %Nat.fact.divmod_cheap(1n+p, 10n) : {Nat.show.fin(1n+g, text, Nat.show.put((1n+p, r))) == Nat.cheap.show.go(g, _, SCon{Chr{U32.from_nat(Nat.add(48n, r))}, text}) : String}
          Nat.fact.show_go_cheap(g, Nat.divmod(1n+p, 10n), SCon{Chr{U32.from_nat(Nat.add(48n, r))}, text})

law Nat.fact.show_cheap:
  for +n: Nat
  {Nat.show(n) == Nat.cheap.show(n) : String}

def Nat.fact.show_cheap(n):
  %Nat.fact.divmod_cheap(n, 10n) : {Nat.show(n) == Nat.cheap.show.go(n, _, SNil{}) : String}
  Nat.fact.show_go_cheap(n, Nat.divmod(n, 10n), SNil{})
