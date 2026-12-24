import Base
import ./types.bend as T
import ./proven-ts.bend as P
import ./nat.bend as N
import ./string.bend as S
import ./list.bend as E

import ./open.bend as O
law L.x:
  for n: Nat
  {n == 0n : Nat}

def L.x(n):
  O.open_claim(n)
