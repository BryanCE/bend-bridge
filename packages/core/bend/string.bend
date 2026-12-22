# bend-bridge String: lemmas about Base's String, each proven.
#
# Bend only evaluates: it doesn't know that a string it can't see equals itself.
# Each String.lemma.* law is one such fact, stated left to right as a rewrite.
# The String.fact.* laws are steps for the proofs here, not rewrites for a goal.
import Base

# --- a value against itself ----------------------------------------------------

law String.fact.word_self:
  for n: Nat
  for a: Word(n)
  {Word.cmp(n, a, a) == EQ{} : Cmp}

def String.fact.word_self(n, a):
  match n:
    case 0n: {==}
    case 1n++p:
      match a:
        case WCon{True{}, +t}:
          %Equal.sym(Cmp, Word.cmp(p, t, t), EQ{}, String.fact.word_self(p, t)) : {Word.cmp.fin(True{}, True{}, _) == EQ{} : Cmp}
          {==}
        case WCon{False{}, +t}:
          %Equal.sym(Cmp, Word.cmp(p, t, t), EQ{}, String.fact.word_self(p, t)) : {Word.cmp.fin(False{}, False{}, _) == EQ{} : Cmp}
          {==}

law String.fact.char_self:
  for c: Char
  {Char.is_eq(c, c) == True{} : Bool}

def String.fact.char_self(c):
  match c:
    case Chr{U32{+w}}:
      %Equal.sym(Cmp, Word.cmp(32n, w, w), EQ{}, String.fact.word_self(32n, w)) : {Cmp.is_eq(_) == True{} : Bool}
      {==}

law String.lemma.eq_self:
  for s: String
  {String.eq(s, s) == True{} : Bool}

def String.lemma.eq_self(s):
  match s:
    case SNil{}: {==}
    case SCon{+c, +t}:
      %Equal.sym(Bool, Char.is_eq(c, c), True{}, String.fact.char_self(c)) : {String.eq.go(t, t, _) == True{} : Bool}
      String.lemma.eq_self(t)
