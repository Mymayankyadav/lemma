import {describe, expect, it} from 'vitest'
import {authCallback, isAuthCallback} from '../../../src/platform/links'

const production = 'io.github.mymayankyadav.lemma://auth/callback'
const canary = 'io.github.mymayankyadav.lemma.canary://auth/callback'
const code = 'abcdef12-3456'

describe.each([
  {name: 'production', callback: production, otherCallback: canary},
  {name: 'canary', callback: canary, otherCallback: production},
])('OS-L27 $name sign-in callback', ({callback, otherCallback}) => {
  it('reads a valid code from the query or fragment', () => {
    expect(authCallback(`${callback}?code=${code}`, callback)).toEqual({code})
    expect(authCallback(`${callback}#code=${code}`, callback)).toEqual({code})
  })

  it('reads provider errors from the query or fragment', () => {
    expect(authCallback(`${callback}?error=access_denied&error_description=Cancelled`, callback)).toEqual({error: 'Cancelled'})
    expect(authCallback(`${callback}#error=access_denied`, callback)).toEqual({error: 'access_denied'})
  })

  it('recognizes its own callback URL without a payload', () => {
    expect(isAuthCallback(callback, callback)).toBe(true)
    expect(authCallback(callback, callback)).toBeNull()
  })

  it('rejects the other app callback and lookalike paths', () => {
    for (const href of [
      `${otherCallback}?code=${code}`,
      `${callback}/?code=${code}`,
      `${callback}-extra#code=${code}`,
      `${callback}%3Fcode=${code}`,
      `${callback}\t?code=${code}`,
    ]) {
      expect(isAuthCallback(href, callback), href).toBe(false)
      expect(authCallback(href, callback), href).toBeNull()
    }
  })
})
