## OS-L15c OAuth-client boundary for Realtime and MCP browser routes

- **Realtime.** A restrictive SELECT policy on `public.device_commands` requires a browser session alongside the existing owner policy. `tests/mcp/sql/oauth-client-realtime.mjs` enumerates the publication catalog and verifies that each published table refuses SELECT for an OAuth client, including a JSON null `client_id`, while an owner browser session and `service_role` can read.
- **MCP browser routes.** Agenda, practice-question and practice-result use the shared app-session check on the bearer verified by Supabase Auth. `tests/unit/supabase/oauth-client-mcp-browser.test.ts` exercises the Edge entry point and verifies a 403 before any RPC and a successful browser response for each route.

**Remaining.** Supabase Realtime does not apply table RLS to DELETE notifications. Completing the boundary for those notifications requires Control approval for a publication setting change or another supported subscription gate. The app's device-command channel subscribes to INSERT. [Supabase Postgres Changes documentation](https://supabase.com/docs/guides/realtime/postgres-changes#receive-old-records)
