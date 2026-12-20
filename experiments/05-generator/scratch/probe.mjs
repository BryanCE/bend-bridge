import M from "./mod.mjs";
console.log(Object.keys(M));
for (const tag of ["Pending", "T.Pending", "types.Pending"]) {
  try { console.log(tag, "->", JSON.stringify(M.pay({ $: tag }, 5))); } catch (e) { console.log(tag, "-> THROWS", String(e).slice(0, 200)); }
}
try { console.log("first", JSON.stringify(M.first({ $: "Con", head: { $: "types.Red" }, tail: { $: "Nil" } }))); } catch (e) { console.log("first THROWS", String(e).slice(0,200)); }
