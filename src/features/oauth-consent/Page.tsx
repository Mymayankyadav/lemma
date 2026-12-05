import {useEffect, useRef, useState} from 'react'
import {ConsentForm} from './ConsentForm'
import {authorizationId, clearPriorApproval, decideConsent, displayClientName, lifeScopes, loadConsent, signInForConsent, writeLifeConsent} from './consent'

type Content = Awaited<ReturnType<typeof loadConsent>> | {kind: 'loading' | 'unavailable' | 'reset'}

export default function ConsentPage() {
  const [id] = useState(() => authorizationId(window.location.search))
  const [content, setContent] = useState<Content>({kind: id ? 'loading' : 'unavailable'})
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  const load = useRef<ReturnType<typeof loadConsent> | null>(null)
  const prepared = useRef(false)
  const approvedRedirect = useRef<URL | null>(null)

  useEffect(() => {
    if (!id) return
    let current = true
    load.current ??= loadConsent(id)
    void load.current.then(result => {
      if (current) setContent(result)
    }).catch(() => {
      if (current) setContent({kind: 'unavailable'})
    })
    return () => { current = false }
  }, [id])

  async function act(action: () => Promise<void>) {
    setPending(true)
    setFailed(false)
    try {
      await action()
    } catch {
      setPending(false)
      setFailed(true)
    }
  }

  return <main className="oauth-card">
    <p className="oauth-brand">Lemma</p>
    {content.kind === 'request' ? <ConsentForm request={content.request} scopes={lifeScopes} decide={async scopes => {
      if (scopes === null) {
        const redirect = await decideConsent(content.request, false)
        window.location.replace(redirect.href)
        return
      }
      // Auth has issued the code, but the client gets it only after the owner RPC succeeds.
      // Retain the redirect for a database retry; an authorization can be approved only once.
      if (!prepared.current) {
        await writeLifeConsent(content.request, scopes, false)
        prepared.current = true
      }
      approvedRedirect.current ??= await decideConsent(content.request, true)
      await writeLifeConsent(content.request, scopes, true)
      window.location.replace(approvedRedirect.current.href)
    }} /> : <>
      <h1>Connect to Lemma</h1>
      {content.kind === 'loading' && <p role="status">Checking the authorization request…</p>}
      {content.kind === 'unavailable' && <p role="alert">This authorization request is unavailable. Return to the app and start again.</p>}
      {content.kind === 'sign-in' && id && <>
        <p>Sign in to review the app and choose its permissions.</p>
        <button type="button" className="oauth-primary" disabled={pending} onClick={() => void act(() => signInForConsent(id))}>Continue with Google</button>
        {failed && <p role="alert">Couldn't start sign-in. Try again.</p>}
      </>}
      {content.kind === 'restart' && <>
        <p>Supabase has an earlier approval for <bdi>{displayClientName(content.prior.clientName)}</bdi>. Clearing it removes this app’s standing permissions and ends its current sessions. Start a new request to choose permissions again.</p>
        <button type="button" className="oauth-primary" disabled={pending || failed} onClick={() => void act(async () => {
          await clearPriorApproval(content.prior)
          setContent({kind: 'reset'})
        })}>Clear earlier approval</button>
        {failed && <p role="alert">Couldn't clear this approval. Start a new request from the app.</p>}
      </>}
      {content.kind === 'reset' && <p role="status">Approval cleared. Return to the app to start a new request.</p>}
    </>}
  </main>
}
