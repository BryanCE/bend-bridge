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

law List.fact.length_with_last:
  for -A: Data
  for xs: List<&2, A>
  for +x: A
  {List.length(&2, A, List.append(&2, A, xs, Con{x, Nil{}})) == 1n+List.length(&2, A, xs) : Nat}

def List.fact.length_with_last(A, xs, x):
  match xs:
    case Nil{}: {==}
    case Con{y, +rest}:
      %List.fact.length_with_last(A, rest, x) : {1n+List.length(&2, A, List.append(&2, A, rest, Con{x, Nil{}})) == 1n+_ : Nat}
      {==}

law List.fact.less_none:
  for n: Nat
  {Nat.sub(n, 0n) == n : Nat}

def List.fact.less_none(n):
  match n:
    case 0n: {==}
    case 1n+p: {==}

law List.lemma.length_before_last:
  for -A: Data
  for +xs: List<&2, A>
  for +x: A
  {Nat.sub(List.length(&2, A, List.append(&2, A, xs, Con{x, Nil{}})), 1n) == List.length(&2, A, xs) : Nat}

def List.lemma.length_before_last(A, xs, x):
  %Equal.sym(Nat, List.length(&2, A, List.append(&2, A, xs, Con{x, Nil{}})), 1n+List.length(&2, A, xs), List.fact.length_with_last(A, xs, x)) : {Nat.sub(_, 1n) == List.length(&2, A, xs) : Nat}
  List.fact.less_none(List.length(&2, A, xs))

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

law List.lemma.take_append_drop:
  for -A: Data
  for xs: List<&2, A>
  for +n: Nat
  {List.append(&2, A, List.take(&2, A, xs, n), List.drop(&2, A, xs, n)) == xs : List<&2, A>}

def List.lemma.take_append_drop(A, xs, n):
  match xs n:
    case Nil{} _: {==}
    case Con{x, rest} 0n: {==}
    case Con{+x, +rest} 1n+p:
      %List.lemma.take_append_drop(A, rest, p) : {Con{x, List.append(&2, A, List.take(&2, A, rest, p), List.drop(&2, A, rest, p))} == Con{x, _} : List<&2, A>}
      {==}

law List.lemma.length_take:
  for -A: Data
  for xs: List<&2, A>
  for +n: Nat
  {List.length(&2, A, List.take(&2, A, xs, n)) == Nat.min(n, List.length(&2, A, xs)) : Nat}

def List.lemma.length_take(A, xs, n):
  match xs n:
    case Nil{} 0n: {==}
    case Nil{} 1n+p: {==}
    case Con{x, rest} 0n: {==}
    case Con{x, +rest} 1n+p:
      %List.lemma.length_take(A, rest, p) : {1n+List.length(&2, A, List.take(&2, A, rest, p)) == 1n+_ : Nat}
      {==}

law List.lemma.length_drop:
  for -A: Data
  for xs: List<&2, A>
  for n: Nat
  {List.length(&2, A, List.drop(&2, A, xs, n)) == Nat.sub(List.length(&2, A, xs), n) : Nat}

def List.lemma.length_drop(A, xs, n):
  match xs n:
    case Nil{} _: {==}
    case Con{x, rest} 0n: {==}
    case Con{x, rest} 1n+p: List.lemma.length_drop(A, rest, p)

law List.lemma.take_length:
  for -A: Data
  for xs: List<&2, A>
  {List.take(&2, A, xs, List.length(&2, A, xs)) == xs : List<&2, A>}

def List.lemma.take_length(A, xs):
  match xs:
    case Nil{}: {==}
    case Con{+x, +rest}:
      %List.lemma.take_length(A, rest) : {Con{x, List.take(&2, A, rest, List.length(&2, A, rest))} == Con{x, _} : List<&2, A>}
      {==}

law List.lemma.drop_length:
  for -A: Data
  for xs: List<&2, A>
  {List.drop(&2, A, xs, List.length(&2, A, xs)) == Nil{} : List<&2, A>}

def List.lemma.drop_length(A, xs):
  match xs:
    case Nil{}: {==}
    case Con{x, rest}: List.lemma.drop_length(A, rest)

