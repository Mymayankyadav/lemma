import {beforeEach, describe, expect, it, vi} from 'vitest'
import {decideConsent, loadConsent} from '../../../src/features/oauth-consent/consent'

const {auth, rpc} = vi.hoisted(() => ({
  auth: {
    getUser: vi.fn(),
    oauth: {getAuthorizationDetails: vi.fn(), approveAuthorization: vi.fn(), denyAuthorization: vi.fn()},
  },
  rpc: vi.fn(),
}))
vi.mock('../../../src/data/live/client', () => ({liveClient: () => ({auth, rpc})}))

describe('review a preapproved OAuth request', () => {
  const id = 'test-authorization'
  const callback = 'https://client.example.test/callback?flow=life'
  const owner = {id: 'first-owner', email: 'owner@example.test'}

  beforeEach(() => {
    vi.resetAllMocks()
    auth.getUser.mockResolvedValue({data: {user: owner}})
    auth.oauth.getAuthorizationDetails.mockResolvedValue({data: {redirect_url: callback + '&code=fixture-code&state=a%26b'}})
    rpc.mockResolvedValue({data: {
      ownerId: owner.id, clientId: 'test-client', clientName: 'Test client', redirectUri: callback, scope: 'email profile',
    }})
  })

  async function reviewedRequest() {
    const result = await loadConsent(id)
    expect(result.kind).toBe('request')
    if (result.kind !== 'request' || !result.preapprovedRedirect) throw new Error('Expected a preapproved request')
    return result
  }

  it('shows owner-bound request details for the original PKCE callback', async () => {
    const result = await reviewedRequest()
    expect(rpc).toHaveBeenCalledExactlyOnceWith('life_oauth_preapproved_details', {p_authorization_id: id})
    expect(result.request).toEqual({
      authorization_id: id, client: {id: 'test-client', name: 'Test client'},
      redirect_uri: callback, scope: 'email profile', user: owner,
    })
    expect(result.preapprovedRedirect.searchParams.get('code')).toBe('fixture-code')
    expect(auth.oauth.approveAuthorization).not.toHaveBeenCalled()
  })

  it('returns a denial with the same client state and omits the code', async () => {
    const result = await reviewedRequest()
    const denied = await decideConsent(result.request, false, result.preapprovedRedirect)
    expect(denied.href).toBe(callback + '&error=access_denied&state=a%26b')
    expect(result.preapprovedRedirect.searchParams.get('code')).toBe('fixture-code')
    expect(auth.oauth.denyAuthorization).not.toHaveBeenCalled()
  })

  it('rejects an unexpected provider callback or details for another owner', async () => {
    auth.oauth.getAuthorizationDetails.mockResolvedValueOnce({data: {
      redirect_url: 'https://other-client.example.test/callback?code=fixture-code',
    }})
    await expect(loadConsent(id)).rejects.toThrow('The OAuth callback changed')
    rpc.mockResolvedValueOnce({data: {ownerId: 'second-owner', clientId: 'test-client', redirectUri: callback, scope: 'email'}})
    await expect(loadConsent(id)).rejects.toThrow('Authorization request is unavailable')
  })

  it('refuses to return a code after the signed-in owner changes', async () => {
    const result = await reviewedRequest()
    auth.getUser.mockResolvedValueOnce({data: {user: {id: 'second-owner'}}})
    await expect(decideConsent(result.request, true, result.preapprovedRedirect)).rejects.toThrow('The signed-in account changed')
    expect(auth.oauth.approveAuthorization).not.toHaveBeenCalled()
  })
})
