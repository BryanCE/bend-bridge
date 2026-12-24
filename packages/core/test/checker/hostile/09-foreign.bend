import Base
import ./types.bend as T
import ./proven-ts.bend as P
import ./nat.bend as N
import ./string.bend as S
import ./list.bend as E

def bad(n: Nat) -> IO(Nat):
  import "x.js"
