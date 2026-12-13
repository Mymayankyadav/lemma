## Part D

Agent: chat-583106#k9v2. Base: 77c7ce25a65db81dad6cf0760972c9c08f46f7bc.

Partial implementation, not Done. Expanded the bounded offline cache to actual Study and Calendar key shapes (including structured filters and infinite card pages) and explicitly excluded the Life workspace projection. Kept the existing redaction and size/age limits, and propagated the owner through all merge/bounding paths. Regression coverage: tests/unit/lib/os-f10d-offline-cache.test.ts; the old strict-allowlist assertion now accepts Atlas and Insights as required by Part D. No tests deleted, skipped, retried or loosened beyond that changed behavior.

Remaining: persistent atomic sync cursor and reset/error recovery; startup hydration gate; journal freshness and complete invalidation map; parallel boot prefetch; derived Atlas model serialization and non-query-backed task/calendar reads; real held-network and account-transition Playwright coverage. Do not mark the bundle Done based on this branch alone.

Tests not run: local checkout unavailable (container DNS cannot resolve github.com); dependencies and Chromium not installed from this repository. Connector-only commit, unverified.
