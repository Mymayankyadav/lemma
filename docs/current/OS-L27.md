## OS-L27 · Sign-in returns to the app that started it

Agent: chat-199951#4nzy

Implementation and verification are in progress.

### Required behavior

- Android derives its OAuth callback from `App.getInfo().id`, reading once and caching the result.
- A failed app-info lookup falls back to `io.github.mymayankyadav.lemma://auth/callback`.
- Sign-in sends the running app's callback; incoming links accept only that callback.
- The real app and website retain their existing behavior.
- Unit tests cover both app IDs, accepted and refused callbacks, and fallback.

### Owner configuration

In Supabase → Authentication → URL Configuration → Redirect URLs, add:

`io.github.mymayankyadav.lemma.canary://auth/callback`

### Verification

Pending implementation, tests, and fresh-subagent self-review.
