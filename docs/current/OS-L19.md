## OS-L19 · Site rules

The Security centre opens saved rules and Rules for this session. The editor shows groups, sites and the fixed action classes. Web and iPad disable decisions looser than the current one. On Android, PlatformPort sends loosening to A9’s `LemmaLife.rulesSet` method and retains the returned statement and signature.

The verifier checks the A9 policy-edit statement against the enrolled `rules` key and its installed defaults revision. It also checks the owner, phone, policy revision, target, action, scope, prior and proposed decisions, and expiry. An applied edit advances the revision. A tightening can apply unsigned. An unverified loosening is recorded as unsigned and leaves the effective rule in place. [A9 policy-edit contract](https://github.com/Mymayankyadav/lemma-control/blob/main/specs/A9.md)

`tests/unit/security/rules.test.ts` verifies the P-256 signature and the Android bridge call. `tests/unit/platform/life-rules-port.test.ts` checks the plugin dispatch. The Site rules case in `tests/e2e/life-security.spec.ts` checks web tightening, locked choices and the persisted unsigned row. `tests/mcp/life/rules.sql` checks enrollment, installed defaults, session binding and that a newer block from the existing owner RPC supersedes an earlier signed allow.
