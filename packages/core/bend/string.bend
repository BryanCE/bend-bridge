# bend-bridge String: JavaScript's trim, split, replace, order and length, a string without another at one end, its characters, and lemmas about Base's String, each proven.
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

# --- a string with one text in place of another --------------------------------

# Every `from` in `s`, left to right with no two overlapping, as `to`. An empty
# `from` is never found, where JavaScript finds one beside every UTF-16 unit.
def String.replace_all(s: String, from: String, +to: String) -> String:
  String.join(String.split_by(s, from), to)

# `h` and then `t`, with the first `from` as `to`; `here` is whether it starts with that.
def String.replace_first.go(+t: String, +h: Char, +from: String, to: String, here: Bool) -> String:
  match t here:
    case _ True{}: String.append(to, String.drop(SCon{h, t}, String.length(from)))
    case SNil{} False{}: SCon{h, SNil{}}
    case SCon{+next, +rest} False{}:
      SCon{h, String.replace_first.go(rest, next, from, to, String.starts_with(SCon{next, rest}, from))}

# Nothing is in an empty string but an empty `from`; `here` is whether it is one.
def String.replace_first.empty(to: String, here: Bool) -> String:
  match here:
    case False{}: SNil{}
    case True{}: to

def String.replace_first(s: String, +from: String, to: String) -> String:
  match s:
    case SNil{}: String.replace_first.empty(to, String.is_empty(from))
    case SCon{+h, +t}: String.replace_first.go(t, h, from, to, String.starts_with(SCon{h, t}, from))

# --- the characters of a string ------------------------------------------------

# Each as a string of its own, as JavaScript's `[...s]` gives them.
def String.chars(s: String) -> List<&2, String>:
  match s:
    case SNil{}: []
    case SCon{h, t}: SCon{h, SNil{}} <> String.chars(t)

# --- the order JavaScript gives ------------------------------------------------

# JavaScript compares UTF-16 units, and Base's String.order compares characters.
# A character past U+FFFF starts with a unit from U+D800 to U+DBFF, so it comes
# before those from U+E000 to U+FFFF: they are moved past the last character,
# U+10FFFF, and `high` is whether `x` is one.
def Char.unit_rank.if(x: U32, high: Bool) -> U32:
  match high:
    case False{}: x
    case True{}: U32.add(x, 1114112)

def Char.unit_rank(+x: U32) -> U32:
  Char.unit_rank.if(x, Bool.and(U32.is_ge(x, 57344), U32.is_le(x, 65535)))

# How `a` is to `b`, where `c` is how what came before them is.
def String.unit_order.go(a: String, b: String, c: Cmp) -> Cmp:
  match a b c:
    case SNil{} SCon{h, t} EQ{}: LT{}
    case SCon{h, t} SNil{} EQ{}: GT{}
    case SCon{Chr{x}, t1} SCon{Chr{y}, t2} EQ{}: String.unit_order.go(t1, t2, U32.cmp(Char.unit_rank(x), Char.unit_rank(y)))
    case _ _ o: o

def String.unit_lt(a: String, b: String) -> Bool:
  Cmp.is_lt(String.unit_order.go(a, b, EQ{}))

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

# --- parts, replacing and order ------------------------------------------------

law String.lemma.drop_zero:
  for s: String
  {String.drop(s, 0n) == s : String}

def String.lemma.drop_zero(s):
  match s:
    case SNil{}: {==}
    case SCon{h, t}: {==}

law String.lemma.replace_first_here:
  for t: String
  for h: Char
  for from: String
  for to: String
  {String.replace_first.go(t, h, from, to, True{}) == String.append(to, String.drop(SCon{h, t}, String.length(from))) : String}

def String.lemma.replace_first_here(t, h, from, to):
  match t:
    case SNil{}: {==}
    case SCon{next, rest}: {==}

law String.lemma.none_before_empty:
  for s: String
  {Cmp.is_lt(String.unit_order.go(s, "", EQ{})) == False{} : Bool}

def String.lemma.none_before_empty(s):
  match s:
    case SNil{}: {==}
    case SCon{Chr{x}, t}: {==}

# --- white space taken off twice ------------------------------------------------

# Whether `s` starts with white space.
def String.is_white_first(s: String) -> Bool:
  match s:
    case SNil{}: False{}
    case SCon{h, t}: Char.is_white(h)

law String.fact.strip_start_go_clean:
  for t: String
  for +h: Char
  for +white: Bool
  for e: {Char.is_white(h) == white : Bool}
  {String.is_white_first(String.strip_start.go(t, h, white)) == False{} : Bool}

def String.fact.strip_start_go_clean(t, h, white, e):
  match t white:
    case _ False{}: e
    case SNil{} True{}: {==}
    case SCon{+next, rest} True{}: String.fact.strip_start_go_clean(rest, next, Char.is_white(next), {==})

law String.fact.strip_start_clean:
  for s: String
  {String.is_white_first(String.strip_start(s)) == False{} : Bool}

def String.fact.strip_start_clean(s):
  match s:
    case SNil{}: {==}
    case SCon{+h, t}: String.fact.strip_start_go_clean(t, h, Char.is_white(h), {==})

