## OS-L92 · Bounded pickup in an attached task

### What is available

No mode is enabled in advance. The [Codex](action-bar-hosts/codex.md)
and [Claude Code](action-bar-hosts/claude-code.md) records describe missing
live proof. Each installation needs a separate successful round trip.
There is no inbound wake, persistent worker or new feature flag.

1. Start the attached task as its owner. The task can invoke `attachedPickup` in `src/workflows/hosts/pickup.ts` for one explicitly selected request. It probes the existing binding, asks for the same request ID at most three times within 30 seconds and waits three then six seconds on idle. A pause, lost foreground, changed identity, denied pickup, reply or quota response ends the window. A second listener for that request cannot run alongside it.
2. In Workflow workspaces, first complete the ordinary host challenge. Select **Test pickup** to send the fixed connection test. Claim the matching consultation, report the typed test response and use **Cancel test and verify**. Only a matching lease, receipt and increased cancellation epoch establish proof. A setup echo by itself establishes no action-bar mode.
3. Settings and the request screen show the proven mode, last pickup and actual expiry or next scheduled time. On disconnect the request stays available, with **Not connected** and a verified fallback if present. **Continue locally** and **Check later** appear after three seconds. Visibility and status refreshes cannot send a request, extend its heartbeat or grant access.
4. The same binding may have several independent proofs. An active heartbeat takes precedence, then a future scheduled pickup, then manual. Unproved modes remain hidden. Stop pickup ends active availability without resending. Cancel request uses the existing owner Stop and invalidates late reports. Continue to use the local bar if the provider cannot be reached.

### Host and data boundaries

The optional `pickup` object on `workflow.claim` carries `protocol_version`
3, the reviewed `request_id` and `mode`. Use `manual` for a manual claim.
A pull binding can also supply `active`, or `scheduled` with the actual
future `next_at` timestamp. No additional authorization fields are accepted.
The report uses the original lease. Unrelated queue selections roll back
before a payload is exposed. The existing L89 scope, one consultation,
deadline, cancellation and cost limits still apply.

The new owner-scoped records expire for eligibility by the binding or
24 hours, whichever comes first. Active availability is additionally
bounded by the heartbeat window and lease. Task and owner deletion
cascade to the records. The first-party `action_bar_pickup_export` RPC
returns the owner's pickup history without lease identifiers. Neither
browsers nor providers can write the evidence table directly.

The active path requires `actionBarAgents` and `workflowHosts` and the
existing bar, workflow, task and participant checks. Turn off the agent
flag to keep local actions, remove the proposal path and retain the
existing workspace recovery controls. Revoking a binding removes its
modes. Real scheduled cadence, network loss and device-level behavior
need the attached installation.

### Verification

- Six related Vitest suites passed 132 tests. The selector cases cover both providers, current and expired proof, binding and owner mismatches, heartbeat loss, scheduled and manual fallback, backoff, competing listeners, foreground loss and pause. The mounted Send test first exposed a missing pickup response in the prior fixture. It now verifies that missing proof prevents Send, then supplies an owner-matched synthetic receipt and checks the exact reviewed payload, private-text refusal and no sends while typing.
- The Node MCP suites for pickup, proposals and workflow hosts passed 11 tests. They exercise authenticated claim and ordinary report arguments, paused hosts, rejected extra fields and a lease belonging to another request.
- Disposable PGlite passed 137 L92 checks. These include two owners, expired authorization, original-lease replay, a cancelled request, a different pending consultation, Stop, revoke, export and deletion. The L89 and L71 regression runners passed 72 and 63 checks respectively. PGlite serializes these calls. Concurrent production database behavior remains unverified.
- Contract generation, the generated TypeScript check and `npm run typecheck` passed. The source diff contains no prohibited illustration labels. The existing three-second delay, request actions and status copy remain. No live host, browser, physical device or TalkBack result is claimed. CI and Mayank's beta testing still need to cover both sizes and themes, 200% text, keyboard, app suspension and provider loss.
- After landing, disconnect during a waiting request and finish a local action. Check that the same request can be cancelled or picked up on a tested fallback without submitting it again.
