import {useEffect, useRef, useState} from 'react'
import {LockKeyhole} from 'lucide-react'
import {isFlagOn} from '../../flags'
import {AppBar} from '../../ui/v8/AppBar'
import {Skeleton} from '../../ui/v8/Feedback'
import {bootSettingsAppearance} from '../settings/v8/appearancePreferences'
import {ConsentForm} from './ConsentForm'
import {authorizationId, decideConsent, lifeScopes, loadConsent, signInForConsent, writeLifeConsent} from './consent'

type Content = Awaited<ReturnType<typeof loadConsent>> | {kind: 'loading' | 'unavailable'}

export default function ConsentPage() {
  const v8 = isFlagOn('v8Look')
  const [id] = useState(() => authorizationId(window.location.search))
  const [content, setContent] = useState<Content>({kind: id ? 'loading' : 'unavailable'})
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  const load = useRef<ReturnType<typeof loadConsent> | null>(null)
  const prepared = useRef(false)
  const approvedRedirect = useRef<URL | null>(null)

  useEffect(() => {
    if (v8) bootSettingsAppearance()
  }, [v8])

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

  const connections = `${import.meta.env.BASE_URL}#/connections`
  const request = content.kind === 'request' && <ConsentForm v8={v8} request={content.request} scopes={lifeScopes} decide={async scopes => {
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
    }} />

  if (v8) return <main className="oauth-v8" data-oauth-state={content.kind}>
    <AppBar title="Connect to Lemma" eyebrow="Authorization" onBack={() => window.location.assign(connections)}/>
    <section className="oauth-card">
      {request}
      {content.kind === 'loading' && <Skeleton rows={3} label="Checking the authorization request…"/>}
      {content.kind === 'unavailable' && <>
        <LockKeyhole aria-hidden="true"/>
        <h2>Authorization request unavailable</h2>
        <p role="alert">This request may have expired or already been used. Return to the app and start again.</p>
        <a className="v8-control v8-action-button v8-primary" href={connections}>Open Connections</a>
      </>}
      {content.kind === 'sign-in' && id && <>
        <h2>Sign in to review access</h2>
        <p>You’ll see the app and its requested permissions after signing in.</p>
        <button type="button" className="oauth-primary" disabled={pending} onClick={() => void signIn(id)}>Continue with Google</button>
        {failed && <p role="alert">Couldn't start sign-in. Try again.</p>}
      </>}
    </section>
  </main>

  return <main className="oauth-card">
    <p className="oauth-brand">Lemma</p>
    {request || <>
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
