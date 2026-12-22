# bend-bridge List: lemmas about Base's List, each proven for items of any type.
#
# Bend only evaluates: it doesn't know that a list it can't see comes back when
# it is reversed twice. Each List.lemma.* law is one such fact, stated left to
# right as a rewrite. The List.fact.* laws are steps for the proofs here, not
# rewrites for a goal.
import Base

law List.fact.append_nil:
  for -A: Data
  for xs: List<&2, A>
  {List.append(&2, A, xs, Nil{}) == xs : List<&2, A>}

def List.fact.append_nil(A, xs):
  match xs:
    case Nil{}: {==}
    case Con{+x, +rest}:
      %List.fact.append_nil(A, rest) : {Con{x, List.append(&2, A, rest, Nil{})} == Con{x, _} : List<&2, A>}
      {==}

# --- reversing -----------------------------------------------------------------

# List.reverse moves the items one by one onto `acc`. Reversing what that makes
# moves them back, in front of `ys`, and then goes on with `acc`.
law List.fact.reverse_go:
  for -A: Data
  for xs: List<&2, A>
  for acc: List<&2, A>
  for ys: List<&2, A>
  {List.reverse.go(&2, A, List.reverse.go(&2, A, xs, acc), ys) == List.reverse.go(&2, A, acc, List.append(&2, A, xs, ys)) : List<&2, A>}

def List.fact.reverse_go(A, xs, acc, ys):
  match xs:
    case Nil{}: {==}
    case Con{x, rest}: List.fact.reverse_go(A, rest, Con{x, acc}, ys)

law List.lemma.reverse_reverse:
  for -A: Data
  for +xs: List<&2, A>
  {List.reverse(&2, A, List.reverse(&2, A, xs)) == xs : List<&2, A>}

def List.lemma.reverse_reverse(A, xs):
  %List.fact.append_nil(A, xs) : {List.reverse(&2, A, List.reverse(&2, A, xs)) == _ : List<&2, A>}
  List.fact.reverse_go(A, xs, Nil{}, Nil{})
