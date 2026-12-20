// Each line should be a tsc error. Labels in comments match the report.
import core, { area, sum, double, parse_add, add_zero, type Shape } from "../dist/core.mjs";

area({ $: "Sqare", s: 5 });              // B1 typo in tag
area({ $: "Circle", s: 5 });             // B2 wrong field for constructor
area({ $: "Square" });                   // B3 missing field
area({ $: "Square", s: "5" });           // B4 string for number
sum([1, 2, 3], 0);                       // B5 JS array for BendList
double(21n);                             // B6 bigint (the old Nat encoding)
const n: number = parse_add("1", "2");   // B7 forgot Maybe
core["sum"](null, 0);                    // B8 null list via default export
area({ $: "Square", s: -5 });            // B9 negative U32 (expect NOT caught)
area({ $: "Square", s: 2.5 });           // B10 fractional U32 (expect NOT caught)
double(-1);                              // B11 negative Nat (expect NOT caught)
const json = JSON.parse('{"$":"Sqare"}') as Shape; area(json); // B12 cast from JSON (expect NOT caught)
