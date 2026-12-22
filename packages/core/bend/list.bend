# bend-bridge List: lemmas about Base's List, each proven for items of any type.
#
# Bend only evaluates: it doesn't know that a list it can't see comes back when
# it is reversed twice, or is as long reversed as it was. Each List.lemma.* law is one such fact, stated left to
# right as a rewrite. The List.fact.* laws are steps for the proofs here, not
# rewrites for a goal.
import Base

# --- joining -------------------------------------------------------------------

law List.lemma.append_nil:
  for -A: Data
  for xs: List<&2, A>
  {List.append(&2, A, xs, Nil{}) == xs : List<&2, A>}

def List.lemma.append_nil(A, xs):
  match xs:
    case Nil{}: {==}
    case Con{+x, +rest}:
      %List.lemma.append_nil(A, rest) : {Con{x, List.append(&2, A, rest, Nil{})} == Con{x, _} : List<&2, A>}
      {==}

law List.lemma.append_assoc:
  for -A: Data
  for xs: List<&2, A>
  for +ys: List<&2, A>
  for +zs: List<&2, A>
  {List.append(&2, A, List.append(&2, A, xs, ys), zs) == List.append(&2, A, xs, List.append(&2, A, ys, zs)) : List<&2, A>}

def List.lemma.append_assoc(A, xs, ys, zs):
  match xs:
    case Nil{}: {==}
    case Con{+x, +rest}:
      %List.lemma.append_assoc(A, rest, ys, zs) : {Con{x, List.append(&2, A, List.append(&2, A, rest, ys), zs)} == Con{x, _} : List<&2, A>}
      {==}

law List.lemma.length_append:
  for -A: Data
  for xs: List<&2, A>
  for +ys: List<&2, A>
  {List.length(&2, A, List.append(&2, A, xs, ys)) == Nat.add(List.length(&2, A, xs), List.length(&2, A, ys)) : Nat}

def List.lemma.length_append(A, xs, ys):
  match xs:
    case Nil{}: {==}
    case Con{x, +rest}:
      %List.lemma.length_append(A, rest, ys) : {1n+List.length(&2, A, List.append(&2, A, rest, ys)) == 1n+_ : Nat}
      {==}

# --- by position ----------------------------------------------------------------

# Base looks at the list before the number, so a list it can't see is stuck even at 0.

law List.lemma.drop_zero:
  for -A: Data
  for xs: List<&2, A>
  {List.drop(&2, A, xs, 0n) == xs : List<&2, A>}

def List.lemma.drop_zero(A, xs):
  match xs:
    case Nil{}: {==}
    case Con{x, rest}: {==}

law List.lemma.take_zero:
  for -A: Data
  for xs: List<&2, A>
  {List.take(&2, A, xs, 0n) == Nil{} : List<&2, A>}

def List.lemma.take_zero(A, xs):
  match xs:
    case Nil{}: {==}
    case Con{x, rest}: {==}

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
  %List.lemma.append_nil(A, xs) : {List.reverse(&2, A, List.reverse(&2, A, xs)) == _ : List<&2, A>}
  List.fact.reverse_go(A, xs, Nil{}, Nil{})

# An item more in `acc` is an item more in the list.
law List.fact.length_reverse_go:
  for -A: Data
  for xs: List<&2, A>
  for +x: A
  for +acc: List<&2, A>
  {List.length(&2, A, List.reverse.go(&2, A, xs, Con{x, acc})) == 1n+List.length(&2, A, List.reverse.go(&2, A, xs, acc)) : Nat}

def List.fact.length_reverse_go(A, xs, x, acc):
  match xs:
    case Nil{}: {==}
    case Con{+y, +rest}:
      %Equal.sym(Nat, List.length(&2, A, List.reverse.go(&2, A, rest, Con{y, acc})), 1n+List.length(&2, A, List.reverse.go(&2, A, rest, acc)), List.fact.length_reverse_go(A, rest, y, acc)) : {List.length(&2, A, List.reverse.go(&2, A, rest, Con{y, Con{x, acc}})) == 1n+_ : Nat}
      %List.fact.length_reverse_go(A, rest, x, acc) : {List.length(&2, A, List.reverse.go(&2, A, rest, Con{y, Con{x, acc}})) == 1n+_ : Nat}
      List.fact.length_reverse_go(A, rest, y, Con{x, acc})

law List.lemma.length_reverse:
  for -A: Data
  for xs: List<&2, A>
  {List.length(&2, A, List.reverse(&2, A, xs)) == List.length(&2, A, xs) : Nat}

def List.lemma.length_reverse(A, xs):
  match xs:
    case Nil{}: {==}
    case Con{+x, +rest}:
      %List.lemma.length_reverse(A, rest) : {List.length(&2, A, List.reverse.go(&2, A, rest, Con{x, Nil{}})) == 1n+_ : Nat}
      List.fact.length_reverse_go(A, rest, x, Nil{})

# Reversing a joined list moves the items of `xs` onto `acc`, then those of `ys`.
law List.fact.reverse_go_append:
  for -A: Data
  for xs: List<&2, A>
  for ys: List<&2, A>
  for acc: List<&2, A>
  {List.reverse.go(&2, A, List.append(&2, A, xs, ys), acc) == List.reverse.go(&2, A, ys, List.reverse.go(&2, A, xs, acc)) : List<&2, A>}

def List.fact.reverse_go_append(A, xs, ys, acc):
  match xs:
    case Nil{}: {==}
    case Con{x, rest}: List.fact.reverse_go_append(A, rest, ys, Con{x, acc})

# What `acc` ends with stays at the end.
law List.fact.reverse_go_onto:
  for -A: Data
  for xs: List<&2, A>
  for acc: List<&2, A>
  for ys: List<&2, A>
  {List.reverse.go(&2, A, xs, List.append(&2, A, acc, ys)) == List.append(&2, A, List.reverse.go(&2, A, xs, acc), ys) : List<&2, A>}

def List.fact.reverse_go_onto(A, xs, acc, ys):
  match xs:
    case Nil{}: {==}
    case Con{x, rest}: List.fact.reverse_go_onto(A, rest, Con{x, acc}, ys)

law List.lemma.reverse_append:
  for -A: Data
  for +xs: List<&2, A>
  for +ys: List<&2, A>
  {List.reverse(&2, A, List.append(&2, A, xs, ys)) == List.append(&2, A, List.reverse(&2, A, ys), List.reverse(&2, A, xs)) : List<&2, A>}

def List.lemma.reverse_append(A, xs, ys):
  %List.fact.reverse_go_onto(A, ys, Nil{}, List.reverse(&2, A, xs)) : {List.reverse(&2, A, List.append(&2, A, xs, ys)) == _ : List<&2, A>}
  List.fact.reverse_go_append(A, xs, ys, Nil{})
