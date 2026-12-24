import Base
import ./types.bend as T
import ./proven-ts.bend as P
import ./nat.bend as N
import ./string.bend as S
import ./list.bend as E

def sel(n: Nat) -> Nat:
  1n+n

law L.x:
  {List.map(~Nat, ~Nat, ~sel, [1n, 2n]) == [2n, 3n] : List<Nat>}

def L.x():
  {==}
