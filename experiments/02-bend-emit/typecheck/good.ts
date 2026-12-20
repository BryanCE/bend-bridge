import core, { area, sum, double, parse_add, type Shape, type BendList, type BendMaybe } from "../dist/core.mjs";

const sq: Shape = { $: "Square", s: 5 };
const a: number = area(sq);
const l: BendList<number> = { $: "Con", head: 1, tail: { $: "Nil" } };
const s: number = sum(l, 0);
const d: number = double(21);
const m: BendMaybe<number> = parse_add("2", "40");
const viaDefault: number = core.area({ $: "Circle", r: 2 });

// Narrowing on the tag works like any TS discriminated union.
function show(x: Shape): string {
  switch (x.$) {
    case "Circle": return `circle ${x.r}`;
    case "Square": return `square ${x.s}`;
  }
}
const v: number = m.$ === "Some" ? m.value : 0;

console.log(a, s, d, v, viaDefault, show(sq));
