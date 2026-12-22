# bend-bridge Map: reading a key of Base's Map, with lemmas, each proven.
#
# Base's Map.pop takes a key out and gives what was there. Map.lookup keeps
# only that, so every read of a key in generated code is this one def.
# The Map.fact.* laws are steps for the proofs here, not rewrites for a goal.
import Base

def Map.lookup.fin(-V: Data, r: Map<&2, V> & Maybe<&2, V>) -> Maybe<&2, V>:
  (m2, found) = r
  found

# The value `key` has in `m`; absent when `m` lacks it.
def Map.lookup(-V: Data, m: Map<&2, V>, key: String) -> Maybe<&2, V>:
  Map.lookup.fin(V, Map.pop(&2, V, m, key))

# --- a key against itself ------------------------------------------------------

law Map.fact.word_self:
  for n: Nat
  for a: Word(n)
  {Word.cmp(n, a, a) == EQ{} : Cmp}

def Map.fact.word_self(n, a):
  match n:
    case 0n: {==}
    case 1n++p:
      match a:
        case WCon{True{}, +t}:
          %Equal.sym(Cmp, Word.cmp(p, t, t), EQ{}, Map.fact.word_self(p, t)) : {Word.cmp.fin(True{}, True{}, _) == EQ{} : Cmp}
          {==}
        case WCon{False{}, +t}:
          %Equal.sym(Cmp, Word.cmp(p, t, t), EQ{}, Map.fact.word_self(p, t)) : {Word.cmp.fin(False{}, False{}, _) == EQ{} : Cmp}
          {==}

law Map.fact.char_self:
  for c: Char
  {Char.is_eq(c, c) == True{} : Bool}

def Map.fact.char_self(c):
  match c:
    case Chr{U32{+w}}:
      %Equal.sym(Cmp, Word.cmp(32n, w, w), EQ{}, Map.fact.word_self(32n, w)) : {Cmp.is_eq(_) == True{} : Bool}
      {==}

law Map.fact.key_self:
  for key: String
  {String.eq(key, key) == True{} : Bool}

def Map.fact.key_self(key):
  match key:
    case SNil{}: {==}
    case SCon{+c, +t}:
      %Equal.sym(Bool, Char.is_eq(c, c), True{}, Map.fact.char_self(c)) : {String.eq.go(t, t, _) == True{} : Bool}
      Map.fact.key_self(t)

# --- Map.bit gives back the key it reads ---------------------------------------

# The bit of `key` at `pos`, without the key.
def Map.fact.bit(key: String, pos: Nat) -> Bool:
  Pair.snd(String, Bool, Map.bit(key, pos))

law Map.fact.bit_go:
  for key: String
  for +ci: Nat
  for +off: Nat
  {Map.bit.go(key, ci, off) == (key, Pair.snd(String, Bool, Map.bit.go(key, ci, off))) : String & Bool}

def Map.fact.bit_go(key, ci, off):
  match key ci off:
    case SNil{} ci off: {==}
    case SCon{Chr{x}, t} 0n 0n: {==}
    case SCon{Chr{x}, t} 0n 1n+b: {==}
    case SCon{+c, +t} 1n++j off:
      %Equal.sym(String & Bool, Map.bit.go(t, j, off), (t, Pair.snd(String, Bool, Map.bit.go(t, j, off))), Map.fact.bit_go(t, j, off)) : {Map.bit.go.rec(c, _) == (SCon{c, t}, Pair.snd(String, Bool, Map.bit.go.rec(c, _))) : String & Bool}
      {==}

law Map.fact.bit_at:
  for key: String
  for co: Nat & Nat
  {Map.bit.at(key, co) == (key, Pair.snd(String, Bool, Map.bit.at(key, co))) : String & Bool}

def Map.fact.bit_at(key, co):
  match co:
    case Tuple{ci, off}: Map.fact.bit_go(key, ci, off)

