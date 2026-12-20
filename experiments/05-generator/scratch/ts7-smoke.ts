// Can TS 7's native API walk the app's types the way the generator needs?
import { API, TypeFlags, SymbolFlags } from "typescript/sync";
import { resolve } from "node:path";

const dir = resolve(import.meta.dir, "../example");
const file = resolve(dir, "src/types.ts");
const api = new API({ cwd: dir });
const snap = api.createSnapshot({ openFiles: [file] }) as any;
console.log("snapshot keys:", Object.keys(snap), typeof snap.getDefaultProjectForFile);
const s = snap.snapshot ?? snap;
const project = s.getDefaultProjectForFile(file);
const checker = project.checker;
const sf = project.program.getSourceFile(file);
const modSym = checker.getSymbolOfSourceFile ? checker.getSymbolOfSourceFile(sf) : checker.getSymbolAtLocation(sf);
for (const sym of checker.getExportsOfModule(modSym)) {
  const t = checker.getDeclaredTypeOfSymbol(sym);
  const isUnion = (t.flags & TypeFlags.Union) !== 0;
  console.log(sym.name, "alias:", !!(sym.flags & SymbolFlags.TypeAlias), "->", checker.typeToString(t), "| union:", isUnion);
  for (const m of isUnion ? (t as any).getTypes() : [t]) {
    for (const p of checker.getPropertiesOfType(m)) {
      const pt = checker.getTypeOfSymbol(p);
      const marker = (pt.flags & TypeFlags.Intersection) ? checker.getPropertyOfType(pt, "__bend") : undefined;
      const kind = marker ? checker.typeToString(checker.getTypeOfSymbol(marker)) : "";
      console.log("   ", p.name, (p.flags & SymbolFlags.Optional) ? "?" : "", ":", checker.typeToString(pt), kind && `[brand ${kind}]`, "array:", checker.isArrayType(pt));
    }
  }
}
api.close();
