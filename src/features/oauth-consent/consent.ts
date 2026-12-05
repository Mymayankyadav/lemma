import {isAuthSessionMissingError, type OAuthAuthorizationDetails} from '@supabase/supabase-js'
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
export type ConsentRequest = Omit<OAuthAuthorizationDetails, 'client'> & {
  client: Pick<OAuthAuthorizationDetails['client'], 'id' | 'name'>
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

type LoadedConsent = {kind: 'sign-in'} | {kind: 'request'; request: ConsentRequest; preapprovedRedirect?: URL}

export async function loadConsent(id: string): Promise<LoadedConsent> {
  const client = liveClient()
  const {auth} = client
  const user = await auth.getUser()
  if (isAuthSessionMissingError(user.error)) return {kind: 'sign-in'}
  const owner = user.data.user
  if (user.error || !owner || owner.is_anonymous) throw new Error('Sign-in could not be verified')

  const {data, error} = await auth.oauth.getAuthorizationDetails(id)
  if (error || !data) throw new Error('Authorization request is unavailable')
  if ('authorization_id' in data) {
    if (data.authorization_id !== id || data.user.id !== owner.id) throw new Error('Authorization request changed')
    callbackUrl(data.redirect_uri)
    return {kind: 'request', request: data}
  }

  // GoTrue includes only the PKCE callback when an earlier identity consent covers this request.
  const {data: details, error: detailsError} = await client.rpc('life_oauth_preapproved_details', {p_authorization_id: id})
  if (detailsError || details?.ownerId !== owner.id || typeof details.clientId !== 'string' ||
      typeof details.redirectUri !== 'string' || typeof details.scope !== 'string') {
    throw new Error('Authorization request is unavailable')
  }
  const request: ConsentRequest = {
    authorization_id: id,
    client: {id: details.clientId, name: typeof details.clientName === 'string' ? details.clientName : ''},
    redirect_uri: details.redirectUri,
    scope: details.scope,
    user: {id: owner.id, email: owner.email ?? ''},
  }
  return {kind: 'request', request, preapprovedRedirect: decisionRedirect(request, data.redirect_url, true)}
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

function decisionRedirect(request: ConsentRequest, redirectUrl: string, approved: boolean): URL {
  const redirect = callbackUrl(redirectUrl)
  const registered = callbackUrl(request.redirect_uri)
  if (redirect.origin !== registered.origin || redirect.pathname !== registered.pathname || redirect.hash !== registered.hash) {
    throw new Error('The OAuth callback changed')
  }
  if (approved ? !redirect.searchParams.get('code') : redirect.searchParams.get('error') !== 'access_denied') {
    throw new Error('Unexpected OAuth decision')
  }
  return redirect
}

export async function decideConsent(request: ConsentRequest, approved: boolean, preapprovedRedirect?: URL): Promise<URL> {
  const auth = await verifiedOwner(request.user.id)

  if (preapprovedRedirect) {
    const redirect = decisionRedirect(request, preapprovedRedirect.href, true)
    if (approved) return redirect

    // Decline this handoff using its verified callback and state. GoTrue has already
    // decided the identity request, so leave the earlier identity consent alone.
    const denied = callbackUrl(request.redirect_uri)
    denied.searchParams.delete('code')
    denied.searchParams.delete('error_description')
    denied.searchParams.set('error', 'access_denied')
    const state = redirect.searchParams.get('state')
    if (state === null) denied.searchParams.delete('state')
    else denied.searchParams.set('state', state)
    return denied
  }

  const options = {skipBrowserRedirect: true}
  const result = approved
    ? await auth.oauth.approveAuthorization(request.authorization_id, options)
    : await auth.oauth.denyAuthorization(request.authorization_id, options)
  if (result.error || !result.data) throw new Error('Supabase Auth could not complete the decision')

  return decisionRedirect(request, result.data.redirect_url, approved)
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
