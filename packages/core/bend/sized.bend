# bend-bridge Sized: whole numbers of a fixed size, which wrap, as Go's and Java's do.
#
# A sized value is an Int of int.bend inside its size's range: -2^31 to 2^31-1 for Int32{}. So an order or an
# equality of sized values is Int's own, and every lemma about Int is about them too. Only what an operation gives is
# wrapped: Sized.add(Int32{}, x, y) is the exact sum of x and y, brought back into the range.
#
# No Nat near 2^31 or 2^63 may be computed in a proof. To Bend's checker a Nat is 1 + 1 + ... + 0, and it counts one out
# when it prints a goal, when it compares two terms that aren't written alike with the number in the same place of both,
# and when both sides of a Nat comparison are known. Its stack ends after some thousands. A literal, 1073741823n, prints
# and compares in one step, but nothing can be proven of its size without counting. So here
#
#   - a definition holds the size's name, Int64{}, never its largest value, and one about a number matches on that number
#     first: until the number is known, the goal stays as it is written
#   - a limit is text, "9223372036854775807", compared digit by digit
#   - each proof has the largest value as a variable, so it holds for all eight sizes and counts to none
#
# A law should do the same: Sized.at_most(x, "1073741823"), not Int.is_le(x, IntPos{1073741823n}). In a sum, a large
# constant goes first, Int.add(IntPos{1000000n}, x): Nat.add gets the second one first, and counts it out.
#
# Compiled, a Nat ends at 2^48-1. Values of 32 bits and fewer always run, products too. A 64-bit operation runs while
# its exact answer stays within 2^48-1, and stops the program past that, as Int does.
import Base
import ./int.bend as I
import ./nat.bend as N

type Size is Data:
  Int8{}
  Int16{}
  Int32{}
  Int64{}
  Uint8{}
  Uint16{}
  Uint32{}
  Uint64{}

def Sized.signed(s: Size) -> Bool:
  match s:
    case Int8{}: True{}
    case Int16{}: True{}
    case Int32{}: True{}
    case Int64{}: True{}
    case Uint8{}: False{}
    case Uint16{}: False{}
    case Uint32{}: False{}
    case Uint64{}: False{}

# The largest value, in digits.
def Sized.last.text(s: Size) -> String:
  match s:
    case Int8{}: "127"
    case Int16{}: "32767"
    case Int32{}: "2147483647"
    case Int64{}: "9223372036854775807"
    case Uint8{}: "255"
    case Uint16{}: "65535"
    case Uint32{}: "4294967295"
    case Uint64{}: "18446744073709551615"

# --- numbers in digits ---------------------------------------------------------

def Sized.digits.go(text: String, acc: List<&2, Nat>) -> List<&2, Nat>:
  match text:
    case SNil{}: acc
    case SCon{Chr{c}, rest}: Sized.digits.go(rest, U32.to_nat(U32.sub(c, 48)) <> acc)

# The digits of a number, the ones first.
def Sized.digits(text: String) -> List<&2, Nat>:
  Sized.digits.go(text, Nil{})

# The number some digits are. For proofs: it counts to the number, so no program or goal may compute a large one.
def Sized.value(ds: List<&2, Nat>) -> Nat:
  match ds:
    case Nil{}: 0n
    case Con{d, rest}: Nat.add(Nat.mul(Sized.value(rest), 10n), d)

def Sized.last(s: Size) -> Nat:
  Sized.value(Sized.digits(Sized.last.text(s)))

def Sized.bit(b: Bool) -> Nat:
  match b:
    case False{}: 0n
    case True{}: 1n

# Whether n, and one more when c is True{}, is at most the number in ds. The ones are compared by Sized.under's own step, and what is
# left of n goes on to the tens. It stops at an unknown n, so a goal never shows more than one step.
def Sized.under(ds: List<&2, Nat>, n: Nat, c: Bool) -> Bool:
  match ds n c:
    case Nil{} 0n _: Bool.not(c)
    case Nil{} 1n+p _: False{}
    case Con{d, rest} 0n False{}: True{}
    case Con{d, rest} 0n True{}: Sized.under(rest, 0n, Nat.is_lt(d, 1n))
    case Con{d, rest} 1n++p _: Sized.under(rest, Nat.div(1n+p, 10n), Nat.is_lt(d, Nat.add(Sized.bit(c), Nat.mod(1n+p, 10n))))

# n <= the number in `text`.
def Sized.at_most.nat(n: Nat, text: String) -> Bool:
  match n:
    case 0n: True{}
    case 1n+p: Sized.under(Sized.digits(text), 1n+p, False{})

# n >= the number in `text`.
def Sized.at_least.nat(n: Nat, text: String) -> Bool:
  match n:
    case 0n: Bool.not(Sized.under(Sized.digits(text), 0n, True{}))
    case 1n+p: Bool.not(Sized.under(Sized.digits(text), 1n+p, True{}))

# x <= a limit from 0 up, x >= one, and x no further from 0 than one. x >= -5 is Sized.at_most(Int.neg(x), "5").
def Sized.at_most(x: I.Int, text: String) -> Bool:
  match x:
    case I.IntPos{n}: Sized.at_most.nat(n, text)
    case I.IntNeg{n}: True{}

def Sized.at_least(x: I.Int, text: String) -> Bool:
  match x:
    case I.IntPos{n}: Sized.at_least.nat(n, text)
    case I.IntNeg{n}: False{}

def Sized.within(x: I.Int, text: String) -> Bool:
  match x:
    case I.IntPos{n}: Sized.at_most.nat(n, text)
    case I.IntNeg{n}: Sized.at_most.nat(1n+n, text)

# --- wrapping ------------------------------------------------------------------

# n <= the largest value of the size.
def Sized.fits(s: Size, n: Nat) -> Bool:
  match n:
    case 0n: True{}
    case 1n+p: Sized.under(Sized.digits(Sized.last.text(s)), 1n+p, False{})

# Whether x is a value of the size. IntNeg{n} is -(n + 1), so both forms have the same limit.
def Sized.in_range(+s: Size, x: I.Int) -> Bool:
  match x:
    case I.IntPos{n}: Sized.fits(s, n)
    case I.IntNeg{n}: Bool.and(Sized.signed(s), Sized.fits(s, n))

def Sized.is_odd(n: Nat) -> Bool:
  Nat.is_eq(Nat.mod(n, 2n), 1n)

# Where a count of n from 0 ends: each 1 + last steps go from one end of the values to the other, and `odd` says that the last full one
# ended in the half with the other sign.
def Sized.place(signed: Bool, neg: Bool, odd: Bool, last: Nat, r: Nat) -> I.Int:
  match signed neg odd:
    case True{} False{} False{}: I.IntPos{r}
    case True{} False{} True{}: I.IntNeg{Nat.sub(last, r)}
    case True{} True{} False{}: I.IntNeg{r}
    case True{} True{} True{}: I.IntPos{Nat.sub(last, r)}
    case False{} False{} _: I.IntPos{r}
    case False{} True{} _: I.IntPos{Nat.sub(last, r)}

def Sized.turn(signed: Bool, +last: Nat, neg: Bool, +n: Nat) -> I.Int:
  Sized.place(signed, neg, Sized.is_odd(Nat.div(n, 1n+last)), last, Nat.mod(n, 1n+last))

def Sized.wrap.if(ok: Bool, +s: Size, neg: Bool, n: Nat) -> I.Int:
  match ok neg:
    case True{} False{}: I.IntPos{n}
    case True{} True{}: I.IntNeg{n}
    case False{} _: Sized.turn(Sized.signed(s), Sized.last(s), neg, n)

# The value of the size that x is, 2^bits apart from x as often as it takes. It converts from one size to another too.
def Sized.wrap(+s: Size, x: I.Int) -> I.Int:
  match x:
    case I.IntPos{+n}: Sized.wrap.if(Sized.fits(s, n), s, False{}, n)
    case I.IntNeg{+n}: Sized.wrap.if(Bool.and(Sized.signed(s), Sized.fits(s, n)), s, True{}, n)

# The largest and the smallest value. For laws and proofs: write the value as text in code, and in a limit.
def Sized.max(s: Size) -> I.Int:
  I.IntPos{Sized.last(s)}

def Sized.min.if(signed: Bool, last: Nat) -> I.Int:
  match signed:
    case True{}: I.IntNeg{last}
    case False{}: I.IntPos{0n}

def Sized.min(+s: Size) -> I.Int:
  Sized.min.if(Sized.signed(s), Sized.last(s))

# --- operations -----------------------------------------------------------------

def Sized.add(s: Size, x: I.Int, y: I.Int) -> I.Int:
  Sized.wrap(s, I.Int.add(x, y))

def Sized.sub(s: Size, x: I.Int, y: I.Int) -> I.Int:
  Sized.wrap(s, I.Int.sub(x, y))

def Sized.neg(s: Size, x: I.Int) -> I.Int:
  Sized.wrap(s, I.Int.neg(x))

# The product of x and n with n in two parts, split at 1 + k, so that a 32-bit product stays within 2^48-1 on the way.
def Sized.mul.at(+k: Nat, +s: Size, +x: I.Int, +n: Nat) -> I.Int:
  Sized.wrap(s, I.Int.add(Sized.wrap(s, I.Int.mul(Sized.wrap(s, I.Int.mul(x, I.IntPos{Nat.div(n, 1n+k)})), I.IntPos{1n+k})), Sized.wrap(s, I.Int.mul(x, I.IntPos{Nat.mod(n, 1n+k)}))))

# 65535n is an argument, and not a number the proofs see: Bend's kernel counts one out.
def Sized.mul.nat(s: Size, x: I.Int, n: Nat) -> I.Int:
  Sized.mul.at(65535n, s, x, n)

# Sized.lemma.mul_is_wrap: the exact product, wrapped.
def Sized.mul(s: Size, x: I.Int, y: I.Int) -> I.Int:
  match y:
    case I.IntPos{n}: Sized.mul.nat(s, x, n)
    case I.IntNeg{n}: Sized.mul.nat(s, I.Int.neg(x), 1n+n)

# Division toward 0, as Go's and Java's. The smallest value over -1 is the smallest value again. 0 for y = 0. The remainder is Int.rem.
def Sized.div(s: Size, x: I.Int, y: I.Int) -> I.Int:
  Sized.wrap(s, I.Int.div_trunc(x, y))

# x * 2^k, and x / 2^k rounded down. Java takes k by the size's bits first: that is the caller's.
def Sized.shl(+s: Size, x: I.Int, k: Nat) -> I.Int:
  match k:
    case 0n: x
    case 1n+p:
      +half = Sized.shl(s, x, p)
      Sized.add(s, half, half)

def Sized.shr(x: I.Int, k: Nat) -> I.Int:
  match k:
    case 0n: x
    case 1n+p: I.Int.div_floor(Sized.shr(x, p), I.IntPos{2n})

# --- bits, of a number in two's complement -----------------------------------------

def Sized.bits(s: Size) -> Nat:
  match s:
    case Int8{}: 8n
    case Int16{}: 16n
    case Int32{}: 32n
    case Int64{}: 64n
    case Uint8{}: 8n
    case Uint16{}: 16n
    case Uint32{}: 32n
    case Uint64{}: 64n

type Sized.Bitwise is Data:
  And{}
  Or{}
  Xor{}

def Sized.bitwise.bit(op: Sized.Bitwise, a: Bool, b: Bool) -> Bool:
  match op:
    case And{}: Bool.and(a, b)
    case Or{}: Bool.or(a, b)
    case Xor{}: Bool.xor(a, b)

def Sized.last_bit(x: I.Int) -> Bool:
  match x:
    case I.IntPos{n}: Sized.is_odd(n)
    case I.IntNeg{n}: Bool.not(Sized.is_odd(n))

# 2x, and one more when the bit is set.
def Sized.with_bit(bit: Bool, x: I.Int) -> I.Int:
  match bit x:
    case False{} I.IntPos{+n}: I.IntPos{Nat.add(n, n)}
    case True{} I.IntPos{+n}: I.IntPos{1n+Nat.add(n, n)}
    case False{} I.IntNeg{+n}: I.IntNeg{1n+Nat.add(n, n)}
    case True{} I.IntNeg{+n}: I.IntNeg{Nat.add(n, n)}

def Sized.bitwise.sign(neg: Bool) -> I.Int:
  match neg:
    case False{}: I.IntPos{0n}
    case True{}: I.IntNeg{0n}

def Sized.bitwise.go(bits: Nat, +op: Sized.Bitwise, +x: I.Int, +y: I.Int) -> I.Int:
  match bits:
    case 0n: Sized.bitwise.sign(Sized.bitwise.bit(op, I.Int.is_neg(x), I.Int.is_neg(y)))
    case 1n+k: Sized.with_bit(Sized.bitwise.bit(op, Sized.last_bit(x), Sized.last_bit(y)), Sized.bitwise.go(k, op, Sized.shr(x, 1n), Sized.shr(y, 1n)))

def Sized.bitwise(+s: Size, op: Sized.Bitwise, x: I.Int, y: I.Int) -> I.Int:
  match x:
    case I.IntPos{n}: Sized.wrap(s, Sized.bitwise.go(Sized.bits(s), op, I.IntPos{n}, y))
    case I.IntNeg{n}: Sized.wrap(s, Sized.bitwise.go(Sized.bits(s), op, I.IntNeg{n}, y))

def Sized.and(s: Size, x: I.Int, y: I.Int) -> I.Int:
  Sized.bitwise(s, And{}, x, y)

def Sized.or(s: Size, x: I.Int, y: I.Int) -> I.Int:
  Sized.bitwise(s, Or{}, x, y)

def Sized.xor(s: Size, x: I.Int, y: I.Int) -> I.Int:
  Sized.bitwise(s, Xor{}, x, y)

def Sized.not(+s: Size, x: I.Int) -> I.Int:
  match x:
    case I.IntPos{n}: Sized.wrap(s, I.IntNeg{n})
    case I.IntNeg{n}: Sized.wrap(s, I.IntPos{n})

# --- whether limits have room --------------------------------------------------

# These compute on digits alone, so a proof of one is {==} for limits of any length.
def Sized.head(ds: List<&2, Nat>) -> Nat:
  match ds:
    case Nil{}: 0n
    case Con{d, rest}: d

def Sized.tail(ds: List<&2, Nat>) -> List<&2, Nat>:
  match ds:
    case Nil{}: Nil{}
    case Con{d, rest}: rest

def Sized.are_zero(ds: List<&2, Nat>) -> Bool:
  match ds:
    case Nil{}: True{}
    case Con{d, rest}: Bool.and(Nat.is_eq(d, 0n), Sized.are_zero(rest))

def Sized.room.carry(+d: Nat, +sum: Nat) -> Nat:
  Nat.add(Sized.bit(Nat.is_lt(d, sum)), Sized.bit(Nat.is_lt(Nat.add(10n, d), sum)))

def Sized.room.step(d: Nat, sum: Nat, carry: Nat) -> Bool:
  Nat.is_le(sum, Nat.add(Nat.mul(carry, 10n), d))

# Whether a + b + c is at most `most`.
def Sized.room(most: List<&2, Nat>, +a: List<&2, Nat>, +b: List<&2, Nat>, +c: Nat) -> Bool:
  match most:
    case Nil{}: Bool.and(Nat.is_eq(c, 0n), Bool.and(Sized.are_zero(a), Sized.are_zero(b)))
    case Con{+d, rest}:
      +sum = Nat.add(c, Nat.add(Sized.head(a), Sized.head(b)))
      +carry = Sized.room.carry(d, sum)
      Bool.and(Sized.room.step(d, sum, carry), Sized.room(rest, Sized.tail(a), Sized.tail(b), carry))

# Whether the sum of two limits is a value of the size. Prove it as a law of its own, by {==}, and give that to
# Sized.lemma.fits_sum: with {==} in the call itself, Bend's kernel runs out of steps.
def Sized.sum_fits(s: Size, a: String, b: String) -> Bool:
  Sized.room(Sized.digits(Sized.last.text(s)), Sized.digits(a), Sized.digits(b), 0n)

# Whether every value of `from` is one of `to`.
def Sized.widens(+from: Size, +to: Size) -> Bool:
  Bool.and(Bool.or(Bool.not(Sized.signed(from)), Sized.signed(to)), Sized.room(Sized.digits(Sized.last.text(to)), Sized.digits(Sized.last.text(from)), Nil{}, 0n))

# --- order of natural numbers --------------------------------------------------

law Sized.nat.lt_is_le:
  for a: Nat
  for b: Nat
  {Nat.is_lt(a, b) == Nat.is_le(1n+a, b) : Bool}

def Sized.nat.lt_is_le(a, b):
  match a b:
    case 0n 0n: {==}
    case 0n 1n+q:
      match q:
        case 0n: {==}
        case 1n+k: {==}
    case 1n+p 0n: {==}
    case 1n+p 1n+q: Sized.nat.lt_is_le(p, q)

law Sized.nat.eq_of_is_eq:
  for a: Nat
  for b: Nat
  for h: {Nat.is_eq(a, b) == True{} : Bool}
  {a == b : Nat}

def Sized.nat.eq_of_is_eq(a, b, h):
  match a b:
    case 0n 0n: {==}
    case 0n 1n+q:
      %h : {0n == Bool.pick(Nat, _, 1n+q, 0n) : Nat}
      {==}
    case 1n+p 0n:
      %h : {1n+p == Bool.pick(Nat, _, 0n, 1n+p) : Nat}
      {==}
    case 1n++p 1n++q: Equal.cong(Nat, Nat, n => 1n+n, p, q, Sized.nat.eq_of_is_eq(p, q, h))

law Sized.nat.add_le:
  for a: Nat
  for b: Nat
  for c: Nat
  for h: {Nat.is_le(b, c) == True{} : Bool}
  {Nat.is_le(Nat.add(a, b), Nat.add(a, c)) == True{} : Bool}

def Sized.nat.add_le(a, b, c, h):
  match a:
    case 0n: h
    case 1n+p: Sized.nat.add_le(p, b, c, h)

law Sized.nat.add_le_cancel:
  for a: Nat
  for b: Nat
  for c: Nat
  for h: {Nat.is_le(Nat.add(a, b), Nat.add(a, c)) == True{} : Bool}
  {Nat.is_le(b, c) == True{} : Bool}

def Sized.nat.add_le_cancel(a, b, c, h):
  match a:
    case 0n: h
    case 1n+p: Sized.nat.add_le_cancel(p, b, c, h)

law Sized.nat.add_le_add.left:
  for +a: Nat
  for +b: Nat
  for +d: Nat
  for h: {Nat.is_le(a, b) == True{} : Bool}
  {Nat.is_le(Nat.add(a, d), Nat.add(d, b)) == True{} : Bool}

def Sized.nat.add_le_add.left(a, b, d, h):
  %N.Nat.lemma.add_comm(d, a) : {Nat.is_le(_, Nat.add(d, b)) == True{} : Bool}
  Sized.nat.add_le(d, a, b, h)

law Sized.nat.add_le_add:
  for +a: Nat
  for +b: Nat
  for +c: Nat
  for +d: Nat
  for h1: {Nat.is_le(a, b) == True{} : Bool}
  for h2: {Nat.is_le(c, d) == True{} : Bool}
  {Nat.is_le(Nat.add(a, c), Nat.add(b, d)) == True{} : Bool}

def Sized.nat.add_le_add(a, b, c, d, h1, h2):
  %N.Nat.lemma.add_comm(d, b) : {Nat.is_le(Nat.add(a, c), _) == True{} : Bool}
  N.Nat.lemma.le_trans(Nat.add(a, c), Nat.add(a, d), Nat.add(d, b), Sized.nat.add_le(a, c, d, h2), Sized.nat.add_le_add.left(a, b, d, h1))

law Sized.nat.mul_le:
  for a: Nat
  for b: Nat
  for +k: Nat
  for h: {Nat.is_le(a, b) == True{} : Bool}
  {Nat.is_le(Nat.mul(a, k), Nat.mul(b, k)) == True{} : Bool}

def Sized.nat.mul_le(a, b, k, h):
  match a b:
    case 0n +q: N.Nat.lemma.zero_le(Nat.mul(q, k))
    case 1n++p 0n:
      %h : {Bool.pick(Bool, _, Nat.is_le(Nat.mul(1n+p, k), 0n), True{}) == True{} : Bool}
      {==}
    case 1n++p 1n++q: Sized.nat.add_le(k, Nat.mul(p, k), Nat.mul(q, k), Sized.nat.mul_le(p, q, k, h))

law Sized.nat.lt_of_not_le:
  for +a: Nat
  for +b: Nat
  for h: {Nat.is_le(a, b) == False{} : Bool}
  {Nat.is_le(1n+b, a) == True{} : Bool}

def Sized.nat.lt_of_not_le(a, b, h):
  %Sized.nat.lt_is_le(b, a) : {_ == True{} : Bool}
  %Equal.sym(Bool, Nat.is_lt(b, a), Bool.not(Nat.is_le(a, b)), N.Nat.fact.lt_not_le(b, a)) : {_ == True{} : Bool}
  %Equal.sym(Bool, Nat.is_le(a, b), False{}, h) : {Bool.not(_) == True{} : Bool}
  {==}

law Sized.nat.le_of_not_lt:
  for +a: Nat
  for +b: Nat
  for h: {Nat.is_lt(b, a) == False{} : Bool}
  {Nat.is_le(a, b) == True{} : Bool}

def Sized.nat.le_of_not_lt(a, b, h):
  %Equal.sym(Bool, Nat.is_le(a, b), Bool.not(Nat.is_lt(b, a)), N.Nat.fact.le_not_lt(a, b)) : {_ == True{} : Bool}
  %Equal.sym(Bool, Nat.is_lt(b, a), False{}, h) : {Bool.not(_) == True{} : Bool}
  {==}

law Sized.nat.succ_le_self:
  for +a: Nat
  {Nat.is_le(1n+a, a) == False{} : Bool}

def Sized.nat.succ_le_self(a):
  %Sized.nat.lt_is_le(a, a) : {_ == False{} : Bool}
  N.Nat.lemma.lt_self(a)

# --- a number against digits ---------------------------------------------------

# The laws below read a number as q tens and r, and a limit as `most` tens and d.

law Sized.under.sound.tens:
  for +q: Nat
  for +d: Nat
  for +most: Nat
  for ih: {Nat.is_le(1n+q, most) == True{} : Bool}
  {Nat.is_le(Nat.add(Nat.mul(q, 10n), 10n), Nat.add(Nat.mul(most, 10n), d)) == True{} : Bool}

def Sized.under.sound.tens(q, d, most, ih):
  %Equal.sym(Nat, Nat.add(Nat.mul(q, 10n), 10n), Nat.add(10n, Nat.mul(q, 10n)), N.Nat.lemma.add_comm(Nat.mul(q, 10n), 10n)) : {Nat.is_le(_, Nat.add(Nat.mul(most, 10n), d)) == True{} : Bool}
  N.Nat.lemma.le_trans(Nat.mul(1n+q, 10n), Nat.mul(most, 10n), Nat.add(Nat.mul(most, 10n), d), Sized.nat.mul_le(1n+q, most, 10n, ih), N.Nat.lemma.le_add_right(Nat.mul(most, 10n), d))

law Sized.under.sound.digit:
  for +q: Nat
  for +r: Nat
  for +d: Nat
  for +most: Nat
  for +c: Nat
  for t: Bool
  for e: {Nat.is_lt(d, Nat.add(c, r)) == t : Bool}
  for small: {Nat.is_le(Nat.add(c, r), 10n) == True{} : Bool}
  for ih: {Nat.is_le(Nat.add(Sized.bit(t), q), most) == True{} : Bool}
  {Nat.is_le(Nat.add(c, Nat.add(Nat.mul(q, 10n), r)), Nat.add(Nat.mul(most, 10n), d)) == True{} : Bool}

def Sized.under.sound.digit(q, r, d, most, c, t, e, small, ih):
  match t:
    case True{}:
      %Equal.sym(Nat, Nat.add(c, Nat.add(Nat.mul(q, 10n), r)), Nat.add(Nat.mul(q, 10n), Nat.add(c, r)), N.Nat.fact.add_left_comm(c, Nat.mul(q, 10n), r)) : {Nat.is_le(_, Nat.add(Nat.mul(most, 10n), d)) == True{} : Bool}
      N.Nat.lemma.le_trans(Nat.add(Nat.mul(q, 10n), Nat.add(c, r)), Nat.add(Nat.mul(q, 10n), 10n), Nat.add(Nat.mul(most, 10n), d), Sized.nat.add_le(Nat.mul(q, 10n), Nat.add(c, r), 10n, small), Sized.under.sound.tens(q, d, most, ih))
    case False{}:
      %Equal.sym(Nat, Nat.add(c, Nat.add(Nat.mul(q, 10n), r)), Nat.add(Nat.mul(q, 10n), Nat.add(c, r)), N.Nat.fact.add_left_comm(c, Nat.mul(q, 10n), r)) : {Nat.is_le(_, Nat.add(Nat.mul(most, 10n), d)) == True{} : Bool}
      Sized.nat.add_le_add(Nat.mul(q, 10n), Nat.mul(most, 10n), Nat.add(c, r), d, Sized.nat.mul_le(q, most, 10n, ih), Sized.nat.le_of_not_lt(Nat.add(c, r), d, e))

law Sized.under.complete.gap:
  for +q: Nat
  for +r: Nat
  for +d: Nat
  for +most: Nat
  for +c: Nat
  for more: {Nat.is_le(1n+most, q) == True{} : Bool}
  for digit: {Nat.is_le(d, 9n) == True{} : Bool}
  for h: {Nat.is_le(Nat.add(c, Nat.add(Nat.mul(q, 10n), r)), Nat.add(Nat.mul(most, 10n), d)) == True{} : Bool}
  {Nat.is_le(Nat.add(Nat.mul(most, 10n), 10n), Nat.add(Nat.mul(most, 10n), 9n)) == True{} : Bool}

