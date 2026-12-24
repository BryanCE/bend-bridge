import Base
import ./types.bend as T
import ./proven-ts.bend as P
import ./nat.bend as N
import ./string.bend as S
import ./list.bend as E

law L.x:
  {later(0n) == 1n : Nat}

def L.x():
  {==}

def later(n: Nat) -> Nat:
  1n+n
