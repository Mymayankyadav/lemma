import {useRef, useState} from 'react'
import {Checkbox} from '../../ui/v8/Controls'
import {ConsentDetails} from './ConsentDetails'
import {ConsentPreparationError, displayClientName, type ConsentRequest, type ConsentScope} from './consent'
import {lifeBrowserDescription, lifeBrowserReadDescription, lifeCannot, lifePermission, lifeReadScopes} from './permissionCopy'

type Props<Scope extends string> = {
  request: ConsentRequest
  scopes: readonly ConsentScope<Scope>[]
  decide: (scopes: readonly Scope[] | null) => Promise<void>
  v8?: boolean
}

export function ConsentForm<Scope extends string>({request, scopes, decide, v8 = false}: Props<Scope>) {
  const name = displayClientName(request.client.name)
  const [selected, setSelected] = useState(() => scopes.filter(scope => scope.selectedByDefault).map(scope => scope.id))
  const [decision, setDecision] = useState<'approve' | 'deny' | null>(null)
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  const busy = useRef(false)
  const requestedScopes = [...new Set(request.scope.split(/\s+/).filter(Boolean))]
  const select = (scope: Scope, checked: boolean) => setSelected(previous => checked
    ? [...previous, scope] : previous.filter(id => id !== scope))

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

  const approvalLabel = !v8 ? 'Allow access' : selected.length === 0 ? 'Allow sign-in' :
    selected.every(scope => lifeReadScopes.has(scope)) ? 'Allow read-only' : 'Allow selected access'
  const choices = (options: readonly ConsentScope<Scope>[]) => options.map(scope => <div className="oauth-v8-choice" key={scope.id}>
    <Checkbox label={scope.label} checked={selected.includes(scope.id)} onChange={checked => select(scope.id, checked)}/>
    <small>{scope.description}</small>
  </div>)

  return <>
    {v8 ? <h2>Connect <bdi>{name}</bdi> to Lemma</h2> : <h1>Connect <bdi>{name}</bdi> to Lemma</h1>}
    <dl className="oauth-request">
      {request.user.email && <div><dt>Signed in as</dt><dd><bdi>{request.user.email}</bdi></dd></div>}
      <div><dt>Returns to</dt><dd><bdi>{request.redirect_uri}</bdi></dd></div>
      <div><dt>Requested sign-in scopes</dt><dd><bdi>{requestedScopes.join(', ') || 'None'}</bdi></dd></div>
    </dl>
    <form onSubmit={event => {event.preventDefault(); void submit(true)}}>
      <fieldset disabled={decision !== null}>
        <legend>Standing permissions</legend>
        {v8 ? <ConsentDetails
          canRead={<>
            {choices(scopes.filter(scope => lifeReadScopes.has(scope.id)))}
            {selected.includes('life.browser' as Scope) && <p>{lifeBrowserReadDescription}</p>}
          </>}
          canPropose={<>
            {choices(scopes.filter(scope => !lifeReadScopes.has(scope.id)))}
            {selected.includes('life.browser' as Scope) && <p>{lifeBrowserDescription}</p>}
          </>}
          cannot={lifeCannot}
          expires={selected.length ? <ul className="oauth-v8-durations">{scopes.filter(scope => selected.includes(scope.id)).map(scope => <li key={scope.id}>
            {scope.label} · {lifePermission(scope.id)?.expires ?? scope.description}
          </li>)}</ul> : 'Sign-in only. No standing permissions selected.'}
          revoke={<a href={`${import.meta.env.BASE_URL}#/settings?section=security&view=connections`}>Manage permissions in Security</a>}
        /> : <>
          <p>Choose what this app can use without asking each time. Each permission expires.</p>
          {scopes.map(scope => <label className="oauth-scope" key={scope.id}>
            <input type="checkbox" checked={selected.includes(scope.id)} onChange={event => select(scope.id, event.currentTarget.checked)} />
            <span><strong>{scope.label}</strong><span>{scope.description}</span></span>
          </label>)}
        </>}
      </fieldset>
      {failed && <p role="alert">Couldn't finish this decision. Retry here, or start a new request from the app.</p>}
      {pending && <p role="status">{decision === 'approve' ? 'Saving your decision…' : 'Denying the request…'}</p>}
      <div className="oauth-actions">
        <button type="button" disabled={pending || decision === 'approve'} onClick={() => void submit(false)}>
          {failed && decision === 'deny' ? 'Retry denial' : 'Deny'}
        </button>
        <button type="submit" className="oauth-primary" disabled={pending || decision === 'deny'}>
          {failed && decision === 'approve' ? 'Retry approval' : approvalLabel}
        </button>
      </div>
    </form>
  </>
}
