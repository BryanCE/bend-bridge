import Base
import ./lib.bend as L

def use(p: L.Pt) -> Nat:
  match p:
    case L.Pt{x, y}: Nat.add(x, y)

def snd_of(r: Map<&2, Nat> & Nat) -> Nat:
  match r:
    case (m2, v): v

def lookup(m: Map<&2, Nat>, k: String) -> Nat:
  snd_of(Map.get(Nat, 0n, m, k))
