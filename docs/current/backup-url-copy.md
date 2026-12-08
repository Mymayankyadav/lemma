## Backup database URL moves to lemma-private (rules, 8 Dec 2026)

P3 (decision D12) runs a weekly encrypted database backup from `lemma-private`. The backup needs a database connection, but only this repository holds the database password, and Mayank works from a phone with no PC or Termux.

`.github/workflows/copy-backup-url.yml` is a one-off. It reads the Supabase session-pooler host and user from the Management API, because GitHub runners have no IPv6 for the direct host. It checks that the resulting URL connects, then stores it as `lemma-private`'s repository secret `SUPABASE_DB_URL`. Port 5432 on the pooler host is session mode, which `pg_dump` needs. The Owner dispatches the workflow from main after adding a short-lived `BACKUP_COPY_TOKEN`: a fine-grained token for `lemma-private` only, with Secrets read and write access. `gh secret set` encrypts the value, and the URL and password are masked, so neither appears in the log.

If the database password is ever reset, both copies must change: this repository's `SUPABASE_DB_PASSWORD` and `lemma-private`'s `SUPABASE_DB_URL`. Control deletes the workflow in a later `rules:` PR, and the Owner deletes `BACKUP_COPY_TOKEN` and the token after the run.

**Removed (rules, 8 Dec 2026).** The copy ran once (run 48059200904), the first backup and the restore drill passed (lemma-private P3), and the Owner deleted `BACKUP_COPY_TOKEN` and the token. The workflow is now deleted. If the database password is reset, restore the workflow from #2049 in a new `rules:` PR, run it once with a new short-lived token, and delete it again.
