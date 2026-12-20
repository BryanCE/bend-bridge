// Same probe as 01-mjs, against bend-emit's typed module.
// Wrong calls go through JSON.parse, the way a backend receives them:
// typed by a TS annotation, never checked.
import { area, sum, double, parse_add, type Shape, type BendList } from "./dist/core.mjs";

const tryIt = (label: string, f: () => unknown) => {
  try {
    console.log(label.padEnd(34), JSON.stringify(f()));
  } catch (e) {
    console.log(label.padEnd(34), "THROWS:", String(e));
  }
};
const fromRequest = <T>(json: string): T => JSON.parse(json) as T;

// Right
tryIt("area(Square 5)", () => area({ $: "Square", s: 5 }));
const list: BendList<number> = { $: "Con", head: 1, tail: { $: "Con", head: 2, tail: { $: "Nil" } } };
tryIt("sum(linked [1,2])", () => sum(list, 0));
tryIt("double(21)", () => double(21));
tryIt("parse_add('2','40')", () => parse_add("2", "40"));

// Wrong, arriving from a request body
tryIt("sum(JS array from JSON)", () => sum(fromRequest<BendList<number>>("[1,2,3]"), 0));
tryIt("area(misspelled tag)", () => area(fromRequest<Shape>('{"$":"Sqare","s":5}')));
tryIt("area(Circel typo -> Square path)", () => area(fromRequest<Shape>('{"$":"Circel","r":5}')));
tryIt("area(Square -5)", () => area(fromRequest<Shape>('{"$":"Square","s":-5}')));
tryIt("area(Square 2.5)", () => area(fromRequest<Shape>('{"$":"Square","s":2.5}')));
tryIt("area(Square \"5\")", () => area(fromRequest<Shape>('{"$":"Square","s":"5"}')));
tryIt("area(missing field)", () => area(fromRequest<Shape>('{"$":"Square"}')));
tryIt("double(-1)", () => double(fromRequest<number>("-1")));
