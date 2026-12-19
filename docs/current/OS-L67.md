## OS-L67 · Original question bindings on the signed Owner thread

A signed Owner `events` read returns two additional top-level fields on each question.
`generation` is the Drive generation at posting. `tab_version` is the version of the
document the author asked about. Both are numbers for a bound question. For a question
without a tab both keys are present with JSON null, including when a Drive is active.

The continuation view appends the stored pair. Personal uses the durable event's
`carrier_generation` and `carrier_version`. Private uses the transient event's own
`generation` and `payload.carrier_version`. The original expiry, session, document and
tab-lifetime predicates still determine visibility. No current observation supplies
a missing value. A tabless question remains a planning question and cannot acquire
an active binding when a session starts.

The existing `drive_task_events_read(uuid,text,uuid,bigint)` still returns JSONB.
Only the Owner question projection adds keys, after stripping nulls from the legacy
fields. `owner-statements.ts` passes the signed read through `phoneEvents` in
`events.ts`, which verifies the Companion envelope and preserves the row fields.
Participant reads, answer rows, the Companion payload, the reply shape and all
answer checks are unchanged. The Owner app must compare the original pair with the
live binding before offering an active answer. A reply adds no tab version.

`supabase/tests/os_l67_question_bindings.sql` checks both stores with different
document versions, tabless questions before and during a session, the earlier row
fields, participant output and the existing single-use reply. The real migrated
Worker and signed Owner path in `tests/mcp/drive/events.test.mjs` checks the pair
after Companion verification for both profiles and explicit nulls for a planning
question while a tab is live. Both run through the existing Drive SQL job.