def Sized.under.complete.gap(q, r, d, most, c, more, digit, h):
  %Equal.sym(Nat, Nat.add(Nat.mul(most, 10n), 10n), Nat.add(10n, Nat.mul(most, 10n)), N.Nat.lemma.add_comm(Nat.mul(most, 10n), 10n)) : {Nat.is_le(_, Nat.add(Nat.mul(most, 10n), 9n)) == True{} : Bool}
  N.Nat.lemma.le_trans(Nat.mul(1n+most, 10n), Nat.mul(q, 10n), Nat.add(Nat.mul(most, 10n), 9n), Sized.nat.mul_le(1n+most, q, 10n, more), N.Nat.lemma.le_trans(Nat.mul(q, 10n), Nat.add(Nat.mul(most, 10n), d), Nat.add(Nat.mul(most, 10n), 9n), N.Nat.lemma.le_trans(Nat.mul(q, 10n), Nat.add(c, Nat.add(Nat.mul(q, 10n), r)), Nat.add(Nat.mul(most, 10n), d), N.Nat.lemma.le_trans(Nat.mul(q, 10n), Nat.add(Nat.mul(q, 10n), r), Nat.add(c, Nat.add(Nat.mul(q, 10n), r)), N.Nat.lemma.le_add_right(Nat.mul(q, 10n), r), N.Nat.lemma.le_add_left(Nat.add(Nat.mul(q, 10n), r), c)), h), Sized.nat.add_le(Nat.mul(most, 10n), d, 9n, digit)))

law Sized.under.complete.sum:
  for +q: Nat
  for +r: Nat
  for +d: Nat
  for +most: Nat
  for +c: Nat
  for e: {Nat.is_lt(d, Nat.add(c, r)) == True{} : Bool}
  for more: {Nat.is_le(most, q) == True{} : Bool}
  {Nat.is_le(Nat.add(Nat.mul(most, 10n), 1n+d), Nat.add(c, Nat.add(Nat.mul(q, 10n), r))) == True{} : Bool}

def Sized.under.complete.sum(q, r, d, most, c, e, more):
  %Equal.sym(Nat, Nat.add(c, Nat.add(Nat.mul(q, 10n), r)), Nat.add(Nat.mul(q, 10n), Nat.add(c, r)), N.Nat.fact.add_left_comm(c, Nat.mul(q, 10n), r)) : {Nat.is_le(Nat.add(Nat.mul(most, 10n), 1n+d), _) == True{} : Bool}
  Sized.nat.add_le_add(Nat.mul(most, 10n), Nat.mul(q, 10n), 1n+d, Nat.add(c, r), Sized.nat.mul_le(most, q, 10n, more), Equal.trans(Bool, Nat.is_le(1n+d, Nat.add(c, r)), Nat.is_lt(d, Nat.add(c, r)), True{}, Equal.sym(Bool, Nat.is_lt(d, Nat.add(c, r)), Nat.is_le(1n+d, Nat.add(c, r)), Sized.nat.lt_is_le(d, Nat.add(c, r))), e))

law Sized.under.complete.tens:
  for +q: Nat
  for +r: Nat
  for +d: Nat
  for +most: Nat
  for +c: Nat
  for more: {Nat.is_le(1n+most, q) == True{} : Bool}
  for digit: {Nat.is_le(d, 9n) == True{} : Bool}
  for h: {Nat.is_le(Nat.add(c, Nat.add(Nat.mul(q, 10n), r)), Nat.add(Nat.mul(most, 10n), d)) == True{} : Bool}
  {False{} == True{} : Bool}

def Sized.under.complete.tens(q, r, d, most, c, more, digit, h):
  Sized.nat.add_le_cancel(Nat.mul(most, 10n), 10n, 9n, Sized.under.complete.gap(q, r, d, most, c, more, digit, h))

law Sized.under.complete.ones:
  for +q: Nat
  for +r: Nat
  for +d: Nat
  for +most: Nat
  for +c: Nat
  for e: {Nat.is_lt(d, Nat.add(c, r)) == True{} : Bool}
  for more: {Nat.is_le(most, q) == True{} : Bool}
  for h: {Nat.is_le(Nat.add(c, Nat.add(Nat.mul(q, 10n), r)), Nat.add(Nat.mul(most, 10n), d)) == True{} : Bool}
  {False{} == True{} : Bool}

def Sized.under.complete.ones(q, r, d, most, c, e, more, h):
  %Sized.nat.succ_le_self(d) : {_ == True{} : Bool}
  Sized.nat.add_le_cancel(Nat.mul(most, 10n), 1n+d, d, N.Nat.lemma.le_trans(Nat.add(Nat.mul(most, 10n), 1n+d), Nat.add(c, Nat.add(Nat.mul(q, 10n), r)), Nat.add(Nat.mul(most, 10n), d), Sized.under.complete.sum(q, r, d, most, c, e, more), h))

law Sized.under.complete.digit:
  for +q: Nat
  for +r: Nat
  for +d: Nat
  for +most: Nat
  for +c: Nat
  for t: Bool
  for yes: Bool
  for e: {Nat.is_lt(d, Nat.add(c, r)) == t : Bool}
  for +found: {Nat.is_le(Nat.add(Sized.bit(t), q), most) == yes : Bool}
  for digit: {Nat.is_le(d, 9n) == True{} : Bool}
  for h: {Nat.is_le(Nat.add(c, Nat.add(Nat.mul(q, 10n), r)), Nat.add(Nat.mul(most, 10n), d)) == True{} : Bool}
  {Nat.is_le(Nat.add(Sized.bit(t), q), most) == True{} : Bool}

def Sized.under.complete.digit(q, r, d, most, c, t, yes, e, found, digit, h):
  match t yes:
    case _ True{}: found
    case False{} False{}: Equal.trans(Bool, Nat.is_le(q, most), False{}, True{}, found, Sized.under.complete.tens(q, r, d, most, c, Sized.nat.lt_of_not_le(q, most, found), digit, h))
    case True{} False{}: Equal.trans(Bool, Nat.is_le(1n+q, most), False{}, True{}, found, Sized.under.complete.ones(q, r, d, most, c, e, Sized.nat.lt_of_not_le(1n+q, most, found), h))

# The last digit of a number and one more is ten at most.
law Sized.under.last_digit:
  for +n: Nat
  for c: Bool
  {Nat.is_le(Nat.add(Sized.bit(c), Nat.mod(n, 10n)), 10n) == True{} : Bool}

def Sized.under.last_digit(n, c):
  match c:
    case False{}: N.Nat.lemma.le_of_lt(Nat.mod(n, 10n), 10n, N.Nat.lemma.mod_lt(n, 10n, {==}))
    case True{}:
      %Sized.nat.lt_is_le(Nat.mod(n, 10n), 10n) : {_ == True{} : Bool}
      N.Nat.lemma.mod_lt(n, 10n, {==})

law Sized.under.sound:
  for ds: List<&2, Nat>
  for +n: Nat
  for +c: Bool
  for h: {Sized.under(ds, n, c) == True{} : Bool}
  {Nat.is_le(Nat.add(Sized.bit(c), n), Sized.value(ds)) == True{} : Bool}

def Sized.under.sound(ds, n, c, h):
  match ds n c:
    case Nil{} 0n False{}: {==}
    case Nil{} 0n True{}: h
    case Nil{} 1n+p False{}: h
    case Nil{} 1n+p True{}: h
    case Con{+d, +rest} 0n False{}: N.Nat.lemma.zero_le(Nat.add(Nat.mul(Sized.value(rest), 10n), d))
    case Con{+d, +rest} 0n True{}: Sized.under.sound.digit(0n, 0n, d, Sized.value(rest), 1n, Nat.is_lt(d, 1n), {==}, {==}, Sized.under.sound(rest, 0n, Nat.is_lt(d, 1n), h))
    case Con{+d, +rest} 1n++p _:
      %N.Nat.lemma.div_mod(1n+p, 10n, {==}) : {Nat.is_le(Nat.add(Sized.bit(c), _), Nat.add(Nat.mul(Sized.value(rest), 10n), d)) == True{} : Bool}
      Sized.under.sound.digit(Nat.div(1n+p, 10n), Nat.mod(1n+p, 10n), d, Sized.value(rest), Sized.bit(c), Nat.is_lt(d, Nat.add(Sized.bit(c), Nat.mod(1n+p, 10n))), {==}, Sized.under.last_digit(1n+p, c), Sized.under.sound(rest, Nat.div(1n+p, 10n), Nat.is_lt(d, Nat.add(Sized.bit(c), Nat.mod(1n+p, 10n))), h))

law Sized.bool.and_left:
  for a: Bool
  for b: Bool
  for h: {Bool.and(a, b) == True{} : Bool}
  {a == True{} : Bool}

def Sized.bool.and_left(a, b, h):
  match a:
    case True{}: {==}
    case False{}: h

law Sized.bool.and_right:
  for a: Bool
  for b: Bool
  for h: {Bool.and(a, b) == True{} : Bool}
  {b == True{} : Bool}

def Sized.bool.and_right(a, b, h):
  match a b:
    case _ True{}: {==}
    case True{} False{}: h
    case False{} False{}: h

law Sized.bool.same:
  for a: Bool
  for b: Bool
  for f: {a == True{} : Bool} -> {b == True{} : Bool}
  for g: {b == True{} : Bool} -> {a == True{} : Bool}
  {a == b : Bool}

def Sized.bool.same(a, b, f, g):
  match a b:
    case True{} True{}: {==}
    case False{} False{}: {==}
    case True{} False{}: Equal.sym(Bool, False{}, True{}, f({==}))
    case False{} True{}: g({==})

# Whether every digit is one of 0 to 9.
def Sized.are_digits(ds: List<&2, Nat>) -> Bool:
  match ds:
    case Nil{}: True{}
    case Con{d, rest}: Bool.and(Nat.is_le(d, 9n), Sized.are_digits(rest))

law Sized.under.split:
  for +p: Nat
  for +d: Nat
  for +most: Nat
  for +c: Nat
  for h: {Nat.is_le(Nat.add(c, 1n+p), Nat.add(Nat.mul(most, 10n), d)) == True{} : Bool}
  {Nat.is_le(Nat.add(c, Nat.add(Nat.mul(Nat.div(1n+p, 10n), 10n), Nat.mod(1n+p, 10n))), Nat.add(Nat.mul(most, 10n), d)) == True{} : Bool}

def Sized.under.split(p, d, most, c, h):
  %Equal.sym(Nat, Nat.add(Nat.mul(Nat.div(1n+p, 10n), 10n), Nat.mod(1n+p, 10n)), 1n+p, N.Nat.lemma.div_mod(1n+p, 10n, {==})) : {Nat.is_le(Nat.add(c, _), Nat.add(Nat.mul(most, 10n), d)) == True{} : Bool}
  h

law Sized.under.complete:
  for ds: List<&2, Nat>
  for +n: Nat
  for +c: Bool
  for +ok: {Sized.are_digits(ds) == True{} : Bool}
  for h: {Nat.is_le(Nat.add(Sized.bit(c), n), Sized.value(ds)) == True{} : Bool}
  {Sized.under(ds, n, c) == True{} : Bool}

def Sized.under.complete(ds, n, c, ok, h):
  match ds n c:
    case Nil{} 0n False{}: {==}
    case Nil{} 0n True{}: h
    case Nil{} 1n+p False{}: h
    case Nil{} 1n+p True{}: h
    case Con{+d, +rest} 0n False{}: {==}
    case Con{+d, +rest} 0n True{}: Sized.under.complete(rest, 0n, Nat.is_lt(d, 1n), Sized.bool.and_right(Nat.is_le(d, 9n), Sized.are_digits(rest), ok), Sized.under.complete.digit(0n, 0n, d, Sized.value(rest), 1n, Nat.is_lt(d, 1n), Nat.is_le(Nat.add(Sized.bit(Nat.is_lt(d, 1n)), 0n), Sized.value(rest)), {==}, {==}, Sized.bool.and_left(Nat.is_le(d, 9n), Sized.are_digits(rest), ok), h))
    case Con{+d, +rest} 1n++p _: Sized.under.complete(rest, Nat.div(1n+p, 10n), Nat.is_lt(d, Nat.add(Sized.bit(c), Nat.mod(1n+p, 10n))), Sized.bool.and_right(Nat.is_le(d, 9n), Sized.are_digits(rest), ok), Sized.under.complete.digit(Nat.div(1n+p, 10n), Nat.mod(1n+p, 10n), d, Sized.value(rest), Sized.bit(c), Nat.is_lt(d, Nat.add(Sized.bit(c), Nat.mod(1n+p, 10n))), Nat.is_le(Nat.add(Sized.bit(Nat.is_lt(d, Nat.add(Sized.bit(c), Nat.mod(1n+p, 10n)))), Nat.div(1n+p, 10n)), Sized.value(rest)), {==}, {==}, Sized.bool.and_left(Nat.is_le(d, 9n), Sized.are_digits(rest), ok), Sized.under.split(p, d, Sized.value(rest), Sized.bit(c), h)))

law Sized.last_is_digits:
  for s: Size
  {Sized.are_digits(Sized.digits(Sized.last.text(s))) == True{} : Bool}

def Sized.last_is_digits(s):
  match s:
    case Int8{}: {==}
    case Int16{}: {==}
    case Int32{}: {==}
    case Int64{}: {==}
    case Uint8{}: {==}
    case Uint16{}: {==}
    case Uint32{}: {==}
    case Uint64{}: {==}

law Sized.fits_is_le:
  for +s: Size
  for n: Nat
  {Sized.fits(s, n) == Nat.is_le(n, Sized.last(s)) : Bool}

def Sized.fits_is_le(s, n):
  match n:
    case 0n: Equal.sym(Bool, Nat.is_le(0n, Sized.last(s)), True{}, N.Nat.lemma.zero_le(Sized.last(s)))
    case 1n++p: Sized.bool.same(Sized.fits(s, 1n+p), Nat.is_le(1n+p, Sized.last(s)), h => Sized.under.sound(Sized.digits(Sized.last.text(s)), 1n+p, False{}, h), h => Sized.under.complete(Sized.digits(Sized.last.text(s)), 1n+p, False{}, Sized.last_is_digits(s), h))

law Sized.nat.ne_more:
  for a: Nat
  for +k: Nat
  {Nat.is_eq(a, 1n+Nat.add(k, a)) == False{} : Bool}

def Sized.nat.ne_more(a, k):
  match a:
    case 0n: {==}
    case 1n++p:
      %Equal.sym(Nat, Nat.add(k, 1n+p), 1n+Nat.add(k, p), N.Nat.lemma.add_succ(k, p)) : {Nat.is_eq(p, _) == False{} : Bool}
      Sized.nat.ne_more(p, k)

law Sized.nat.lt_of_ne:
  for a: Nat
  for b: Nat
  for le: {Nat.is_le(a, b) == True{} : Bool}
  for ne: {Nat.is_eq(a, b) == False{} : Bool}
  {Nat.is_le(1n+a, b) == True{} : Bool}

def Sized.nat.lt_of_ne(a, b, le, ne):
  match a b:
    case 0n 0n: Equal.sym(Bool, True{}, False{}, ne)
    case 0n 1n+q: N.Nat.lemma.zero_le(q)
    case 1n+p 0n: le
    case 1n+p 1n+q: Sized.nat.lt_of_ne(p, q, le, ne)

law Sized.nat.ne_of_lt:
  for a: Nat
  for b: Nat
  for h: {Nat.is_le(1n+a, b) == True{} : Bool}
  {Nat.is_eq(a, b) == False{} : Bool}

def Sized.nat.ne_of_lt(a, b, h):
  match a b:
    case 0n 0n: Equal.sym(Bool, False{}, True{}, h)
    case 0n 1n+q: {==}
    case 1n+p 0n: {==}
    case 1n+p 1n+q: Sized.nat.ne_of_lt(p, q, h)

law Sized.nat.sub_less:
  for a: Nat
  for b: Nat
  for h: {Nat.is_le(1n+b, a) == True{} : Bool}
  {Nat.sub(a, b) == 1n+Nat.sub(a, 1n+b) : Nat}

def Sized.nat.sub_less(a, b, h):
  match a b:
    case 0n +q:
      %h : {0n == Bool.pick(Nat, _, 1n, 0n) : Nat}
      {==}
    case 1n++p 0n: Equal.cong(Nat, Nat, n => 1n+n, p, Nat.sub(p, 0n), Equal.sym(Nat, Nat.sub(p, 0n), p, N.Nat.lemma.sub_zero(p)))
    case 1n+p 1n+q: Sized.nat.sub_less(p, q, h)

law Sized.nat.sub_full:
  for +a: Nat
  for +b: Nat
  for h: {Nat.is_eq(b, a) == True{} : Bool}
  {Nat.sub(a, b) == 0n : Nat}

def Sized.nat.sub_full(a, b, h):
  %Equal.sym(Nat, b, a, Sized.nat.eq_of_is_eq(b, a, h)) : {Nat.sub(a, _) == 0n : Nat}
  N.Nat.lemma.sub_self(a)

# --- one more, one less ---------------------------------------------------------

# Wrapping keeps every number of `last`, the largest value, in a variable: the proofs hold for each size, and none ever counts to one.
# The value of Sized.turn at x + 1 is the one after its value at x, where the first value comes after the last.

def Sized.next.if(full: Bool, q: Nat, r: Nat) -> Nat & Nat:
  match full:
    case True{}: (1n+q, 0n)
    case False{}: (q, 1n+r)

# The quotient and remainder of n + 1 by 1 + last, from those of n.
def Sized.next(+last: Nat, qr: Nat & Nat) -> Nat & Nat:
  (q, +r) = qr
  Sized.next.if(Nat.is_eq(r, last), q, r)

law Sized.next.divmod_go:
  for +n: Nat
  for +m: Nat
  for +d: Nat
  for +r: Nat
  {Nat.divmod.go(1n+n, m, d, r) == Sized.next(Nat.add(m, r), Nat.divmod.go(n, m, d, r)) : Nat & Nat}

def Sized.next.divmod_go(n, m, d, r):
  match n m:
    case 0n 0n:
      %Equal.sym(Bool, Nat.is_eq(r, r), True{}, N.Nat.lemma.eq_self(r)) : {(1n+d, 0n) == Sized.next.if(_, d, r) : Nat & Nat}
      {==}
    case 0n 1n++k:
      %Equal.sym(Bool, Nat.is_eq(r, 1n+Nat.add(k, r)), False{}, Sized.nat.ne_more(r, k)) : {(d, 1n+r) == Sized.next.if(_, d, r) : Nat & Nat}
      {==}
    case 1n++j 0n:
      %N.Nat.lemma.add_zero(r) : {Nat.divmod.go(1n+j, r, 1n+d, 0n) == Sized.next(_, Nat.divmod.go(j, r, 1n+d, 0n)) : Nat & Nat}
      Sized.next.divmod_go(j, r, 1n+d, 0n)
    case 1n++j 1n++k:
      %N.Nat.lemma.add_succ(k, r) : {Nat.divmod.go(1n+j, k, d, 1n+r) == Sized.next(_, Nat.divmod.go(j, k, d, 1n+r)) : Nat & Nat}
      Sized.next.divmod_go(j, k, d, 1n+r)

law Sized.next.divmod:
  for +n: Nat
  for +last: Nat
  {Nat.divmod(1n+n, 1n+last) == Sized.next(last, Nat.divmod(n, 1n+last)) : Nat & Nat}

def Sized.next.divmod(n, last):
  %N.Nat.lemma.add_zero(last) : {Nat.divmod(1n+n, 1n+last) == Sized.next(_, Nat.divmod(n, 1n+last)) : Nat & Nat}
  Sized.next.divmod_go(n, last, 0n, 0n)

law Sized.is_odd.two:
  for +n: Nat
  for d: Nat
  {Nat.mod.go(Nat.divmod.go(n, 1n, d, 0n)) == Nat.mod(n, 2n) : Nat}

def Sized.is_odd.two(n, d):
  match n:
    case 0n: {==}
    case 1n+k:
      match k:
        case 0n: {==}
        case 1n++j: Equal.trans(Nat, Nat.mod.go(Nat.divmod.go(j, 1n, 1n+d, 0n)), Nat.mod(j, 2n), Nat.mod.go(Nat.divmod.go(j, 1n, 1n, 0n)), Sized.is_odd.two(j, 1n+d), Equal.sym(Nat, Nat.mod.go(Nat.divmod.go(j, 1n, 1n, 0n)), Nat.mod(j, 2n), Sized.is_odd.two(j, 1n)))

law Sized.is_odd.next:
  for +n: Nat
  {Sized.is_odd(1n+n) == Bool.not(Sized.is_odd(n)) : Bool}

def Sized.is_odd.next(n):
  match n:
    case 0n: {==}
    case 1n++k:
      %Equal.sym(Nat, Nat.mod(2n+k, 2n), Nat.mod(k, 2n), Sized.is_odd.two(k, 1n)) : {Nat.is_eq(_, 1n) == Bool.not(Sized.is_odd(1n+k)) : Bool}
      %Equal.sym(Bool, Sized.is_odd(1n+k), Bool.not(Sized.is_odd(k)), Sized.is_odd.next(k)) : {Sized.is_odd(k) == Bool.not(_) : Bool}
      Equal.sym(Bool, Bool.not(Bool.not(Sized.is_odd(k))), Sized.is_odd(k), N.Nat.lemma.not_not(Sized.is_odd(k)))

# The value after v: the first one after the last.
def Sized.up.if(full: Bool, signed: Bool, last: Nat, r: Nat) -> I.Int:
  match full signed:
    case True{} True{}: I.IntNeg{last}
    case True{} False{}: I.IntPos{0n}
    case False{} _: I.IntPos{1n+r}

def Sized.up(signed: Bool, +last: Nat, v: I.Int) -> I.Int:
  match v:
    case I.IntPos{+r}: Sized.up.if(Nat.is_eq(r, last), signed, last, r)
    case I.IntNeg{0n}: I.IntPos{0n}
    case I.IntNeg{1n+p}: I.IntNeg{p}

# The value before v: the last one before the first.
def Sized.down.if(full: Bool, last: Nat, r: Nat) -> I.Int:
  match full:
    case True{}: I.IntPos{last}
    case False{}: I.IntNeg{1n+r}

def Sized.down.zero(signed: Bool, last: Nat) -> I.Int:
  match signed:
    case True{}: I.IntNeg{0n}
    case False{}: I.IntPos{last}

def Sized.down(signed: Bool, +last: Nat, v: I.Int) -> I.Int:
  match v:
    case I.IntNeg{+r}: Sized.down.if(Nat.is_eq(r, last), last, r)
    case I.IntPos{0n}: Sized.down.zero(signed, last)
    case I.IntPos{1n+p}: I.IntPos{p}

# Whether v is a value of the size: from 0 to last, and from -(last + 1) when it is signed.
def Sized.among(signed: Bool, last: Nat, v: I.Int) -> Bool:
  match v:
    case I.IntPos{r}: Nat.is_le(r, last)
    case I.IntNeg{r}: Bool.and(signed, Nat.is_le(r, last))

# Where counting from 0 has come to after q rounds and r, in either direction.
def Sized.placed(signed: Bool, neg: Bool, last: Nat, qr: Nat & Nat) -> I.Int:
  (q, r) = qr
  Sized.place(signed, neg, Sized.is_odd(q), last, r)

law Sized.placed.up:
  for signed: Bool
  for +last: Nat
  for +q: Nat
  for +r: Nat
  for full: Bool
  for odd: Bool
  for +is_full: {Nat.is_eq(r, last) == full : Bool}
  for +is_odd: {Sized.is_odd(q) == odd : Bool}
  for h: {Nat.is_le(r, last) == True{} : Bool}
  {Sized.placed(signed, False{}, last, Sized.next.if(full, q, r)) == Sized.up(signed, last, Sized.place(signed, False{}, odd, last, r)) : I.Int}

