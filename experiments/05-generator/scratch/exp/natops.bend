import Base

def f_add(a: Nat, b: Nat) -> Nat:
  Nat.add(a, b)

def f_sub(a: Nat, b: Nat) -> Nat:
  Nat.sub(a, b)

def f_lt(a: Nat, b: Nat) -> Bool:
  Nat.is_lt(a, b)

def f_mul(a: Nat, b: Nat) -> Nat:
  Nat.mul(a, b)
