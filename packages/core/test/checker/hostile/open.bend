import Base

law open_claim:
  for n: Nat
  {n == 0n : Nat}

def inc_all(xs: List<Nat>) -> List<Nat>:
  List.map(~Nat, ~Nat, ~Nat.double, xs)