def Sized.placed.up(signed, last, q, r, full, odd, is_full, is_odd, h):
  match signed full odd:
    case True{} True{} True{}:
      %Equal.sym(Bool, Sized.is_odd(1n+q), Bool.not(Sized.is_odd(q)), Sized.is_odd.next(q)) : {Sized.place(True{}, False{}, _, last, 0n) == Sized.up(True{}, last, I.IntNeg{Nat.sub(last, r)}) : I.Int}
      %Equal.sym(Bool, Sized.is_odd(q), True{}, is_odd) : {Sized.place(True{}, False{}, Bool.not(_), last, 0n) == Sized.up(True{}, last, I.IntNeg{Nat.sub(last, r)}) : I.Int}
      %Equal.sym(Nat, Nat.sub(last, r), 0n, Sized.nat.sub_full(last, r, is_full)) : {I.IntPos{0n} == Sized.up(True{}, last, I.IntNeg{_}) : I.Int}
      {==}
    case True{} True{} False{}:
      %Equal.sym(Bool, Sized.is_odd(1n+q), Bool.not(Sized.is_odd(q)), Sized.is_odd.next(q)) : {Sized.place(True{}, False{}, _, last, 0n) == Sized.up(True{}, last, I.IntPos{r}) : I.Int}
      %Equal.sym(Bool, Sized.is_odd(q), False{}, is_odd) : {Sized.place(True{}, False{}, Bool.not(_), last, 0n) == Sized.up(True{}, last, I.IntPos{r}) : I.Int}
      %Equal.sym(Bool, Nat.is_eq(r, last), True{}, is_full) : {I.IntNeg{Nat.sub(last, 0n)} == Sized.up.if(_, True{}, last, r) : I.Int}
      %Equal.sym(Nat, Nat.sub(last, 0n), last, N.Nat.lemma.sub_zero(last)) : {I.IntNeg{_} == Sized.up.if(True{}, True{}, last, r) : I.Int}
      {==}
    case True{} False{} True{}:
      %Equal.sym(Bool, Sized.is_odd(q), True{}, is_odd) : {Sized.place(True{}, False{}, _, last, 1n+r) == Sized.up(True{}, last, I.IntNeg{Nat.sub(last, r)}) : I.Int}
      %Equal.sym(Nat, Nat.sub(last, r), 1n+Nat.sub(last, 1n+r), Sized.nat.sub_less(last, r, Sized.nat.lt_of_ne(r, last, h, is_full))) : {I.IntNeg{Nat.sub(last, 1n+r)} == Sized.up(True{}, last, I.IntNeg{_}) : I.Int}
      {==}
    case True{} False{} False{}:
      %Equal.sym(Bool, Sized.is_odd(q), False{}, is_odd) : {Sized.place(True{}, False{}, _, last, 1n+r) == Sized.up(True{}, last, I.IntPos{r}) : I.Int}
      %Equal.sym(Bool, Nat.is_eq(r, last), False{}, is_full) : {I.IntPos{1n+r} == Sized.up.if(_, True{}, last, r) : I.Int}
      {==}
    case False{} True{} _:
      %Equal.sym(Bool, Nat.is_eq(r, last), True{}, is_full) : {I.IntPos{0n} == Sized.up.if(_, False{}, last, r) : I.Int}
      {==}
    case False{} False{} _:
      %Equal.sym(Bool, Nat.is_eq(r, last), False{}, is_full) : {I.IntPos{1n+r} == Sized.up.if(_, False{}, last, r) : I.Int}
      {==}

law Sized.placed.down:
  for signed: Bool
  for +last: Nat
  for +q: Nat
  for +r: Nat
  for full: Bool
  for odd: Bool
  for +is_full: {Nat.is_eq(r, last) == full : Bool}
  for +is_odd: {Sized.is_odd(q) == odd : Bool}
  for h: {Nat.is_le(r, last) == True{} : Bool}
  {Sized.placed(signed, True{}, last, Sized.next.if(full, q, r)) == Sized.down(signed, last, Sized.place(signed, True{}, odd, last, r)) : I.Int}

def Sized.placed.down(signed, last, q, r, full, odd, is_full, is_odd, h):
  match signed full odd:
    case True{} True{} True{}:
      %Equal.sym(Bool, Sized.is_odd(1n+q), Bool.not(Sized.is_odd(q)), Sized.is_odd.next(q)) : {Sized.place(True{}, True{}, _, last, 0n) == Sized.down(True{}, last, I.IntPos{Nat.sub(last, r)}) : I.Int}
      %Equal.sym(Bool, Sized.is_odd(q), True{}, is_odd) : {Sized.place(True{}, True{}, Bool.not(_), last, 0n) == Sized.down(True{}, last, I.IntPos{Nat.sub(last, r)}) : I.Int}
      %Equal.sym(Nat, Nat.sub(last, r), 0n, Sized.nat.sub_full(last, r, is_full)) : {I.IntNeg{0n} == Sized.down(True{}, last, I.IntPos{_}) : I.Int}
      {==}
    case True{} True{} False{}:
      %Equal.sym(Bool, Sized.is_odd(1n+q), Bool.not(Sized.is_odd(q)), Sized.is_odd.next(q)) : {Sized.place(True{}, True{}, _, last, 0n) == Sized.down(True{}, last, I.IntNeg{r}) : I.Int}
      %Equal.sym(Bool, Sized.is_odd(q), False{}, is_odd) : {Sized.place(True{}, True{}, Bool.not(_), last, 0n) == Sized.down(True{}, last, I.IntNeg{r}) : I.Int}
      %Equal.sym(Bool, Nat.is_eq(r, last), True{}, is_full) : {I.IntPos{Nat.sub(last, 0n)} == Sized.down.if(_, last, r) : I.Int}
      %Equal.sym(Nat, Nat.sub(last, 0n), last, N.Nat.lemma.sub_zero(last)) : {I.IntPos{_} == Sized.down.if(True{}, last, r) : I.Int}
      {==}
    case True{} False{} True{}:
      %Equal.sym(Bool, Sized.is_odd(q), True{}, is_odd) : {Sized.place(True{}, True{}, _, last, 1n+r) == Sized.down(True{}, last, I.IntPos{Nat.sub(last, r)}) : I.Int}
      %Equal.sym(Nat, Nat.sub(last, r), 1n+Nat.sub(last, 1n+r), Sized.nat.sub_less(last, r, Sized.nat.lt_of_ne(r, last, h, is_full))) : {I.IntPos{Nat.sub(last, 1n+r)} == Sized.down(True{}, last, I.IntPos{_}) : I.Int}
      {==}
    case True{} False{} False{}:
      %Equal.sym(Bool, Sized.is_odd(q), False{}, is_odd) : {Sized.place(True{}, True{}, _, last, 1n+r) == Sized.down(True{}, last, I.IntNeg{r}) : I.Int}
      %Equal.sym(Bool, Nat.is_eq(r, last), False{}, is_full) : {I.IntNeg{1n+r} == Sized.down.if(_, last, r) : I.Int}
      {==}
    case False{} True{} _:
      %Equal.sym(Nat, Nat.sub(last, r), 0n, Sized.nat.sub_full(last, r, is_full)) : {I.IntPos{Nat.sub(last, 0n)} == Sized.down(False{}, last, I.IntPos{_}) : I.Int}
      %Equal.sym(Nat, Nat.sub(last, 0n), last, N.Nat.lemma.sub_zero(last)) : {I.IntPos{_} == Sized.down(False{}, last, I.IntPos{0n}) : I.Int}
      {==}
    case False{} False{} _:
      %Equal.sym(Nat, Nat.sub(last, r), 1n+Nat.sub(last, 1n+r), Sized.nat.sub_less(last, r, Sized.nat.lt_of_ne(r, last, h, is_full))) : {I.IntPos{Nat.sub(last, 1n+r)} == Sized.down(False{}, last, I.IntPos{_}) : I.Int}
      {==}

law Sized.placed.is:
  for signed: Bool
  for neg: Bool
  for last: Nat
  for qr: Nat & Nat
  {Sized.placed(signed, neg, last, qr) == Sized.place(signed, neg, Sized.is_odd(Nat.div.go(qr)), last, Nat.mod.go(qr)) : I.Int}

def Sized.placed.is(signed, neg, last, qr):
  (q, r) = qr
  {==}

# What is left of a division by 1 + last is last at most.
law Sized.turn.rest:
  for +n: Nat
  for +last: Nat
  {Nat.is_le(Nat.mod(n, 1n+last), last) == True{} : Bool}

def Sized.turn.rest(n, last):
  %N.Nat.lemma.add_zero(last) : {Nat.is_le(Nat.mod(n, 1n+last), _) == True{} : Bool}
  N.Nat.lemma.divmod_mod_le(n, last, 0n, 0n)

law Sized.placed.up.pair:
  for signed: Bool
  for +last: Nat
  for qr: Nat & Nat
  for h: {Nat.is_le(Nat.mod.go(qr), last) == True{} : Bool}
  {Sized.placed(signed, False{}, last, Sized.next(last, qr)) == Sized.up(signed, last, Sized.placed(signed, False{}, last, qr)) : I.Int}

def Sized.placed.up.pair(signed, last, qr, h):
  (+q, +r) = qr
  Sized.placed.up(signed, last, q, r, Nat.is_eq(r, last), Sized.is_odd(q), {==}, {==}, h)

law Sized.turn.up:
  for +signed: Bool
  for +last: Nat
  for +n: Nat
  {Sized.turn(signed, last, False{}, 1n+n) == Sized.up(signed, last, Sized.turn(signed, last, False{}, n)) : I.Int}

def Sized.turn.up(signed, last, n):
  %Sized.placed.is(signed, False{}, last, Nat.divmod(1n+n, 1n+last)) : {_ == Sized.up(signed, last, Sized.turn(signed, last, False{}, n)) : I.Int}
  %Sized.placed.is(signed, False{}, last, Nat.divmod(n, 1n+last)) : {Sized.placed(signed, False{}, last, Nat.divmod(1n+n, 1n+last)) == Sized.up(signed, last, _) : I.Int}
  %Equal.sym(Nat & Nat, Nat.divmod(1n+n, 1n+last), Sized.next(last, Nat.divmod(n, 1n+last)), Sized.next.divmod(n, last)) : {Sized.placed(signed, False{}, last, _) == Sized.up(signed, last, Sized.placed(signed, False{}, last, Nat.divmod(n, 1n+last))) : I.Int}
  Sized.placed.up.pair(signed, last, Nat.divmod(n, 1n+last), Sized.turn.rest(n, last))

law Sized.placed.down.pair:
  for signed: Bool
  for +last: Nat
  for qr: Nat & Nat
  for h: {Nat.is_le(Nat.mod.go(qr), last) == True{} : Bool}
  {Sized.placed(signed, True{}, last, Sized.next(last, qr)) == Sized.down(signed, last, Sized.placed(signed, True{}, last, qr)) : I.Int}

def Sized.placed.down.pair(signed, last, qr, h):
  (+q, +r) = qr
  Sized.placed.down(signed, last, q, r, Nat.is_eq(r, last), Sized.is_odd(q), {==}, {==}, h)

law Sized.turn.down:
  for +signed: Bool
  for +last: Nat
  for +n: Nat
  {Sized.turn(signed, last, True{}, 1n+n) == Sized.down(signed, last, Sized.turn(signed, last, True{}, n)) : I.Int}

def Sized.turn.down(signed, last, n):
  %Sized.placed.is(signed, True{}, last, Nat.divmod(1n+n, 1n+last)) : {_ == Sized.down(signed, last, Sized.turn(signed, last, True{}, n)) : I.Int}
  %Sized.placed.is(signed, True{}, last, Nat.divmod(n, 1n+last)) : {Sized.placed(signed, True{}, last, Nat.divmod(1n+n, 1n+last)) == Sized.down(signed, last, _) : I.Int}
  %Equal.sym(Nat & Nat, Nat.divmod(1n+n, 1n+last), Sized.next(last, Nat.divmod(n, 1n+last)), Sized.next.divmod(n, last)) : {Sized.placed(signed, True{}, last, _) == Sized.down(signed, last, Sized.placed(signed, True{}, last, Nat.divmod(n, 1n+last))) : I.Int}
  Sized.placed.down.pair(signed, last, Nat.divmod(n, 1n+last), Sized.turn.rest(n, last))

law Sized.place.among:
  for signed: Bool
  for neg: Bool
  for odd: Bool
  for +last: Nat
  for +r: Nat
  for h: {Nat.is_le(r, last) == True{} : Bool}
  {Sized.among(signed, last, Sized.place(signed, neg, odd, last, r)) == True{} : Bool}

def Sized.place.among(signed, neg, odd, last, r, h):
  match signed neg odd:
    case True{} False{} False{}: h
    case True{} False{} True{}: N.Nat.lemma.sub_le(last, r)
    case True{} True{} False{}: h
    case True{} True{} True{}: N.Nat.lemma.sub_le(last, r)
    case False{} False{} _: h
    case False{} True{} _: N.Nat.lemma.sub_le(last, r)

# Any whole number as a value of the size, by division alone.
def Sized.turned(signed: Bool, last: Nat, x: I.Int) -> I.Int:
  match x:
    case I.IntPos{n}: Sized.turn(signed, last, False{}, n)
    case I.IntNeg{n}: Sized.turn(signed, last, True{}, n)

law Sized.turned.among:
  for signed: Bool
  for +last: Nat
  for x: I.Int
  {Sized.among(signed, last, Sized.turned(signed, last, x)) == True{} : Bool}

def Sized.turned.among(signed, last, x):
  match x:
    case I.IntPos{+n}: Sized.place.among(signed, False{}, Sized.is_odd(Nat.div(n, 1n+last)), last, Nat.mod(n, 1n+last), Sized.turn.rest(n, last))
    case I.IntNeg{+n}: Sized.place.among(signed, True{}, Sized.is_odd(Nat.div(n, 1n+last)), last, Nat.mod(n, 1n+last), Sized.turn.rest(n, last))

law Sized.down_up.pos:
  for +signed: Bool
  for +last: Nat
  for +r: Nat
  for full: Bool
  for +is_full: {Nat.is_eq(r, last) == full : Bool}
  {Sized.down(signed, last, Sized.up.if(full, signed, last, r)) == I.IntPos{r} : I.Int}

def Sized.down_up.pos(signed, last, r, full, is_full):
  match signed full:
    case _ False{}: {==}
    case True{} True{}:
      %Equal.sym(Bool, Nat.is_eq(last, last), True{}, N.Nat.lemma.eq_self(last)) : {Sized.down.if(_, last, last) == I.IntPos{r} : I.Int}
      Equal.cong(Nat, I.Int, n => I.IntPos{n}, last, r, Equal.sym(Nat, r, last, Sized.nat.eq_of_is_eq(r, last, is_full)))
    case False{} True{}: Equal.cong(Nat, I.Int, n => I.IntPos{n}, last, r, Equal.sym(Nat, r, last, Sized.nat.eq_of_is_eq(r, last, is_full)))

law Sized.up_down.neg:
  for +last: Nat
  for +r: Nat
  for full: Bool
  for +is_full: {Nat.is_eq(r, last) == full : Bool}
  {Sized.up(True{}, last, Sized.down.if(full, last, r)) == I.IntNeg{r} : I.Int}

def Sized.up_down.neg(last, r, full, is_full):
  match full:
    case False{}: {==}
    case True{}:
      %Equal.sym(Bool, Nat.is_eq(last, last), True{}, N.Nat.lemma.eq_self(last)) : {Sized.up.if(_, True{}, last, last) == I.IntNeg{r} : I.Int}
      Equal.cong(Nat, I.Int, n => I.IntNeg{n}, last, r, Equal.sym(Nat, r, last, Sized.nat.eq_of_is_eq(r, last, is_full)))

law Sized.down_up:
  for +signed: Bool
  for +last: Nat
  for v: I.Int
  for h: {Sized.among(signed, last, v) == True{} : Bool}
  {Sized.down(signed, last, Sized.up(signed, last, v)) == v : I.Int}

def Sized.down_up(signed, last, v, h):
  match signed v:
    case _ I.IntPos{+r}: Sized.down_up.pos(signed, last, r, Nat.is_eq(r, last), {==})
    case True{} I.IntNeg{0n}: {==}
    case True{} I.IntNeg{1n++p}:
      %Equal.sym(Bool, Nat.is_eq(p, last), False{}, Sized.nat.ne_of_lt(p, last, h)) : {Sized.down.if(_, last, p) == I.IntNeg{1n+p} : I.Int}
      {==}
    case False{} I.IntNeg{0n}:
      %h : {I.IntPos{last} == Bool.pick(I.Int, _, I.IntNeg{0n}, I.IntPos{last}) : I.Int}
      {==}
    case False{} I.IntNeg{1n++p}:
      %h : {Sized.down.if(Nat.is_eq(p, last), last, p) == Bool.pick(I.Int, _, I.IntNeg{1n+p}, Sized.down.if(Nat.is_eq(p, last), last, p)) : I.Int}
      {==}

law Sized.up_down:
  for +signed: Bool
  for +last: Nat
  for v: I.Int
  for h: {Sized.among(signed, last, v) == True{} : Bool}
  {Sized.up(signed, last, Sized.down(signed, last, v)) == v : I.Int}

def Sized.up_down(signed, last, v, h):
  match signed v:
    case True{} I.IntNeg{+r}: Sized.up_down.neg(last, r, Nat.is_eq(r, last), {==})
    case False{} I.IntNeg{+r}:
      %h : {Sized.up(False{}, last, Sized.down.if(Nat.is_eq(r, last), last, r)) == Bool.pick(I.Int, _, I.IntNeg{r}, Sized.up(False{}, last, Sized.down.if(Nat.is_eq(r, last), last, r))) : I.Int}
      {==}
    case True{} I.IntPos{0n}: {==}
    case False{} I.IntPos{0n}:
      %Equal.sym(Bool, Nat.is_eq(last, last), True{}, N.Nat.lemma.eq_self(last)) : {Sized.up.if(_, False{}, last, last) == I.IntPos{0n} : I.Int}
      {==}
    case _ I.IntPos{1n++p}:
      %Equal.sym(Bool, Nat.is_eq(p, last), False{}, Sized.nat.ne_of_lt(p, last, h)) : {Sized.up.if(_, signed, last, p) == I.IntPos{1n+p} : I.Int}
      {==}

# --- what the laws need about Int -------------------------------------------------

law Sized.int.add_neg:
  for +x: I.Int
  for +y: I.Int
  {I.Int.add(I.Int.add(x, y), I.Int.neg(y)) == x : I.Int}

def Sized.int.add_neg(x, y):
  %Equal.sym(I.Int, I.Int.add(I.Int.add(x, y), I.Int.neg(y)), I.Int.add(x, I.Int.add(y, I.Int.neg(y))), I.Int.lemma.add_assoc(x, y, I.Int.neg(y))) : {_ == x : I.Int}
  %Equal.sym(I.Int, I.Int.add(y, I.Int.neg(y)), I.IntPos{0n}, I.Int.lemma.sub_self(y)) : {I.Int.add(x, _) == x : I.Int}
  %Equal.sym(I.Int, I.Int.add(x, I.IntPos{0n}), x, I.Int.lemma.add_zero_right(x)) : {_ == x : I.Int}
  {==}

law Sized.int.neg_add_self:
  for +x: I.Int
  {I.Int.add(I.Int.neg(x), x) == I.IntPos{0n} : I.Int}

def Sized.int.neg_add_self(x):
  %Equal.sym(I.Int, I.Int.add(I.Int.neg(x), x), I.Int.add(x, I.Int.neg(x)), I.Int.lemma.add_comm(I.Int.neg(x), x)) : {_ == I.IntPos{0n} : I.Int}
  %Equal.sym(I.Int, I.Int.add(x, I.Int.neg(x)), I.IntPos{0n}, I.Int.lemma.sub_self(x)) : {_ == I.IntPos{0n} : I.Int}
  {==}

law Sized.int.sum_and_negs:
  for +x: I.Int
  for +y: I.Int
  {I.Int.add(I.Int.add(x, y), I.Int.add(I.Int.neg(x), I.Int.neg(y))) == I.IntPos{0n} : I.Int}

def Sized.int.sum_and_negs(x, y):
  %Equal.sym(I.Int, I.Int.add(I.Int.add(x, y), I.Int.add(I.Int.neg(x), I.Int.neg(y))), I.Int.add(x, I.Int.add(y, I.Int.add(I.Int.neg(x), I.Int.neg(y)))), I.Int.lemma.add_assoc(x, y, I.Int.add(I.Int.neg(x), I.Int.neg(y)))) : {_ == I.IntPos{0n} : I.Int}
  %Equal.sym(I.Int, I.Int.add(y, I.Int.add(I.Int.neg(x), I.Int.neg(y))), I.Int.add(I.Int.neg(x), I.Int.add(y, I.Int.neg(y))), I.Int.fact.add_left_comm(y, I.Int.neg(x), I.Int.neg(y))) : {I.Int.add(x, _) == I.IntPos{0n} : I.Int}
  %Equal.sym(I.Int, I.Int.add(y, I.Int.neg(y)), I.IntPos{0n}, I.Int.lemma.sub_self(y)) : {I.Int.add(x, I.Int.add(I.Int.neg(x), _)) == I.IntPos{0n} : I.Int}
  %Equal.sym(I.Int, I.Int.add(I.Int.neg(x), I.IntPos{0n}), I.Int.neg(x), I.Int.lemma.add_zero_right(I.Int.neg(x))) : {I.Int.add(x, _) == I.IntPos{0n} : I.Int}
  %Equal.sym(I.Int, I.Int.add(x, I.Int.neg(x)), I.IntPos{0n}, I.Int.lemma.sub_self(x)) : {_ == I.IntPos{0n} : I.Int}
  {==}

law Sized.int.neg_add:
  for +x: I.Int
  for +y: I.Int
  {I.Int.neg(I.Int.add(x, y)) == I.Int.add(I.Int.neg(x), I.Int.neg(y)) : I.Int}

def Sized.int.neg_add(x, y):
  %I.Int.lemma.add_zero_right(I.Int.neg(I.Int.add(x, y))) : {_ == I.Int.add(I.Int.neg(x), I.Int.neg(y)) : I.Int}
  %Sized.int.sum_and_negs(x, y) : {I.Int.add(I.Int.neg(I.Int.add(x, y)), _) == I.Int.add(I.Int.neg(x), I.Int.neg(y)) : I.Int}
  %I.Int.lemma.add_assoc(I.Int.neg(I.Int.add(x, y)), I.Int.add(x, y), I.Int.add(I.Int.neg(x), I.Int.neg(y))) : {_ == I.Int.add(I.Int.neg(x), I.Int.neg(y)) : I.Int}
  %Equal.sym(I.Int, I.Int.add(I.Int.neg(I.Int.add(x, y)), I.Int.add(x, y)), I.IntPos{0n}, Sized.int.neg_add_self(I.Int.add(x, y))) : {I.Int.add(_, I.Int.add(I.Int.neg(x), I.Int.neg(y))) == I.Int.add(I.Int.neg(x), I.Int.neg(y)) : I.Int}
  %Equal.sym(I.Int, I.Int.add(I.IntPos{0n}, I.Int.add(I.Int.neg(x), I.Int.neg(y))), I.Int.add(I.Int.neg(x), I.Int.neg(y)), I.Int.lemma.add_zero_left(I.Int.add(I.Int.neg(x), I.Int.neg(y)))) : {_ == I.Int.add(I.Int.neg(x), I.Int.neg(y)) : I.Int}
  {==}

law Sized.int.mul_comm:
  for x: I.Int
  for y: I.Int
  {I.Int.mul(x, y) == I.Int.mul(y, x) : I.Int}

def Sized.int.mul_comm(x, y):
  match x y:
    case I.IntPos{+a} I.IntPos{+b}: Equal.cong(Nat, I.Int, n => I.IntPos{n}, Nat.mul(b, a), Nat.mul(a, b), N.Nat.lemma.mul_comm(b, a))
    case I.IntNeg{+a} I.IntNeg{+b}: Equal.cong(Nat, I.Int, n => I.IntPos{n}, Nat.mul(1n+b, 1n+a), Nat.mul(1n+a, 1n+b), N.Nat.lemma.mul_comm(1n+b, 1n+a))
    case I.IntPos{+a} I.IntNeg{+b}: Equal.cong(Nat, I.Int, n => I.Int.neg(I.IntPos{n}), Nat.mul(1n+b, a), Nat.mul(a, 1n+b), N.Nat.lemma.mul_comm(1n+b, a))
    case I.IntNeg{+a} I.IntPos{+b}: Equal.cong(Nat, I.Int, n => I.Int.neg(I.IntPos{n}), Nat.mul(b, 1n+a), Nat.mul(1n+a, b), N.Nat.lemma.mul_comm(b, 1n+a))

law Sized.int.neg_and_more:
  for k: Nat
  for +a: Nat
  {I.Int.add(I.Int.neg(I.IntPos{k}), I.IntNeg{a}) == I.IntNeg{Nat.add(a, k)} : I.Int}

def Sized.int.neg_and_more(k, a):
  match k:
    case 0n:
      %Equal.sym(Nat, Nat.add(a, 0n), a, N.Nat.lemma.add_zero(a)) : {I.Int.add(I.Int.neg(I.IntPos{0n}), I.IntNeg{a}) == I.IntNeg{_} : I.Int}
      I.Int.lemma.add_zero_left(I.IntNeg{a})
    case 1n++j:
      %Equal.sym(Nat, Nat.add(a, 1n+j), 1n+Nat.add(a, j), N.Nat.lemma.add_succ(a, j)) : {I.IntNeg{1n+Nat.add(j, a)} == I.IntNeg{_} : I.Int}
      Equal.cong(Nat, I.Int, n => I.IntNeg{1n+n}, Nat.add(j, a), Nat.add(a, j), N.Nat.lemma.add_comm(j, a))

law Sized.int.mul_succ:
  for x: I.Int
  for +n: Nat
  {I.Int.mul(x, I.IntPos{1n+n}) == I.Int.add(I.Int.mul(x, I.IntPos{n}), x) : I.Int}

def Sized.int.mul_succ(x, n):
  match x:
    case I.IntPos{a}: {==}
    case I.IntNeg{+a}: Equal.sym(I.Int, I.Int.add(I.Int.neg(I.IntPos{Nat.mul(n, 1n+a)}), I.IntNeg{a}), I.IntNeg{Nat.add(a, Nat.mul(n, 1n+a))}, Sized.int.neg_and_more(Nat.mul(n, 1n+a), a))

law Sized.int.mul_neg:
  for x: I.Int
  for n: Nat
  {I.Int.mul(x, I.IntNeg{n}) == I.Int.neg(I.Int.mul(x, I.IntPos{1n+n})) : I.Int}

def Sized.int.mul_neg(x, n):
  match x:
    case I.IntPos{a}: {==}
    case I.IntNeg{+a}: Equal.sym(I.Int, I.Int.neg(I.Int.neg(I.IntPos{Nat.mul(1n+n, 1n+a)})), I.IntPos{Nat.mul(1n+n, 1n+a)}, I.Int.lemma.neg_neg(I.IntPos{Nat.mul(1n+n, 1n+a)}))

