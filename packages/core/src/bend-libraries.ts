/**
 * The Bend libraries bend-bridge ships, one row each: the file in this package's bend/ folder, the name generated Bend imports it
 * by, what it is about, and when a build needs it. A new library is a row here.
 *
 * @module
 */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { usesInt, type TypeSet } from "./ir.ts";

/** The alias int.bend goes by in every generated file. */
export const INT_ALIAS = "BendBridgeInt";

/** The aliases generated Bend uses: the types as `T.`, the translated module as `P.`, the law statements as `L.`, nat.bend as `N.`, string.bend as `S.`, list.bend as `E.`, map.bend as `M.`, sized.bend as `W.`. Proofs use the same. int.bend goes by {@link INT_ALIAS}. */
export const TRANSLATION_ALIASES = { types: "T", module: "P", laws: "L", lemmas: "N", strings: "S", lists: "E", maps: "M", sized: "W" } as const;

/** What a generated file calls each library it imports. */
export type LibraryKey = "lemmas" | "strings" | "lists" | "int" | "maps" | "sized";

/** Which builds ship a library: every one with a translation, as a proof may use it, or only those whose types (`byTypes`) or generated defs and laws use it. */
type Shipped = { readonly when: "translated" } | { readonly when: "used"; readonly because: string; readonly byTypes?: { readonly uses: (types: TypeSet) => boolean; readonly because: string } };

export type BendLibrary = {
  readonly as: LibraryKey;
  /** The file's name, in this package and beside the generated types. */
  readonly file: string;
  /** What every version of the file starts with, which tells it from a file of the developer's own. */
  readonly mark: string;
  readonly alias: string;
  /** What it is about, as the build's messages say it. */
  readonly about: string;
  readonly shipped: Shipped;
  /** The libraries its file imports, which a build that ships it ships too. */
  readonly imports?: readonly LibraryKey[];
};

/** Every library, in the order the search rewrites with their lemmas. */
export const BEND_LIBRARIES: readonly BendLibrary[] = [
  { as: "lemmas", file: "nat.bend", mark: "# bend-bridge Nat:", alias: TRANSLATION_ALIASES.lemmas, about: "Nat", shipped: { when: "translated" } },
  { as: "strings", file: "string.bend", mark: "# bend-bridge String:", alias: TRANSLATION_ALIASES.strings, about: "String", shipped: { when: "translated" } },
  { as: "lists", file: "list.bend", mark: "# bend-bridge List:", alias: TRANSLATION_ALIASES.lists, about: "List", shipped: { when: "translated" } },
  { as: "int", file: "int.bend", mark: "# bend-bridge Int:", alias: INT_ALIAS, about: "Int", shipped: { when: "used", because: "your functions or laws use Int", byTypes: { uses: usesInt, because: "your types use Int" } } },
  { as: "maps", file: "map.bend", mark: "# bend-bridge Map:", alias: TRANSLATION_ALIASES.maps, about: "maps by key", shipped: { when: "used", because: "your functions or laws read a map by key" }, imports: ["strings"] },
  { as: "sized", file: "sized.bend", mark: "# bend-bridge Sized:", alias: TRANSLATION_ALIASES.sized, about: "whole numbers of a fixed size", shipped: { when: "used", because: "your functions or laws use whole numbers of a fixed size" }, imports: ["int", "lemmas"] },
];

/** A library's row, by the name generated files give it. */
export function bendLibrary(as: LibraryKey): BendLibrary {
  const library = BEND_LIBRARIES.find((l) => l.as === as);
  if (!library) throw new Error(`bend-bridge: no Bend library goes by ${as}`);
  return library;
}

/** Where a library ships in this package. */
export const shippedPath = ({ file }: Pick<BendLibrary, "file">): string => fileURLToPath(new URL(`../bend/${file}`, import.meta.url));

/** Where a library goes in an app: beside the generated Bend types, so Bend code can `import ./int.bend as I`. */
export const pathBesideTypes = ({ file }: Pick<BendLibrary, "file">, typesBendFile: string): string => join(dirname(typesBendFile), file);

/** The libraries a build ships, each with why, in table order. `uses` says whether the translation uses an alias; undefined in a build that translates nothing. */
export const neededLibraries = (types: TypeSet, uses: ((alias: string) => boolean) | undefined): readonly { readonly library: BendLibrary; readonly because: string }[] =>
  BEND_LIBRARIES.flatMap((library) => {
    const importers = BEND_LIBRARIES.filter(({ imports }) => imports?.includes(library.as));
    const because = [library, ...importers].map((l) => whyNeeded(l, types, uses)).find((why) => why !== undefined);
    return because === undefined ? [] : [{ library, because }];
  });

function whyNeeded({ about, alias, shipped }: BendLibrary, types: TypeSet, uses: ((alias: string) => boolean) | undefined): string | undefined {
  switch (shipped.when) {
    case "translated": return uses && `proofs of your laws may use lemmas about ${about}`;
    case "used": {
      if (shipped.byTypes?.uses(types)) return shipped.byTypes.because;
      return uses?.(alias) ? shipped.because : undefined;
    }
  }
}
