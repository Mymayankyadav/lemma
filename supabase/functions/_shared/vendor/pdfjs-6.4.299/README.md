# PDF.js 6.4.299 runtime

These files are copied byte for byte from the `pdfjs-dist` 6.4.299 npm package
already pinned by Lemma's `package-lock.json`:

- Package: https://www.npmjs.com/package/pdfjs-dist/v/6.4.299
- Source archive: https://registry.npmjs.org/pdfjs-dist/-/pdfjs-dist-6.4.299.tgz
- Upstream project: https://github.com/mozilla/pdf.js
- License: Apache-2.0; the unchanged package `LICENSE` is included here.

| Vendored file | Path in the package | Bytes | SHA-256 |
| --- | --- | ---: | --- |
| `pdf.min.mjs` | `legacy/build/pdf.min.mjs` | 523774 | `bccc24ea711db8e44503629519904a5292d73b9daaa214bbe7cdcc282b0f4259` |
| `pdf.worker.min.mjs` | `legacy/build/pdf.worker.min.mjs` | 1321307 | `145d2dd3ab0c86151011dba95acfa2d5336e2accd59388ea43dbee0efddaaec6` |
| `LICENSE` | `LICENSE` | 10174 | `0d542e0c8804e39aa7f37eb00da5a762149dc682d7829451287e11b938e94594` |

The MCP reader imports the runtime locally and statically imports the worker,
registering its module namespace as `globalThis.pdfjsWorker` before creating a
document. PDF.js uses that worker in-thread, so the Edge bundle needs only these
two JavaScript files. The other builds, source maps, cmaps, fonts and Wasm are
not vendored. `mcp/reader-pdf-assets.ts` continues to fetch the existing bounded
support assets from the pinned version and verify its image-decoder digests.

To reproduce the copies after installing the locked dependencies, run from the
repository root:

```sh
cp node_modules/pdfjs-dist/legacy/build/pdf.min.mjs supabase/functions/_shared/vendor/pdfjs-6.4.299/
cp node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs supabase/functions/_shared/vendor/pdfjs-6.4.299/
cp node_modules/pdfjs-dist/LICENSE supabase/functions/_shared/vendor/pdfjs-6.4.299/
sha256sum supabase/functions/_shared/vendor/pdfjs-6.4.299/*.mjs supabase/functions/_shared/vendor/pdfjs-6.4.299/LICENSE
```

Do not edit or re-minify the vendored files.