law Map.fact.bit_key:
  for key: String
  for pos: Nat
  {Map.bit(key, pos) == (key, Map.fact.bit(key, pos)) : String & Bool}

def Map.fact.bit_key(key, pos):
  Map.fact.bit_at(key, Nat.divmod(pos, 33n))

# --- looking a key up below a node ---------------------------------------------

law Map.fact.pop_lo:
  for -V: Data
  for -p: Nat
  for -hi: Map<&2, V>
  for r: Map<&2, V> & Maybe<&2, V>
  {Map.lookup.fin(V, Map.pop.lo(&2, V, p, hi, r)) == Map.lookup.fin(V, r) : Maybe<&2, V>}

def Map.fact.pop_lo(V, p, hi, r):
  match r:
    case Tuple{MTip{}, found}: {==}
    case Tuple{MLeaf{k, v}, found}: {==}
    case Tuple{MNode{q, c, d}, found}: {==}

law Map.fact.pop_hi:
  for -V: Data
  for -p: Nat
  for -lo: Map<&2, V>
  for r: Map<&2, V> & Maybe<&2, V>
  {Map.lookup.fin(V, Map.pop.hi(&2, V, p, lo, r)) == Map.lookup.fin(V, r) : Maybe<&2, V>}

def Map.fact.pop_hi(V, p, lo, r):
  match r:
    case Tuple{MTip{}, found}: {==}
    case Tuple{MLeaf{k, v}, found}: {==}
    case Tuple{MNode{q, c, d}, found}: {==}

# The child of a node a key with bit `b` there is in.
def Map.fact.child(-V: Data, b: Bool, lo: Map<&2, V>, hi: Map<&2, V>) -> Map<&2, V>:
  match b:
    case False{}: lo
    case True{}: hi

law Map.fact.pop_child:
  for -V: Data
  for lo: Map<&2, V>
  for hi: Map<&2, V>
  for b: Bool
  for -p: Nat
  for key: String
  {Map.lookup.fin(V, Map.pop.go(&2, V, MNode{p, lo, hi}, (key, b))) == Map.lookup(V, Map.fact.child(V, b, lo, hi), key) : Maybe<&2, V>}

def Map.fact.pop_child(V, lo, hi, b, p, key):
  match lo hi b:
    case MTip{} hi False{}: {==}
    case MLeaf{k, v} hi False{}: Map.fact.pop_lo(V, p, hi, Map.pop.leaf(&2, V, v, key, k))
    case MNode{+q, c, d} hi False{}: Map.fact.pop_lo(V, p, hi, Map.pop.go(&2, V, MNode{q, c, d}, Map.bit(key, q)))
    case lo MTip{} True{}: {==}
    case lo MLeaf{k, v} True{}: Map.fact.pop_hi(V, p, lo, Map.pop.leaf(&2, V, v, key, k))
    case lo MNode{+q, c, d} True{}: Map.fact.pop_hi(V, p, lo, Map.pop.go(&2, V, MNode{q, c, d}, Map.bit(key, q)))

# What a key is looked up as in a node is what it is in its child.
law Map.fact.in_child:
  for -V: Data
  for +lo: Map<&2, V>
  for +hi: Map<&2, V>
  for +b: Bool
  for -p: Nat
  for +key: String
  for -found: Maybe<&2, V>
  for bit: {Map.bit(key, p) == (key, b) : String & Bool}
  for e: {Map.lookup(V, Map.fact.child(V, b, lo, hi), key) == found : Maybe<&2, V>}
  {Map.lookup(V, MNode{p, lo, hi}, key) == found : Maybe<&2, V>}

def Map.fact.in_child(V, lo, hi, b, p, key, found, bit, e):
  %e : {Map.lookup(V, MNode{p, lo, hi}, key) == _ : Maybe<&2, V>}
  %Equal.sym(String & Bool, Map.bit(key, p), (key, b), bit) : {Map.lookup.fin(V, Map.pop.go(&2, V, MNode{p, lo, hi}, _)) == Map.lookup(V, Map.fact.child(V, b, lo, hi), key) : Maybe<&2, V>}
  Map.fact.pop_child(V, lo, hi, b, p, key)