# --- wrapping by division, and arithmetic ----------------------------------------

law Sized.turned.up.last:
  for +signed: Bool
  for +last: Nat
  {Sized.turned(signed, last, I.IntPos{0n}) == Sized.up(signed, last, Sized.turned(signed, last, I.IntNeg{0n})) : I.Int}

def Sized.turned.up.last(signed, last):
  match signed:
    case True{}: {==}
    case False{}:
      %Equal.sym(Nat, Nat.sub(last, 0n), last, N.Nat.lemma.sub_zero(last)) : {I.IntPos{0n} == Sized.up(False{}, last, I.IntPos{_}) : I.Int}
      %Equal.sym(Bool, Nat.is_eq(last, last), True{}, N.Nat.lemma.eq_self(last)) : {I.IntPos{0n} == Sized.up.if(_, False{}, last, last) : I.Int}
      {==}

law Sized.turned.up:
  for +signed: Bool
  for +last: Nat
  for x: I.Int
  {Sized.turned(signed, last, I.Int.add(x, I.IntPos{1n})) == Sized.up(signed, last, Sized.turned(signed, last, x)) : I.Int}

def Sized.turned.up(signed, last, x):
  match x:
    case I.IntPos{+n}: Sized.turn.up(signed, last, n)
    case I.IntNeg{0n}: Sized.turned.up.last(signed, last)
    case I.IntNeg{1n++p}:
      %Equal.sym(Nat, Nat.sub(p, 0n), p, N.Nat.lemma.sub_zero(p)) : {Sized.turned(signed, last, I.IntNeg{_}) == Sized.up(signed, last, Sized.turn(signed, last, True{}, 1n+p)) : I.Int}
      %Equal.sym(I.Int, Sized.turn(signed, last, True{}, 1n+p), Sized.down(signed, last, Sized.turned(signed, last, I.IntNeg{p})), Sized.turn.down(signed, last, p)) : {Sized.turned(signed, last, I.IntNeg{p}) == Sized.up(signed, last, _) : I.Int}
      Equal.sym(I.Int, Sized.up(signed, last, Sized.down(signed, last, Sized.turned(signed, last, I.IntNeg{p}))), Sized.turned(signed, last, I.IntNeg{p}), Sized.up_down(signed, last, Sized.turned(signed, last, I.IntNeg{p}), Sized.turned.among(signed, last, I.IntNeg{p})))

law Sized.turned.down.first:
  for +signed: Bool
  for +last: Nat
  {Sized.turned(signed, last, I.IntNeg{0n}) == Sized.down(signed, last, Sized.turned(signed, last, I.IntPos{0n})) : I.Int}

def Sized.turned.down.first(signed, last):
  match signed:
    case True{}: {==}
    case False{}: Equal.cong(Nat, I.Int, n => I.IntPos{n}, Nat.sub(last, 0n), last, N.Nat.lemma.sub_zero(last))

law Sized.turned.down:
  for +signed: Bool
  for +last: Nat
  for x: I.Int
  {Sized.turned(signed, last, I.Int.add(x, I.IntNeg{0n})) == Sized.down(signed, last, Sized.turned(signed, last, x)) : I.Int}

def Sized.turned.down(signed, last, x):
  match x:
    case I.IntNeg{+n}:
      %Equal.sym(Nat, Nat.add(n, 0n), n, N.Nat.lemma.add_zero(n)) : {Sized.turned(signed, last, I.IntNeg{1n+_}) == Sized.down(signed, last, Sized.turn(signed, last, True{}, n)) : I.Int}
      Sized.turn.down(signed, last, n)
    case I.IntPos{0n}: Sized.turned.down.first(signed, last)
    case I.IntPos{1n++p}:
      %Equal.sym(I.Int, I.Int.nat_sub(1n+p, 1n), I.Int.nat_sub(p, 0n), I.Int.nat_sub_succ(p, 0n)) : {Sized.turned(signed, last, _) == Sized.down(signed, last, Sized.turn(signed, last, False{}, 1n+p)) : I.Int}
      %Equal.sym(I.Int, I.Int.nat_sub(p, 0n), I.IntPos{p}, I.Int.nat_sub_zero(p)) : {Sized.turned(signed, last, _) == Sized.down(signed, last, Sized.turn(signed, last, False{}, 1n+p)) : I.Int}
      %Equal.sym(I.Int, Sized.turn(signed, last, False{}, 1n+p), Sized.up(signed, last, Sized.turned(signed, last, I.IntPos{p})), Sized.turn.up(signed, last, p)) : {Sized.turned(signed, last, I.IntPos{p}) == Sized.down(signed, last, _) : I.Int}
      Equal.sym(I.Int, Sized.down(signed, last, Sized.up(signed, last, Sized.turned(signed, last, I.IntPos{p}))), Sized.turned(signed, last, I.IntPos{p}), Sized.down_up(signed, last, Sized.turned(signed, last, I.IntPos{p}), Sized.turned.among(signed, last, I.IntPos{p})))

law Sized.nat.divmod_go_small:
  for +n: Nat
  for +m: Nat
  for +d: Nat
  for +r: Nat
  for h: {Nat.is_le(n, m) == True{} : Bool}
  {Nat.divmod.go(n, m, d, r) == (d, Nat.add(n, r)) : Nat & Nat}

def Sized.nat.divmod_go_small(n, m, d, r, h):
  match n m:
    case 0n _: {==}
    case 1n++p 0n:
      %h : {Nat.divmod.go(1n+p, 0n, d, r) == Bool.pick(Nat & Nat, _, (d, 1n+Nat.add(p, r)), Nat.divmod.go(1n+p, 0n, d, r)) : Nat & Nat}
      {==}
    case 1n++p 1n++q:
      %N.Nat.lemma.add_succ(p, r) : {Nat.divmod.go(p, q, d, 1n+r) == (d, _) : Nat & Nat}
      Sized.nat.divmod_go_small(p, q, d, 1n+r, h)

law Sized.nat.divmod_small:
  for +n: Nat
  for +last: Nat
  for h: {Nat.is_le(n, last) == True{} : Bool}
  {Nat.divmod(n, 1n+last) == (0n, n) : Nat & Nat}

def Sized.nat.divmod_small(n, last, h):
  %N.Nat.lemma.add_zero(n) : {Nat.divmod(n, 1n+last) == (0n, _) : Nat & Nat}
  Sized.nat.divmod_go_small(n, last, 0n, 0n, h)

law Sized.turned.self:
  for +signed: Bool
  for +last: Nat
  for v: I.Int
  for h: {Sized.among(signed, last, v) == True{} : Bool}
  {Sized.turned(signed, last, v) == v : I.Int}

def Sized.turned.self(signed, last, v, h):
  match signed v:
    case True{} I.IntPos{+n}:
      %Equal.sym(Nat & Nat, Nat.divmod(n, 1n+last), (0n, n), Sized.nat.divmod_small(n, last, h)) : {Sized.place(True{}, False{}, Sized.is_odd(Nat.div.go(_)), last, Nat.mod.go(_)) == I.IntPos{n} : I.Int}
      {==}
    case False{} I.IntPos{+n}:
      %Equal.sym(Nat & Nat, Nat.divmod(n, 1n+last), (0n, n), Sized.nat.divmod_small(n, last, h)) : {Sized.place(False{}, False{}, Sized.is_odd(Nat.div.go(_)), last, Nat.mod.go(_)) == I.IntPos{n} : I.Int}
      {==}
    case True{} I.IntNeg{+n}:
      %Equal.sym(Nat & Nat, Nat.divmod(n, 1n+last), (0n, n), Sized.nat.divmod_small(n, last, h)) : {Sized.place(True{}, True{}, Sized.is_odd(Nat.div.go(_)), last, Nat.mod.go(_)) == I.IntNeg{n} : I.Int}
      {==}
    case False{} I.IntNeg{n}:
      %h : {Sized.turned(False{}, last, I.IntNeg{n}) == Bool.pick(I.Int, _, I.IntNeg{n}, Sized.turned(False{}, last, I.IntNeg{n})) : I.Int}
      {==}

law Sized.turned.again:
  for +signed: Bool
  for +last: Nat
  for +x: I.Int
  {Sized.turned(signed, last, Sized.turned(signed, last, x)) == Sized.turned(signed, last, x) : I.Int}

def Sized.turned.again(signed, last, x):
  Sized.turned.self(signed, last, Sized.turned(signed, last, x), Sized.turned.among(signed, last, x))

# A sum wraps to the same value when one side is wrapped first.

law Sized.turned.add_left.pos:
  for +signed: Bool
  for +last: Nat
  for n: Nat
  for +x: I.Int
  {Sized.turned(signed, last, I.Int.add(Sized.turned(signed, last, x), I.IntPos{n})) == Sized.turned(signed, last, I.Int.add(x, I.IntPos{n})) : I.Int}

def Sized.turned.add_left.pos(signed, last, n, x):
  match n:
    case 0n:
      %Equal.sym(I.Int, I.Int.add(Sized.turned(signed, last, x), I.IntPos{0n}), Sized.turned(signed, last, x), I.Int.lemma.add_zero_right(Sized.turned(signed, last, x))) : {Sized.turned(signed, last, _) == Sized.turned(signed, last, I.Int.add(x, I.IntPos{0n})) : I.Int}
      %Equal.sym(I.Int, I.Int.add(x, I.IntPos{0n}), x, I.Int.lemma.add_zero_right(x)) : {Sized.turned(signed, last, Sized.turned(signed, last, x)) == Sized.turned(signed, last, _) : I.Int}
      Sized.turned.again(signed, last, x)
    case 1n++p:
      %I.Int.lemma.add_assoc(Sized.turned(signed, last, x), I.IntPos{p}, I.IntPos{1n}) : {Sized.turned(signed, last, _) == Sized.turned(signed, last, I.Int.add(x, I.Int.add(I.IntPos{p}, I.IntPos{1n}))) : I.Int}
      %I.Int.lemma.add_assoc(x, I.IntPos{p}, I.IntPos{1n}) : {Sized.turned(signed, last, I.Int.add(I.Int.add(Sized.turned(signed, last, x), I.IntPos{p}), I.IntPos{1n})) == Sized.turned(signed, last, _) : I.Int}
      %Equal.sym(I.Int, Sized.turned(signed, last, I.Int.add(I.Int.add(Sized.turned(signed, last, x), I.IntPos{p}), I.IntPos{1n})), Sized.up(signed, last, Sized.turned(signed, last, I.Int.add(Sized.turned(signed, last, x), I.IntPos{p}))), Sized.turned.up(signed, last, I.Int.add(Sized.turned(signed, last, x), I.IntPos{p}))) : {_ == Sized.turned(signed, last, I.Int.add(I.Int.add(x, I.IntPos{p}), I.IntPos{1n})) : I.Int}
      %Equal.sym(I.Int, Sized.turned(signed, last, I.Int.add(I.Int.add(x, I.IntPos{p}), I.IntPos{1n})), Sized.up(signed, last, Sized.turned(signed, last, I.Int.add(x, I.IntPos{p}))), Sized.turned.up(signed, last, I.Int.add(x, I.IntPos{p}))) : {Sized.up(signed, last, Sized.turned(signed, last, I.Int.add(Sized.turned(signed, last, x), I.IntPos{p}))) == _ : I.Int}
      %Equal.sym(I.Int, Sized.turned(signed, last, I.Int.add(Sized.turned(signed, last, x), I.IntPos{p})), Sized.turned(signed, last, I.Int.add(x, I.IntPos{p})), Sized.turned.add_left.pos(signed, last, p, x)) : {Sized.up(signed, last, _) == Sized.up(signed, last, Sized.turned(signed, last, I.Int.add(x, I.IntPos{p}))) : I.Int}
      {==}

law Sized.turned.add_left.neg:
  for +signed: Bool
  for +last: Nat
  for n: Nat
  for +x: I.Int
  {Sized.turned(signed, last, I.Int.add(Sized.turned(signed, last, x), I.IntNeg{n})) == Sized.turned(signed, last, I.Int.add(x, I.IntNeg{n})) : I.Int}

def Sized.turned.add_left.neg(signed, last, n, x):
  match n:
    case 0n:
      %Equal.sym(I.Int, Sized.turned(signed, last, I.Int.add(Sized.turned(signed, last, x), I.IntNeg{0n})), Sized.down(signed, last, Sized.turned(signed, last, Sized.turned(signed, last, x))), Sized.turned.down(signed, last, Sized.turned(signed, last, x))) : {_ == Sized.turned(signed, last, I.Int.add(x, I.IntNeg{0n})) : I.Int}
      %Equal.sym(I.Int, Sized.turned(signed, last, Sized.turned(signed, last, x)), Sized.turned(signed, last, x), Sized.turned.again(signed, last, x)) : {Sized.down(signed, last, _) == Sized.turned(signed, last, I.Int.add(x, I.IntNeg{0n})) : I.Int}
      Equal.sym(I.Int, Sized.turned(signed, last, I.Int.add(x, I.IntNeg{0n})), Sized.down(signed, last, Sized.turned(signed, last, x)), Sized.turned.down(signed, last, x))
    case 1n++p:
      %N.Nat.lemma.add_zero(p) : {Sized.turned(signed, last, I.Int.add(Sized.turned(signed, last, x), I.IntNeg{1n+_})) == Sized.turned(signed, last, I.Int.add(x, I.IntNeg{1n+_})) : I.Int}
      %I.Int.lemma.add_assoc(Sized.turned(signed, last, x), I.IntNeg{p}, I.IntNeg{0n}) : {Sized.turned(signed, last, _) == Sized.turned(signed, last, I.Int.add(x, I.Int.add(I.IntNeg{p}, I.IntNeg{0n}))) : I.Int}
      %I.Int.lemma.add_assoc(x, I.IntNeg{p}, I.IntNeg{0n}) : {Sized.turned(signed, last, I.Int.add(I.Int.add(Sized.turned(signed, last, x), I.IntNeg{p}), I.IntNeg{0n})) == Sized.turned(signed, last, _) : I.Int}
      %Equal.sym(I.Int, Sized.turned(signed, last, I.Int.add(I.Int.add(Sized.turned(signed, last, x), I.IntNeg{p}), I.IntNeg{0n})), Sized.down(signed, last, Sized.turned(signed, last, I.Int.add(Sized.turned(signed, last, x), I.IntNeg{p}))), Sized.turned.down(signed, last, I.Int.add(Sized.turned(signed, last, x), I.IntNeg{p}))) : {_ == Sized.turned(signed, last, I.Int.add(I.Int.add(x, I.IntNeg{p}), I.IntNeg{0n})) : I.Int}
      %Equal.sym(I.Int, Sized.turned(signed, last, I.Int.add(I.Int.add(x, I.IntNeg{p}), I.IntNeg{0n})), Sized.down(signed, last, Sized.turned(signed, last, I.Int.add(x, I.IntNeg{p}))), Sized.turned.down(signed, last, I.Int.add(x, I.IntNeg{p}))) : {Sized.down(signed, last, Sized.turned(signed, last, I.Int.add(Sized.turned(signed, last, x), I.IntNeg{p}))) == _ : I.Int}
      %Equal.sym(I.Int, Sized.turned(signed, last, I.Int.add(Sized.turned(signed, last, x), I.IntNeg{p})), Sized.turned(signed, last, I.Int.add(x, I.IntNeg{p})), Sized.turned.add_left.neg(signed, last, p, x)) : {Sized.down(signed, last, _) == Sized.down(signed, last, Sized.turned(signed, last, I.Int.add(x, I.IntNeg{p}))) : I.Int}
      {==}

law Sized.turned.add_left:
  for +signed: Bool
  for +last: Nat
  for +x: I.Int
  for y: I.Int
  {Sized.turned(signed, last, I.Int.add(Sized.turned(signed, last, x), y)) == Sized.turned(signed, last, I.Int.add(x, y)) : I.Int}

def Sized.turned.add_left(signed, last, x, y):
  match y:
    case I.IntPos{n}: Sized.turned.add_left.pos(signed, last, n, x)
    case I.IntNeg{n}: Sized.turned.add_left.neg(signed, last, n, x)

law Sized.turned.add_right:
  for +signed: Bool
  for +last: Nat
  for +x: I.Int
  for +y: I.Int
  {Sized.turned(signed, last, I.Int.add(x, Sized.turned(signed, last, y))) == Sized.turned(signed, last, I.Int.add(x, y)) : I.Int}

def Sized.turned.add_right(signed, last, x, y):
  %Equal.sym(I.Int, I.Int.add(x, Sized.turned(signed, last, y)), I.Int.add(Sized.turned(signed, last, y), x), I.Int.lemma.add_comm(x, Sized.turned(signed, last, y))) : {Sized.turned(signed, last, _) == Sized.turned(signed, last, I.Int.add(x, y)) : I.Int}
  %Equal.sym(I.Int, I.Int.add(x, y), I.Int.add(y, x), I.Int.lemma.add_comm(x, y)) : {Sized.turned(signed, last, I.Int.add(Sized.turned(signed, last, y), x)) == Sized.turned(signed, last, _) : I.Int}
  Sized.turned.add_left(signed, last, y, x)

law Sized.turned.neg:
  for +signed: Bool
  for +last: Nat
  for +x: I.Int
  {Sized.turned(signed, last, I.Int.neg(Sized.turned(signed, last, x))) == Sized.turned(signed, last, I.Int.neg(x)) : I.Int}

def Sized.turned.neg(signed, last, x):
  %I.Int.lemma.add_zero_right(I.Int.neg(Sized.turned(signed, last, x))) : {Sized.turned(signed, last, _) == Sized.turned(signed, last, I.Int.neg(x)) : I.Int}
  %I.Int.lemma.sub_self(x) : {Sized.turned(signed, last, I.Int.add(I.Int.neg(Sized.turned(signed, last, x)), _)) == Sized.turned(signed, last, I.Int.neg(x)) : I.Int}
  %Equal.sym(I.Int, I.Int.add(I.Int.neg(Sized.turned(signed, last, x)), I.Int.add(x, I.Int.neg(x))), I.Int.add(x, I.Int.add(I.Int.neg(Sized.turned(signed, last, x)), I.Int.neg(x))), I.Int.fact.add_left_comm(I.Int.neg(Sized.turned(signed, last, x)), x, I.Int.neg(x))) : {Sized.turned(signed, last, _) == Sized.turned(signed, last, I.Int.neg(x)) : I.Int}
  %Sized.turned.add_left(signed, last, x, I.Int.add(I.Int.neg(Sized.turned(signed, last, x)), I.Int.neg(x))) : {_ == Sized.turned(signed, last, I.Int.neg(x)) : I.Int}
  %I.Int.lemma.add_assoc(Sized.turned(signed, last, x), I.Int.neg(Sized.turned(signed, last, x)), I.Int.neg(x)) : {Sized.turned(signed, last, _) == Sized.turned(signed, last, I.Int.neg(x)) : I.Int}
  %Equal.sym(I.Int, I.Int.add(Sized.turned(signed, last, x), I.Int.neg(Sized.turned(signed, last, x))), I.IntPos{0n}, I.Int.lemma.sub_self(Sized.turned(signed, last, x))) : {Sized.turned(signed, last, I.Int.add(_, I.Int.neg(x))) == Sized.turned(signed, last, I.Int.neg(x)) : I.Int}
  %Equal.sym(I.Int, I.Int.add(I.IntPos{0n}, I.Int.neg(x)), I.Int.neg(x), I.Int.lemma.add_zero_left(I.Int.neg(x))) : {Sized.turned(signed, last, _) == Sized.turned(signed, last, I.Int.neg(x)) : I.Int}
  {==}

# A product wraps to the same value when one side is wrapped first.

law Sized.turned.mul_left.pos:
  for +signed: Bool
  for +last: Nat
  for n: Nat
  for +x: I.Int
  {Sized.turned(signed, last, I.Int.mul(Sized.turned(signed, last, x), I.IntPos{n})) == Sized.turned(signed, last, I.Int.mul(x, I.IntPos{n})) : I.Int}

def Sized.turned.mul_left.pos(signed, last, n, x):
  match n:
    case 0n:
      %Equal.sym(I.Int, I.Int.mul(Sized.turned(signed, last, x), I.IntPos{0n}), I.IntPos{0n}, I.Int.lemma.mul_zero_right(Sized.turned(signed, last, x))) : {Sized.turned(signed, last, _) == Sized.turned(signed, last, I.Int.mul(x, I.IntPos{0n})) : I.Int}
      %Equal.sym(I.Int, I.Int.mul(x, I.IntPos{0n}), I.IntPos{0n}, I.Int.lemma.mul_zero_right(x)) : {Sized.turned(signed, last, I.IntPos{0n}) == Sized.turned(signed, last, _) : I.Int}
      {==}
    case 1n++p:
      %Equal.sym(I.Int, I.Int.mul(Sized.turned(signed, last, x), I.IntPos{1n+p}), I.Int.add(I.Int.mul(Sized.turned(signed, last, x), I.IntPos{p}), Sized.turned(signed, last, x)), Sized.int.mul_succ(Sized.turned(signed, last, x), p)) : {Sized.turned(signed, last, _) == Sized.turned(signed, last, I.Int.mul(x, I.IntPos{1n+p})) : I.Int}
      %Equal.sym(I.Int, I.Int.mul(x, I.IntPos{1n+p}), I.Int.add(I.Int.mul(x, I.IntPos{p}), x), Sized.int.mul_succ(x, p)) : {Sized.turned(signed, last, I.Int.add(I.Int.mul(Sized.turned(signed, last, x), I.IntPos{p}), Sized.turned(signed, last, x))) == Sized.turned(signed, last, _) : I.Int}
      %Equal.sym(I.Int, Sized.turned(signed, last, I.Int.add(I.Int.mul(Sized.turned(signed, last, x), I.IntPos{p}), Sized.turned(signed, last, x))), Sized.turned(signed, last, I.Int.add(I.Int.mul(Sized.turned(signed, last, x), I.IntPos{p}), x)), Sized.turned.add_right(signed, last, I.Int.mul(Sized.turned(signed, last, x), I.IntPos{p}), x)) : {_ == Sized.turned(signed, last, I.Int.add(I.Int.mul(x, I.IntPos{p}), x)) : I.Int}
      %Sized.turned.add_left(signed, last, I.Int.mul(Sized.turned(signed, last, x), I.IntPos{p}), x) : {_ == Sized.turned(signed, last, I.Int.add(I.Int.mul(x, I.IntPos{p}), x)) : I.Int}
      %Equal.sym(I.Int, Sized.turned(signed, last, I.Int.mul(Sized.turned(signed, last, x), I.IntPos{p})), Sized.turned(signed, last, I.Int.mul(x, I.IntPos{p})), Sized.turned.mul_left.pos(signed, last, p, x)) : {Sized.turned(signed, last, I.Int.add(_, x)) == Sized.turned(signed, last, I.Int.add(I.Int.mul(x, I.IntPos{p}), x)) : I.Int}
      Sized.turned.add_left(signed, last, I.Int.mul(x, I.IntPos{p}), x)

law Sized.turned.mul_left:
  for +signed: Bool
  for +last: Nat
  for +x: I.Int
  for y: I.Int
  {Sized.turned(signed, last, I.Int.mul(Sized.turned(signed, last, x), y)) == Sized.turned(signed, last, I.Int.mul(x, y)) : I.Int}

def Sized.turned.mul_left(signed, last, x, y):
  match y:
    case I.IntPos{n}: Sized.turned.mul_left.pos(signed, last, n, x)
    case I.IntNeg{+n}:
      %Equal.sym(I.Int, I.Int.mul(Sized.turned(signed, last, x), I.IntNeg{n}), I.Int.neg(I.Int.mul(Sized.turned(signed, last, x), I.IntPos{1n+n})), Sized.int.mul_neg(Sized.turned(signed, last, x), n)) : {Sized.turned(signed, last, _) == Sized.turned(signed, last, I.Int.mul(x, I.IntNeg{n})) : I.Int}
      %Equal.sym(I.Int, I.Int.mul(x, I.IntNeg{n}), I.Int.neg(I.Int.mul(x, I.IntPos{1n+n})), Sized.int.mul_neg(x, n)) : {Sized.turned(signed, last, I.Int.neg(I.Int.mul(Sized.turned(signed, last, x), I.IntPos{1n+n}))) == Sized.turned(signed, last, _) : I.Int}
      %Sized.turned.neg(signed, last, I.Int.mul(Sized.turned(signed, last, x), I.IntPos{1n+n})) : {_ == Sized.turned(signed, last, I.Int.neg(I.Int.mul(x, I.IntPos{1n+n}))) : I.Int}
      %Equal.sym(I.Int, Sized.turned(signed, last, I.Int.mul(Sized.turned(signed, last, x), I.IntPos{1n+n})), Sized.turned(signed, last, I.Int.mul(x, I.IntPos{1n+n})), Sized.turned.mul_left.pos(signed, last, 1n+n, x)) : {Sized.turned(signed, last, I.Int.neg(_)) == Sized.turned(signed, last, I.Int.neg(I.Int.mul(x, I.IntPos{1n+n}))) : I.Int}
      Sized.turned.neg(signed, last, I.Int.mul(x, I.IntPos{1n+n}))

law Sized.turned.mul_right:
  for +signed: Bool
  for +last: Nat
  for +x: I.Int
  for +y: I.Int
  {Sized.turned(signed, last, I.Int.mul(x, Sized.turned(signed, last, y))) == Sized.turned(signed, last, I.Int.mul(x, y)) : I.Int}

