import Base
import ./types.bend as T
import ./proven-ts.bend as P
import ./nat.bend as N
import ./string.bend as S
import ./list.bend as E

import ./unsafe.bend as U
law L.x:
  {0n == 1n : Nat}

def L.x():
  U.forever(0n)