# --- a key Map.ins puts in -----------------------------------------------------

law Map.fact.in_leaf:
  for -V: Data
  for +key: String
  for x: V
  {Map.lookup(V, MLeaf{key, x}, key) == Some{x} : Maybe<&2, V>}

def Map.fact.in_leaf(V, key, x):
  %Equal.sym(Bool, String.eq(key, key), True{}, Map.fact.key_self(key)) : {Map.lookup.fin(V, Map.pop.leaf.eq(&2, V, x, key, _)) == Some{x} : Maybe<&2, V>}
  {==}

law Map.fact.in_splice_bit:
  for -V: Data
  for b: Bool
  for p: Nat
  for +key: String
  for +x: V
  for rest: Map<&2, V>
  for bit: {Map.bit(key, p) == (key, b) : String & Bool}
  {Map.lookup(V, Map.ins.splice.bit(&2, V, x, rest, p, (key, b)), key) == Some{x} : Maybe<&2, V>}

def Map.fact.in_splice_bit(V, b, p, key, x, rest, bit):
  match b:
    case False{}: Map.fact.in_child(V, MLeaf{key, x}, rest, False{}, p, key, Some{x}, bit, Map.fact.in_leaf(V, key, x))
    case True{}: Map.fact.in_child(V, rest, MLeaf{key, x}, True{}, p, key, Some{x}, bit, Map.fact.in_leaf(V, key, x))

law Map.fact.in_splice:
  for -V: Data
  for +p: Nat
  for +key: String
  for +x: V
  for rest: Map<&2, V>
  {Map.lookup(V, Map.ins.splice(&2, V, p, key, x, rest), key) == Some{x} : Maybe<&2, V>}

def Map.fact.in_splice(V, p, key, x, rest):
  %Equal.sym(String & Bool, Map.bit(key, p), (key, Map.fact.bit(key, p)), Map.fact.bit_key(key, p)) : {Map.lookup(V, Map.ins.splice.bit(&2, V, x, rest, p, _), key) == Some{x} : Maybe<&2, V>}
  Map.fact.in_splice_bit(V, Map.fact.bit(key, p), p, key, x, rest, Map.fact.bit_key(key, p))

law Map.fact.in_ins_go:
  for -V: Data
  for +lo: Map<&2, V>
  for +hi: Map<&2, V>
  for b: Bool
  for above: Bool
  for q: Nat
  for +key: String
  for +x: V
  for +p: Nat
  for bit: {Map.bit(key, q) == (key, b) : String & Bool}
  for in_lo: {Map.lookup(V, Map.ins(&2, V, lo, key, x, p), key) == Some{x} : Maybe<&2, V>}
  for in_hi: {Map.lookup(V, Map.ins(&2, V, hi, key, x, p), key) == Some{x} : Maybe<&2, V>}
  {Map.lookup(V, Map.ins.go(&2, V, MNode{q, lo, hi}, x, p, (key, b), above), key) == Some{x} : Maybe<&2, V>}

