// Calls the generated module the way a TS backend would, right and wrong.
import Core from "./core.mjs";

const tryIt = (label: string, f: () => unknown) => {
  try {
    console.log(label.padEnd(34), JSON.stringify(f()));
  } catch (e) {
    console.log(label.padEnd(34), "THROWS:", String(e));
  }
};

console.log("exports:", Object.keys(Core));

// Right
tryIt("area(Square 5)", () => Core.area({ $: "Square", s: 5 }));
tryIt("sum(linked [1,2,3])", () =>
  Core.sum({ $: "Con", head: 1, tail: { $: "Con", head: 2, tail: { $: "Con", head: 3, tail: { $: "Nil" } } } }, 0));
tryIt("double(21)", () => Core.double(21));
tryIt("parse_add('2','40')", () => Core.parse_add("2", "40"));
tryIt("parse_add('x','40')", () => Core.parse_add("x", "40"));
tryIt("curried double partial", () => Core.parse_add("1")("2"));

// Wrong: what a TS user would naturally type, or a typo
tryIt("sum(JS array [1,2,3])", () => Core.sum([1, 2, 3], 0));
tryIt("area(misspelled tag)", () => Core.area({ $: "Sqare", s: 5 }));
tryIt("area(Square -5)", () => Core.area({ $: "Square", s: -5 }));
tryIt("area(Square 2.5)", () => Core.area({ $: "Square", s: 2.5 }));
tryIt("area(Square 70000) overflow", () => Core.area({ $: "Square", s: 70000 }));
tryIt("double(-1)", () => Core.double(-1));
tryIt("double(2**48) past Nat limit", () => Core.double(2 ** 48));
tryIt("add_zero(5) (a proof)", () => Core.add_zero(5));
