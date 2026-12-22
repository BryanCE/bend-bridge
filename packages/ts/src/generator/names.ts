/**
 * The names generated TS files give their own imports and helpers. Each starts with `$`: a module's
 * export name never does (it is sanitized to word characters), and the type reader refuses app
 * types that do, so no app type or module can collide with them.
 *
 * @module
 */
import type { K } from "@bend-bridge/core";

/** The runtime (`@bend-bridge/ts`), in every generated file. */
export const RT = "$rt";
/** The module that exports an app type, as the type reader writes it: the app's types file, imported by the codecs file, or the source file the emitter puts in its place. */
export const APP = "$App";
/** Starts the `tsExpr` of a type written in place, with no name to import; the type's text follows. */
const IN_PLACE = "$inPlace ";
export const inPlaceExpr = (text: string): string => IN_PLACE + text;
/** The text of a type written in place; undefined when `tsExpr` starts from a named type. */
export const inPlaceText = (tsExpr: string): string | undefined => (tsExpr.startsWith(IN_PLACE) ? tsExpr.slice(IN_PLACE.length) : undefined);
/**
 * A type argument in the `tsExpr` of a generic type's instance (`$App.Page<$Arg("...")>`). It is kept as a type of the IR, as each
 * generated file has its own way to write one. {@link withArguments} writes them out.
 */
export const argumentExpr = (k: K): string => `$Arg(${JSON.stringify(JSON.stringify(k))})`;
/** `tsExpr` with each type argument as `write` gives it. The text of a tag or a field name is left alone. */
export const withArguments = (tsExpr: string, write: (k: K) => string): string =>
  tsExpr.replace(/\$Arg\(("(?:[^"\\]|\\.)*")\)|"(?:[^"\\]|\\.)*"/g, (text, written: string | undefined) => (written === undefined ? text : write(JSON.parse(String(JSON.parse(written))) as K)));
/** The codecs file, in a bindings file. */
export const CODECS = "$T";
/** The compiled Bend types module (its Map builders), in the codecs file. */
export const BUILDERS_MODULE = "$Builders";
/** The Map builders the codecs file exports for the bindings. */
export const MAP_BUILDERS = "$mapBuilders";
/** The compiled Bend module, in a bindings file (`$Core` as imported, `$core` as a record of defs). */
export const CORE_MODULE = "$Core";
export const CORE = "$core";
