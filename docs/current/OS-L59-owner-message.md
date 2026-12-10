## OS-L59 signed owner messages

The phone sends `kind: "owner_message"` with its own top-level `id` UUID and a
`message` object containing `text` and `capture_ids`. The ID identifies the
event and occupies the upload-ID slot in the existing co-browse signature frame.
The phone retains the ID and exact signed JSON when retrying a Send.