law List.lemma.take_append_length:
  for -A: Data
  for xs: List<&2, A>
  for +ys: List<&2, A>
  {List.take(&2, A, List.append(&2, A, xs, ys), List.length(&2, A, xs)) == xs : List<&2, A>}

def List.lemma.take_append_length(A, xs, ys):
  match xs:
    case Nil{}: List.lemma.take_zero(A, ys)
    case Con{+x, +rest}:
      %List.lemma.take_append_length(A, rest, ys) : {Con{x, List.take(&2, A, List.append(&2, A, rest, ys), List.length(&2, A, rest))} == Con{x, _} : List<&2, A>}
      {==}

law List.lemma.drop_append_length:
  for -A: Data
  for xs: List<&2, A>
  for ys: List<&2, A>
  {List.drop(&2, A, List.append(&2, A, xs, ys), List.length(&2, A, xs)) == ys : List<&2, A>}

def List.lemma.drop_append_length(A, xs, ys):
  match xs:
    case Nil{}: List.lemma.drop_zero(A, ys)
    case Con{x, rest}: List.lemma.drop_append_length(A, rest, ys)

law List.lemma.get_length:
  for -A: Data
  for xs: List<&2, A>
  {List.get(&2, A, xs, List.length(&2, A, xs)) == None{} : Maybe<&2, A>}

def List.lemma.get_length(A, xs):
  match xs:
    case Nil{}: {==}
    case Con{x, rest}: List.lemma.get_length(A, rest)

law List.lemma.get_append_length:
  for -A: Data
  for xs: List<&2, A>
  for x: A
  for ys: List<&2, A>
  {List.get(&2, A, List.append(&2, A, xs, Con{x, ys}), List.length(&2, A, xs)) == Some{x} : Maybe<&2, A>}

def List.lemma.get_append_length(A, xs, x, ys):
  match xs:
    case Nil{}: {==}
    case Con{y, rest}: List.lemma.get_append_length(A, rest, x, ys)

# This one takes a proof after its values, as nat.bend's do.

law List.lemma.get_append_left:
  for -A: Data
  for xs: List<&2, A>
  for ys: List<&2, A>
  for i: Nat
  for h: {Nat.is_lt(i, List.length(&2, A, xs)) == True{} : Bool}
  {List.get(&2, A, List.append(&2, A, xs, ys), i) == List.get(&2, A, xs, i) : Maybe<&2, A>}

def List.lemma.get_append_left(A, xs, ys, i, h):
  match xs i:
    case Nil{} 0n:
      %h : {Bool.pick(Maybe<&2, A>, _, List.get(&2, A, ys, 0n), None{}) == None{} : Maybe<&2, A>}
      {==}
    case Nil{} 1n+p:
      %h : {Bool.pick(Maybe<&2, A>, _, List.get(&2, A, ys, 1n+p), None{}) == None{} : Maybe<&2, A>}
      {==}
    case Con{x, rest} 0n: {==}
    case Con{x, rest} 1n+p: List.lemma.get_append_left(A, rest, ys, p, h)

# Base's List.last.go(t, h) is the last item of `h <> t`, which always has one.

law List.lemma.get_last:
  for -A: Data
  for t: List<&2, A>
  for h: A
  {List.get(&2, A, Con{h, t}, List.length(&2, A, t)) == Some{List.last.go(&2, A, t, h)} : Maybe<&2, A>}

def List.lemma.get_last(A, t, h):
  match t:
    case Nil{}: {==}
    case Con{x, rest}: List.lemma.get_last(A, rest, x)

law List.lemma.take_append_last:
  for -A: Data
  for t: List<&2, A>
  for +h: A
  {List.append(&2, A, List.take(&2, A, Con{h, t}, List.length(&2, A, t)), Con{List.last.go(&2, A, t, h), Nil{}}) == Con{h, t} : List<&2, A>}

def List.lemma.take_append_last(A, t, h):
  match t:
    case Nil{}: {==}
    case Con{+x, +rest}:
      %List.lemma.take_append_last(A, rest, x) : {Con{h, List.append(&2, A, List.take(&2, A, Con{x, rest}, List.length(&2, A, rest)), Con{List.last.go(&2, A, rest, x), Nil{}})} == Con{h, _} : List<&2, A>}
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
