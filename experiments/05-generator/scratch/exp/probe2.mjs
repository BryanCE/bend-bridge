import M from "./main.mjs";
const list = (xs) => xs.reduceRight((tail, head) => ({ $: "Con", head, tail }), { $: "Nil" });
const entries = { alice: 3, bob: 7, "": 1, "über": 9, al: 4 };
const m = M["lib:bendts.map.Nat.from"](list(Object.entries(entries).map(([k, v]) => ({ $: "Tuple", fst: k, snd: v }))));
for (const k of ["alice", "bob", "", "über", "al", "zed"]) console.log(JSON.stringify(k), "->", M.lookup(m, k));
const read = (n, out = {}) => (n.$ === "MLeaf" ? (out[n.key] = n.val, out) : n.$ === "MNode" ? (read(n.lo, out), read(n.hi, out)) : out);
console.log("read back:", read(m));
console.log("dup keys (last wins?):", M.lookup(M["lib:bendts.map.Nat.from"](list([{ $: "Tuple", fst: "k", snd: 1 }, { $: "Tuple", fst: "k", snd: 2 }])), "k"));