law String.fact.strip_start_go_kept:
  for t: String
  for h: Char
  {String.strip_start.go(t, h, False{}) == SCon{h, t} : String}

def String.fact.strip_start_go_kept(t, h):
  match t:
    case SNil{}: {==}
    case SCon{next, rest}: {==}

law String.fact.strip_start_kept:
  for s: String
  for e: {String.is_white_first(s) == False{} : Bool}
  {String.strip_start(s) == s : String}

def String.fact.strip_start_kept(s, e):
  match s:
    case SNil{}: {==}
    case SCon{+h, +t}:
      %Equal.sym(Bool, Char.is_white(h), False{}, e) : {String.strip_start.go(t, h, _) == SCon{h, t} : String}
      String.fact.strip_start_go_kept(t, h)

law String.fact.reverse_go:
  for a: String
  for +b: String
  {String.reverse.go(String.reverse.go(a, b), "") == String.reverse.go(b, a) : String}

def String.fact.reverse_go(a, b):
  match a:
    case SNil{}: {==}
    case SCon{+h, +t}: String.fact.reverse_go(t, SCon{h, b})

# The first character of a string written backwards is the last there was, whatever comes after it.
law String.fact.first_of_reverse:
  for s: String
  for +h: Char
  for +a: String
  for +b: String
  {String.is_white_first(String.reverse.go(s, SCon{h, a})) == String.is_white_first(String.reverse.go(s, SCon{h, b})) : Bool}

def String.fact.first_of_reverse(s, h, a, b):
  match s:
    case SNil{}: {==}
    case SCon{+x, +t}: String.fact.first_of_reverse(t, x, SCon{h, a}, SCon{h, b})

law String.fact.reverse_clean:
  for s: String
  for +h: Char
  for e: {String.is_white_first(String.reverse.go(s, SCon{h, ""})) == False{} : Bool}
  {String.is_white_first(String.reverse.go(s, "")) == False{} : Bool}

def String.fact.reverse_clean(s, h, e):
  match s:
    case SNil{}: {==}
    case SCon{+x, +t}:
      %Equal.sym(Bool, String.is_white_first(String.reverse.go(t, SCon{x, ""})), String.is_white_first(String.reverse.go(t, SCon{x, SCon{h, ""}})), String.fact.first_of_reverse(t, x, "", SCon{h, ""})) : {_ == False{} : Bool}
      e

law String.fact.strip_reversed_go:
  for t: String
  for +h: Char
  for +white: Bool
  for e: {String.is_white_first(String.reverse.go(t, SCon{h, ""})) == False{} : Bool}
  {String.is_white_first(String.reverse.go(String.strip_start.go(t, h, white), "")) == False{} : Bool}

def String.fact.strip_reversed_go(t, h, white, e):
  match t white:
    case _ False{}: e
    case SNil{} True{}: {==}
    case SCon{+next, +rest} True{}: String.fact.strip_reversed_go(rest, next, Char.is_white(next), String.fact.reverse_clean(SCon{next, rest}, h, e))

law String.fact.strip_reversed:
  for s: String
  for e: {String.is_white_first(String.reverse.go(s, "")) == False{} : Bool}
  {String.is_white_first(String.reverse.go(String.strip_start(s), "")) == False{} : Bool}

def String.fact.strip_reversed(s, e):
  match s:
    case SNil{}: {==}
    case SCon{+h, t}: String.fact.strip_reversed_go(t, h, Char.is_white(h), e)

law String.fact.strip_clean:
  for +s: String
  {String.is_white_first(String.strip(s)) == False{} : Bool}

def String.fact.strip_clean(s):
  String.fact.strip_reversed(String.reverse.go(String.strip_start(s), ""), Equal.trans(Bool, String.is_white_first(String.reverse.go(String.reverse.go(String.strip_start(s), ""), "")), String.is_white_first(String.strip_start(s)), False{}, Equal.cong(String, Bool, x => String.is_white_first(x), String.reverse.go(String.reverse.go(String.strip_start(s), ""), ""), String.strip_start(s), String.fact.reverse_go(String.strip_start(s), "")), String.fact.strip_start_clean(s)))

law String.lemma.strip_again:
  for +s: String
  {String.strip(String.strip(s)) == String.strip(s) : String}

def String.lemma.strip_again(s):
  %Equal.sym(String, String.strip_start(String.strip(s)), String.strip(s), String.fact.strip_start_kept(String.strip(s), String.fact.strip_clean(s))) : {String.strip_end(_) == String.strip(s) : String}
  %Equal.sym(String, String.reverse.go(String.strip(s), ""), String.strip_start(String.reverse.go(String.strip_start(s), "")), String.fact.reverse_go(String.strip_start(String.reverse.go(String.strip_start(s), "")), "")) : {String.reverse.go(String.strip_start(_), "") == String.strip(s) : String}
  %Equal.sym(String, String.strip_start(String.strip_start(String.reverse.go(String.strip_start(s), ""))), String.strip_start(String.reverse.go(String.strip_start(s), "")), String.fact.strip_start_kept(String.strip_start(String.reverse.go(String.strip_start(s), "")), String.fact.strip_start_clean(String.reverse.go(String.strip_start(s), "")))) : {String.reverse.go(_, "") == String.strip(s) : String}
  {==}
