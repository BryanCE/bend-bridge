# bend-bridge String: JavaScript's trim, split and length, a string without another at one end, and lemmas about Base's String, each proven.
#
# Bend only evaluates: it doesn't know that a string it can't see equals itself.
# Each String.lemma.* law is one such fact, stated left to right as a rewrite.
# The String.fact.* laws are steps for the proofs here, not rewrites for a goal.
import Base

# --- white space at the ends ---------------------------------------------------

# JavaScript's white space and line ends. Base's Char.is_space has only the
# ASCII ones, so Base's String.trim keeps the others, and these have their own name.
def Char.is_white(c: Char) -> Bool:
  match c:
    case Chr{+x}:
      Bool.or(Bool.and(U32.is_ge(x, 9), U32.is_le(x, 13)),
        Bool.or(U32.is_eq(x, 32),
        Bool.or(U32.is_eq(x, 160),
        Bool.or(U32.is_eq(x, 5760),
        Bool.or(Bool.and(U32.is_ge(x, 8192), U32.is_le(x, 8202)),
        Bool.or(U32.is_eq(x, 8232),
        Bool.or(U32.is_eq(x, 8233),
        Bool.or(U32.is_eq(x, 8239),
        Bool.or(U32.is_eq(x, 8287),
        Bool.or(U32.is_eq(x, 12288),
        U32.is_eq(x, 65279)))))))))))

# `h` and then `t`, without the white space at the start; `white` is whether `h` is some.
def String.strip_start.go(t: String, h: Char, white: Bool) -> String:
  match t white:
    case _ False{}:
      SCon{h, t}
    case SNil{} True{}:
      SNil{}
    case SCon{+next, rest} True{}:
      String.strip_start.go(rest, next, Char.is_white(next))

def String.strip_start(s: String) -> String:
  match s:
    case SNil{}:
      SNil{}
    case SCon{+h, t}:
      String.strip_start.go(t, h, Char.is_white(h))

def String.strip_end(s: String) -> String:
  String.reverse(String.strip_start(String.reverse(s)))

def String.strip(s: String) -> String:
  String.strip_end(String.strip_start(s))

# --- a string without another at one end ---------------------------------------

# `s` without `p` at its start; `here` is whether it starts with that.
def String.drop_start.if(s: String, p: String, here: Bool) -> String:
  match here:
    case False{}: s
    case True{}: String.drop(s, String.length(p))

def String.drop_start(+s: String, +p: String) -> String:
  String.drop_start.if(s, p, String.starts_with(s, p))

# `s` without `p` at its end; `here` is whether it ends with that.
def String.drop_end.if(+s: String, p: String, here: Bool) -> String:
  match here:
    case False{}: s
    case True{}: String.take(s, Nat.sub(String.length(s), String.length(p)))

def String.drop_end(+s: String, +p: String) -> String:
  String.drop_end.if(s, p, String.ends_with(s, p))

# --- the parts between a separator ---------------------------------------------

# Base's String.split takes one Char, and this a String. `left` is how many
# characters of a separator already found are still to come, so that no two
# separators overlap. An empty separator is never found.
def String.split_by.found(+by: String, here: Bool) -> Nat:
  match here:
    case False{}: 0n
    case True{}: String.length(by)

# `left`, counting the separator that starts at `s` when none is being passed over.
def String.split_by.left(s: String, +by: String, left: Nat) -> Nat:
  match left:
    case 0n: String.split_by.found(by, String.starts_with(s, by))
    case 1n+p: 1n+p

# The parts from `h` on, given those after it: a part ends at a separator's last character.
def String.split_by.fin(h: Char, parts: List<&2, String>, left: Nat) -> List<&2, String>:
  match left:
    case 0n: String.split.push(h, parts)
    case 1n+p:
      match p:
        case 0n: SNil{} <> parts
        case 1n+q: parts

def String.split_by.go(s: String, +by: String, left: Nat) -> List<&2, String>:
  match s:
    case SNil{}: [SNil{}]
    case SCon{+h, +t}:
      +now = String.split_by.left(SCon{h, t}, by, left)
      String.split_by.fin(h, String.split_by.go(t, by, Nat.sub(now, 1n)), now)

def String.split_by(s: String, by: String) -> List<&2, String>:
  String.split_by.go(s, by, 0n)

# --- the length JavaScript gives -----------------------------------------------

# JavaScript counts UTF-16 units, and Base's String.length counts characters. A
# character past U+FFFF is two units, and any other is one; `wide` is whether it is past.
def String.units.with(rest: Nat, wide: Bool) -> Nat:
  match wide:
    case False{}: 1n+rest
    case True{}: 2n+rest

def String.units(s: String) -> Nat:
  match s:
    case SNil{}: 0n
    case SCon{Chr{x}, t}: String.units.with(String.units(t), U32.is_gt(x, 65535))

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

# --- joining -------------------------------------------------------------------

law String.lemma.append_empty:
  for s: String
  {String.append(s, "") == s : String}

def String.lemma.append_empty(s):
  match s:
    case SNil{}: {==}
    case SCon{+c, +t}:
      %String.lemma.append_empty(t) : {SCon{c, String.append(t, "")} == SCon{c, _} : String}
      {==}

law String.lemma.empty_append:
  for s: String
  {String.append("", s) == s : String}

def String.lemma.empty_append(s): {==}

law String.lemma.append_assoc:
  for a: String
  for +b: String
  for +c: String
  {String.append(String.append(a, b), c) == String.append(a, String.append(b, c)) : String}

def String.lemma.append_assoc(a, b, c):
  match a:
    case SNil{}: {==}
    case SCon{+h, +t}:
      %String.lemma.append_assoc(t, b, c) : {SCon{h, String.append(String.append(t, b), c)} == SCon{h, _} : String}
      {==}