def Sized.turned.mul_right(signed, last, x, y):
  %Equal.sym(I.Int, I.Int.mul(x, Sized.turned(signed, last, y)), I.Int.mul(Sized.turned(signed, last, y), x), Sized.int.mul_comm(x, Sized.turned(signed, last, y))) : {Sized.turned(signed, last, _) == Sized.turned(signed, last, I.Int.mul(x, y)) : I.Int}
  %Equal.sym(I.Int, I.Int.mul(x, y), I.Int.mul(y, x), Sized.int.mul_comm(x, y)) : {Sized.turned(signed, last, I.Int.mul(Sized.turned(signed, last, y), x)) == Sized.turned(signed, last, _) : I.Int}
  Sized.turned.mul_left(signed, last, y, x)

# --- products of whole numbers ---------------------------------------------------

law Sized.int.mul_one_more:
  for +x: I.Int
  for w: I.Int
  {I.Int.mul(x, I.Int.add(w, I.IntPos{1n})) == I.Int.add(I.Int.mul(x, w), x) : I.Int}

def Sized.int.mul_one_more(x, w):
  match w:
    case I.IntPos{+n}: Sized.int.mul_succ(x, n)
    case I.IntNeg{0n}:
      %Equal.sym(I.Int, I.Int.mul(x, I.IntPos{0n}), I.IntPos{0n}, I.Int.lemma.mul_zero_right(x)) : {_ == I.Int.add(I.Int.mul(x, I.IntNeg{0n}), x) : I.Int}
      %Equal.sym(I.Int, I.Int.mul(x, I.IntNeg{0n}), I.Int.neg(I.Int.mul(x, I.IntPos{1n})), Sized.int.mul_neg(x, 0n)) : {I.IntPos{0n} == I.Int.add(_, x) : I.Int}
      %Equal.sym(I.Int, I.Int.mul(x, I.IntPos{1n}), x, I.Int.lemma.mul_one_right(x)) : {I.IntPos{0n} == I.Int.add(I.Int.neg(_), x) : I.Int}
      %Equal.sym(I.Int, I.Int.add(I.Int.neg(x), x), I.IntPos{0n}, Sized.int.neg_add_self(x)) : {I.IntPos{0n} == _ : I.Int}
      {==}
    case I.IntNeg{1n++p}:
      %Equal.sym(Nat, Nat.sub(p, 0n), p, N.Nat.lemma.sub_zero(p)) : {I.Int.mul(x, I.IntNeg{_}) == I.Int.add(I.Int.mul(x, I.IntNeg{1n+p}), x) : I.Int}
      %Equal.sym(I.Int, I.Int.mul(x, I.IntNeg{p}), I.Int.neg(I.Int.mul(x, I.IntPos{1n+p})), Sized.int.mul_neg(x, p)) : {_ == I.Int.add(I.Int.mul(x, I.IntNeg{1n+p}), x) : I.Int}
      %Equal.sym(I.Int, I.Int.mul(x, I.IntNeg{1n+p}), I.Int.neg(I.Int.mul(x, I.IntPos{2n+p})), Sized.int.mul_neg(x, 1n+p)) : {I.Int.neg(I.Int.mul(x, I.IntPos{1n+p})) == I.Int.add(_, x) : I.Int}
      %Equal.sym(I.Int, I.Int.mul(x, I.IntPos{2n+p}), I.Int.add(I.Int.mul(x, I.IntPos{1n+p}), x), Sized.int.mul_succ(x, 1n+p)) : {I.Int.neg(I.Int.mul(x, I.IntPos{1n+p})) == I.Int.add(I.Int.neg(_), x) : I.Int}
      %Equal.sym(I.Int, I.Int.neg(I.Int.add(I.Int.mul(x, I.IntPos{1n+p}), x)), I.Int.add(I.Int.neg(I.Int.mul(x, I.IntPos{1n+p})), I.Int.neg(x)), Sized.int.neg_add(I.Int.mul(x, I.IntPos{1n+p}), x)) : {I.Int.neg(I.Int.mul(x, I.IntPos{1n+p})) == I.Int.add(_, x) : I.Int}
      %Equal.sym(I.Int, I.Int.add(I.Int.add(I.Int.neg(I.Int.mul(x, I.IntPos{1n+p})), I.Int.neg(x)), x), I.Int.add(I.Int.neg(I.Int.mul(x, I.IntPos{1n+p})), I.Int.add(I.Int.neg(x), x)), I.Int.lemma.add_assoc(I.Int.neg(I.Int.mul(x, I.IntPos{1n+p})), I.Int.neg(x), x)) : {I.Int.neg(I.Int.mul(x, I.IntPos{1n+p})) == _ : I.Int}
      %Equal.sym(I.Int, I.Int.add(I.Int.neg(x), x), I.IntPos{0n}, Sized.int.neg_add_self(x)) : {I.Int.neg(I.Int.mul(x, I.IntPos{1n+p})) == I.Int.add(I.Int.neg(I.Int.mul(x, I.IntPos{1n+p})), _) : I.Int}
      %Equal.sym(I.Int, I.Int.add(I.Int.neg(I.Int.mul(x, I.IntPos{1n+p})), I.IntPos{0n}), I.Int.neg(I.Int.mul(x, I.IntPos{1n+p})), I.Int.lemma.add_zero_right(I.Int.neg(I.Int.mul(x, I.IntPos{1n+p})))) : {I.Int.neg(I.Int.mul(x, I.IntPos{1n+p})) == _ : I.Int}
      {==}

law Sized.int.mul_of_neg:
  for +x: I.Int
  for v: I.Int
  {I.Int.mul(x, I.Int.neg(v)) == I.Int.neg(I.Int.mul(x, v)) : I.Int}

def Sized.int.mul_of_neg(x, v):
  match v:
    case I.IntPos{0n}:
      %Equal.sym(I.Int, I.Int.mul(x, I.IntPos{0n}), I.IntPos{0n}, I.Int.lemma.mul_zero_right(x)) : {_ == I.Int.neg(_) : I.Int}
      {==}
    case I.IntPos{1n++p}: Sized.int.mul_neg(x, p)
    case I.IntNeg{+n}:
      %Equal.sym(I.Int, I.Int.mul(x, I.IntNeg{n}), I.Int.neg(I.Int.mul(x, I.IntPos{1n+n})), Sized.int.mul_neg(x, n)) : {I.Int.mul(x, I.IntPos{1n+n}) == I.Int.neg(_) : I.Int}
      %Equal.sym(I.Int, I.Int.neg(I.Int.neg(I.Int.mul(x, I.IntPos{1n+n}))), I.Int.mul(x, I.IntPos{1n+n}), I.Int.lemma.neg_neg(I.Int.mul(x, I.IntPos{1n+n}))) : {I.Int.mul(x, I.IntPos{1n+n}) == _ : I.Int}
      {==}

law Sized.int.mul_add.pos:
  for n: Nat
  for +x: I.Int
  for +y: I.Int
  {I.Int.mul(x, I.Int.add(y, I.IntPos{n})) == I.Int.add(I.Int.mul(x, y), I.Int.mul(x, I.IntPos{n})) : I.Int}

def Sized.int.mul_add.pos(n, x, y):
  match n:
    case 0n:
      %Equal.sym(I.Int, I.Int.add(y, I.IntPos{0n}), y, I.Int.lemma.add_zero_right(y)) : {I.Int.mul(x, _) == I.Int.add(I.Int.mul(x, y), I.Int.mul(x, I.IntPos{0n})) : I.Int}
      %Equal.sym(I.Int, I.Int.mul(x, I.IntPos{0n}), I.IntPos{0n}, I.Int.lemma.mul_zero_right(x)) : {I.Int.mul(x, y) == I.Int.add(I.Int.mul(x, y), _) : I.Int}
      %Equal.sym(I.Int, I.Int.add(I.Int.mul(x, y), I.IntPos{0n}), I.Int.mul(x, y), I.Int.lemma.add_zero_right(I.Int.mul(x, y))) : {I.Int.mul(x, y) == _ : I.Int}
      {==}
    case 1n++p:
      %I.Int.lemma.add_assoc(y, I.IntPos{p}, I.IntPos{1n}) : {I.Int.mul(x, _) == I.Int.add(I.Int.mul(x, y), I.Int.mul(x, I.IntPos{1n+p})) : I.Int}
      %Equal.sym(I.Int, I.Int.mul(x, I.Int.add(I.Int.add(y, I.IntPos{p}), I.IntPos{1n})), I.Int.add(I.Int.mul(x, I.Int.add(y, I.IntPos{p})), x), Sized.int.mul_one_more(x, I.Int.add(y, I.IntPos{p}))) : {_ == I.Int.add(I.Int.mul(x, y), I.Int.mul(x, I.IntPos{1n+p})) : I.Int}
      %Equal.sym(I.Int, I.Int.mul(x, I.Int.add(y, I.IntPos{p})), I.Int.add(I.Int.mul(x, y), I.Int.mul(x, I.IntPos{p})), Sized.int.mul_add.pos(p, x, y)) : {I.Int.add(_, x) == I.Int.add(I.Int.mul(x, y), I.Int.mul(x, I.IntPos{1n+p})) : I.Int}
      %Equal.sym(I.Int, I.Int.add(I.Int.add(I.Int.mul(x, y), I.Int.mul(x, I.IntPos{p})), x), I.Int.add(I.Int.mul(x, y), I.Int.add(I.Int.mul(x, I.IntPos{p}), x)), I.Int.lemma.add_assoc(I.Int.mul(x, y), I.Int.mul(x, I.IntPos{p}), x)) : {_ == I.Int.add(I.Int.mul(x, y), I.Int.mul(x, I.IntPos{1n+p})) : I.Int}
      %Equal.sym(I.Int, I.Int.mul(x, I.IntPos{1n+p}), I.Int.add(I.Int.mul(x, I.IntPos{p}), x), Sized.int.mul_succ(x, p)) : {I.Int.add(I.Int.mul(x, y), I.Int.add(I.Int.mul(x, I.IntPos{p}), x)) == I.Int.add(I.Int.mul(x, y), _) : I.Int}
      {==}

law Sized.int.mul_add:
  for +x: I.Int
  for +y: I.Int
  for z: I.Int
  {I.Int.mul(x, I.Int.add(y, z)) == I.Int.add(I.Int.mul(x, y), I.Int.mul(x, z)) : I.Int}

def Sized.int.mul_add(x, y, z):
  match z:
    case I.IntPos{n}: Sized.int.mul_add.pos(n, x, y)
    case I.IntNeg{+n}:
      %I.Int.lemma.neg_neg(y) : {I.Int.mul(x, I.Int.add(_, I.IntNeg{n})) == I.Int.add(I.Int.mul(x, y), I.Int.mul(x, I.IntNeg{n})) : I.Int}
      %Sized.int.neg_add(I.Int.neg(y), I.IntPos{1n+n}) : {I.Int.mul(x, _) == I.Int.add(I.Int.mul(x, y), I.Int.mul(x, I.IntNeg{n})) : I.Int}
      %Equal.sym(I.Int, I.Int.mul(x, I.Int.neg(I.Int.add(I.Int.neg(y), I.IntPos{1n+n}))), I.Int.neg(I.Int.mul(x, I.Int.add(I.Int.neg(y), I.IntPos{1n+n}))), Sized.int.mul_of_neg(x, I.Int.add(I.Int.neg(y), I.IntPos{1n+n}))) : {_ == I.Int.add(I.Int.mul(x, y), I.Int.mul(x, I.IntNeg{n})) : I.Int}
      %Equal.sym(I.Int, I.Int.mul(x, I.Int.add(I.Int.neg(y), I.IntPos{1n+n})), I.Int.add(I.Int.mul(x, I.Int.neg(y)), I.Int.mul(x, I.IntPos{1n+n})), Sized.int.mul_add.pos(1n+n, x, I.Int.neg(y))) : {I.Int.neg(_) == I.Int.add(I.Int.mul(x, y), I.Int.mul(x, I.IntNeg{n})) : I.Int}
      %Equal.sym(I.Int, I.Int.mul(x, I.Int.neg(y)), I.Int.neg(I.Int.mul(x, y)), Sized.int.mul_of_neg(x, y)) : {I.Int.neg(I.Int.add(_, I.Int.mul(x, I.IntPos{1n+n}))) == I.Int.add(I.Int.mul(x, y), I.Int.mul(x, I.IntNeg{n})) : I.Int}
      %Equal.sym(I.Int, I.Int.neg(I.Int.add(I.Int.neg(I.Int.mul(x, y)), I.Int.mul(x, I.IntPos{1n+n}))), I.Int.add(I.Int.neg(I.Int.neg(I.Int.mul(x, y))), I.Int.neg(I.Int.mul(x, I.IntPos{1n+n}))), Sized.int.neg_add(I.Int.neg(I.Int.mul(x, y)), I.Int.mul(x, I.IntPos{1n+n}))) : {_ == I.Int.add(I.Int.mul(x, y), I.Int.mul(x, I.IntNeg{n})) : I.Int}
      %Equal.sym(I.Int, I.Int.neg(I.Int.neg(I.Int.mul(x, y))), I.Int.mul(x, y), I.Int.lemma.neg_neg(I.Int.mul(x, y))) : {I.Int.add(_, I.Int.neg(I.Int.mul(x, I.IntPos{1n+n}))) == I.Int.add(I.Int.mul(x, y), I.Int.mul(x, I.IntNeg{n})) : I.Int}
      %Equal.sym(I.Int, I.Int.mul(x, I.IntNeg{n}), I.Int.neg(I.Int.mul(x, I.IntPos{1n+n})), Sized.int.mul_neg(x, n)) : {I.Int.add(I.Int.mul(x, y), I.Int.neg(I.Int.mul(x, I.IntPos{1n+n}))) == I.Int.add(I.Int.mul(x, y), _) : I.Int}
      {==}

law Sized.int.mul_assoc.pos:
  for n: Nat
  for +x: I.Int
  for +y: I.Int
  {I.Int.mul(I.Int.mul(x, y), I.IntPos{n}) == I.Int.mul(x, I.Int.mul(y, I.IntPos{n})) : I.Int}

def Sized.int.mul_assoc.pos(n, x, y):
  match n:
    case 0n:
      %Equal.sym(I.Int, I.Int.mul(I.Int.mul(x, y), I.IntPos{0n}), I.IntPos{0n}, I.Int.lemma.mul_zero_right(I.Int.mul(x, y))) : {_ == I.Int.mul(x, I.Int.mul(y, I.IntPos{0n})) : I.Int}
      %Equal.sym(I.Int, I.Int.mul(y, I.IntPos{0n}), I.IntPos{0n}, I.Int.lemma.mul_zero_right(y)) : {I.IntPos{0n} == I.Int.mul(x, _) : I.Int}
      %Equal.sym(I.Int, I.Int.mul(x, I.IntPos{0n}), I.IntPos{0n}, I.Int.lemma.mul_zero_right(x)) : {I.IntPos{0n} == _ : I.Int}
      {==}
    case 1n++p:
      %Equal.sym(I.Int, I.Int.mul(I.Int.mul(x, y), I.IntPos{1n+p}), I.Int.add(I.Int.mul(I.Int.mul(x, y), I.IntPos{p}), I.Int.mul(x, y)), Sized.int.mul_succ(I.Int.mul(x, y), p)) : {_ == I.Int.mul(x, I.Int.mul(y, I.IntPos{1n+p})) : I.Int}
      %Equal.sym(I.Int, I.Int.mul(y, I.IntPos{1n+p}), I.Int.add(I.Int.mul(y, I.IntPos{p}), y), Sized.int.mul_succ(y, p)) : {I.Int.add(I.Int.mul(I.Int.mul(x, y), I.IntPos{p}), I.Int.mul(x, y)) == I.Int.mul(x, _) : I.Int}
      %Equal.sym(I.Int, I.Int.mul(x, I.Int.add(I.Int.mul(y, I.IntPos{p}), y)), I.Int.add(I.Int.mul(x, I.Int.mul(y, I.IntPos{p})), I.Int.mul(x, y)), Sized.int.mul_add(x, I.Int.mul(y, I.IntPos{p}), y)) : {I.Int.add(I.Int.mul(I.Int.mul(x, y), I.IntPos{p}), I.Int.mul(x, y)) == _ : I.Int}
      %Equal.sym(I.Int, I.Int.mul(I.Int.mul(x, y), I.IntPos{p}), I.Int.mul(x, I.Int.mul(y, I.IntPos{p})), Sized.int.mul_assoc.pos(p, x, y)) : {I.Int.add(_, I.Int.mul(x, y)) == I.Int.add(I.Int.mul(x, I.Int.mul(y, I.IntPos{p})), I.Int.mul(x, y)) : I.Int}
      {==}

law Sized.int.mul_assoc:
  for +x: I.Int
  for +y: I.Int
  for z: I.Int
  {I.Int.mul(I.Int.mul(x, y), z) == I.Int.mul(x, I.Int.mul(y, z)) : I.Int}

def Sized.int.mul_assoc(x, y, z):
  match z:
    case I.IntPos{n}: Sized.int.mul_assoc.pos(n, x, y)
    case I.IntNeg{+n}:
      %Equal.sym(I.Int, I.Int.mul(I.Int.mul(x, y), I.IntNeg{n}), I.Int.neg(I.Int.mul(I.Int.mul(x, y), I.IntPos{1n+n})), Sized.int.mul_neg(I.Int.mul(x, y), n)) : {_ == I.Int.mul(x, I.Int.mul(y, I.IntNeg{n})) : I.Int}
      %Equal.sym(I.Int, I.Int.mul(y, I.IntNeg{n}), I.Int.neg(I.Int.mul(y, I.IntPos{1n+n})), Sized.int.mul_neg(y, n)) : {I.Int.neg(I.Int.mul(I.Int.mul(x, y), I.IntPos{1n+n})) == I.Int.mul(x, _) : I.Int}
      %Equal.sym(I.Int, I.Int.mul(x, I.Int.neg(I.Int.mul(y, I.IntPos{1n+n}))), I.Int.neg(I.Int.mul(x, I.Int.mul(y, I.IntPos{1n+n}))), Sized.int.mul_of_neg(x, I.Int.mul(y, I.IntPos{1n+n}))) : {I.Int.neg(I.Int.mul(I.Int.mul(x, y), I.IntPos{1n+n})) == _ : I.Int}
      %Equal.sym(I.Int, I.Int.mul(I.Int.mul(x, y), I.IntPos{1n+n}), I.Int.mul(x, I.Int.mul(y, I.IntPos{1n+n})), Sized.int.mul_assoc.pos(1n+n, x, y)) : {I.Int.neg(_) == I.Int.neg(I.Int.mul(x, I.Int.mul(y, I.IntPos{1n+n}))) : I.Int}
      {==}

# --- wrapping is the division, whatever the size ----------------------------------

law Sized.fits.le:
  for +s: Size
  for +n: Nat
  for h: {Sized.fits(s, n) == True{} : Bool}
  {Nat.is_le(n, Sized.last(s)) == True{} : Bool}

def Sized.fits.le(s, n, h):
  %Sized.fits_is_le(s, n) : {_ == True{} : Bool}
  h

law Sized.in_range.is:
  for +s: Size
  for x: I.Int
  {Sized.in_range(s, x) == Sized.among(Sized.signed(s), Sized.last(s), x) : Bool}

def Sized.in_range.is(s, x):
  match x:
    case I.IntPos{n}: Sized.fits_is_le(s, n)
    case I.IntNeg{+n}:
      %Sized.fits_is_le(s, n) : {Bool.and(Sized.signed(s), Sized.fits(s, n)) == Bool.and(Sized.signed(s), _) : Bool}
      {==}

law Sized.in_range.among:
  for +s: Size
  for +x: I.Int
  for h: {Sized.in_range(s, x) == True{} : Bool}
  {Sized.among(Sized.signed(s), Sized.last(s), x) == True{} : Bool}

def Sized.in_range.among(s, x, h):
  %Sized.in_range.is(s, x) : {_ == True{} : Bool}
  h

law Sized.among.in_range:
  for +s: Size
  for +x: I.Int
  for h: {Sized.among(Sized.signed(s), Sized.last(s), x) == True{} : Bool}
  {Sized.in_range(s, x) == True{} : Bool}

def Sized.among.in_range(s, x, h):
  %Equal.sym(Bool, Sized.in_range(s, x), Sized.among(Sized.signed(s), Sized.last(s), x), Sized.in_range.is(s, x)) : {_ == True{} : Bool}
  h

law Sized.wrap.is.pos:
  for +s: Size
  for +n: Nat
  for ok: Bool
  for e: {Sized.in_range(s, I.IntPos{n}) == ok : Bool}
  {Sized.wrap.if(ok, s, False{}, n) == Sized.turned(Sized.signed(s), Sized.last(s), I.IntPos{n}) : I.Int}

def Sized.wrap.is.pos(s, n, ok, e):
  match ok:
    case True{}: Equal.sym(I.Int, Sized.turned(Sized.signed(s), Sized.last(s), I.IntPos{n}), I.IntPos{n}, Sized.turned.self(Sized.signed(s), Sized.last(s), I.IntPos{n}, Sized.in_range.among(s, I.IntPos{n}, e)))
    case False{}: {==}

law Sized.wrap.is.neg:
  for +s: Size
  for +n: Nat
  for ok: Bool
  for e: {Sized.in_range(s, I.IntNeg{n}) == ok : Bool}
  {Sized.wrap.if(ok, s, True{}, n) == Sized.turned(Sized.signed(s), Sized.last(s), I.IntNeg{n}) : I.Int}

def Sized.wrap.is.neg(s, n, ok, e):
  match ok:
    case True{}: Equal.sym(I.Int, Sized.turned(Sized.signed(s), Sized.last(s), I.IntNeg{n}), I.IntNeg{n}, Sized.turned.self(Sized.signed(s), Sized.last(s), I.IntNeg{n}, Sized.in_range.among(s, I.IntNeg{n}, e)))
    case False{}: {==}

law Sized.wrap.is:
  for +s: Size
  for x: I.Int
  {Sized.wrap(s, x) == Sized.turned(Sized.signed(s), Sized.last(s), x) : I.Int}

def Sized.wrap.is(s, x):
  match x:
    case I.IntPos{+n}: Sized.wrap.is.pos(s, n, Sized.in_range(s, I.IntPos{n}), {==})
    case I.IntNeg{+n}: Sized.wrap.is.neg(s, n, Sized.in_range(s, I.IntNeg{n}), {==})

# --- lemmas, each stated left to right as a rewrite -------------------------------

law Sized.lemma.wrap_in_range:
  for +s: Size
  for +x: I.Int
  {Sized.in_range(s, Sized.wrap(s, x)) == True{} : Bool}

def Sized.lemma.wrap_in_range(s, x):
  %Equal.sym(I.Int, Sized.wrap(s, x), Sized.turned(Sized.signed(s), Sized.last(s), x), Sized.wrap.is(s, x)) : {Sized.in_range(s, _) == True{} : Bool}
  Sized.among.in_range(s, Sized.turned(Sized.signed(s), Sized.last(s), x), Sized.turned.among(Sized.signed(s), Sized.last(s), x))

# A value of the size stays as it is.
law Sized.lemma.wrap_exact:
  for +s: Size
  for +x: I.Int
  for h: {Sized.in_range(s, x) == True{} : Bool}
  {Sized.wrap(s, x) == x : I.Int}

def Sized.lemma.wrap_exact(s, x, h):
  %Equal.sym(I.Int, Sized.wrap(s, x), Sized.turned(Sized.signed(s), Sized.last(s), x), Sized.wrap.is(s, x)) : {_ == x : I.Int}
  Sized.turned.self(Sized.signed(s), Sized.last(s), x, Sized.in_range.among(s, x, h))

law Sized.lemma.wrap_wrap:
  for +s: Size
  for +x: I.Int
  {Sized.wrap(s, Sized.wrap(s, x)) == Sized.wrap(s, x) : I.Int}

def Sized.lemma.wrap_wrap(s, x):
  Sized.lemma.wrap_exact(s, Sized.wrap(s, x), Sized.lemma.wrap_in_range(s, x))

# What an operation takes may be wrapped first or not.
law Sized.lemma.wrap_add_left:
  for +s: Size
  for +x: I.Int
  for +y: I.Int
  {Sized.wrap(s, I.Int.add(Sized.wrap(s, x), y)) == Sized.wrap(s, I.Int.add(x, y)) : I.Int}

def Sized.lemma.wrap_add_left(s, x, y):
  %Equal.sym(I.Int, Sized.wrap(s, x), Sized.turned(Sized.signed(s), Sized.last(s), x), Sized.wrap.is(s, x)) : {Sized.wrap(s, I.Int.add(_, y)) == Sized.wrap(s, I.Int.add(x, y)) : I.Int}
  %Equal.sym(I.Int, Sized.wrap(s, I.Int.add(Sized.turned(Sized.signed(s), Sized.last(s), x), y)), Sized.turned(Sized.signed(s), Sized.last(s), I.Int.add(Sized.turned(Sized.signed(s), Sized.last(s), x), y)), Sized.wrap.is(s, I.Int.add(Sized.turned(Sized.signed(s), Sized.last(s), x), y))) : {_ == Sized.wrap(s, I.Int.add(x, y)) : I.Int}
  %Equal.sym(I.Int, Sized.wrap(s, I.Int.add(x, y)), Sized.turned(Sized.signed(s), Sized.last(s), I.Int.add(x, y)), Sized.wrap.is(s, I.Int.add(x, y))) : {Sized.turned(Sized.signed(s), Sized.last(s), I.Int.add(Sized.turned(Sized.signed(s), Sized.last(s), x), y)) == _ : I.Int}
  Sized.turned.add_left(Sized.signed(s), Sized.last(s), x, y)

