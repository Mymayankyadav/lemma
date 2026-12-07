## Incident #2031: MCP PDF.js deployment size

The MCP deploy on main at `4786de60308177cfa45e282560ae340432d526a5`
failed with HTTP 413 after the bundler included the full PDF.js npm package.

This incident fix vendors only the unchanged PDF.js 6.4.299 minified legacy
runtime and worker, with the upstream license, source and SHA-256 digests.
The reader will import the runtime locally and register the statically imported
worker for in-thread use. The existing integrity-checked support-asset loader
stays unchanged.

Verification in progress: import and module-graph budget regressions, reader
PDF and figure tests, MCP self-test, and fresh-subagent self-review.