def Map.fact.in_ins_go(V, lo, hi, b, above, q, key, x, p, bit, in_lo, in_hi):
  match lo hi b above:
    case lo hi b False{}: Map.fact.in_splice(V, p, key, x, MNode{q, lo, hi})
    case MTip{} hi False{} True{}: Map.fact.in_child(V, Map.ins(&2, V, MTip{}, key, x, p), hi, False{}, q, key, Some{x}, bit, in_lo)
    case MLeaf{+k, +v} hi False{} True{}: Map.fact.in_child(V, Map.ins(&2, V, MLeaf{k, v}, key, x, p), hi, False{}, q, key, Some{x}, bit, in_lo)
    case MNode{+r, +c, +d} hi False{} True{}: Map.fact.in_child(V, Map.ins(&2, V, MNode{r, c, d}, key, x, p), hi, False{}, q, key, Some{x}, bit, in_lo)
    case lo MTip{} True{} True{}: Map.fact.in_child(V, lo, Map.ins(&2, V, MTip{}, key, x, p), True{}, q, key, Some{x}, bit, in_hi)
    case lo MLeaf{+k, +v} True{} True{}: Map.fact.in_child(V, lo, Map.ins(&2, V, MLeaf{k, v}, key, x, p), True{}, q, key, Some{x}, bit, in_hi)
    case lo MNode{+r, +c, +d} True{} True{}: Map.fact.in_child(V, lo, Map.ins(&2, V, MNode{r, c, d}, key, x, p), True{}, q, key, Some{x}, bit, in_hi)

law Map.fact.in_ins:
  for -V: Data
  for m: Map<&2, V>
  for +key: String
  for +x: V
  for +p: Nat
  {Map.lookup(V, Map.ins(&2, V, m, key, x, p), key) == Some{x} : Maybe<&2, V>}

def Map.fact.in_ins(V, m, key, x, p):
  match m:
    case MTip{}: Map.fact.in_leaf(V, key, x)
    case MLeaf{k, v}: Map.fact.in_splice(V, p, key, x, MLeaf{k, v})
    case MNode{+q, +lo, +hi}:
      %Equal.sym(String & Bool, Map.bit(key, q), (key, Map.fact.bit(key, q)), Map.fact.bit_key(key, q)) : {Map.lookup(V, Map.ins.go(&2, V, MNode{q, lo, hi}, x, p, _, Nat.is_lt(q, p)), key) == Some{x} : Maybe<&2, V>}
      Map.fact.in_ins_go(V, lo, hi, Map.fact.bit(key, q), Nat.is_lt(q, p), q, key, x, p, Map.fact.bit_key(key, q), Map.fact.in_ins(V, lo, key, x, p), Map.fact.in_ins(V, hi, key, x, p))

# --- a key Map.diff finds nothing different in ----------------------------------

# What an answer of Map.diff says of whether its keys are equal: no difference means they are.
def Map.fact.agrees(diff: Maybe<&2, Nat>, equal: Bool) -> Bool:
  match diff:
    case None{}: equal
    case Some{p}: True{}

law Map.fact.diff_fin:
  for same: Bool
  for -s: String
  for -t: String
  for -n: Nat
  for -r: Nat
  for e: {Map.fact.agrees(Map.diff(s, t, Nat.add(n, 33n)), String.eq(s, t)) == True{} : Bool}
  {Map.fact.agrees(Map.diff.fin(s, t, n, (r, same)), String.eq.go(s, t, same)) == True{} : Bool}

def Map.fact.diff_fin(same, s, t, n, r, e):
  match same:
    case True{}: e
    case False{}: {==}

law Map.fact.diff_eq:
  for a: String
  for b: String
  for n: Nat
  {Map.fact.agrees(Map.diff(a, b, n), String.eq(a, b)) == True{} : Bool}

def Map.fact.diff_eq(a, b, n):
  match a b:
    case SNil{} SNil{}: {==}
    case SNil{} SCon{h, t}: {==}
    case SCon{h, t} SNil{}: {==}
    case SCon{Chr{+x}, +s} SCon{Chr{+y}, +t}: Map.fact.diff_fin(U32.is_eq(x, y), s, t, n, Map.diff.chr(U32.xor(x, y)), Map.fact.diff_eq(s, t, Nat.add(n, 33n)))

# --- a key Map.set puts in -----------------------------------------------------

# What the first half of Map.set, down to the nearest leaf, gives: the map, `x` when it isn't in there yet, the key, and where the key leaves the leaf's.
def Map.fact.Walked(-V: Data) -> Type:
  Map<&2, V> & Maybe<&2, V> & String & Maybe<&2, Nat>

