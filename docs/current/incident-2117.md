## Incident #2117: two migrations shared version 20261222062000

On 9 December 2026 two Harden PRs built in parallel both named a new migration `20261222062000_*`: #2116 (`bug2097_mail_dismissal`) and #2112 (`bug2091_scroll_handover`). #2116 merged first and deployed; production recorded version `20261222062000` as `bug2097_mail_dismissal`. After #2112 merged, `supabase db push --include-all` matched that version to the other file and tried to apply `bug2097_mail_dismissal` again, which failed on `schema_migrations_pkey` (Supabase run 48430563347). Main was not deployed (S0).

`bug2091_scroll_handover` was never applied in production (checked against the project's migration list). This `rules:` PR renames that one unapplied file to `20261223209101_bug2091_scroll_handover.sql`, unchanged, so every version on main is unique again; the next deploy applies it as a pending migration. Applied migrations are untouched.

New migrations from Harden tasks take a version derived from their issue number (`20261223<issue><two-digit sequence>`, lemma-control specs), so parallel builders cannot pick the same one again.
