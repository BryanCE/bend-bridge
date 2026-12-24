# Code of others in `bend-ts`

`bend-ts` is bend-bridge's own code, under the MIT License in `../LICENSE`, compiled together with this:

| What | Version | License | Files |
|---|---|---|---|
| [Bend](https://github.com/bendlang/bend)'s checker and its Base library | 2.0.41 | Apache-2.0 | `bend/LICENSE` |
| [TypeScript](https://github.com/microsoft/TypeScript)'s API | 7.1.2 | Apache-2.0 | `typescript/LICENSE`, `typescript/NOTICE.txt` |
| [vscode-jsonrpc](https://github.com/microsoft/vscode-languageserver-node), which TypeScript holds | 10.0.0 | MIT | `vscode-jsonrpc/License.txt` |
| [Bun](https://github.com/oven-sh/bun)'s runtime | 1.5.0 | MIT, and others for the parts its file lists | `bun/LICENSE.md` |

## bend

The checker is a changed copy. `vendor/bend/README.md` in [`@bend-bridge/core`](https://www.npmjs.com/package/@bend-bridge/core) says what changed.

## bun

Its licence file says:

> Bun statically links JavaScriptCore (and WebKit) which is LGPL-2 licensed.
>
> If you statically link against an LGPL’d library, you must also provide your application in an object (not necessarily source) format, so that a user has the opportunity to modify the library and relink the application.

The same file says where WebKit's source is and how to build Bun with a changed one. The source of `bend-ts`, and `scripts/compile.ts`, which compiles it with the Bun that is installed, are in [bend-bridge](https://github.com/BryanCE/bend-bridge).