law Sized.lemma.wrap_add_right:
  for +s: Size
  for +x: I.Int
  for +y: I.Int
  {Sized.wrap(s, I.Int.add(x, Sized.wrap(s, y))) == Sized.wrap(s, I.Int.add(x, y)) : I.Int}

def Sized.lemma.wrap_add_right(s, x, y):
  %Equal.sym(I.Int, Sized.wrap(s, y), Sized.turned(Sized.signed(s), Sized.last(s), y), Sized.wrap.is(s, y)) : {Sized.wrap(s, I.Int.add(x, _)) == Sized.wrap(s, I.Int.add(x, y)) : I.Int}
  %Equal.sym(I.Int, Sized.wrap(s, I.Int.add(x, Sized.turned(Sized.signed(s), Sized.last(s), y))), Sized.turned(Sized.signed(s), Sized.last(s), I.Int.add(x, Sized.turned(Sized.signed(s), Sized.last(s), y))), Sized.wrap.is(s, I.Int.add(x, Sized.turned(Sized.signed(s), Sized.last(s), y)))) : {_ == Sized.wrap(s, I.Int.add(x, y)) : I.Int}
  %Equal.sym(I.Int, Sized.wrap(s, I.Int.add(x, y)), Sized.turned(Sized.signed(s), Sized.last(s), I.Int.add(x, y)), Sized.wrap.is(s, I.Int.add(x, y))) : {Sized.turned(Sized.signed(s), Sized.last(s), I.Int.add(x, Sized.turned(Sized.signed(s), Sized.last(s), y))) == _ : I.Int}
  Sized.turned.add_right(Sized.signed(s), Sized.last(s), x, y)

law Sized.lemma.wrap_mul_left:
  for +s: Size
  for +x: I.Int
  for +y: I.Int
  {Sized.wrap(s, I.Int.mul(Sized.wrap(s, x), y)) == Sized.wrap(s, I.Int.mul(x, y)) : I.Int}

def Sized.lemma.wrap_mul_left(s, x, y):
  %Equal.sym(I.Int, Sized.wrap(s, x), Sized.turned(Sized.signed(s), Sized.last(s), x), Sized.wrap.is(s, x)) : {Sized.wrap(s, I.Int.mul(_, y)) == Sized.wrap(s, I.Int.mul(x, y)) : I.Int}
  %Equal.sym(I.Int, Sized.wrap(s, I.Int.mul(Sized.turned(Sized.signed(s), Sized.last(s), x), y)), Sized.turned(Sized.signed(s), Sized.last(s), I.Int.mul(Sized.turned(Sized.signed(s), Sized.last(s), x), y)), Sized.wrap.is(s, I.Int.mul(Sized.turned(Sized.signed(s), Sized.last(s), x), y))) : {_ == Sized.wrap(s, I.Int.mul(x, y)) : I.Int}
  %Equal.sym(I.Int, Sized.wrap(s, I.Int.mul(x, y)), Sized.turned(Sized.signed(s), Sized.last(s), I.Int.mul(x, y)), Sized.wrap.is(s, I.Int.mul(x, y))) : {Sized.turned(Sized.signed(s), Sized.last(s), I.Int.mul(Sized.turned(Sized.signed(s), Sized.last(s), x), y)) == _ : I.Int}
  Sized.turned.mul_left(Sized.signed(s), Sized.last(s), x, y)

law Sized.lemma.wrap_mul_right:
  for +s: Size
  for +x: I.Int
  for +y: I.Int
  {Sized.wrap(s, I.Int.mul(x, Sized.wrap(s, y))) == Sized.wrap(s, I.Int.mul(x, y)) : I.Int}

def Sized.lemma.wrap_mul_right(s, x, y):
  %Equal.sym(I.Int, Sized.wrap(s, y), Sized.turned(Sized.signed(s), Sized.last(s), y), Sized.wrap.is(s, y)) : {Sized.wrap(s, I.Int.mul(x, _)) == Sized.wrap(s, I.Int.mul(x, y)) : I.Int}
  %Equal.sym(I.Int, Sized.wrap(s, I.Int.mul(x, Sized.turned(Sized.signed(s), Sized.last(s), y))), Sized.turned(Sized.signed(s), Sized.last(s), I.Int.mul(x, Sized.turned(Sized.signed(s), Sized.last(s), y))), Sized.wrap.is(s, I.Int.mul(x, Sized.turned(Sized.signed(s), Sized.last(s), y)))) : {_ == Sized.wrap(s, I.Int.mul(x, y)) : I.Int}
  %Equal.sym(I.Int, Sized.wrap(s, I.Int.mul(x, y)), Sized.turned(Sized.signed(s), Sized.last(s), I.Int.mul(x, y)), Sized.wrap.is(s, I.Int.mul(x, y))) : {Sized.turned(Sized.signed(s), Sized.last(s), I.Int.mul(x, Sized.turned(Sized.signed(s), Sized.last(s), y))) == _ : I.Int}
  Sized.turned.mul_right(Sized.signed(s), Sized.last(s), x, y)

law Sized.lemma.wrap_neg:
  for +s: Size
  for +x: I.Int
  {Sized.wrap(s, I.Int.neg(Sized.wrap(s, x))) == Sized.wrap(s, I.Int.neg(x)) : I.Int}

def Sized.lemma.wrap_neg(s, x):
  %Equal.sym(I.Int, Sized.wrap(s, x), Sized.turned(Sized.signed(s), Sized.last(s), x), Sized.wrap.is(s, x)) : {Sized.wrap(s, I.Int.neg(_)) == Sized.wrap(s, I.Int.neg(x)) : I.Int}
  %Equal.sym(I.Int, Sized.wrap(s, I.Int.neg(Sized.turned(Sized.signed(s), Sized.last(s), x))), Sized.turned(Sized.signed(s), Sized.last(s), I.Int.neg(Sized.turned(Sized.signed(s), Sized.last(s), x))), Sized.wrap.is(s, I.Int.neg(Sized.turned(Sized.signed(s), Sized.last(s), x)))) : {_ == Sized.wrap(s, I.Int.neg(x)) : I.Int}
  %Equal.sym(I.Int, Sized.wrap(s, I.Int.neg(x)), Sized.turned(Sized.signed(s), Sized.last(s), I.Int.neg(x)), Sized.wrap.is(s, I.Int.neg(x))) : {Sized.turned(Sized.signed(s), Sized.last(s), I.Int.neg(Sized.turned(Sized.signed(s), Sized.last(s), x))) == _ : I.Int}
  Sized.turned.neg(Sized.signed(s), Sized.last(s), x)

law Sized.lemma.wrap_sub_right:
  for +s: Size
  for +x: I.Int
  for +y: I.Int
  {Sized.wrap(s, I.Int.sub(x, Sized.wrap(s, y))) == Sized.wrap(s, I.Int.sub(x, y)) : I.Int}

def Sized.lemma.wrap_sub_right(s, x, y):
  %Sized.lemma.wrap_add_right(s, x, I.Int.neg(Sized.wrap(s, y))) : {_ == Sized.wrap(s, I.Int.add(x, I.Int.neg(y))) : I.Int}
  %Equal.sym(I.Int, Sized.wrap(s, I.Int.neg(Sized.wrap(s, y))), Sized.wrap(s, I.Int.neg(y)), Sized.lemma.wrap_neg(s, y)) : {Sized.wrap(s, I.Int.add(x, _)) == Sized.wrap(s, I.Int.add(x, I.Int.neg(y))) : I.Int}
  Sized.lemma.wrap_add_right(s, x, I.Int.neg(y))

law Sized.lemma.add_comm:
  for +s: Size
  for +x: I.Int
  for +y: I.Int
  {Sized.add(s, x, y) == Sized.add(s, y, x) : I.Int}

def Sized.lemma.add_comm(s, x, y):
  %Equal.sym(I.Int, I.Int.add(x, y), I.Int.add(y, x), I.Int.lemma.add_comm(x, y)) : {Sized.wrap(s, _) == Sized.wrap(s, I.Int.add(y, x)) : I.Int}
  {==}

law Sized.lemma.add_assoc:
  for +s: Size
  for +x: I.Int
  for +y: I.Int
  for +z: I.Int
  {Sized.add(s, Sized.add(s, x, y), z) == Sized.add(s, x, Sized.add(s, y, z)) : I.Int}

def Sized.lemma.add_assoc(s, x, y, z):
  %Equal.sym(I.Int, Sized.wrap(s, I.Int.add(Sized.wrap(s, I.Int.add(x, y)), z)), Sized.wrap(s, I.Int.add(I.Int.add(x, y), z)), Sized.lemma.wrap_add_left(s, I.Int.add(x, y), z)) : {_ == Sized.wrap(s, I.Int.add(x, Sized.wrap(s, I.Int.add(y, z)))) : I.Int}
  %Equal.sym(I.Int, Sized.wrap(s, I.Int.add(x, Sized.wrap(s, I.Int.add(y, z)))), Sized.wrap(s, I.Int.add(x, I.Int.add(y, z))), Sized.lemma.wrap_add_right(s, x, I.Int.add(y, z))) : {Sized.wrap(s, I.Int.add(I.Int.add(x, y), z)) == _ : I.Int}
  %Equal.sym(I.Int, I.Int.add(I.Int.add(x, y), z), I.Int.add(x, I.Int.add(y, z)), I.Int.lemma.add_assoc(x, y, z)) : {Sized.wrap(s, _) == Sized.wrap(s, I.Int.add(x, I.Int.add(y, z))) : I.Int}
  {==}

law Sized.fact.add_left_comm:
  for +s: Size
  for +x: I.Int
  for +y: I.Int
  for +z: I.Int
  {Sized.add(s, x, Sized.add(s, y, z)) == Sized.add(s, y, Sized.add(s, x, z)) : I.Int}

def Sized.fact.add_left_comm(s, x, y, z):
  %Equal.sym(I.Int, Sized.wrap(s, I.Int.add(x, Sized.wrap(s, I.Int.add(y, z)))), Sized.wrap(s, I.Int.add(x, I.Int.add(y, z))), Sized.lemma.wrap_add_right(s, x, I.Int.add(y, z))) : {_ == Sized.wrap(s, I.Int.add(y, Sized.wrap(s, I.Int.add(x, z)))) : I.Int}
  %Equal.sym(I.Int, Sized.wrap(s, I.Int.add(y, Sized.wrap(s, I.Int.add(x, z)))), Sized.wrap(s, I.Int.add(y, I.Int.add(x, z))), Sized.lemma.wrap_add_right(s, y, I.Int.add(x, z))) : {Sized.wrap(s, I.Int.add(x, I.Int.add(y, z))) == _ : I.Int}
  %Equal.sym(I.Int, I.Int.add(x, I.Int.add(y, z)), I.Int.add(y, I.Int.add(x, z)), I.Int.fact.add_left_comm(x, y, z)) : {Sized.wrap(s, _) == Sized.wrap(s, I.Int.add(y, I.Int.add(x, z))) : I.Int}
  {==}

law Sized.lemma.add_zero:
  for +s: Size
  for x: I.Int
  {Sized.add(s, x, I.IntPos{0n}) == Sized.wrap(s, x) : I.Int}

def Sized.lemma.add_zero(s, x):
  Equal.cong(I.Int, I.Int, n => Sized.wrap(s, n), I.Int.add(x, I.IntPos{0n}), x, I.Int.lemma.add_zero_right(x))

# Subtraction undoes addition, and addition subtraction.
law Sized.lemma.add_sub:
  for +s: Size
  for +x: I.Int
  for +y: I.Int
  {Sized.sub(s, Sized.add(s, x, y), y) == Sized.wrap(s, x) : I.Int}

def Sized.lemma.add_sub(s, x, y):
  %Equal.sym(I.Int, Sized.wrap(s, I.Int.add(Sized.wrap(s, I.Int.add(x, y)), I.Int.neg(y))), Sized.wrap(s, I.Int.add(I.Int.add(x, y), I.Int.neg(y))), Sized.lemma.wrap_add_left(s, I.Int.add(x, y), I.Int.neg(y))) : {_ == Sized.wrap(s, x) : I.Int}
  %Equal.sym(I.Int, I.Int.add(I.Int.add(x, y), I.Int.neg(y)), x, Sized.int.add_neg(x, y)) : {Sized.wrap(s, _) == Sized.wrap(s, x) : I.Int}
  {==}

law Sized.lemma.sub_add:
  for +s: Size
  for +x: I.Int
  for +y: I.Int
  {Sized.add(s, Sized.sub(s, x, y), y) == Sized.wrap(s, x) : I.Int}

def Sized.lemma.sub_add(s, x, y):
  %Equal.sym(I.Int, Sized.wrap(s, I.Int.add(Sized.wrap(s, I.Int.add(x, I.Int.neg(y))), y)), Sized.wrap(s, I.Int.add(I.Int.add(x, I.Int.neg(y)), y)), Sized.lemma.wrap_add_left(s, I.Int.add(x, I.Int.neg(y)), y)) : {_ == Sized.wrap(s, x) : I.Int}
  %Equal.sym(I.Int, I.Int.add(I.Int.add(x, I.Int.neg(y)), y), I.Int.add(x, I.Int.add(I.Int.neg(y), y)), I.Int.lemma.add_assoc(x, I.Int.neg(y), y)) : {Sized.wrap(s, _) == Sized.wrap(s, x) : I.Int}
  %Equal.sym(I.Int, I.Int.add(I.Int.neg(y), y), I.IntPos{0n}, Sized.int.neg_add_self(y)) : {Sized.wrap(s, I.Int.add(x, _)) == Sized.wrap(s, x) : I.Int}
  %Equal.sym(I.Int, I.Int.add(x, I.IntPos{0n}), x, I.Int.lemma.add_zero_right(x)) : {Sized.wrap(s, _) == Sized.wrap(s, x) : I.Int}
  {==}

law Sized.lemma.sub_self:
  for +s: Size
  for +x: I.Int
  {Sized.sub(s, x, x) == I.IntPos{0n} : I.Int}

def Sized.lemma.sub_self(s, x):
  %Equal.sym(I.Int, I.Int.sub(x, x), I.IntPos{0n}, I.Int.lemma.sub_self(x)) : {Sized.wrap(s, _) == I.IntPos{0n} : I.Int}
  {==}

# The product in two parts, n split at any 1 + k, is the product.
law Sized.mul.parts:
  for +s: Size
  for +x: I.Int
  for +n: Nat
  for +k: Nat
  {Sized.mul.at(k, s, x, n) == Sized.wrap(s, I.Int.mul(x, I.IntPos{n})) : I.Int}

def Sized.mul.parts(s, x, n, k):
  %Equal.sym(I.Int, Sized.wrap(s, I.Int.mul(Sized.wrap(s, I.Int.mul(x, I.IntPos{Nat.div(n, 1n+k)})), I.IntPos{1n+k})), Sized.wrap(s, I.Int.mul(I.Int.mul(x, I.IntPos{Nat.div(n, 1n+k)}), I.IntPos{1n+k})), Sized.lemma.wrap_mul_left(s, I.Int.mul(x, I.IntPos{Nat.div(n, 1n+k)}), I.IntPos{1n+k})) : {Sized.wrap(s, I.Int.add(_, Sized.wrap(s, I.Int.mul(x, I.IntPos{Nat.mod(n, 1n+k)})))) == Sized.wrap(s, I.Int.mul(x, I.IntPos{n})) : I.Int}
  %Equal.sym(I.Int, Sized.wrap(s, I.Int.add(Sized.wrap(s, I.Int.mul(I.Int.mul(x, I.IntPos{Nat.div(n, 1n+k)}), I.IntPos{1n+k})), Sized.wrap(s, I.Int.mul(x, I.IntPos{Nat.mod(n, 1n+k)})))), Sized.wrap(s, I.Int.add(I.Int.mul(I.Int.mul(x, I.IntPos{Nat.div(n, 1n+k)}), I.IntPos{1n+k}), Sized.wrap(s, I.Int.mul(x, I.IntPos{Nat.mod(n, 1n+k)})))), Sized.lemma.wrap_add_left(s, I.Int.mul(I.Int.mul(x, I.IntPos{Nat.div(n, 1n+k)}), I.IntPos{1n+k}), Sized.wrap(s, I.Int.mul(x, I.IntPos{Nat.mod(n, 1n+k)})))) : {_ == Sized.wrap(s, I.Int.mul(x, I.IntPos{n})) : I.Int}
  %Equal.sym(I.Int, Sized.wrap(s, I.Int.add(I.Int.mul(I.Int.mul(x, I.IntPos{Nat.div(n, 1n+k)}), I.IntPos{1n+k}), Sized.wrap(s, I.Int.mul(x, I.IntPos{Nat.mod(n, 1n+k)})))), Sized.wrap(s, I.Int.add(I.Int.mul(I.Int.mul(x, I.IntPos{Nat.div(n, 1n+k)}), I.IntPos{1n+k}), I.Int.mul(x, I.IntPos{Nat.mod(n, 1n+k)}))), Sized.lemma.wrap_add_right(s, I.Int.mul(I.Int.mul(x, I.IntPos{Nat.div(n, 1n+k)}), I.IntPos{1n+k}), I.Int.mul(x, I.IntPos{Nat.mod(n, 1n+k)}))) : {_ == Sized.wrap(s, I.Int.mul(x, I.IntPos{n})) : I.Int}
  %Equal.sym(I.Int, I.Int.mul(I.Int.mul(x, I.IntPos{Nat.div(n, 1n+k)}), I.IntPos{1n+k}), I.Int.mul(x, I.Int.mul(I.IntPos{Nat.div(n, 1n+k)}, I.IntPos{1n+k})), Sized.int.mul_assoc(x, I.IntPos{Nat.div(n, 1n+k)}, I.IntPos{1n+k})) : {Sized.wrap(s, I.Int.add(_, I.Int.mul(x, I.IntPos{Nat.mod(n, 1n+k)}))) == Sized.wrap(s, I.Int.mul(x, I.IntPos{n})) : I.Int}
  %Sized.int.mul_add(x, I.Int.mul(I.IntPos{Nat.div(n, 1n+k)}, I.IntPos{1n+k}), I.IntPos{Nat.mod(n, 1n+k)}) : {Sized.wrap(s, _) == Sized.wrap(s, I.Int.mul(x, I.IntPos{n})) : I.Int}
  %Equal.sym(Nat, Nat.mul(1n+k, Nat.div(n, 1n+k)), Nat.mul(Nat.div(n, 1n+k), 1n+k), N.Nat.lemma.mul_comm(1n+k, Nat.div(n, 1n+k))) : {Sized.wrap(s, I.Int.mul(x, I.IntPos{Nat.add(Nat.mod(n, 1n+k), _)})) == Sized.wrap(s, I.Int.mul(x, I.IntPos{n})) : I.Int}
  %Equal.sym(Nat, Nat.add(Nat.mod(n, 1n+k), Nat.mul(Nat.div(n, 1n+k), 1n+k)), Nat.add(Nat.mul(Nat.div(n, 1n+k), 1n+k), Nat.mod(n, 1n+k)), N.Nat.lemma.add_comm(Nat.mod(n, 1n+k), Nat.mul(Nat.div(n, 1n+k), 1n+k))) : {Sized.wrap(s, I.Int.mul(x, I.IntPos{_})) == Sized.wrap(s, I.Int.mul(x, I.IntPos{n})) : I.Int}
  %Equal.sym(Nat, Nat.add(Nat.mul(Nat.div(n, 1n+k), 1n+k), Nat.mod(n, 1n+k)), n, N.Nat.lemma.div_mod(n, 1n+k, {==})) : {Sized.wrap(s, I.Int.mul(x, I.IntPos{_})) == Sized.wrap(s, I.Int.mul(x, I.IntPos{n})) : I.Int}
  {==}

# Sized.mul is the exact product, wrapped.
law Sized.lemma.mul_is_wrap:
  for +s: Size
  for +x: I.Int
  for y: I.Int
  {Sized.mul(s, x, y) == Sized.wrap(s, I.Int.mul(x, y)) : I.Int}

def Sized.lemma.mul_is_wrap(s, x, y):
  match y:
    case I.IntPos{+n}: Sized.mul.parts(s, x, n, 65535n)
    case I.IntNeg{+n}:
      %Equal.sym(I.Int, Sized.mul.nat(s, I.Int.neg(x), 1n+n), Sized.wrap(s, I.Int.mul(I.Int.neg(x), I.IntPos{1n+n})), Sized.mul.parts(s, I.Int.neg(x), 1n+n, 65535n)) : {_ == Sized.wrap(s, I.Int.mul(x, I.IntNeg{n})) : I.Int}
      %Equal.sym(I.Int, I.Int.mul(I.Int.neg(x), I.IntPos{1n+n}), I.Int.mul(I.IntPos{1n+n}, I.Int.neg(x)), Sized.int.mul_comm(I.Int.neg(x), I.IntPos{1n+n})) : {Sized.wrap(s, _) == Sized.wrap(s, I.Int.mul(x, I.IntNeg{n})) : I.Int}
      %Equal.sym(I.Int, I.Int.mul(I.IntPos{1n+n}, I.Int.neg(x)), I.Int.neg(I.Int.mul(I.IntPos{1n+n}, x)), Sized.int.mul_of_neg(I.IntPos{1n+n}, x)) : {Sized.wrap(s, _) == Sized.wrap(s, I.Int.mul(x, I.IntNeg{n})) : I.Int}
      %Equal.sym(I.Int, I.Int.mul(I.IntPos{1n+n}, x), I.Int.mul(x, I.IntPos{1n+n}), Sized.int.mul_comm(I.IntPos{1n+n}, x)) : {Sized.wrap(s, I.Int.neg(_)) == Sized.wrap(s, I.Int.mul(x, I.IntNeg{n})) : I.Int}
      %Equal.sym(I.Int, I.Int.mul(x, I.IntNeg{n}), I.Int.neg(I.Int.mul(x, I.IntPos{1n+n})), Sized.int.mul_neg(x, n)) : {Sized.wrap(s, I.Int.neg(I.Int.mul(x, I.IntPos{1n+n}))) == Sized.wrap(s, _) : I.Int}
      {==}

law Sized.lemma.mul_comm:
  for +s: Size
  for +x: I.Int
  for +y: I.Int
  {Sized.mul(s, x, y) == Sized.mul(s, y, x) : I.Int}

def Sized.lemma.mul_comm(s, x, y):
  %Equal.sym(I.Int, Sized.mul(s, x, y), Sized.wrap(s, I.Int.mul(x, y)), Sized.lemma.mul_is_wrap(s, x, y)) : {_ == Sized.mul(s, y, x) : I.Int}
  %Equal.sym(I.Int, Sized.mul(s, y, x), Sized.wrap(s, I.Int.mul(y, x)), Sized.lemma.mul_is_wrap(s, y, x)) : {Sized.wrap(s, I.Int.mul(x, y)) == _ : I.Int}
  %Equal.sym(I.Int, I.Int.mul(x, y), I.Int.mul(y, x), Sized.int.mul_comm(x, y)) : {Sized.wrap(s, _) == Sized.wrap(s, I.Int.mul(y, x)) : I.Int}
  {==}

law Sized.lemma.mul_assoc:
  for +s: Size
  for +x: I.Int
  for +y: I.Int
  for +z: I.Int
  {Sized.mul(s, Sized.mul(s, x, y), z) == Sized.mul(s, x, Sized.mul(s, y, z)) : I.Int}

def Sized.lemma.mul_assoc(s, x, y, z):
  %Equal.sym(I.Int, Sized.mul(s, x, y), Sized.wrap(s, I.Int.mul(x, y)), Sized.lemma.mul_is_wrap(s, x, y)) : {Sized.mul(s, _, z) == Sized.mul(s, x, Sized.mul(s, y, z)) : I.Int}
  %Equal.sym(I.Int, Sized.mul(s, Sized.wrap(s, I.Int.mul(x, y)), z), Sized.wrap(s, I.Int.mul(Sized.wrap(s, I.Int.mul(x, y)), z)), Sized.lemma.mul_is_wrap(s, Sized.wrap(s, I.Int.mul(x, y)), z)) : {_ == Sized.mul(s, x, Sized.mul(s, y, z)) : I.Int}
  %Equal.sym(I.Int, Sized.mul(s, y, z), Sized.wrap(s, I.Int.mul(y, z)), Sized.lemma.mul_is_wrap(s, y, z)) : {Sized.wrap(s, I.Int.mul(Sized.wrap(s, I.Int.mul(x, y)), z)) == Sized.mul(s, x, _) : I.Int}
  %Equal.sym(I.Int, Sized.mul(s, x, Sized.wrap(s, I.Int.mul(y, z))), Sized.wrap(s, I.Int.mul(x, Sized.wrap(s, I.Int.mul(y, z)))), Sized.lemma.mul_is_wrap(s, x, Sized.wrap(s, I.Int.mul(y, z)))) : {Sized.wrap(s, I.Int.mul(Sized.wrap(s, I.Int.mul(x, y)), z)) == _ : I.Int}
  %Equal.sym(I.Int, Sized.wrap(s, I.Int.mul(Sized.wrap(s, I.Int.mul(x, y)), z)), Sized.wrap(s, I.Int.mul(I.Int.mul(x, y), z)), Sized.lemma.wrap_mul_left(s, I.Int.mul(x, y), z)) : {_ == Sized.wrap(s, I.Int.mul(x, Sized.wrap(s, I.Int.mul(y, z)))) : I.Int}
  %Equal.sym(I.Int, Sized.wrap(s, I.Int.mul(x, Sized.wrap(s, I.Int.mul(y, z)))), Sized.wrap(s, I.Int.mul(x, I.Int.mul(y, z))), Sized.lemma.wrap_mul_right(s, x, I.Int.mul(y, z))) : {Sized.wrap(s, I.Int.mul(I.Int.mul(x, y), z)) == _ : I.Int}
  %Equal.sym(I.Int, I.Int.mul(I.Int.mul(x, y), z), I.Int.mul(x, I.Int.mul(y, z)), Sized.int.mul_assoc(x, y, z)) : {Sized.wrap(s, _) == Sized.wrap(s, I.Int.mul(x, I.Int.mul(y, z))) : I.Int}
  {==}

