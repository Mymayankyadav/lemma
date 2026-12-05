import {useEffect, useRef, useState} from 'react'
import {ConsentForm} from './ConsentForm'
import {authorizationId, decideConsent, lifeScopes, loadConsent, signInForConsent, writeLifeConsent} from './consent'

type Content = Awaited<ReturnType<typeof loadConsent>> | {kind: 'loading' | 'unavailable'}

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

  async function signIn(id: string) {
    setPending(true)
    setFailed(false)
    try {
      await signInForConsent(id)
    } catch {
      setPending(false)
      setFailed(true)
    }
  }

  return <main className="oauth-card">
    <p className="oauth-brand">Lemma</p>
    {content.kind === 'request' ? <ConsentForm request={content.request} scopes={lifeScopes} decide={async scopes => {
      if (scopes === null) {
        const redirect = await decideConsent(content.request, false, content.preapprovedRedirect)
        window.location.replace(redirect.href)
        return
      }
      // Auth has issued the code, but the client gets it only after the owner RPC succeeds.
      // Retain the redirect for a database retry; an authorization can be approved only once.
      if (!prepared.current) {
        await writeLifeConsent(content.request, scopes, false)
        prepared.current = true
      }
      approvedRedirect.current ??= await decideConsent(content.request, true, content.preapprovedRedirect)
      await writeLifeConsent(content.request, scopes, true)
      window.location.replace(approvedRedirect.current.href)
    }} /> : <>
      <h1>Connect to Lemma</h1>
      {content.kind === 'loading' && <p role="status">Checking the authorization request…</p>}
      {content.kind === 'unavailable' && <p role="alert">This authorization request is unavailable. Return to the app and start again.</p>}
      {content.kind === 'sign-in' && id && <>
        <p>Sign in to review the app and choose its permissions.</p>
        <button type="button" className="oauth-primary" disabled={pending} onClick={() => void signIn(id)}>Continue with Google</button>
        {failed && <p role="alert">Couldn't start sign-in. Try again.</p>}
      </>}
    </>}
  </main>
}
