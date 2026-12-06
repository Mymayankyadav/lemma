# Connect Lemma Life

When the Life beta is enabled, add the OAuth connector address ending in `/functions/v1/mcp/life` to a compatible chat app. Sign in to Lemma and review the permissions before approving the connection. You can suspend or revoke a connection from **Settings → Connections and security**. The consent runbook covers deployment and client registration. [Life OAuth setup](../operations/life-oauth-consent.md)

For supervised Drive, create a dedicated **Lemma Drive** project in your chat app and enable only the Lemma connectors in it. If your chat app offers per-tool permissions, set `browser_act` to **Always allow** in that project. Your phone still checks each step and prompts whenever your site rules require approval. Approve Drive on your phone and keep the browser in view. Use Stop on the phone or **Stop all AI access** in Settings to end access.
