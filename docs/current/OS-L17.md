## OS-L17 · Device and browser state

The L2 and L8 migrations add device keys, commands and results, site groups and rules, and browser sessions with events and step decisions. Commands accept the opaque correlation IDs used by the v1 device and v2 tab contracts. All owner reads require a live first-party session. The site-rule RPC permits an owner to block an action. Positive rule decisions require a signed device reference and a separately verified phone writer. The database rejects allowed order, payment and other fixed blocked classes even for the service writer.

New browser sessions and commands hold a share lock on the active policy generation. Stop takes the same policy lock exclusively, ends that owner's sessions, writes their Stop audit, cancels pending commands and preserves the previous grant and request behavior and receipt. Minute and daily purge jobs expire device commands, close expired browser sessions and remove old browser history and expired Life data.

The PostgreSQL 17 fixture runs `life_02_devices.sql` and `life_08_browser.sql` for RLS, OAuth refusal, fixed action classes, Stop replay, cross-owner isolation and retention. It stores five maximum-length UTF-8 fill steps and a full UTF-8 snapshot to verify the database bounds cover the wire contracts.
