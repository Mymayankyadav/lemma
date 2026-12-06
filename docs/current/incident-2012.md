## Incident #2012: capability registry for `app_device_approval_keys`

OS-L40 (#2011) added the table `public.app_device_approval_keys` in `20261218030100_os_l40_app_device_approval_keys.sql` without its capability registry file. The N40 registry test (`tests/unit/contract/capability-registry.test.ts`) requires one inventory per public table, so it failed on `main` from 10:14 UTC on 6 Dec 2026 with 228 inventories for 229 tables. That opened S0 incident #2012.

`docs/v6/capability-registry/app_device_approval_keys.json` now classifies the table's seven columns. `id`, `user_id` and `created_at` are derived. `device_id`, `approval_key`, `revision` and `retired_at` are command-managed: only `register_app_device_approval` writes them, as `app_devices.device_key` is. The table is not exposed to MCP and not exported, and rows go with the owner's account purge or the device's removal.
