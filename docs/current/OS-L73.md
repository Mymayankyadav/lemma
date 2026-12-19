# OS-L73 · Workflow activity and recovery

## Trusted state

Run controls take an owner-bound OS-L70 store. The list and detail load
current rows, poll only while visible and refresh on reconnect. A deep link
contains a task and run ID. Optional request identity, generation, epoch,
plan revision and request revision are matching hints only. The owner
projection supplies the current state. The saved plan supplies the step,
bound resource, source version and device requirements. The page shows
the next possible wake, deadline, loop position, activity, effect status
and confirmed output references. It never dereferences file contents.

An account switch resets the page. Concealment and disconnect clear the
projection. Lookup failures and alerts carry fixed messages. No raw error,
file body, page content, grant or input reference is logged or cached.

## Controls

Pause and Resume fetch the current epoch and version again. Resume is
available only for an owner pause with a current permission check and no
unresolved effect. A device pause must be cleared on device. A claimed
write, notification or stage without a receipt needs reconciliation.
Neither the UI nor its simulations dispatch an effect.

Stop remains available without host pickup or custom views. An owner-local
pending marker survives interrupted visits. The returned cancellation
epoch alone cannot clear the marker. The page waits for a fresh terminal
state and offers explicit Retry Stop if delivery cannot be confirmed.

## Owner decisions and proposed changes

The OS-L64 Inbox row is looked up by the exact request ID. The task, request
revision and digest must match. A second owner run lookup checks the same
generation, epoch, version, state and binding. On an eligible phone, the
existing native Drive link opens the card. Signing and the final decision
remain on device. No second Inbox item is created.

Compare a newer saved revision only against the exact revision pinned by
the current run. Check the live cursor again after loading both plans.
The comparison shows additions, removals, moved steps, resources,
permissions, deadline and budget changes. It simulates three synthetic
scenarios. A possible resume point requires the same validated prefix,
a matching step identity and kind, unchanged policy, no active loop and
no unresolved or already issued effect at that position. Other cases
require a fresh run. Review changes no revision, cursor or grant.

## Verification

- The injected owner-store suite passed all 138 tests in 11 files three
  times. Twelve new cases cover stale links, expired or mismatched
  approvals, disconnected writes, pending Stop, owner and device pauses,
  safe cursor mapping, redaction, comparison and an account change.
- Real owner projection integration, device delivery and TalkBack require
  the lower store and platform checks.
