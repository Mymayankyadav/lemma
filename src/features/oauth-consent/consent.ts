import {isAuthSessionMissingError, type OAuthAuthorizationDetails} from '@supabase/supabase-js'
import {supabasePublishableKey, supabaseUrl} from '../../data/env'
import {liveClient} from '../../data/live/client'

export type ConsentScope<Scope extends string> = {
  id: Scope
  label: string
  description: string
  selectedByDefault?: boolean
}

export const lifeScopes = [
  {id: 'life.browser', label: 'Connect to Lemma Browser', description: 'Use the browser connection under your site rules. Up to 15 minutes.', selectedByDefault: true},
  {id: 'life.context.read', label: 'Read life context', description: 'Read your life context. Up to 24 hours.'},
  {id: 'life.items.read', label: 'Read activity items', description: 'Read your life activity items. Up to 24 hours.'},
  {id: 'life.propose', label: 'Send proposals', description: 'Send proposals for you to review. Up to 1 hour.'},
  {id: 'life.watch', label: 'Watch the browser', description: 'Watch the browser while you are present. Up to 15 minutes.'},
  {id: 'life.lookup', label: 'Look up information', description: 'Run read-only lookups under your site rules. Up to 15 minutes.'},
] as const satisfies readonly ConsentScope<string>[]

export type LifeScope = (typeof lifeScopes)[number]['id']
export type ConsentRequest = OAuthAuthorizationDetails
type PriorApproval = {
  authorizationId: string
  clientId: string
  clientName: string | null
  ownerId: string
  revision: string
  grantedAt: string
}
export class ConsentPreparationError extends Error {}

export function authorizationId(search: string): string | null {
  const values = new URLSearchParams(search).getAll('authorization_id')
  return values.length === 1 && /^[A-Za-z0-9_-]{20,128}$/.test(values[0]) ? values[0] : null
}

function callbackUrl(value: string): URL {
  const url = new URL(value)
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (url.username || url.password || url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) {
    throw new Error('Unsupported OAuth callback')
  }
  return url
}

export function displayClientName(value: string | null | undefined): string {
  return value?.replace(/[\p{Cc}\p{Cf}]/gu, '').trim().slice(0, 120) || 'OAuth client'
}

type LoadedConsent = {kind: 'sign-in'} | {kind: 'restart'; prior: PriorApproval} | {kind: 'request'; request: ConsentRequest}

export async function loadConsent(id: string): Promise<LoadedConsent> {
  const client = liveClient()
  const {auth} = client
  const user = await auth.getUser()
  if (isAuthSessionMissingError(user.error)) return {kind: 'sign-in'}
  if (user.error || !user.data.user || user.data.user.is_anonymous) throw new Error('Sign-in could not be verified')

  const {data, error} = await auth.oauth.getAuthorizationDetails(id)
  if (!error && data && 'authorization_id' in data) {
    if (data.authorization_id !== id || data.user.id !== user.data.user.id) throw new Error('Authorization request changed')
    callbackUrl(data.redirect_uri)
    return {kind: 'request', request: data}
  }
  // Auth can reuse earlier consent, including an approval whose Life write failed.
  // Discard the redirect and let the owner start fresh consent.
  const recovery = await client.rpc('life_oauth_consent_recovery', {p_authorization_id: id})
  if (!recovery.error && recovery.data?.ownerId === user.data.user.id && typeof recovery.data.clientId === 'string' &&
      typeof recovery.data.revision === 'string' && typeof recovery.data.grantedAt === 'string') {
    return {kind: 'restart', prior: {...recovery.data, authorizationId: id}}
  }
  throw new Error('Authorization request is unavailable')
}

export async function signInForConsent(id: string): Promise<void> {
  // This same page handles the first-party Google PKCE callback and retains the request in its URL.
  const redirectTo = new URL(window.location.pathname, window.location.origin)
  redirectTo.searchParams.set('authorization_id', id)
  const {error} = await liveClient().auth.signInWithOAuth({provider: 'google', options: {redirectTo: redirectTo.href}})
  if (error) throw error
}

async function verifiedOwner(ownerId: string) {
  const {auth} = liveClient()
  const {data, error} = await auth.getUser()
  if (error || data.user?.id !== ownerId || data.user.is_anonymous) throw new Error('The signed-in account changed')
  return auth
}

export async function clearPriorApproval(prior: PriorApproval): Promise<void> {
  const {auth} = liveClient()
  const current = await auth.getSession()
  const token = current.data.session?.access_token
  if (current.error || !token || !supabaseUrl || !supabasePublishableKey) throw new Error('Sign-in could not be verified')

  const {data, error} = await auth.getUser(token)
  if (error || data.user?.id !== prior.ownerId || data.user.is_anonymous) throw new Error('The signed-in account changed')

  // The verified token must also authorize revocation. The SDK's revokeGrant
  // would read the shared session again, which may have switched accounts.
  const base = supabaseUrl.replace(/\/+$/, '')
  const headers = {apikey: supabasePublishableKey, Authorization: `Bearer ${token}`}
  const cleared = await fetch(`${base}/rest/v1/rpc/life_clear_oauth_consent`, {
    method: 'POST', headers: {...headers, 'Content-Type': 'application/json'}, redirect: 'error',
    body: JSON.stringify({p_authorization_id: prior.authorizationId, p_oauth_client_id: prior.clientId,
      p_revision: prior.revision, p_granted_at: prior.grantedAt}),
  })
  if (!cleared.ok || (await cleared.json()) !== true) throw new Error('Lemma could not clear this approval')

  const url = new URL(`${base}/auth/v1/user/oauth/grants`)
  url.searchParams.set('client_id', prior.clientId)
  const response = await fetch(url, {
    method: 'DELETE',
    headers,
    redirect: 'error',
  })
  if (response.ok) return
  if (response.status === 404 && (await response.json()).error_code === 'oauth_consent_not_found') return
  throw new Error('Supabase Auth could not clear the approval')
}

export async function decideConsent(request: ConsentRequest, approved: boolean): Promise<URL> {
  const auth = await verifiedOwner(request.user.id)

  const options = {skipBrowserRedirect: true}
  const result = approved
    ? await auth.oauth.approveAuthorization(request.authorization_id, options)
    : await auth.oauth.denyAuthorization(request.authorization_id, options)
  if (result.error || !result.data) throw new Error('Supabase Auth could not complete the decision')

  const redirect = callbackUrl(result.data.redirect_url)
  const registered = callbackUrl(request.redirect_uri)
  if (redirect.origin !== registered.origin || redirect.pathname !== registered.pathname || redirect.hash !== registered.hash) {
    throw new Error('The OAuth callback changed')
  }
  if (approved ? !redirect.searchParams.get('code') : redirect.searchParams.get('error') !== 'access_denied') {
    throw new Error('Unexpected OAuth decision')
  }
  return redirect
}

export async function writeLifeConsent(request: ConsentRequest, scopes: readonly LifeScope[], finish: boolean): Promise<void> {
  const {error} = await liveClient().rpc(finish ? 'life_record_oauth_consent' : 'life_prepare_oauth_consent', {
    p_authorization_id: request.authorization_id,
    p_oauth_client_id: request.client.id,
    p_scopes: scopes,
  })
  if (!error) return
  if (!finish) throw new ConsentPreparationError('Lemma could not prepare the selected Life permissions')
  throw new Error('Lemma could not save the selected Life permissions')
}
