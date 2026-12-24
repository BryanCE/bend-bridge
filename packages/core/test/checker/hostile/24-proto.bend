import Base
import ./types.bend as T
import ./proven-ts.bend as P
import ./nat.bend as N
import ./string.bend as S
import ./list.bend as E

def __proto__(n: Nat) -> Nat:
  n

def constructor(n: Nat) -> Nat:
  __proto__(n)

law L.toString:
  {constructor(2n) == 2n : Nat}

def L.toString():
  {==}
