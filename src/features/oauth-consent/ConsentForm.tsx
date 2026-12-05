import {useRef, useState} from 'react'
import {ConsentPreparationError, displayClientName, type ConsentRequest, type ConsentScope} from './consent'

type Props<Scope extends string> = {
  request: ConsentRequest
  scopes: readonly ConsentScope<Scope>[]
  decide: (scopes: readonly Scope[] | null) => Promise<void>
}

export function ConsentForm<Scope extends string>({request, scopes, decide}: Props<Scope>) {
  const name = displayClientName(request.client.name)
  const [selected, setSelected] = useState(() => scopes.filter(scope => scope.selectedByDefault).map(scope => scope.id))
  const [decision, setDecision] = useState<'approve' | 'deny' | null>(null)
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  const busy = useRef(false)
  const requestedScopes = [...new Set(request.scope.split(/\s+/).filter(Boolean))]

  async function submit(approve: boolean) {
    const next = approve ? 'approve' : 'deny'
    if (busy.current || (decision !== null && decision !== next)) return
    busy.current = true
    setDecision(next)
    setPending(true)
    setFailed(false)
    try {
      await decide(approve ? selected : null)
    } catch (error) {
      if (error instanceof ConsentPreparationError) setDecision(null)
      setPending(false)
      setFailed(true)
      busy.current = false
    }
  }

  return <>
    <h1>Connect <bdi>{name}</bdi> to Lemma</h1>
    <dl className="oauth-request">
      {request.user.email && <div><dt>Signed in as</dt><dd><bdi>{request.user.email}</bdi></dd></div>}
      <div><dt>Returns to</dt><dd><bdi>{request.redirect_uri}</bdi></dd></div>
      <div><dt>Requested sign-in scopes</dt><dd><bdi>{requestedScopes.join(', ') || 'None'}</bdi></dd></div>
    </dl>
    <form onSubmit={event => {event.preventDefault(); void submit(true)}}>
      <fieldset disabled={decision !== null}>
        <legend>Standing permissions</legend>
        <p>Choose what this app can use without asking each time. Each permission expires.</p>
        {scopes.map(scope => <label className="oauth-scope" key={scope.id}>
          <input type="checkbox" checked={selected.includes(scope.id)} onChange={event => {
            const checked = event.currentTarget.checked
            setSelected(previous => checked ? [...previous, scope.id] : previous.filter(id => id !== scope.id))
          }} />
          <span><strong>{scope.label}</strong><span>{scope.description}</span></span>
        </label>)}
      </fieldset>
      {failed && <p role="alert">Couldn't finish this decision. Retry here, or start a new request from the app.</p>}
      {pending && <p role="status">{decision === 'approve' ? 'Saving your decision…' : 'Denying the request…'}</p>}
      <div className="oauth-actions">
        <button type="button" disabled={pending || decision === 'approve'} onClick={() => void submit(false)}>
          {failed && decision === 'deny' ? 'Retry denial' : 'Deny'}
        </button>
        <button type="submit" className="oauth-primary" disabled={pending || decision === 'deny'}>
          {failed && decision === 'approve' ? 'Retry approval' : 'Allow access'}
        </button>
      </div>
    </form>
  </>
}