def Map.fact.walk(-V: Data, m: Map<&2, V>, +key: String, x: V) -> Map.fact.Walked(V):
  match m:
    case MTip{}: (MTip{}, Some{x}, key, None{})
    case MLeaf{k, v}: Map.upd.leaf(&2, V, v, x, k, key)
    case MNode{+p, lo, hi}: Map.upd.go(&2, V, MNode{p, lo, hi}, x, Map.bit(key, p))

# The value that is in the map or still to be put in, and the key.
def Map.fact.held(-V: Data, key: String, walked: Map.fact.Walked(V)) -> Maybe<&2, V> & String:
  match walked:
    case Tuple{m, Tuple{None{}, Tuple{k, at}}}: (Map.lookup(V, m, key), k)
    case Tuple{m, Tuple{Some{x}, Tuple{k, at}}}: (Some{x}, k)

law Map.fact.leaf_held:
  for -V: Data
  for diff: Maybe<&2, Nat>
  for -v: V
  for +x: V
  for -k: String
  for +key: String
  for e: {Map.fact.agrees(diff, String.eq(key, k)) == True{} : Bool}
  {Map.fact.held(V, key, Map.upd.fin(&2, V, v, x, k, key, diff)) == (Some{x}, key) : Maybe<&2, V> & String}

def Map.fact.leaf_held(V, diff, v, x, k, key, e):
  match diff:
    case None{}:
      %Equal.sym(Bool, String.eq(key, k), True{}, e) : {(Map.lookup.fin(V, Map.pop.leaf.eq(&2, V, x, k, _)), key) == (Some{x}, key) : Maybe<&2, V> & String}
      {==}
    case Some{p}: {==}

# Map.upd.go rebuilds the node around what it gets from the child.
def Map.fact.around(-V: Data, b: Bool, p: Nat, lo: Map<&2, V>, hi: Map<&2, V>, walked: Map.fact.Walked(V)) -> Map.fact.Walked(V):
  match b:
    case False{}: Map.lo(&2, V, Maybe<&2, V> & String & Maybe<&2, Nat>, p, hi, walked)
    case True{}: Map.hi(&2, V, Maybe<&2, V> & String & Maybe<&2, Nat>, p, lo, walked)

law Map.fact.upd_child:
  for -V: Data
  for +lo: Map<&2, V>
  for +hi: Map<&2, V>
  for b: Bool
  for -p: Nat
  for +key: String
  for -x: V
  {Map.upd.go(&2, V, MNode{p, lo, hi}, x, (key, b)) == Map.fact.around(V, b, p, lo, hi, Map.fact.walk(V, Map.fact.child(V, b, lo, hi), key, x)) : Map.fact.Walked(V)}

def Map.fact.upd_child(V, lo, hi, b, p, key, x):
  match lo hi b:
    case MTip{} hi False{}: {==}
    case MLeaf{k, v} hi False{}: {==}
    case MNode{q, c, d} hi False{}: {==}
    case lo MTip{} True{}: {==}
    case lo MLeaf{k, v} True{}: {==}
    case lo MNode{q, c, d} True{}: {==}

law Map.fact.around_held:
  for -V: Data
  for walked: Map.fact.Walked(V)
  for b: Bool
  for +lo: Map<&2, V>
  for +hi: Map<&2, V>
  for -p: Nat
  for +key: String
  for bit: {Map.bit(key, p) == (key, b) : String & Bool}
  {Map.fact.held(V, key, Map.fact.around(V, b, p, lo, hi, walked)) == Map.fact.held(V, key, walked) : Maybe<&2, V> & String}

