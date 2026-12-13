## Part D

Agent: chat-583106#k9v2. Base: 77c7ce25a65db81dad6cf0760972c9c08f46f7bc.

Partial implementation, not Done. Expanded the bounded offline cache to actual Study and Calendar key shapes (including structured filters and infinite card pages), explicitly excluded the Life workspace projection, kept redaction and size/age limits, and propagated the owner through all merge/bounding paths. Returning sessions start snapshot hydration before mounting the router. The feed commits a cursor and the corresponding snapshot in one IndexedDB record after a drained delta batch; old affected projections are dropped, invalidated/failed queries are not persisted, and compare-and-write protects against a stale tab or pre-checkpoint save. Sign-out/owner switch removes both stores and the in-memory checkpoint. Reset and error cause full invalidation; known changes reach Cards, forecast, Calendar ranges and Progress. Focus/visibility wakeups share the in-flight poll. No change to the Review forecast key.

Regression coverage: tests/unit/lib/os-f10d-offline-cache.test.ts; old strict allowlist assertion accepts Atlas and Insights as required by Part D. Additional checkpoint/boot tests are still required. No test deleted, skipped or retried.

Remaining: finish self-review and checkpoint/account transition tests (including actual aborted transaction); journal freshness and complete invalidation map; parallel boot prefetch; derived Atlas model serialization and non-query-backed task/calendar reads; real held-network and account-transition Playwright coverage. Do not mark the bundle Done based on this branch alone.

Tests not run: local checkout unavailable (container DNS cannot resolve github.com); dependencies and Chromium not installed from this repository. Connector-only commits, unverified.
