## OS-L59 browser owner-message delivery

The delivery change will use the existing co-browsing attachment and audit checks to return pending signed owner messages in sequence from `browser_read` with `op: 'next'`. The cursor belongs to the attached chat and attachment version. The existing phone relay carries `say` replies.