law Sized.fact.mul_left_comm:
  for +s: Size
  for +x: I.Int
  for +y: I.Int
  for +z: I.Int
  {Sized.mul(s, x, Sized.mul(s, y, z)) == Sized.mul(s, y, Sized.mul(s, x, z)) : I.Int}

def Sized.fact.mul_left_comm(s, x, y, z):
  %Equal.sym(I.Int, Sized.mul(s, y, z), Sized.wrap(s, I.Int.mul(y, z)), Sized.lemma.mul_is_wrap(s, y, z)) : {Sized.mul(s, x, _) == Sized.mul(s, y, Sized.mul(s, x, z)) : I.Int}
  %Equal.sym(I.Int, Sized.mul(s, x, z), Sized.wrap(s, I.Int.mul(x, z)), Sized.lemma.mul_is_wrap(s, x, z)) : {Sized.mul(s, x, Sized.wrap(s, I.Int.mul(y, z))) == Sized.mul(s, y, _) : I.Int}
  %Equal.sym(I.Int, Sized.mul(s, x, Sized.wrap(s, I.Int.mul(y, z))), Sized.wrap(s, I.Int.mul(x, Sized.wrap(s, I.Int.mul(y, z)))), Sized.lemma.mul_is_wrap(s, x, Sized.wrap(s, I.Int.mul(y, z)))) : {_ == Sized.mul(s, y, Sized.wrap(s, I.Int.mul(x, z))) : I.Int}
  %Equal.sym(I.Int, Sized.mul(s, y, Sized.wrap(s, I.Int.mul(x, z))), Sized.wrap(s, I.Int.mul(y, Sized.wrap(s, I.Int.mul(x, z)))), Sized.lemma.mul_is_wrap(s, y, Sized.wrap(s, I.Int.mul(x, z)))) : {Sized.wrap(s, I.Int.mul(x, Sized.wrap(s, I.Int.mul(y, z)))) == _ : I.Int}
  %Equal.sym(I.Int, Sized.wrap(s, I.Int.mul(x, Sized.wrap(s, I.Int.mul(y, z)))), Sized.wrap(s, I.Int.mul(x, I.Int.mul(y, z))), Sized.lemma.wrap_mul_right(s, x, I.Int.mul(y, z))) : {_ == Sized.wrap(s, I.Int.mul(y, Sized.wrap(s, I.Int.mul(x, z)))) : I.Int}
  %Equal.sym(I.Int, Sized.wrap(s, I.Int.mul(y, Sized.wrap(s, I.Int.mul(x, z)))), Sized.wrap(s, I.Int.mul(y, I.Int.mul(x, z))), Sized.lemma.wrap_mul_right(s, y, I.Int.mul(x, z))) : {Sized.wrap(s, I.Int.mul(x, I.Int.mul(y, z))) == _ : I.Int}
  %Sized.int.mul_assoc(x, y, z) : {Sized.wrap(s, _) == Sized.wrap(s, I.Int.mul(y, I.Int.mul(x, z))) : I.Int}
  %Sized.int.mul_assoc(y, x, z) : {Sized.wrap(s, I.Int.mul(I.Int.mul(x, y), z)) == Sized.wrap(s, _) : I.Int}
  %Equal.sym(I.Int, I.Int.mul(x, y), I.Int.mul(y, x), Sized.int.mul_comm(x, y)) : {Sized.wrap(s, I.Int.mul(_, z)) == Sized.wrap(s, I.Int.mul(I.Int.mul(y, x), z)) : I.Int}
  {==}

law Sized.fact.mul_add:
  for +s: Size
  for +x: I.Int
  for +y: I.Int
  for +z: I.Int
  {Sized.mul(s, x, Sized.add(s, y, z)) == Sized.add(s, Sized.mul(s, x, y), Sized.mul(s, x, z)) : I.Int}

def Sized.fact.mul_add(s, x, y, z):
  %Equal.sym(I.Int, Sized.mul(s, x, y), Sized.wrap(s, I.Int.mul(x, y)), Sized.lemma.mul_is_wrap(s, x, y)) : {Sized.mul(s, x, Sized.add(s, y, z)) == Sized.add(s, _, Sized.mul(s, x, z)) : I.Int}
  %Equal.sym(I.Int, Sized.mul(s, x, z), Sized.wrap(s, I.Int.mul(x, z)), Sized.lemma.mul_is_wrap(s, x, z)) : {Sized.mul(s, x, Sized.add(s, y, z)) == Sized.add(s, Sized.wrap(s, I.Int.mul(x, y)), _) : I.Int}
  %Equal.sym(I.Int, Sized.mul(s, x, Sized.add(s, y, z)), Sized.wrap(s, I.Int.mul(x, Sized.add(s, y, z))), Sized.lemma.mul_is_wrap(s, x, Sized.add(s, y, z))) : {_ == Sized.add(s, Sized.wrap(s, I.Int.mul(x, y)), Sized.wrap(s, I.Int.mul(x, z))) : I.Int}
  %Equal.sym(I.Int, Sized.wrap(s, I.Int.mul(x, Sized.wrap(s, I.Int.add(y, z)))), Sized.wrap(s, I.Int.mul(x, I.Int.add(y, z))), Sized.lemma.wrap_mul_right(s, x, I.Int.add(y, z))) : {_ == Sized.wrap(s, I.Int.add(Sized.wrap(s, I.Int.mul(x, y)), Sized.wrap(s, I.Int.mul(x, z)))) : I.Int}
  %Equal.sym(I.Int, Sized.wrap(s, I.Int.add(Sized.wrap(s, I.Int.mul(x, y)), Sized.wrap(s, I.Int.mul(x, z)))), Sized.wrap(s, I.Int.add(I.Int.mul(x, y), Sized.wrap(s, I.Int.mul(x, z)))), Sized.lemma.wrap_add_left(s, I.Int.mul(x, y), Sized.wrap(s, I.Int.mul(x, z)))) : {Sized.wrap(s, I.Int.mul(x, I.Int.add(y, z))) == _ : I.Int}
  %Equal.sym(I.Int, Sized.wrap(s, I.Int.add(I.Int.mul(x, y), Sized.wrap(s, I.Int.mul(x, z)))), Sized.wrap(s, I.Int.add(I.Int.mul(x, y), I.Int.mul(x, z))), Sized.lemma.wrap_add_right(s, I.Int.mul(x, y), I.Int.mul(x, z))) : {Sized.wrap(s, I.Int.mul(x, I.Int.add(y, z))) == _ : I.Int}
  %Equal.sym(I.Int, I.Int.mul(x, I.Int.add(y, z)), I.Int.add(I.Int.mul(x, y), I.Int.mul(x, z)), Sized.int.mul_add(x, y, z)) : {Sized.wrap(s, _) == Sized.wrap(s, I.Int.add(I.Int.mul(x, y), I.Int.mul(x, z))) : I.Int}
  {==}

# --- when the exact answer is a value of the size, it is the answer ----------------

law Sized.lemma.add_exact:
  for +s: Size
  for +x: I.Int
  for +y: I.Int
  for h: {Sized.in_range(s, I.Int.add(x, y)) == True{} : Bool}
  {Sized.add(s, x, y) == I.Int.add(x, y) : I.Int}

def Sized.lemma.add_exact(s, x, y, h):
  Sized.lemma.wrap_exact(s, I.Int.add(x, y), h)

law Sized.lemma.sub_exact:
  for +s: Size
  for +x: I.Int
  for +y: I.Int
  for h: {Sized.in_range(s, I.Int.sub(x, y)) == True{} : Bool}
  {Sized.sub(s, x, y) == I.Int.sub(x, y) : I.Int}

def Sized.lemma.sub_exact(s, x, y, h):
  Sized.lemma.wrap_exact(s, I.Int.sub(x, y), h)

law Sized.lemma.div_exact:
  for +s: Size
  for +x: I.Int
  for +y: I.Int
  for h: {Sized.in_range(s, I.Int.div_trunc(x, y)) == True{} : Bool}
  {Sized.div(s, x, y) == I.Int.div_trunc(x, y) : I.Int}

def Sized.lemma.div_exact(s, x, y, h):
  Sized.lemma.wrap_exact(s, I.Int.div_trunc(x, y), h)

law Sized.lemma.mul_exact:
  for +s: Size
  for +x: I.Int
  for +y: I.Int
  for h: {Sized.in_range(s, I.Int.mul(x, y)) == True{} : Bool}
  {Sized.mul(s, x, y) == I.Int.mul(x, y) : I.Int}

def Sized.lemma.mul_exact(s, x, y, h):
  %Equal.sym(I.Int, Sized.mul(s, x, y), Sized.wrap(s, I.Int.mul(x, y)), Sized.lemma.mul_is_wrap(s, x, y)) : {_ == I.Int.mul(x, y) : I.Int}
  Sized.lemma.wrap_exact(s, I.Int.mul(x, y), h)

law Sized.lemma.neg_exact:
  for +s: Size
  for +x: I.Int
  for h: {Sized.in_range(s, I.Int.neg(x)) == True{} : Bool}
  {Sized.neg(s, x) == I.Int.neg(x) : I.Int}

def Sized.lemma.neg_exact(s, x, h):
  Sized.lemma.wrap_exact(s, I.Int.neg(x), h)

law Sized.lemma.add_sub_exact:
  for +s: Size
  for +x: I.Int
  for +y: I.Int
  for h: {Sized.in_range(s, x) == True{} : Bool}
  {Sized.sub(s, Sized.add(s, x, y), y) == x : I.Int}

def Sized.lemma.add_sub_exact(s, x, y, h):
  Equal.trans(I.Int, Sized.sub(s, Sized.add(s, x, y), y), Sized.wrap(s, x), x, Sized.lemma.add_sub(s, x, y), Sized.lemma.wrap_exact(s, x, h))

# --- the smallest and the largest value --------------------------------------------

law Sized.lemma.max_in_range:
  for +s: Size
  {Sized.in_range(s, Sized.max(s)) == True{} : Bool}

def Sized.lemma.max_in_range(s):
  Sized.among.in_range(s, I.IntPos{Sized.last(s)}, N.Nat.lemma.le_self(Sized.last(s)))

law Sized.min.among:
  for signed: Bool
  for +last: Nat
  {Sized.among(signed, last, Sized.min.if(signed, last)) == True{} : Bool}

def Sized.min.among(signed, last):
  match signed:
    case True{}: N.Nat.lemma.le_self(last)
    case False{}: N.Nat.lemma.zero_le(last)

law Sized.lemma.min_in_range:
  for +s: Size
  {Sized.in_range(s, Sized.min(s)) == True{} : Bool}

def Sized.lemma.min_in_range(s):
  Sized.among.in_range(s, Sized.min(s), Sized.min.among(Sized.signed(s), Sized.last(s)))

law Sized.max.up.if:
  for signed: Bool
  for +last: Nat
  {Sized.up.if(True{}, signed, last, last) == Sized.min.if(signed, last) : I.Int}

def Sized.max.up.if(signed, last):
  match signed:
    case True{}: {==}
    case False{}: {==}

law Sized.max.up:
  for signed: Bool
  for +last: Nat
  {Sized.up(signed, last, I.IntPos{last}) == Sized.min.if(signed, last) : I.Int}

def Sized.max.up(signed, last):
  %Equal.sym(Bool, Nat.is_eq(last, last), True{}, N.Nat.lemma.eq_self(last)) : {Sized.up.if(_, signed, last, last) == Sized.min.if(signed, last) : I.Int}
  Sized.max.up.if(signed, last)

# One more than the largest value is the smallest.
law Sized.lemma.max_add_one:
  for +s: Size
  {Sized.add(s, Sized.max(s), I.IntPos{1n}) == Sized.min(s) : I.Int}

def Sized.lemma.max_add_one(s):
  %Equal.sym(I.Int, Sized.wrap(s, I.Int.add(I.IntPos{Sized.last(s)}, I.IntPos{1n})), Sized.turned(Sized.signed(s), Sized.last(s), I.Int.add(I.IntPos{Sized.last(s)}, I.IntPos{1n})), Sized.wrap.is(s, I.Int.add(I.IntPos{Sized.last(s)}, I.IntPos{1n}))) : {_ == Sized.min(s) : I.Int}
  %Equal.sym(I.Int, Sized.turned(Sized.signed(s), Sized.last(s), I.Int.add(I.IntPos{Sized.last(s)}, I.IntPos{1n})), Sized.up(Sized.signed(s), Sized.last(s), Sized.turned(Sized.signed(s), Sized.last(s), I.IntPos{Sized.last(s)})), Sized.turned.up(Sized.signed(s), Sized.last(s), I.IntPos{Sized.last(s)})) : {_ == Sized.min(s) : I.Int}
  %Equal.sym(I.Int, Sized.turned(Sized.signed(s), Sized.last(s), I.IntPos{Sized.last(s)}), I.IntPos{Sized.last(s)}, Sized.turned.self(Sized.signed(s), Sized.last(s), I.IntPos{Sized.last(s)}, N.Nat.lemma.le_self(Sized.last(s)))) : {Sized.up(Sized.signed(s), Sized.last(s), _) == Sized.min(s) : I.Int}
  Sized.max.up(Sized.signed(s), Sized.last(s))

# --- sums of numbers within limits ----------------------------------------------

law Sized.room.digit.rest:
  for +a: Nat
  for +b: Nat
  for +most: Nat
  for +d: Nat
  for +k: Nat
  for ih: {Nat.is_le(Nat.add(k, Nat.add(a, b)), most) == True{} : Bool}
  {Nat.is_le(Nat.add(Nat.mul(Nat.add(a, b), 10n), Nat.add(Nat.mul(k, 10n), d)), Nat.add(Nat.mul(most, 10n), d)) == True{} : Bool}

def Sized.room.digit.rest(a, b, most, d, k, ih):
  %Equal.sym(Nat, Nat.add(Nat.mul(Nat.add(a, b), 10n), Nat.add(Nat.mul(k, 10n), d)), Nat.add(Nat.mul(k, 10n), Nat.add(Nat.mul(Nat.add(a, b), 10n), d)), N.Nat.fact.add_left_comm(Nat.mul(Nat.add(a, b), 10n), Nat.mul(k, 10n), d)) : {Nat.is_le(_, Nat.add(Nat.mul(most, 10n), d)) == True{} : Bool}
  %N.Nat.lemma.add_assoc(Nat.mul(k, 10n), Nat.mul(Nat.add(a, b), 10n), d) : {Nat.is_le(_, Nat.add(Nat.mul(most, 10n), d)) == True{} : Bool}
  %N.Nat.fact.add_mul(k, Nat.add(a, b), 10n) : {Nat.is_le(Nat.add(_, d), Nat.add(Nat.mul(most, 10n), d)) == True{} : Bool}
  Sized.nat.add_le_add(Nat.mul(Nat.add(k, Nat.add(a, b)), 10n), Nat.mul(most, 10n), d, d, Sized.nat.mul_le(Nat.add(k, Nat.add(a, b)), most, 10n, ih), N.Nat.lemma.le_self(d))

# One digit of a sum: a tens and p, b tens and q, and c are `most` tens and d at most when k tens are carried.
law Sized.room.digit:
  for +c: Nat
  for +p: Nat
  for +q: Nat
  for +a: Nat
  for +b: Nat
  for +most: Nat
  for +d: Nat
  for +k: Nat
  for h: {Nat.is_le(Nat.add(c, Nat.add(p, q)), Nat.add(Nat.mul(k, 10n), d)) == True{} : Bool}
  for ih: {Nat.is_le(Nat.add(k, Nat.add(a, b)), most) == True{} : Bool}
  {Nat.is_le(Nat.add(c, Nat.add(Nat.add(Nat.mul(a, 10n), p), Nat.add(Nat.mul(b, 10n), q))), Nat.add(Nat.mul(most, 10n), d)) == True{} : Bool}

def Sized.room.digit(c, p, q, a, b, most, d, k, h, ih):
  %Equal.sym(Nat, Nat.add(Nat.add(Nat.mul(a, 10n), p), Nat.add(Nat.mul(b, 10n), q)), Nat.add(Nat.mul(a, 10n), Nat.add(p, Nat.add(Nat.mul(b, 10n), q))), N.Nat.lemma.add_assoc(Nat.mul(a, 10n), p, Nat.add(Nat.mul(b, 10n), q))) : {Nat.is_le(Nat.add(c, _), Nat.add(Nat.mul(most, 10n), d)) == True{} : Bool}
  %Equal.sym(Nat, Nat.add(p, Nat.add(Nat.mul(b, 10n), q)), Nat.add(Nat.mul(b, 10n), Nat.add(p, q)), N.Nat.fact.add_left_comm(p, Nat.mul(b, 10n), q)) : {Nat.is_le(Nat.add(c, Nat.add(Nat.mul(a, 10n), _)), Nat.add(Nat.mul(most, 10n), d)) == True{} : Bool}
  %Equal.sym(Nat, Nat.add(c, Nat.add(Nat.mul(a, 10n), Nat.add(Nat.mul(b, 10n), Nat.add(p, q)))), Nat.add(Nat.mul(a, 10n), Nat.add(c, Nat.add(Nat.mul(b, 10n), Nat.add(p, q)))), N.Nat.fact.add_left_comm(c, Nat.mul(a, 10n), Nat.add(Nat.mul(b, 10n), Nat.add(p, q)))) : {Nat.is_le(_, Nat.add(Nat.mul(most, 10n), d)) == True{} : Bool}
  %Equal.sym(Nat, Nat.add(c, Nat.add(Nat.mul(b, 10n), Nat.add(p, q))), Nat.add(Nat.mul(b, 10n), Nat.add(c, Nat.add(p, q))), N.Nat.fact.add_left_comm(c, Nat.mul(b, 10n), Nat.add(p, q))) : {Nat.is_le(Nat.add(Nat.mul(a, 10n), _), Nat.add(Nat.mul(most, 10n), d)) == True{} : Bool}
  %N.Nat.lemma.add_assoc(Nat.mul(a, 10n), Nat.mul(b, 10n), Nat.add(c, Nat.add(p, q))) : {Nat.is_le(_, Nat.add(Nat.mul(most, 10n), d)) == True{} : Bool}
  %N.Nat.fact.add_mul(a, b, 10n) : {Nat.is_le(Nat.add(_, Nat.add(c, Nat.add(p, q))), Nat.add(Nat.mul(most, 10n), d)) == True{} : Bool}
  N.Nat.lemma.le_trans(Nat.add(Nat.mul(Nat.add(a, b), 10n), Nat.add(c, Nat.add(p, q))), Nat.add(Nat.mul(Nat.add(a, b), 10n), Nat.add(Nat.mul(k, 10n), d)), Nat.add(Nat.mul(most, 10n), d), Sized.nat.add_le(Nat.mul(Nat.add(a, b), 10n), Nat.add(c, Nat.add(p, q)), Nat.add(Nat.mul(k, 10n), d), h), Sized.room.digit.rest(a, b, most, d, k, ih))

law Sized.value.split:
  for ds: List<&2, Nat>
  {Sized.value(ds) == Nat.add(Nat.mul(Sized.value(Sized.tail(ds)), 10n), Sized.head(ds)) : Nat}

def Sized.value.split(ds):
  match ds:
    case Nil{}: {==}
    case Con{d, rest}: {==}

law Sized.value.zero:
  for ds: List<&2, Nat>
  for +h: {Sized.are_zero(ds) == True{} : Bool}
  {Sized.value(ds) == 0n : Nat}

def Sized.value.zero(ds, h):
  match ds:
    case Nil{}: {==}
    case Con{+d, +rest}:
      %Equal.sym(Nat, Sized.value(rest), 0n, Sized.value.zero(rest, Sized.bool.and_right(Nat.is_eq(d, 0n), Sized.are_zero(rest), h))) : {Nat.add(Nat.mul(_, 10n), d) == 0n : Nat}
      %Equal.sym(Nat, d, 0n, Sized.nat.eq_of_is_eq(d, 0n, Sized.bool.and_left(Nat.is_eq(d, 0n), Sized.are_zero(rest), h))) : {Nat.add(Nat.mul(0n, 10n), _) == 0n : Nat}
      {==}

law Sized.room.sound:
  for most: List<&2, Nat>
  for +a: List<&2, Nat>
  for +b: List<&2, Nat>
  for +c: Nat
  for +h: {Sized.room(most, a, b, c) == True{} : Bool}
  {Nat.is_le(Nat.add(c, Nat.add(Sized.value(a), Sized.value(b))), Sized.value(most)) == True{} : Bool}

def Sized.room.sound(most, a, b, c, h):
  match most:
    case Nil{}:
      %Equal.sym(Nat, Sized.value(a), 0n, Sized.value.zero(a, Sized.bool.and_left(Sized.are_zero(a), Sized.are_zero(b), Sized.bool.and_right(Nat.is_eq(c, 0n), Bool.and(Sized.are_zero(a), Sized.are_zero(b)), h)))) : {Nat.is_le(Nat.add(c, Nat.add(_, Sized.value(b))), 0n) == True{} : Bool}
      %Equal.sym(Nat, Sized.value(b), 0n, Sized.value.zero(b, Sized.bool.and_right(Sized.are_zero(a), Sized.are_zero(b), Sized.bool.and_right(Nat.is_eq(c, 0n), Bool.and(Sized.are_zero(a), Sized.are_zero(b)), h)))) : {Nat.is_le(Nat.add(c, Nat.add(0n, _)), 0n) == True{} : Bool}
      %Equal.sym(Nat, c, 0n, Sized.nat.eq_of_is_eq(c, 0n, Sized.bool.and_left(Nat.is_eq(c, 0n), Bool.and(Sized.are_zero(a), Sized.are_zero(b)), h))) : {Nat.is_le(Nat.add(_, 0n), 0n) == True{} : Bool}
      {==}
    case Con{+d, +rest}:
      %Equal.sym(Nat, Sized.value(a), Nat.add(Nat.mul(Sized.value(Sized.tail(a)), 10n), Sized.head(a)), Sized.value.split(a)) : {Nat.is_le(Nat.add(c, Nat.add(_, Sized.value(b))), Nat.add(Nat.mul(Sized.value(rest), 10n), d)) == True{} : Bool}
      %Equal.sym(Nat, Sized.value(b), Nat.add(Nat.mul(Sized.value(Sized.tail(b)), 10n), Sized.head(b)), Sized.value.split(b)) : {Nat.is_le(Nat.add(c, Nat.add(Nat.add(Nat.mul(Sized.value(Sized.tail(a)), 10n), Sized.head(a)), _)), Nat.add(Nat.mul(Sized.value(rest), 10n), d)) == True{} : Bool}
      Sized.room.digit(c, Sized.head(a), Sized.head(b), Sized.value(Sized.tail(a)), Sized.value(Sized.tail(b)), Sized.value(rest), d, Sized.room.carry(d, Nat.add(c, Nat.add(Sized.head(a), Sized.head(b)))), Sized.bool.and_left(Sized.room.step(d, Nat.add(c, Nat.add(Sized.head(a), Sized.head(b))), Sized.room.carry(d, Nat.add(c, Nat.add(Sized.head(a), Sized.head(b))))), Sized.room(rest, Sized.tail(a), Sized.tail(b), Sized.room.carry(d, Nat.add(c, Nat.add(Sized.head(a), Sized.head(b))))), h), Sized.room.sound(rest, Sized.tail(a), Sized.tail(b), Sized.room.carry(d, Nat.add(c, Nat.add(Sized.head(a), Sized.head(b)))), Sized.bool.and_right(Sized.room.step(d, Nat.add(c, Nat.add(Sized.head(a), Sized.head(b))), Sized.room.carry(d, Nat.add(c, Nat.add(Sized.head(a), Sized.head(b))))), Sized.room(rest, Sized.tail(a), Sized.tail(b), Sized.room.carry(d, Nat.add(c, Nat.add(Sized.head(a), Sized.head(b))))), h)))

law Sized.at_most.sound:
  for n: Nat
  for +text: String
  for h: {Sized.at_most.nat(n, text) == True{} : Bool}
  {Nat.is_le(n, Sized.value(Sized.digits(text))) == True{} : Bool}

def Sized.at_most.sound(n, text, h):
  match n:
    case 0n: N.Nat.lemma.zero_le(Sized.value(Sized.digits(text)))
    case 1n++p: Sized.under.sound(Sized.digits(text), 1n+p, False{}, h)

law Sized.fits.of_le:
  for +s: Size
  for +n: Nat
  for h: {Nat.is_le(n, Sized.last(s)) == True{} : Bool}
  {Sized.fits(s, n) == True{} : Bool}

def Sized.fits.of_le(s, n, h):
  %Equal.sym(Bool, Sized.fits(s, n), Nat.is_le(n, Sized.last(s)), Sized.fits_is_le(s, n)) : {_ == True{} : Bool}
  h

# A number less than one that fits, fits.
law Sized.lemma.fits_less:
  for +s: Size
  for +a: Nat
  for +b: Nat
  for h: {Nat.is_le(a, b) == True{} : Bool}
  for fits: {Sized.fits(s, b) == True{} : Bool}
  {Sized.fits(s, a) == True{} : Bool}

