import Base
import ./types.bend as T
import ./proven-ts.bend as P
import ./nat.bend as N
import ./string.bend as S
import ./list.bend as E

def toString.if(n: Nat) -> Nat:
  n

def constructor.loop(n: Nat) -> Nat:
  toString.if(n)

law L.valueOf:
  {constructor.loop(2n) == 2n : Nat}

def L.valueOf():
  {==}