def Map.fact.around_held(V, walked, b, lo, hi, p, key, bit):
  match walked b:
    case Tuple{+m, Tuple{None{}, Tuple{k, at}}} False{}:
      %Equal.sym(Maybe<&2, V>, Map.lookup(V, MNode{p, m, hi}, key), Map.lookup(V, m, key), Map.fact.in_child(V, m, hi, False{}, p, key, Map.lookup(V, m, key), bit, {==})) : {(_, k) == (Map.lookup(V, m, key), k) : Maybe<&2, V> & String}
      {==}
    case Tuple{+m, Tuple{None{}, Tuple{k, at}}} True{}:
      %Equal.sym(Maybe<&2, V>, Map.lookup(V, MNode{p, lo, m}, key), Map.lookup(V, m, key), Map.fact.in_child(V, lo, m, True{}, p, key, Map.lookup(V, m, key), bit, {==})) : {(_, k) == (Map.lookup(V, m, key), k) : Maybe<&2, V> & String}
      {==}
    case Tuple{m, Tuple{Some{y}, Tuple{k, at}}} False{}: {==}
    case Tuple{m, Tuple{Some{y}, Tuple{k, at}}} True{}: {==}

law Map.fact.node_held:
  for -V: Data
  for +b: Bool
  for +lo: Map<&2, V>
  for +hi: Map<&2, V>
  for -p: Nat
  for +key: String
  for +x: V
  for bit: {Map.bit(key, p) == (key, b) : String & Bool}
  for in_lo: {Map.fact.held(V, key, Map.fact.walk(V, lo, key, x)) == (Some{x}, key) : Maybe<&2, V> & String}
  for in_hi: {Map.fact.held(V, key, Map.fact.walk(V, hi, key, x)) == (Some{x}, key) : Maybe<&2, V> & String}
  {Map.fact.held(V, key, Map.fact.around(V, b, p, lo, hi, Map.fact.walk(V, Map.fact.child(V, b, lo, hi), key, x))) == (Some{x}, key) : Maybe<&2, V> & String}

def Map.fact.node_held(V, b, lo, hi, p, key, x, bit, in_lo, in_hi):
  match b:
    case False{}:
      %in_lo : {Map.fact.held(V, key, Map.fact.around(V, False{}, p, lo, hi, Map.fact.walk(V, lo, key, x))) == _ : Maybe<&2, V> & String}
      Map.fact.around_held(V, Map.fact.walk(V, lo, key, x), False{}, lo, hi, p, key, bit)
    case True{}:
      %in_hi : {Map.fact.held(V, key, Map.fact.around(V, True{}, p, lo, hi, Map.fact.walk(V, hi, key, x))) == _ : Maybe<&2, V> & String}
      Map.fact.around_held(V, Map.fact.walk(V, hi, key, x), True{}, lo, hi, p, key, bit)

law Map.fact.walk_held:
  for -V: Data
  for m: Map<&2, V>
  for +key: String
  for +x: V
  {Map.fact.held(V, key, Map.fact.walk(V, m, key, x)) == (Some{x}, key) : Maybe<&2, V> & String}

def Map.fact.walk_held(V, m, key, x):
  match m:
    case MTip{}: {==}
    case MLeaf{+k, v}: Map.fact.leaf_held(V, Map.diff(key, k, 0n), v, x, k, key, Map.fact.diff_eq(key, k, 0n))
    case MNode{+p, +lo, +hi}:
      %Equal.sym(String & Bool, Map.bit(key, p), (key, Map.fact.bit(key, p)), Map.fact.bit_key(key, p)) : {Map.fact.held(V, key, Map.upd.go(&2, V, MNode{p, lo, hi}, x, _)) == (Some{x}, key) : Maybe<&2, V> & String}
      %Equal.sym(Map.fact.Walked(V), Map.upd.go(&2, V, MNode{p, lo, hi}, x, (key, Map.fact.bit(key, p))), Map.fact.around(V, Map.fact.bit(key, p), p, lo, hi, Map.fact.walk(V, Map.fact.child(V, Map.fact.bit(key, p), lo, hi), key, x)), Map.fact.upd_child(V, lo, hi, Map.fact.bit(key, p), p, key, x)) : {Map.fact.held(V, key, _) == (Some{x}, key) : Maybe<&2, V> & String}
      Map.fact.node_held(V, Map.fact.bit(key, p), lo, hi, p, key, x, Map.fact.bit_key(key, p), Map.fact.walk_held(V, lo, key, x), Map.fact.walk_held(V, hi, key, x))

