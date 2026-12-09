import {createHash, randomBytes} from 'node:crypto'
import {expect, test} from '@playwright/test'
import {startConsentStack} from '../fixtures/oauth-consent/stack'

test('the built consent entry is served at the hosted route and defaults off', async ({page, baseURL}) => {
  const response = await page.goto(new URL('/lemma/oauth/consent/', baseURL).href)
  expect(response?.status()).toBe(200)
  await expect(page.getByText('OAuth consent is unavailable on this device.')).toBeVisible()
  await expect(page.locator('meta[name=referrer]')).toHaveAttribute('content', 'no-referrer')
})

for (const v8Look of [false, true]) test(`Life OAuth saves only the reviewed PKCE grants or denies the request (${v8Look ? 'v8' : 'flag off'})`, async ({page, request}) => {
  test.setTimeout(120_000)
  const workerMode = process.env.NODE_ENV
  const stack = await startConsentStack()
  const authUrl = `${stack.origin}/auth/v1`
  const callback = `${stack.origin}/oauth-test-client/callback`
  const consent = `${stack.origin}/lemma/oauth/consent/`
  const adminHeaders = {Authorization: `Bearer ${stack.serviceKey}`}
  const email = 'owner@example.test'
  const password = randomBytes(24).toString('base64url')

  async function register(name: string) {
    const response = await request.post(`${authUrl}/admin/oauth/clients`, {headers: adminHeaders, data: {
      client_name: name, redirect_uris: [callback], token_endpoint_auth_method: 'none', grant_types: ['authorization_code'],
    }})
    expect(response.status()).toBe(201)
    return (await response.json()).client_id as string
  }

  function authorize(clientId: string) {
    const verifier = randomBytes(48).toString('base64url')
    const state = randomBytes(20).toString('hex')
    const url = new URL(`${authUrl}/oauth/authorize`)
    url.search = new URLSearchParams({client_id: clientId, redirect_uri: callback, scope: 'email profile',
      response_type: 'code', code_challenge_method: 'S256',
      code_challenge: createHash('sha256').update(verifier).digest('base64url'), state}).toString()
    return {url: url.href, verifier, state}
  }

  function waitForConsentForm(client: string) {
    return page.getByRole('heading', {name: `Connect ${client} to Lemma`, exact: true}).waitFor()
  }

  try {
    expect(process.env.NODE_ENV).toBe(workerMode)
    const approvedClient = await register('Life PKCE client')
    const deniedClient = await register('Denied PKCE client')
    const first = authorize(approvedClient)
    await page.goto(first.url)
    await expect(page).toHaveURL(url => url.href.startsWith(`${consent}?authorization_id=`))
    await expect(page.getByText('OAuth consent is unavailable on this device.')).toBeVisible()
    await expect(page.locator('script[type="module"][src]')).toHaveAttribute('src', /^\/lemma\/assets\/[^/]+\.js$/)

    await page.addInitScript(({origin, v8Look}) => {
      if (location.origin !== origin) return
      localStorage.setItem('lemma.v7.beta-testing', '1')
      if (location.pathname === '/lemma/oauth/consent/') {
        const url = new URL(location.href)
        url.searchParams.set('flags', v8Look ? 'v8Look' : '-v8Look')
        history.replaceState(history.state, '', url)
      }
    }, {origin: stack.origin, v8Look})
    await page.reload()
    await page.getByRole('button', {name: 'Continue with Google'}).waitFor()

    const created = await request.post(`${authUrl}/admin/users`, {headers: adminHeaders, data: {email, password, email_confirm: true}})
    expect(created.ok()).toBeTruthy()
    const signedIn = await request.post(`${authUrl}/token?grant_type=password`, {data: {email, password}})
    expect(signedIn.ok()).toBeTruthy()
    const session = await signedIn.json()
    await page.addInitScript(({origin, session}) => {
      if (location.origin === origin) localStorage.setItem('sb-127-auth-token', JSON.stringify(session))
    }, {origin: stack.origin, session})
    const authorizationPage = page.url()
    const frame = `${stack.origin}/oauth-test-frame`
    await page.route(frame, route => route.fulfill({contentType: 'text/html', body: `<iframe src="${authorizationPage}"></iframe>`}))
    await page.goto(frame)
    await expect(page.frameLocator('iframe').getByText('Open this authorization request in its own tab.')).toBeVisible()
    await expect(page.frameLocator('iframe').getByRole('button', {name: /^Allow /})).toHaveCount(0)
    await page.goto(authorizationPage)

    await waitForConsentForm('Life PKCE client')
    await expect(page.getByText(callback, {exact: true})).toBeVisible()
    await expect(page.getByText('email, profile', {exact: true})).toBeVisible()
    if (v8Look) {
      await expect(page.locator('.consent-details dt')).toHaveText(['Can read', 'Can propose', 'Cannot', 'Expires', 'Revoke'])
      await expect(page.locator('.consent-details dt').filter({hasText: /^Can read$/}).locator('+ dd'))
        .toContainText('Browser pages permitted by your site rules during an approved Drive session while you are present.')
    } else {
      await expect(page.locator('.consent-details')).toHaveCount(0)
      await expect(page.getByText('Choose what this app can use without asking each time. Each permission expires.')).toBeVisible()
    }
    await expect(page.getByRole('checkbox')).toHaveCount(6)
    await expect(page.getByRole('checkbox', {checked: true})).toHaveCount(1)
    await expect(page.getByRole('checkbox', {name: /Connect to Lemma Browser/})).toBeChecked()
    const contextScope = page.getByRole('checkbox', {name: /Read life context/})
    if (v8Look) await page.locator('label').filter({has: contextScope}).click()
    else await contextScope.check()
    await expect(contextScope).toBeChecked()

    // Let the real transaction commit, then lose its response. Retrying must
    // reuse the pending redirect and create neither duplicate clients nor grants.
    await page.route('**/rest/v1/rpc/life_record_oauth_consent', async route => {
      expect((await route.fetch()).ok()).toBeTruthy()
      await route.fulfill({status: 503, json: {message: 'Fixture lost the write response'}})
    }, {times: 1})
    await page.getByRole('button', {name: v8Look ? 'Allow selected access' : 'Allow access', exact: true}).click()
    await expect(page.getByRole('alert')).toContainText("Couldn't finish this decision")
    await expect(page).toHaveURL(url => url.href.startsWith(`${consent}?authorization_id=`))
    await page.getByRole('button', {name: 'Retry approval'}).click()
    await expect(page).toHaveURL(url => url.pathname === '/oauth-test-client/callback')
    const result = new URL(page.url())
    expect(result.searchParams.get('state')).toBe(first.state)
    const code = result.searchParams.get('code')
    expect(code).toBeTruthy()

    const exchange = (authCode: string, verifier: string) => request.post(`${authUrl}/oauth/token`, {form: {
      client_id: approvedClient, grant_type: 'authorization_code', redirect_uri: callback,
      code: authCode, code_verifier: verifier,
    }})
    expect((await exchange(code!, randomBytes(48).toString('base64url'))).ok()).toBeFalsy()
    const tokens = await exchange(code!, first.verifier)
    expect(tokens.ok()).toBeTruthy()
    const {access_token: clientToken} = await tokens.json()
    const claims = JSON.parse(Buffer.from(clientToken.split('.')[1], 'base64url').toString('utf8'))
    expect(claims.client_id).toBe(approvedClient)
    expect(claims.sub).toBe(session.user.id)
    expect((await exchange(code!, first.verifier)).ok()).toBeFalsy()

    const grants = await request.get(`${stack.origin}/rest/v1/life_grants?select=scope&order=scope`, {
      headers: {Authorization: `Bearer ${session.access_token}`},
    })
    expect(await grants.json()).toEqual([{scope: 'life.browser'}, {scope: 'life.context.read'}])
    const clientRead = await request.get(`${stack.origin}/rest/v1/life_grants?select=scope`, {
      headers: {Authorization: `Bearer ${clientToken}`},
    })
    expect(await clientRead.json()).toEqual([])
    expect(stack.query('select label from public.life_clients')).toBe('Life PKCE client')

    // Reused provider consent must return to explicit review before sending a code.
    const providerApproval = stack.query('select granted_at::text from auth.oauth_consents where revoked_at is null')
    const returning = authorize(approvedClient)
    await page.goto(returning.url)
    await waitForConsentForm('Life PKCE client')
    await expect(page.getByText(callback, {exact: true})).toBeVisible()
    await expect(page.getByText('email, profile', {exact: true})).toBeVisible()
    await expect(page).toHaveURL(url => url.href.startsWith(`${consent}?authorization_id=`))
    expect(stack.query('select count(*) from public.life_grants where revoked_at is null')).toBe('2')
    const browserScope = page.getByRole('checkbox', {name: /Connect to Lemma Browser/})
    if (v8Look) await browserScope.press('Space')
    else await browserScope.uncheck()
    await expect(browserScope).not.toBeChecked()
    await page.getByRole('button', {name: v8Look ? 'Allow sign-in' : 'Allow access', exact: true}).click()
    await expect(page).toHaveURL(url => url.pathname === '/oauth-test-client/callback')
    const repeated = new URL(page.url())
    expect(repeated.searchParams.get('state')).toBe(returning.state)
    const repeatedCode = repeated.searchParams.get('code')
    expect(repeatedCode).toBeTruthy()
    expect((await exchange(repeatedCode!, returning.verifier)).ok()).toBeTruthy()
    expect(stack.query('select count(*) from public.life_grants where revoked_at is null')).toBe('0')
    expect(stack.query('select granted_at::text from auth.oauth_consents where revoked_at is null')).toBe(providerApproval)

    const denied = authorize(deniedClient)
    await page.goto(denied.url)
    await waitForConsentForm('Denied PKCE client')
    await page.getByRole('button', {name: 'Deny', exact: true}).click()
    await expect(page).toHaveURL(url => url.pathname === '/oauth-test-client/callback')
    const refusal = new URL(page.url())
    expect(refusal.searchParams.get('error')).toBe('access_denied')
    expect(refusal.searchParams.get('state')).toBe(denied.state)
    expect(refusal.searchParams.get('code')).toBeNull()
    expect(stack.query("select count(*) from auth.oauth_authorizations where status = 'denied'")).toBe('1')

    // After an interrupted write, the old request cannot return a code. A fresh
    // request starts a new scope review using the provider's previous identity consent.
    const interrupted = authorize(deniedClient)
    await page.goto(interrupted.url)
    await waitForConsentForm('Denied PKCE client')
    await page.route('**/rest/v1/rpc/life_record_oauth_consent', route =>
      route.fulfill({status: 503, json: {message: 'Fixture blocked the write'}}), {times: 1})
    await page.getByRole('button', {name: v8Look ? 'Allow selected access' : 'Allow access', exact: true}).click()
    await expect(page.getByRole('alert')).toContainText("Couldn't finish this decision")
    await page.reload()
    await expect(page.getByRole('alert')).toContainText('Return to the app and start again')
    const resumed = authorize(deniedClient)
    await page.goto(resumed.url)
    await waitForConsentForm('Denied PKCE client')
    await expect(page).toHaveURL(url => url.href.startsWith(`${consent}?authorization_id=`))
    await page.getByRole('button', {name: 'Deny', exact: true}).click()
    await expect(page).toHaveURL(url => url.pathname === '/oauth-test-client/callback')
    const resumedRefusal = new URL(page.url())
    expect(resumedRefusal.searchParams.get('error')).toBe('access_denied')
    expect(resumedRefusal.searchParams.get('state')).toBe(resumed.state)
    expect(resumedRefusal.searchParams.get('code')).toBeNull()
    expect(stack.query('select count(*) from auth.oauth_consents where revoked_at is null')).toBe('2')
    expect(stack.query('select count(*) from public.life_clients')).toBe('1')
    expect(stack.query('select count(*) from public.life_grants')).toBe('2')
  } finally {
    await stack.close()
  }
})
