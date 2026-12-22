import { test } from "bun:test";
import { plain, read } from "./read.ts";
test("probe", async () => {
  const codes: [string,string][] = [
    ["Nat", "if (ev.type === \"cash\") return [ev].length; return 0;"],
    ["Nat", "if (ev.type === \"cash\") { const c: Cash[] = [ev]; return c.length; } return 0;"],
    ["Nat", "const c: Ev[] = [ev, ...evs, { type: \"cash\", n: a }]; return c.length;"],
    ["Nat", "const c: (Ev | undefined)[] = [ev, undefined]; return c.length;"],
    ["Nat", "const c: Label[] = [name, a, lab]; return c.length;"],
    ["Nat", "const c: Int[] = [a, i, 3]; return c.length;"],
    ["Nat", "const c: (Int | undefined)[] = [a, m]; return c.length;"],
    ["Nat", "const c: (Nat | null | undefined)[] = [undefined, null, a, m]; return c.length;"],
    ["Nat", "return [lab, name].length;"],
    ["Nat", "return [role].length;"],
    ["Nat", "return [lines[0]].length;"],
    ["Nat", "return [lines, []].length;"],
    ["Nat", "const c: Role[] = [\"owner\", role]; return c.length;"],
  ];
  const r = await read({ file: "probe", imports: 'import type { Int, Nat } from "@bend-bridge/ts";\nimport type { LineItem, Role, Cash, Ev, Label } from "./types.ts";\n', types: '\nexport type Label = string | Nat;\nexport type Role = "owner" | "editor" | "viewer";\nexport interface Cash { type: "cash"; n: Nat }\nexport interface Card { type: "card"; s: string }\nexport type Ev = Cash | Card;\n' }, "probe", codes.map(([t, c], i) => `export function f${i}(a: Nat, b: Nat, i: Int, m: Nat | undefined, name: string, on: boolean, role: Role, ns: Nat[], lines: LineItem[], lab: Label, evs: Ev[], ev: Ev): ${t} { ${c} }\n`).join("") + "export function g<T>(x: T, xs: T[]): Nat { return [x, ...xs].length; }\nexport function h(a: Nat, name: string): Nat { return g(a, []) + g(name, []); }\n");
  for (const [i, [, c]] of codes.entries()) { const f = r.fns.find((x) => x.name === `f${i}`); console.log(i, c, f ? "ok" : "NO FN"); }
  console.log(r.fns.map((f) => f.name).join());
  for (const p of r.problems) console.log(p.where, "|", p.problem, "|", p.fix);
}, 60000);