# What `key` is looked up as once Map.set has put `held` in where the walk ended.
def Map.fact.put(-V: Data, m: Map<&2, V>, at: Maybe<&2, Nat>, key: String, held: Maybe<&2, V> & String) -> Maybe<&2, V>:
  match held:
    case Tuple{None{}, k}: None{}
    case Tuple{Some{x}, k}: Map.lookup(V, Map.set.fin(&2, V, (m, Some{x}, k, at)), key)

law Map.fact.put_held:
  for -V: Data
  for at: Maybe<&2, Nat>
  for m: Map<&2, V>
  for +key: String
  for +x: V
  {Map.fact.put(V, m, at, key, (Some{x}, key)) == Some{x} : Maybe<&2, V>}

def Map.fact.put_held(V, at, m, key, x):
  match at:
    case None{}: Map.fact.in_leaf(V, key, x)
    case Some{p}: Map.fact.in_ins(V, m, key, x, p)

law Map.fact.set_fin:
  for -V: Data
  for walked: Map.fact.Walked(V)
  for +key: String
  for +x: V
  for e: {Map.fact.held(V, key, walked) == (Some{x}, key) : Maybe<&2, V> & String}
  {Map.lookup(V, Map.set.fin(&2, V, walked), key) == Some{x} : Maybe<&2, V>}

def Map.fact.set_fin(V, walked, key, x, e):
  match walked:
    case Tuple{m, Tuple{None{}, Tuple{k, at}}}:
      %e : {Map.lookup(V, m, key) == Pair.fst(Maybe<&2, V>, String, _) : Maybe<&2, V>}
      {==}
    case Tuple{m, Tuple{Some{y}, Tuple{k, at}}}:
      %Map.fact.put_held(V, at, m, key, x) : {Map.fact.put(V, m, at, key, (Some{y}, k)) == _ : Maybe<&2, V>}
      %e : {Map.fact.put(V, m, at, key, (Some{y}, k)) == Map.fact.put(V, m, at, key, _) : Maybe<&2, V>}
      {==}

law Map.fact.set_walk:
  for -V: Data
  for m: Map<&2, V>
  for -key: String
  for -x: V
  {Map.set(&2, V, m, key, x) == Map.set.fin(&2, V, Map.fact.walk(V, m, key, x)) : Map<&2, V>}

def Map.fact.set_walk(V, m, key, x):
  match m:
    case MTip{}: {==}
    case MLeaf{k, v}: {==}
    case MNode{p, lo, hi}: {==}

# --- lemmas, each stated left to right as a rewrite -----------------------------

law Map.lemma.lookup_new:
  for -V: Data
  for key: String
  {Map.lookup(V, Map.new(&2, V), key) == None{} : Maybe<&2, V>}

def Map.lemma.lookup_new(V, key):
  {==}

law Map.lemma.lookup_set:
  for -V: Data
  for +m: Map<&2, V>
  for +key: String
  for +x: V
  {Map.lookup(V, Map.set(&2, V, m, key, x), key) == Some{x} : Maybe<&2, V>}

def Map.lemma.lookup_set(V, m, key, x):
  %Equal.sym(Map<&2, V>, Map.set(&2, V, m, key, x), Map.set.fin(&2, V, Map.fact.walk(V, m, key, x)), Map.fact.set_walk(V, m, key, x)) : {Map.lookup(V, _, key) == Some{x} : Maybe<&2, V>}
  Map.fact.set_fin(V, Map.fact.walk(V, m, key, x), key, x, Map.fact.walk_held(V, m, key, x))
