## OS-L85 · Typed actions and safe destinations

The action registry in `src/features/search/actionRegistry.ts` requires both `universalSearch` and `actionBar`. The latter defaults off and is on for beta devices. At this member the existing Search markup and behavior are unchanged with either flag setting. OS-L86 mounts the card.

Action definitions identify the effect, label, preview, required grants, receipt, failure handling and compensation. The registry performs no write or host request. Its serializable result has schema version 1. Only tokens issued for the current owner, query revision, scope and request can resolve. A token expires after five minutes. An unknown result degrades to Unavailable. A resource read must still match the selected path, subject and current checkpoint before activation.

### Fixture requests

These use one authorized path named Topology, whose current checkpoint is Open sets. The strings are synthetic test inputs.

| Consumer | Request | Expected result |
| --- | --- | --- |
| OS-L86 | Open topology | Navigate to the current checkpoint and offer the path. Two matching paths produce Which one? |
| OS-L87 | focus for 25 minutes on topology | Preview startFocus followed by openCheckpoint. The same order applies to “start 25 min timer and let’s study topology”. |
| OS-L88 | note first line, then a newline and second line | CaptureDraft with the original line break and only local selection references. |
| OS-L89 | Review a plan for the selected path | A planner may name the issued candidate reference only. A URL, replacement arguments or a foreign reference cannot activate a route. |
| OS-L91 | Open the selected checkpoint | Revalidate the issued reference inside the originating request. A changed slug, generation or query requires a fresh lookup. |

### Verification

Vitest ran `tests/unit/flags.test.ts`, `tests/unit/search` and `tests/unit/v7/search-privacy.test.tsx`. All 150 tests in nine files passed. The 14 registry cases cover word order, owner presets, duration validation, ambiguous names, stale objects and revisions, two owners, expiry, unknown kinds, ordinary command precedence, Money isolation, flags and capture. The affected commands and privacy suites passed unchanged.

TypeScript passed with `tsc -p tsconfig.json --noEmit`. The registry has no new screen, no financial calculations and no new dependency. The remaining OS-F12 members own UI and execution.

### Paths without a subject and failed reads

A path with no subject opens by its name. The path list calls the missing
subject `unassigned` and the path itself has an empty one, so the two never
matched and the card said “That path was renamed or removed”. Both now mean
no subject, and a linked timer starts without one.

That sentence now appears only when the path is gone or changed. A failed
read says “This needs a connection.” Words that name no path are ordinary
text and get no card. A path without a checkpoint says “This path has no
checkpoint yet”, and one whose checkpoints are all closed says “This path has
no active checkpoint”. Both offer Open path. `tests/unit/search/action-bar.test.tsx` builds its
paths with the live row mappers.
