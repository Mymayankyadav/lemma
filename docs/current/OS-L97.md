## OS-L97 · Review a payment or check a balance

### What the owner reviews

Money offers both choices for an image. The receipt path currently
accepts manually reviewed totals and a digest. It has no extractor for
screenshot fields. The new drafts therefore start empty. The owner
confirms the account, time, currency, direction, status and amount.
Changing a field clears the match check. Switching purpose starts a new
draft with the same image. With the gates off, the old receipt and
statement choices remain.

The owner can save one successful expense. A pending or failed payment,
refund or transfer can be kept as a note. A matching expense opens the
existing entry. Linking the image is an explicit choice. References are
masked, partial references never prove identity and the screenshot is
absent from the review screen. Two payments of one amount on one day stay
separate when each has its own full reference; a missing or cropped
reference still asks the owner to review the same-day match. Save uses the same intent on retry and
rechecks the owner, account and match under the Money command lock.

### Where the records go

* An expense goes through the existing Money command. Undo sends a
  reversal for the original unchanged entry. Undo on a link leaves
  the underlying entry intact.
* A screenshot balance lives in a separate owner record. Comparison
  requires the recorded ledger type and exact time. Available balances
  and different times have no delta. A difference adds one item to
  the existing To check queue. Undo dismisses that check.
* Keeping the image uses a private object in the owner's existing
  Money bucket. Discard image only leaves the ledger entry untouched.
  The account removal flow deletes the owner's storage prefix. Task
  and account removal require no new service. `money_image_export()`
  includes owner receipts without storage paths or file contents.

### Verification

| Case | Observed locally |
| --- | --- |
| Save ₹186 once | Today ₹160 → ₹346. Seven days ₹1,120 → ₹1,306. |
| Retry, cropped reference, notification and statement overlap | Same entry. No additional posting. |
| ₹12,114 recorded and ₹12,050 reported | ₹64 lower than recorded. One To check item. Account projection and spending unchanged. |
| Access and lifecycle | A second owner could not read, write or undo the review. Account deletion removed it. |

PGlite passed 58 checks. `public.money_image_review` was replaced with the
same signature in `20261224014200_os_l105_payment_match.sql`. Vitest passed 81 tests in eight files including
the existing review, share, app lock and workspace suites. The browser
tests for the two target widths, the flag rollback and enlarged text
await CI. The mounted intake tests select Payment and Balance separately
from a mixed draft, resolve only the image, invalidate it on a changed
selection and confirm zero uploads or saves. The original Search draft
is the Back destination. Native shares and TalkBack need device checks.
