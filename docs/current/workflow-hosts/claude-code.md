# Attach an existing Claude Code task

Use a Claude Code workspace that already has a scheduled task and an owner-authorized Life connection. In that task, check that the connected identity is the active Main participant for the selected Drive task and has both `workflow.claim` and `workflow.report`. If either tool, the approved identity or scheduling is unavailable, leave scheduled pickup off. Manual pickup requires its own test.

1. In Settings → Connections → Workflow workspaces, choose the Drive task and Claude Code. Enter the non-secret installation, workspace and scheduled task references from that workspace. Use 8–96 letters, digits, underscores or hyphens. Choose Scheduled pull or Manual pickup.
2. Select **Test connection**. Expand the task instructions and put the displayed binding fields in the workspace instructions used by that scheduled Claude Code task. Never paste a credential, browser state, plan body or personal data. Use only the two workflow tools for this pickup.
3. Run the test in the chosen mode. For scheduled pull, observe an actual scheduled execution. For manual pickup, start one turn yourself. Match the installation and task to the references in Settings. Refresh connections, then enter that task's one-use test receipt and select **Confirm pickup**. An unconfirmed test expires after at most ten minutes.
4. Check last pickup, last success and expiry. To disable the binding, choose Revoke. Pending requests remain visible. If Life is off, open Settings → Data for existing connections.

## Pickup instruction

Run once per turn. Call `workflow.claim` with the exact binding fields. On `idle`, `unverified` or `phone_pending`, finish the turn. On `backoff`, wait until `retry_at`. On denial or expiry, stop. For `claimed`, use only the given input reference until the earlier of the lease and request deadline. Echo a probe's input reference unchanged. For start or consultation, use the approved snapshot and store the typed result in its approved destination. If the snapshot or destination is unavailable, stop and leave the request to its timeout.

Call `workflow.report` with the same binding fields, `request_id`, `lease_id`, `epoch`, `revision`, `outcome` set to `ok` and the opaque `result_ref`. For quota, send `outcome` set to `quota` and omit the result. Retry a lost reply with identical fields. Show the receipt ID to the owner for a probe. Never advance a checkpoint or use an Inbox lease.

Event wake is unavailable. A local hook cannot start a conversation. The phone may remain asleep after a report.
