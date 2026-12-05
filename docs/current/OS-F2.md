## OS-F2 Life hub, navigation, Today's Life card, life-sync and the morning brief

This bundle builds on the Life data layer in #1987. Each release flag defaults off. Beta testing enables `life`, `osNav` and `lifeBriefing` on that device.

| Member | Shipped | Verification |
| --- | --- | --- |
| OS-L10 | Activity and Needs You, Mail and calendar drafts, the existing Money screen, Web collections and Memory review in the Life hub. | `life-feed.test.ts` and `life-hub.spec.ts`, including contrast and 320 px at 200% text size in both themes. |
| OS-L13 | Five-destination navigation, Study, the Progress Life section, Library links and a persistent Beta choice of Option A or B. | `os-navigation.spec.ts` checks navigation and geometry at 320, 700 and 1100 px. |
| OS-L11 | A compatible `home_summary()` replacement and an optional Life card with a single Money row. | `life-today.mjs` checks Home, exam and Money compatibility and owner access. `life-today.spec.ts` checks requests, the DOM budget, four rows and the hide setting. |
| OS-L12 | Gmail read-only index, YouTube search, arXiv queries and GitHub public activity through the `life-sync` worker. | `life-sync.test.ts`, `life-today.mjs` and `life-integrations.spec.ts` cover the recorded providers, OAuth, Vault, quota, redaction and Settings. |
| OS-L24 | Morning brief, weekly review and a copyable `life_context` for a chat narrative. | `life-brief.test.ts` and `life-brief.spec.ts` exercise the report rules, demo data and chat context. |

Nothing left in the bundle implementation. Ready is pending until OS-F1 merges and the branch passes the unit, browser and SQL checks against `main`. [OS-F1 PR #1987](https://github.com/Mymayankyadav/lemma/pull/1987)

The protected scope check recognizes bundle titles, and the Supabase workflow deploys `life-sync` once its source reaches `main`. [Merged Control PR #1992](https://github.com/Mymayankyadav/lemma/pull/1992)

The Owner sets the provider and cron credentials using the [OS-L12 setup](./OS-L12.md).
