// Loaded with `node --import`: the typescript package is not installed, as in an app that only uses the runtime.
import { registerHooks } from "node:module";

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "typescript" || specifier.startsWith("typescript/"))
      throw Object.assign(new Error(`Cannot find package '${specifier}'`), { code: "ERR_MODULE_NOT_FOUND" });
    return next(specifier, context);
  },
});
