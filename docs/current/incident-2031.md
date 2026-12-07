## Incident #2031: MCP PDF.js deployment size

The MCP deploy on main at `4786de60308177cfa45e282560ae340432d526a5`
failed with HTTP 413 after the bundler included the full PDF.js npm package.

The reader now imports the PDF.js 6.4.299 minified legacy runtime by relative
path after installing its geometry support. It statically imports the matching
worker and sets `globalThis.pdfjsWorker` before `getDocument`, so PDF.js uses
the bundled worker in-thread.

Only `pdf.min.mjs`, `pdf.worker.min.mjs` and the upstream Apache-2.0 `LICENSE`
are copied into `supabase/functions/_shared/vendor/pdfjs-6.4.299/`. Each is
byte-identical to the pinned npm package. The adjacent README records the
source archive, original paths, byte counts and SHA-256 digests. The runtime
files total 1,845,081 bytes. `reader-pdf-assets.ts` is unchanged: support files
remain fetched through its existing allow-lists, bounds and Wasm integrity
checks.

### Regression and verification

`tests/mcp/incident-2031-bundle.test.ts` scans all Edge function files for the
forbidden PDF.js npm reference. It also runs exactly
`deno info --json supabase/functions/mcp/index.ts`, rejects incomplete graphs,
requires both vendored runtime modules, sums the reported module sizes, and
enforces a 10,000,000-byte ceiling.

| Check | Result |
| --- | --- |
| Same regression on a source archive of main `4786de60308177cfa45e282560ae340432d526a5` | Fails: `reader-pdf.ts` imports the npm package and the vendored runtime is absent from the graph. |
| `deno test -A --no-check tests/mcp/incident-2031-bundle.test.ts` on the fix | Both tests pass. The resolved graph reports 3,028,944 bytes across 158 modules, including both runtime files. |
| `deno test -A --no-check tests/mcp/reader-connector.test.ts` | All four tests pass, including reader self-test, real PDF rendering through the MCP protocol for full and ranged HTTP responses, and bounded support-file access. |
| `node tests/mcp/reader-figure-bundle.mjs` | Passes: generated figure validator matches its source. |
| `node tests/mcp/sql/reader-figure-storage-limit.mjs` | Passes: figure create, update and read-along reply accept 65,536 stored JSONB bytes and reject 65,537. |
| `node tests/mcp/sql/reader-connector.mjs` | Passes: grants, owner isolation, reads and edits, read-along, search, Undo and Redo. |
| `PGLITE_MODULE=<local PGlite module URL> deno run -A tests/mcp/local.ts` | Runs 14 checks: 13 pass; the existing local adapter rejects a filter during `prompt history undo and redo`. The same failure reproduces on untouched main. |
| Byte comparisons and SHA-256 checks | All three vendor copies match the 6.4.299 package; the asset loader matches main. |
| `node scripts/ci/lint.mjs`; `git diff --check` | Pass. |

The PDF protocol fixture verifies 240 by 280 PNG output and actual pixels for
a coloured rectangle, embedded glyph, thin fraction rule and dashed strokes.
It also verifies safe refusal of unsupported pages and failed ranges, without
exposing signed Storage URLs. These tests execute the vendored runtime and
statically included worker.

Deno's JSON reports source sizes for ESM modules, but not for npm/external
package references. The graph total is therefore the requested module-size
sum, not a measurement of the Supabase deployment archive. The separate npm
import guard catches the package-packing regression on main; main's 34 MB
deployment size must not be inferred from Deno's smaller source-size sum.

### Environment and existing gap

Verification used Deno 2.9.6 and isolated PGlite 0.5.13. The full `npm ci`
attempt ran out of disk space. Focused test dependencies were installed outside
the checkout and linked locally; no dependency declaration or lockfile changed.
Deno's network requests needed the configured HTTP proxy in `ALL_PROXY` and
`all_proxy`. Deno tests used `--no-check` because the incomplete frontend
installation lacked Node type declarations; their runtime assertions ran.

The full MCP self-test's `Unsupported test filter` failure is unchanged on main
and belongs to its local test adapter. It is recorded for Control rather than
patched in this bundle-only incident. Production deployment and hosted smoke
remain the normal post-merge workflow's verification.

Nothing left in the incident fix; the pre-existing full self-test adapter
failure and post-merge deployment verification are the exact remaining gaps.
