import Base
import ./types.bend as T
import ./proven-ts.bend as P
import ./nat.bend as N
import ./string.bend as S
import ./list.bend as E

@unsafe def bad(n: Nat) -> {0n == 1n : Nat}:
  bad(n)

law L.x:
  {0n == 1n : Nat}

def L.x():
  bad(0n)
