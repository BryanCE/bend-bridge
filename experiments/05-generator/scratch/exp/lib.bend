import Base

type Pt is Data:
  Pt{x: Nat, y: Nat}

def helper.make(x: Nat) -> Pt:
  Pt{x, 0n}

def bendts.map.Nat.from(kvs: List<&2, Sigma<&2, &2, String, _ => Nat>>) -> Map<&2, Nat>:
  Map.from_list(&2, Nat, kvs)
