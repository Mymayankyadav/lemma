import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {clearPriorApproval} from '../../../src/features/oauth-consent/consent'

const auth = vi.hoisted(() => ({getSession: vi.fn(), getUser: vi.fn()}))
vi.mock('../../../src/data/live/client', () => ({liveClient: () => ({auth})}))
vi.mock('../../../src/data/env', () => ({supabaseUrl: 'https://oauth.example.test', supabasePublishableKey: 'fixture-key'}))

describe('clear earlier OAuth approval', () => {
  const prior = {ownerId: 'first-owner', clientId: 'test-client', clientName: 'Test client',
    authorizationId: 'test-authorization', revision: '42', grantedAt: '2026-12-05T00:00:00+00:00'}

  beforeEach(() => {vi.resetAllMocks()})
  afterEach(() => {vi.unstubAllGlobals()})

  it('sends only the token verified for the original owner across an account switch', async () => {
    let accessToken = 'first-session'
    auth.getSession.mockImplementation(async () => ({data: {session: {access_token: accessToken}}, error: null}))
    auth.getUser.mockImplementation(async (token: string) => {
      accessToken = 'second-session'
      return {data: {user: {id: token === 'first-session' ? 'first-owner' : 'second-owner'}}, error: null}
    })
    const fetch = vi.fn().mockResolvedValueOnce(Response.json(true)).mockResolvedValueOnce(new Response(null, {status: 204}))
    vi.stubGlobal('fetch', fetch)

    await clearPriorApproval(prior)

    expect(auth.getUser).toHaveBeenCalledExactlyOnceWith('first-session')
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(fetch).toHaveBeenNthCalledWith(1, 'https://oauth.example.test/rest/v1/rpc/life_clear_oauth_consent', {
      method: 'POST', redirect: 'error', body: JSON.stringify({p_authorization_id: 'test-authorization', p_oauth_client_id: 'test-client',
        p_revision: '42', p_granted_at: '2026-12-05T00:00:00+00:00'}),
      headers: {Authorization: 'Bearer first-session', apikey: 'fixture-key', 'Content-Type': 'application/json'},
    })
    expect(fetch).toHaveBeenNthCalledWith(2, new URL('https://oauth.example.test/auth/v1/user/oauth/grants?client_id=test-client'), {
      method: 'DELETE', redirect: 'error', headers: {Authorization: 'Bearer first-session', apikey: 'fixture-key'},
    })
  })

  it('refuses to clear an approval when the page already belongs to another account', async () => {
    auth.getSession.mockResolvedValue({data: {session: {access_token: 'second-session'}}, error: null})
    auth.getUser.mockResolvedValue({data: {user: {id: 'second-owner'}}, error: null})
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)

    await expect(clearPriorApproval(prior)).rejects.toThrow('The signed-in account changed')
    expect(fetch).not.toHaveBeenCalled()
  })

  it('does not issue an Auth revocation when the server refuses to clear an earlier approval', async () => {
    auth.getSession.mockResolvedValue({data: {session: {access_token: 'first-session'}}, error: null})
    auth.getUser.mockResolvedValue({data: {user: {id: 'first-owner'}}, error: null})
    const fetch = vi.fn().mockResolvedValueOnce(Response.json(false))
    vi.stubGlobal('fetch', fetch)

    await expect(clearPriorApproval(prior)).rejects.toThrow('Lemma could not clear this approval')
    expect(fetch).toHaveBeenCalledTimes(1)
  })
})
