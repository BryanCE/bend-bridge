import Base
import ./types.bend as T
import ./proven-ts.bend as P
import ./nat.bend as N
import ./string.bend as S
import ./list.bend as E

type Flag is Data:
  Flag{key: String}

law L.x:
  for +f: T.Flag
  {f == f : Flag}

def L.x(f):
  {==}
