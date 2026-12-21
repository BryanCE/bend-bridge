// The one owner of generated TS text: names, comments, specifiers and imports (R4 #19, #22, #23, #24).
import { expect, test } from "bun:test";
import { docComment, identifier, importsUsed, lineComment, relativeSpecifier, specifierProblem } from "../src/generator/ts-text.ts";

test("a module name becomes a legal strict-mode binding (#19)", () => {
  expect(["arguments", "eval", "default", "9lives", "pay-ments", "payment"].map(identifier)).toEqual(["arguments_", "eval_", "default_", "_9lives", "pay_ments", "payment"]);
});

test("comments can't end early on any JS line terminator (#23)", () => {
  const [ls, ps] = [String.fromCharCode(0x2028), String.fromCharCode(0x2029)];
  const c = lineComment(`a\nb\r\nc${ls}d${ps}e`);
  expect(c.startsWith("// a")).toBe(true);
  expect(["\n", "\r", ls, ps].some((t) => c.includes(t))).toBe(false);
  const d = docComment(["x */ y", "a\nb"], "  ");
  expect(d).toContain("*\\/");
  expect(d.split("\n")).toHaveLength(4);
});

test("a path with #, ? or % can't be an import specifier (#22)", () => {
  expect(["src/bend/payment#2", "a?b", "a%20b"].map(specifierProblem).every((p) => typeof p === "string")).toBe(true);
  expect(specifierProblem("src/bend/payment")).toBeUndefined();
});

test("relative specifiers always start with ./ or ../", () => {
  expect(relativeSpecifier("/a/b/x.ts", "/a/b/y.ts")).toBe("./y.ts");
  expect(relativeSpecifier("/a/b/x.ts", "/a/c/y.ts")).toBe("../c/y.ts");
  expect(relativeSpecifier("/a/x.ts", "/a/.hidden/y.ts")).toBe("./.hidden/y.ts");
});

test("only the imports a file uses are written; an empty file is still a module (#24)", () => {
  const imports = [["$rt", "import * as $rt from 'r';"], ["$T", "import * as $T from 't';"]] as const;
  expect(importsUsed(imports, "export const x = $rt.nat();")).toEqual(["import * as $rt from 'r';"]);
  expect(importsUsed(imports, "const y = 1;")).toEqual(["export {};"]);
});
