## OS-L19 · Site rules

The Security centre opens saved rules and Rules for this session. The editor shows groups, sites and the fixed action classes. Web and iPad disable decisions looser than the current one. On Android a loosening passes the proposed edit to `PlatformPort.rulesSet` and retains the returned statement and signature.

The verifier checks the A9 policy-edit statement against the registered P-256 rules key, owner, phone, revisions, target, action, scope, prior and proposed decisions, and expiry. An edit advances the revision. In the local SQL integration a tightening can apply unsigned. An unverified loosening is recorded as unsigned and leaves the effective rule in place. [A9 policy-edit contract](https://github.com/Mymayankyadav/lemma-control/blob/main/specs/A9.md)

`tests/unit/security/rules.test.ts` verifies signatures and the Android bridge call. The Site rules case in `tests/e2e/life-security.spec.ts` checks web tightening, locked choices and the persisted unsigned row. `tests/mcp/life/rules.sql` checks that session edits bind the revision to the active session and phone. The local signed-edit endpoint, rule storage migration and PlatformPort wiring need Control’s scope confirmation. The host still needs a trusted enrollment path for A9’s rules key and installed defaults revision.
