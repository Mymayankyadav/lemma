## OS-F14 · Files into Study, workflows and Money, and agent plans with active pickup

This build starts from the Money workspace branch. A selected file stays
with its draft until the owner chooses where to use it. A plan returned by
an agent always goes through review.

### Verification plan

| Member | Check |
| --- | --- |
| OS-L95 | Start one private path from ordered sources. Retry a failed source and recover a lost acknowledgement without creating another path. |
| OS-L96 | Bind one file version for one run. Check admission and reading separately, then revoke while waiting and confirm no further reads. |
| OS-L97 | Save one payment and detect its duplicate. A separate balance observation can add an item to review while leaving the ledger unchanged. |
| OS-L89 | Check the exact text before sending, edit a returned draft in Workflows and cancel another request before its reply arrives. |
| OS-L92 | Check pickup per installation. Keep unverified modes hidden and the original request available after a disconnect. |

With these features off, manual entry, existing source upload, revocation,
local actions and hand editing must remain available. Each member's note
will record the checks run and any outstanding evidence.

### Progress

OS-L95 has a local queue, picker and share destination. Its focused host
checks pass. Final OS-L94 wiring and browser checks remain. OS-L96 adds
one-run task mappings with separate admission and reader access. Its
52 focused tests and 29 database checks pass. OS-L97 follows, then
OS-L89 and OS-L92.

OS-L97 uses Money's existing expense command and review queue. In the
database fixture a ₹186 payment changed today's spending once, from
₹160 to ₹346. The separate ₹64 balance difference left the ledger
unchanged. Both proof paths, retries and revocation checks are recorded
in the member notes. Agent proposal and active pickup follow.

OS-L89 now reviews an explicit request for one installation. A
consultation-only plan, fake response and owner cancellation passed
locally. A valid reply can be edited privately in the existing outline.
No live pickup has been observed. OS-L92 follows.