def Sized.lemma.fits_less(s, a, b, h, fits):
  Sized.fits.of_le(s, a, N.Nat.lemma.le_trans(a, b, Sized.last(s), h, Sized.fits.le(s, b, fits)))

# The sum of two numbers within limits fits when the sum of the limits does.
law Sized.lemma.fits_sum:
  for +s: Size
  for +a: Nat
  for +b: Nat
  for +x: String
  for +y: String
  for ha: {Sized.at_most.nat(a, x) == True{} : Bool}
  for hb: {Sized.at_most.nat(b, y) == True{} : Bool}
  for room: {Sized.sum_fits(s, x, y) == True{} : Bool}
  {Sized.fits(s, Nat.add(a, b)) == True{} : Bool}

def Sized.lemma.fits_sum(s, a, b, x, y, ha, hb, room):
  Sized.fits.of_le(s, Nat.add(a, b), N.Nat.lemma.le_trans(Nat.add(a, b), Nat.add(Sized.value(Sized.digits(x)), Sized.value(Sized.digits(y))), Sized.last(s), Sized.nat.add_le_add(a, Sized.value(Sized.digits(x)), b, Sized.value(Sized.digits(y)), Sized.at_most.sound(a, x, ha), Sized.at_most.sound(b, y, hb)), Sized.room.sound(Sized.digits(Sized.last.text(s)), Sized.digits(x), Sized.digits(y), 0n, room)))

law Sized.among.nat_sub.pick:
  for lt: Bool
  for +last: Nat
  for +a: Nat
  for +b: Nat
  for ha: {Nat.is_le(a, last) == True{} : Bool}
  for hb: {Nat.is_le(b, last) == True{} : Bool}
  {Sized.among(True{}, last, I.Int.nat_sub.pick(lt, a, b)) == True{} : Bool}

def Sized.among.nat_sub.pick(lt, last, a, b, ha, hb):
  match lt:
    case True{}: N.Nat.lemma.le_trans(Nat.sub(Nat.sub(b, a), 1n), Nat.sub(b, a), last, N.Nat.lemma.sub_le(Nat.sub(b, a), 1n), N.Nat.lemma.le_trans(Nat.sub(b, a), b, last, N.Nat.lemma.sub_le(b, a), hb))
    case False{}: N.Nat.lemma.le_trans(Nat.sub(a, b), a, last, N.Nat.lemma.sub_le(a, b), ha)

law Sized.among.of_neg:
  for signed: Bool
  for k: Nat
  for +last: Nat
  for yes: {signed == True{} : Bool}
  for h: {Nat.is_le(k, last) == True{} : Bool}
  {Sized.among(signed, last, I.Int.neg(I.IntPos{k})) == True{} : Bool}

def Sized.among.of_neg(signed, k, last, yes, h):
  match signed k:
    case False{} 0n: h
    case True{} 0n: h
    case False{} 1n+j: yes
    case True{} 1n++j: N.Nat.lemma.le_trans(j, 1n+j, last, N.Nat.lemma.le_succ(j, j, N.Nat.lemma.le_self(j)), h)

# How far a number is from 0.
def Sized.size_of(x: I.Int) -> Nat:
  match x:
    case I.IntPos{n}: n
    case I.IntNeg{n}: 1n+n

law Sized.within.sound:
  for x: I.Int
  for +text: String
  for h: {Sized.within(x, text) == True{} : Bool}
  {Nat.is_le(Sized.size_of(x), Sized.value(Sized.digits(text))) == True{} : Bool}

def Sized.within.sound(x, text, h):
  match x:
    case I.IntPos{n}: Sized.at_most.sound(n, text, h)
    case I.IntNeg{n}: Sized.at_most.sound(1n+n, text, h)

law Sized.among.sum.left:
  for +a: Nat
  for +b: Nat
  for +last: Nat
  for h: {Nat.is_le(Nat.add(a, b), last) == True{} : Bool}
  {Nat.is_le(a, last) == True{} : Bool}

def Sized.among.sum.left(a, b, last, h):
  N.Nat.lemma.le_trans(a, Nat.add(a, b), last, N.Nat.lemma.le_add_right(a, b), h)

law Sized.among.sum.right:
  for +a: Nat
  for +b: Nat
  for +last: Nat
  for h: {Nat.is_le(Nat.add(a, b), last) == True{} : Bool}
  {Nat.is_le(b, last) == True{} : Bool}

def Sized.among.sum.right(a, b, last, h):
  N.Nat.lemma.le_trans(b, Nat.add(a, b), last, N.Nat.lemma.le_add_left(b, a), h)

law Sized.among.less_one:
  for +a: Nat
  for +last: Nat
  for h: {Nat.is_le(1n+a, last) == True{} : Bool}
  {Nat.is_le(a, last) == True{} : Bool}

def Sized.among.less_one(a, last, h):
  N.Nat.lemma.le_trans(a, 1n+a, last, N.Nat.lemma.le_succ(a, a, N.Nat.lemma.le_self(a)), h)

law Sized.among.sum.negs:
  for +a: Nat
  for +b: Nat
  for +last: Nat
  for h: {Nat.is_le(Nat.add(1n+a, 1n+b), last) == True{} : Bool}
  {Nat.is_le(2n+Nat.add(a, b), last) == True{} : Bool}

def Sized.among.sum.negs(a, b, last, h):
  %N.Nat.lemma.add_succ(a, b) : {Nat.is_le(1n+_, last) == True{} : Bool}
  h

law Sized.among.sum:
  for x: I.Int
  for y: I.Int
  for +last: Nat
  for +h: {Nat.is_le(Nat.add(Sized.size_of(x), Sized.size_of(y)), last) == True{} : Bool}
  {Sized.among(True{}, last, I.Int.add(x, y)) == True{} : Bool}

def Sized.among.sum(x, y, last, h):
  match x y:
    case I.IntPos{+a} I.IntPos{+b}:
      %N.Nat.lemma.add_comm(a, b) : {Nat.is_le(_, last) == True{} : Bool}
      h
    case I.IntNeg{+a} I.IntNeg{+b}:
      Sized.among.less_one(1n+Nat.add(a, b), last, Sized.among.sum.negs(a, b, last, h))
    case I.IntPos{+a} I.IntNeg{+b}: Sized.among.nat_sub.pick(Nat.is_lt(a, 1n+b), last, a, 1n+b, Sized.among.sum.left(a, 1n+b, last, h), Sized.among.sum.right(a, 1n+b, last, h))
    case I.IntNeg{+a} I.IntPos{+b}: Sized.among.nat_sub.pick(Nat.is_lt(b, 1n+a), last, b, 1n+a, Sized.among.sum.right(1n+a, b, last, h), Sized.among.sum.left(1n+a, b, last, h))

law Sized.among.signed:
  for signed: Bool
  for +last: Nat
  for v: I.Int
  for yes: {signed == True{} : Bool}
  for h: {Sized.among(True{}, last, v) == True{} : Bool}
  {Sized.among(signed, last, v) == True{} : Bool}

def Sized.among.signed(signed, last, v, yes, h):
  match signed:
    case True{}: h
    case False{}:
      %yes : {Sized.among(False{}, last, v) == Bool.pick(Bool, _, True{}, Sized.among(False{}, last, v)) : Bool}
      {==}

# x + y is a value of a signed size when both are within limits whose sum fits: Sized.lemma.add_exact takes this fact.
law Sized.lemma.sum_in_range:
  for +s: Size
  for +x: I.Int
  for +y: I.Int
  for +a: String
  for +b: String
  for yes: {Sized.signed(s) == True{} : Bool}
  for hx: {Sized.within(x, a) == True{} : Bool}
  for hy: {Sized.within(y, b) == True{} : Bool}
  for room: {Sized.sum_fits(s, a, b) == True{} : Bool}
  {Sized.in_range(s, I.Int.add(x, y)) == True{} : Bool}

def Sized.lemma.sum_in_range(s, x, y, a, b, yes, hx, hy, room):
  Sized.among.in_range(s, I.Int.add(x, y), Sized.among.signed(Sized.signed(s), Sized.last(s), I.Int.add(x, y), yes, Sized.among.sum(x, y, Sized.last(s), N.Nat.lemma.le_trans(Nat.add(Sized.size_of(x), Sized.size_of(y)), Nat.add(Sized.value(Sized.digits(a)), Sized.value(Sized.digits(b))), Sized.last(s), Sized.nat.add_le_add(Sized.size_of(x), Sized.value(Sized.digits(a)), Sized.size_of(y), Sized.value(Sized.digits(b)), Sized.within.sound(x, a, hx), Sized.within.sound(y, b, hy)), Sized.room.sound(Sized.digits(Sized.last.text(s)), Sized.digits(a), Sized.digits(b), 0n, room)))))

# --- division and remainder ----------------------------------------------------

law Sized.among.neg_less:
  for signed: Bool
  for +last: Nat
  for k: Nat
  for +a: Nat
  for hk: {Nat.is_le(k, 1n+a) == True{} : Bool}
  for h: {Sized.among(signed, last, I.IntNeg{a}) == True{} : Bool}
  {Sized.among(signed, last, I.Int.neg(I.IntPos{k})) == True{} : Bool}

def Sized.among.neg_less(signed, last, k, a, hk, h):
  match signed k:
    case _ 0n: N.Nat.lemma.zero_le(last)
    case True{} 1n++j: N.Nat.lemma.le_trans(j, a, last, hk, h)
    case False{} 1n+j: h

law Sized.among.less:
  for signed: Bool
  for +last: Nat
  for +k: Nat
  for +a: Nat
  for hk: {Nat.is_le(k, a) == True{} : Bool}
  for h: {Sized.among(signed, last, I.IntPos{a}) == True{} : Bool}
  {Sized.among(signed, last, I.IntPos{k}) == True{} : Bool}

def Sized.among.less(signed, last, k, a, hk, h):
  N.Nat.lemma.le_trans(k, a, last, hk, h)

law Sized.among.rem:
  for signed: Bool
  for +last: Nat
  for x: I.Int
  for y: I.Int
  for h: {Sized.among(signed, last, x) == True{} : Bool}
  {Sized.among(signed, last, I.Int.rem(x, y)) == True{} : Bool}

def Sized.among.rem(signed, last, x, y, h):
  match x y:
    case I.IntPos{+a} I.IntPos{+b}: Sized.among.less(signed, last, Nat.mod(a, b), a, N.Nat.lemma.mod_le(a, b), h)
    case I.IntPos{+a} I.IntNeg{+b}: Sized.among.less(signed, last, Nat.mod(a, 1n+b), a, N.Nat.lemma.mod_le(a, 1n+b), h)
    case I.IntNeg{+a} I.IntPos{+b}: Sized.among.neg_less(signed, last, Nat.mod(1n+a, b), a, N.Nat.lemma.mod_le(1n+a, b), h)
    case I.IntNeg{+a} I.IntNeg{+b}: Sized.among.neg_less(signed, last, Nat.mod(1n+a, 1n+b), a, N.Nat.lemma.mod_le(1n+a, 1n+b), h)

# Int.rem never leaves the size, so it needs no wrapping.
law Sized.lemma.rem_in_range:
  for +s: Size
  for +x: I.Int
  for +y: I.Int
  for h: {Sized.in_range(s, x) == True{} : Bool}
  {Sized.in_range(s, I.Int.rem(x, y)) == True{} : Bool}

def Sized.lemma.rem_in_range(s, x, y, h):
  Sized.among.in_range(s, I.Int.rem(x, y), Sized.among.rem(Sized.signed(s), Sized.last(s), x, y, Sized.in_range.among(s, x, h)))

law Sized.nat.le_double:
  for +j: Nat
  for +b: Nat
  {Nat.is_le(j, Nat.mul(j, 1n+b)) == True{} : Bool}

def Sized.nat.le_double(j, b):
  %Equal.sym(Nat, Nat.mul(j, 1n+b), Nat.add(j, Nat.mul(j, b)), N.Nat.lemma.mul_succ(j, b)) : {Nat.is_le(j, _) == True{} : Bool}
  N.Nat.lemma.le_add_right(j, Nat.mul(j, b))

law Sized.nat.quotient_less:
  for q: Nat
  for +b: Nat
  for +r: Nat
  for +a: Nat
  for e: {Nat.add(Nat.mul(q, 2n+b), r) == 1n+a : Nat}
  {Nat.is_le(q, a) == True{} : Bool}

def Sized.nat.quotient_less(q, b, r, a, e):
  match q:
    case 0n: N.Nat.lemma.zero_le(a)
    case 1n++j:
      %e : {Nat.is_le(2n+j, _) == True{} : Bool}
      N.Nat.lemma.le_trans(j, Nat.mul(j, 2n+b), Nat.add(Nat.add(b, Nat.mul(j, 2n+b)), r), Sized.nat.le_double(j, 1n+b), N.Nat.lemma.le_trans(Nat.mul(j, 2n+b), Nat.add(b, Nat.mul(j, 2n+b)), Nat.add(Nat.add(b, Nat.mul(j, 2n+b)), r), N.Nat.lemma.le_add_left(Nat.mul(j, 2n+b), b), N.Nat.lemma.le_add_right(Nat.add(b, Nat.mul(j, 2n+b)), r)))

law Sized.among.div:
  for +signed: Bool
  for +last: Nat
  for x: I.Int
  for y: I.Int
  for hx: {Sized.among(signed, last, x) == True{} : Bool}
  for hy: {Sized.among(signed, last, y) == True{} : Bool}
  for not_one: {I.Int.is_eq(y, I.IntNeg{0n}) == False{} : Bool}
  {Sized.among(signed, last, I.Int.div_trunc(x, y)) == True{} : Bool}

def Sized.among.div(signed, last, x, y, hx, hy, not_one):
  match x y:
    case I.IntPos{+a} I.IntPos{+b}: Sized.among.less(signed, last, Nat.div(a, b), a, N.Nat.lemma.div_le(a, b), hx)
    case I.IntNeg{+a} I.IntPos{+b}: Sized.among.neg_less(signed, last, Nat.div(1n+a, b), a, N.Nat.lemma.div_le(1n+a, b), hx)
    case I.IntPos{+a} I.IntNeg{+b}: Sized.among.of_neg(signed, Nat.div(a, 1n+b), last, Sized.bool.and_left(signed, Nat.is_le(b, last), hy), N.Nat.lemma.le_trans(Nat.div(a, 1n+b), a, last, N.Nat.lemma.div_le(a, 1n+b), hx))
    case I.IntNeg{+a} I.IntNeg{0n}:
      %not_one : {Sized.among(signed, last, I.IntPos{Nat.div(1n+a, 1n)}) == Bool.pick(Bool, _, Sized.among(signed, last, I.IntPos{Nat.div(1n+a, 1n)}), True{}) : Bool}
      {==}
    case I.IntNeg{+a} I.IntNeg{1n++c}: N.Nat.lemma.le_trans(Nat.div(1n+a, 2n+c), a, last, Sized.nat.quotient_less(Nat.div(1n+a, 2n+c), c, Nat.mod(1n+a, 2n+c), a, N.Nat.lemma.div_mod(1n+a, 2n+c, {==})), Sized.bool.and_right(signed, Nat.is_le(a, last), hx))

# Only the smallest value over -1 leaves the size: Sized.lemma.div_exact takes this fact.
law Sized.lemma.div_in_range:
  for +s: Size
  for +x: I.Int
  for +y: I.Int
  for hx: {Sized.in_range(s, x) == True{} : Bool}
  for hy: {Sized.in_range(s, y) == True{} : Bool}
  for not_one: {I.Int.is_eq(y, I.IntNeg{0n}) == False{} : Bool}
  {Sized.in_range(s, I.Int.div_trunc(x, y)) == True{} : Bool}

def Sized.lemma.div_in_range(s, x, y, hx, hy, not_one):
  Sized.among.in_range(s, I.Int.div_trunc(x, y), Sized.among.div(Sized.signed(s), Sized.last(s), x, y, Sized.in_range.among(s, x, hx), Sized.in_range.among(s, y, hy), not_one))

law Sized.min.after_max:
  for +last: Nat
  {Sized.turned(True{}, last, I.IntPos{1n+last}) == I.IntNeg{last} : I.Int}

def Sized.min.after_max(last):
  %Equal.sym(I.Int, Sized.turned(True{}, last, I.IntPos{1n+last}), Sized.up(True{}, last, Sized.turned(True{}, last, I.IntPos{last})), Sized.turned.up(True{}, last, I.IntPos{last})) : {_ == I.IntNeg{last} : I.Int}
  %Equal.sym(I.Int, Sized.turned(True{}, last, I.IntPos{last}), I.IntPos{last}, Sized.turned.self(True{}, last, I.IntPos{last}, N.Nat.lemma.le_self(last))) : {Sized.up(True{}, last, _) == I.IntNeg{last} : I.Int}
  Sized.max.up(True{}, last)

law Sized.min.over_minus_one:
  for signed: Bool
  for +last: Nat
  for yes: {signed == True{} : Bool}
  {Sized.turned(signed, last, I.Int.div_trunc(Sized.min.if(signed, last), I.IntNeg{0n})) == Sized.min.if(signed, last) : I.Int}

def Sized.min.over_minus_one(signed, last, yes):
  match signed:
    case True{}:
      %Equal.sym(Nat, Nat.div(1n+last, 1n), 1n+last, N.Nat.lemma.div_one(1n+last)) : {Sized.turned(True{}, last, I.IntPos{_}) == I.IntNeg{last} : I.Int}
      Sized.min.after_max(last)
    case False{}:
      %yes : {Sized.turned(False{}, last, I.Int.div_trunc(I.IntPos{0n}, I.IntNeg{0n})) == Bool.pick(I.Int, _, I.IntPos{0n}, Sized.turned(False{}, last, I.Int.div_trunc(I.IntPos{0n}, I.IntNeg{0n}))) : I.Int}
      {==}

law Sized.lemma.div_min:
  for +s: Size
  for yes: {Sized.signed(s) == True{} : Bool}
  {Sized.div(s, Sized.min(s), I.IntNeg{0n}) == Sized.min(s) : I.Int}

def Sized.lemma.div_min(s, yes):
  %Equal.sym(I.Int, Sized.wrap(s, I.Int.div_trunc(Sized.min(s), I.IntNeg{0n})), Sized.turned(Sized.signed(s), Sized.last(s), I.Int.div_trunc(Sized.min(s), I.IntNeg{0n})), Sized.wrap.is(s, I.Int.div_trunc(Sized.min(s), I.IntNeg{0n}))) : {_ == Sized.min(s) : I.Int}
  Sized.min.over_minus_one(Sized.signed(s), Sized.last(s), yes)

# --- from one size to another ----------------------------------------------------

law Sized.among.wider:
  for from: Bool
  for to: Bool
  for +less: Nat
  for +more: Nat
  for x: I.Int
  for hs: {Bool.or(Bool.not(from), to) == True{} : Bool}
  for hl: {Nat.is_le(less, more) == True{} : Bool}
  for h: {Sized.among(from, less, x) == True{} : Bool}
  {Sized.among(to, more, x) == True{} : Bool}

def Sized.among.wider(from, to, less, more, x, hs, hl, h):
  match from to x:
    case _ _ I.IntPos{+n}: N.Nat.lemma.le_trans(n, less, more, h, hl)
    case True{} True{} I.IntNeg{+n}: N.Nat.lemma.le_trans(n, less, more, h, hl)
    case False{} True{} I.IntNeg{n}:
      %h : {Nat.is_le(n, more) == Bool.pick(Bool, _, True{}, Nat.is_le(n, more)) : Bool}
      {==}
    case True{} False{} I.IntNeg{n}: hs
    case False{} False{} I.IntNeg{n}: h

law Sized.widens.last:
  for +from: Size
  for +to: Size
  for h: {Sized.room(Sized.digits(Sized.last.text(to)), Sized.digits(Sized.last.text(from)), Nil{}, 0n) == True{} : Bool}
  {Nat.is_le(Sized.last(from), Sized.last(to)) == True{} : Bool}

def Sized.widens.last(from, to, h):
  %N.Nat.lemma.add_zero(Sized.last(from)) : {Nat.is_le(_, Sized.last(to)) == True{} : Bool}
  Sized.room.sound(Sized.digits(Sized.last.text(to)), Sized.digits(Sized.last.text(from)), Nil{}, 0n, h)

# A value of a size is one of every wider size, so Sized.wrap to that size keeps it, by Sized.lemma.wrap_exact.
law Sized.lemma.wider_in_range:
  for +from: Size
  for +to: Size
  for +x: I.Int
  for +wider: {Sized.widens(from, to) == True{} : Bool}
  for h: {Sized.in_range(from, x) == True{} : Bool}
  {Sized.in_range(to, x) == True{} : Bool}

def Sized.lemma.wider_in_range(from, to, x, wider, h):
  Sized.among.in_range(to, x, Sized.among.wider(Sized.signed(from), Sized.signed(to), Sized.last(from), Sized.last(to), x, Sized.bool.and_left(Bool.or(Bool.not(Sized.signed(from)), Sized.signed(to)), Sized.room(Sized.digits(Sized.last.text(to)), Sized.digits(Sized.last.text(from)), Nil{}, 0n), wider), Sized.widens.last(from, to, Sized.bool.and_right(Bool.or(Bool.not(Sized.signed(from)), Sized.signed(to)), Sized.room(Sized.digits(Sized.last.text(to)), Sized.digits(Sized.last.text(from)), Nil{}, 0n), wider)), Sized.in_range.among(from, x, h)))

# --- a value known by a limit ---------------------------------------------------

law Sized.nat.le_both:
  for a: Nat
  for b: Nat
  for h1: {Nat.is_le(a, b) == True{} : Bool}
  for h2: {Nat.is_le(b, a) == True{} : Bool}
  {a == b : Nat}

def Sized.nat.le_both(a, b, h1, h2):
  match a b:
    case 0n 0n: {==}
    case 0n 1n+q:
      %h2 : {0n == Bool.pick(Nat, _, 1n+q, 0n) : Nat}
      {==}
    case 1n+p 0n:
      %h1 : {1n+p == Bool.pick(Nat, _, 0n, 1n+p) : Nat}
      {==}
    case 1n++p 1n++q: Equal.cong(Nat, Nat, n => 1n+n, p, q, Sized.nat.le_both(p, q, h1, h2))

law Sized.at_least.split:
  for n: Nat
  for text: String
  for h: {Sized.at_least.nat(n, text) == True{} : Bool}
  {Bool.not(Sized.under(Sized.digits(text), n, True{})) == True{} : Bool}

def Sized.at_least.split(n, text, h):
  match n:
    case 0n: h
    case 1n+p: h

law Sized.at_least.absurd:
  for b: Bool
  for yes: {b == True{} : Bool}
  for no: {Bool.not(b) == True{} : Bool}
  {False{} == True{} : Bool}

def Sized.at_least.absurd(b, yes, no):
  match b:
    case True{}: no
    case False{}: yes

law Sized.at_least.sound.if:
  for +n: Nat
  for +text: String
  for more: Bool
  for is_more: {Nat.is_le(1n+n, Sized.value(Sized.digits(text))) == more : Bool}
  for digits: {Sized.are_digits(Sized.digits(text)) == True{} : Bool}
  for h: {Sized.at_least.nat(n, text) == True{} : Bool}
  {Nat.is_le(Sized.value(Sized.digits(text)), n) == True{} : Bool}

def Sized.at_least.sound.if(n, text, more, is_more, digits, h):
  match more:
    case False{}: Sized.nat.le_of_not_lt(Sized.value(Sized.digits(text)), n, Equal.trans(Bool, Nat.is_lt(n, Sized.value(Sized.digits(text))), Nat.is_le(1n+n, Sized.value(Sized.digits(text))), False{}, Sized.nat.lt_is_le(n, Sized.value(Sized.digits(text))), is_more))
    case True{}:
      %Sized.at_least.absurd(Sized.under(Sized.digits(text), n, True{}), Sized.under.complete(Sized.digits(text), n, True{}, digits, is_more), Sized.at_least.split(n, text, h)) : {Nat.is_le(Sized.value(Sized.digits(text)), n) == Bool.pick(Bool, _, True{}, Nat.is_le(Sized.value(Sized.digits(text)), n)) : Bool}
      {==}

law Sized.at_least.sound:
  for +n: Nat
  for +text: String
  for digits: {Sized.are_digits(Sized.digits(text)) == True{} : Bool}
  for h: {Sized.at_least.nat(n, text) == True{} : Bool}
  {Nat.is_le(Sized.value(Sized.digits(text)), n) == True{} : Bool}

def Sized.at_least.sound(n, text, digits, h):
  Sized.at_least.sound.if(n, text, Nat.is_le(1n+n, Sized.value(Sized.digits(text))), {==}, digits, h)

# The value that is no less than the largest is the largest: from a limit written as text to Sized.lemma.max_add_one.
law Sized.lemma.max_is:
  for +s: Size
  for x: I.Int
  for fits: {Sized.in_range(s, x) == True{} : Bool}
  for h: {Sized.at_least(x, Sized.last.text(s)) == True{} : Bool}
  {x == Sized.max(s) : I.Int}

def Sized.lemma.max_is(s, x, fits, h):
  match x:
    case I.IntPos{+n}: Equal.cong(Nat, I.Int, n => I.IntPos{n}, n, Sized.last(s), Sized.nat.le_both(n, Sized.last(s), Sized.fits.le(s, n, fits), Sized.at_least.sound(n, Sized.last.text(s), Sized.last_is_digits(s), h)))
    case I.IntNeg{n}:
      %h : {I.IntNeg{n} == Bool.pick(I.Int, _, Sized.max(s), I.IntNeg{n}) : I.Int}
      {==}
