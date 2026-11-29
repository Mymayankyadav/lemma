# Money sync operations

The deployed MCP Edge Function mounts Money sync at `/functions/v1/mcp/money-sync`.

- An app session can POST statement text to `/csv`. The response includes arithmetic proofs and a file digest. Evidence from an owner upload remains reported until an independently authenticated source can confirm it.
- A service can POST to `/prices/amfi` with `x-money-worker`. The function reads AMFI's fixed endpoint, checks its schema and stores known fund ISIN prices. Set `MONEY_NAV_LAST_SCHEME_COUNT` to the known full-report count to enable the ±10% drift check.
- An approved reference exporter can POST to `/references`. Send the normal worker secret and `x-money-reference-signature` containing the lowercase hexadecimal HMAC-SHA256 of the exact UTF-8 body. Set the distinct Edge secret `MONEY_REFERENCE_SIGNING_SECRET` to at least 32 characters. The packet includes an approved provider, its source URL and bounded quotes, exposures or aligned market history. `MONEY_REFERENCE_AMC_HOSTS` may list approved AMC hosts for monthly disclosures.
- Kite sync requires `KITE_API_KEY`, `KITE_API_SECRET`, `KITE_LEMMA_OWNER_ID` and `KITE_EXPECTED_USER_ID`. Configure the broker's redirect as the mounted `/kite/callback` URL. The configured owner starts the handoff from `/kite/start`, choosing an active investment account. A one-time state expires after ten minutes. The function exchanges the login result, verifies the expected broker identity, reads holdings, positions and trades, and discards the access token after the invocation.
- The accepted-plan Kite UI may POST to `/kite/config` if the deployment configured `MONEY_KITE_BASKET_ENABLED=true`. It receives only the public application key. Orders retained in the app's reviewed cart go to Kite's own confirmation page.
