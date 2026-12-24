# Defs that take one step for each unit of n: count needs no stack for it, up needs more for each.
import Base

def count(n: Nat, acc: Nat) -> Nat:
  match n:
    case 0n:
      acc
    case 1n+m:
      count(m, 1n+acc)

def up(n: Nat, acc: Nat) -> Nat:
  match n:
    case 0n:
      acc
    case 1n+m:
      1n+up(m, acc)
