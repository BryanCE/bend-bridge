import Base
import ./types.bend as T
import ./proven-ts.bend as P
import ./nat.bend as N
import ./string.bend as S
import ./list.bend as E

law L.a:
  for n: Nat
  {0n == 1n : Nat}

law L.b:
  for n: Nat
  {0n == 1n : Nat}

def L.a(n):
  L.b(n)

def L.b(n):
  L.a(n)
