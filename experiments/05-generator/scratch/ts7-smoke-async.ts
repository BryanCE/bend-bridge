// Can TS 7's native API walk the app's types the way the generator needs?
import { API, TypeFlags, SymbolFlags } from "typescript/async";
import { resolve } from "node:path";

const dir = resolve(import.meta.dir, "../example");
const file = resolve(dir, "src/types.ts");
const api = new API({ cwd: dir });
const snap = await api.createSnapshot({ openFiles: [file] }) as any;
console.log("snapshot keys:", Object.keys(snap), typeof snap.getDefaultProjectForFile);
const s = snap.snapshot ?? snap;
const project = await s.getDefaultProjectForFile(file);
const checker = project.checker;
const sf = await project.program.getSourceFile(file);
const modSym = checker.getSymbolOfSourceFile ? await checker.getSymbolOfSourceFile(file) : await checker.getSymbolAtLocation(sf);
for (const sym of await checker.getExportsOfModule(modSym)) {
  const t = await checker.getDeclaredTypeOfSymbol(sym);
  const isUnion = (t.flags & TypeFlags.Union) !== 0;
  console.log(sym.name, "alias:", !!(sym.flags & SymbolFlags.TypeAlias), "->", await checker.typeToString(t), "| union:", isUnion);
  for (const m of isUnion ? await (t as any).getTypes() : [t]) {
    for (const p of await checker.getPropertiesOfType(m)) {
      const pt = await checker.getTypeOfSymbol(p);
      const marker = (pt.flags & TypeFlags.Intersection) ? await checker.getPropertyOfType(pt, "__bend") : undefined;
      const kind = marker ? await checker.typeToString(await checker.getTypeOfSymbol(marker)) : "";
      console.log("   ", p.name, (p.flags & SymbolFlags.Optional) ? "?" : "", ":", await checker.typeToString(pt), kind && `[brand ${kind}]`, "array:", await checker.isArrayType(pt));
    }
  }
}
await api.close();
