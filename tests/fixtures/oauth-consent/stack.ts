import {createHmac, randomBytes} from 'node:crypto'
import {mkdtemp, rm} from 'node:fs/promises'
import {createServer, request, type IncomingMessage, type ServerResponse} from 'node:http'
import {once} from 'node:events'
import type {AddressInfo} from 'node:net'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {build, preview, type PreviewServer} from 'vite'
import {consentMigrations, docker, sql} from './database.mjs'

function localJwt(secret: string, role: string): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')
  const unsigned = `${encode({alg: 'HS256', typ: 'JWT'})}.${encode({role, exp: Math.floor(Date.now() / 1000) + 900})}`
  return `${unsigned}.${createHmac('sha256', secret).update(unsigned).digest('base64url')}`
}

function hostPort(container: string, internalPort: number): number {
  return Number(docker(['port', container, `${internalPort}/tcp`]).split(':').at(-1))
}

async function waitFor(probe: () => boolean | Promise<boolean>, service: string) {
  for (let attempt = 0; attempt < 60; attempt++) {
    try {if (await probe()) return} catch { /* The service may still be starting. */ }
    await delay(200)
  }
  throw new Error(`OAuth fixture ${service} did not become ready`)
}

function forward(incoming: IncomingMessage, response: ServerResponse, port: number, path: string) {
  const upstream = request({hostname: '127.0.0.1', port, path, method: incoming.method, headers: incoming.headers}, result => {
    response.writeHead(result.statusCode ?? 502, result.headers)
    result.pipe(response)
  })
  upstream.on('error', () => {response.writeHead(502).end()})
  incoming.pipe(upstream)
}

export async function startConsentStack({migrations = consentMigrations, browser = true} = {}) {
  const network = `lemma-consent-${randomBytes(6).toString('hex')}`
  const secret = randomBytes(32).toString('hex')
  const anonKey = localJwt(secret, 'anon')
  const serviceKey = localJwt(secret, 'service_role')
  const containers: string[] = []
  let site: PreviewServer | undefined
  let siteDirectory: string | undefined
  let authPort = 0
  let restPort = 0
  const app = createServer((incoming, response) => {
    const path = incoming.url ?? '/'
    if (path.startsWith('/auth/v1/')) return forward(incoming, response, authPort, path.slice('/auth/v1'.length))
    if (path.startsWith('/rest/v1/')) return forward(incoming, response, restPort, path.slice('/rest/v1'.length))
    if (path.startsWith('/oauth-test-client/callback?')) {
      response.writeHead(200, {'content-type': 'text/plain'}).end('OAuth test client callback')
      return
    }
    if (site) site.middlewares(incoming, response, () => {response.writeHead(404).end()})
    else response.writeHead(503).end()
  })
  let networkCreated = false
  async function close() {
    try {
      await site?.close()
    } finally {
      app.closeAllConnections()
      await new Promise<void>(resolve => app.close(() => resolve()))
      try {
        if (containers.length) docker(['rm', '-f', ...containers.reverse()])
        if (networkCreated) docker(['network', 'rm', network])
      } finally {
        if (siteDirectory) await rm(siteDirectory, {recursive: true, force: true})
      }
    }
  }

  function run(service: string, options: string[], image: string) {
    const name = `${network}-${service}`
    containers.push(name)
    docker(['run', '-d', '--rm', '--name', name, '--network', network, ...options, image])
    return name
  }

  try {
    app.listen(0, '127.0.0.1')
    await once(app, 'listening')
    const origin = `http://127.0.0.1:${(app.address() as AddressInfo).port}`
    docker(['network', 'create', network])
    networkCreated = true
    const database = run('db', ['-e', 'POSTGRES_PASSWORD=fixture-only'], 'postgres:17')
    await waitFor(() => docker(['exec', database, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres']).includes('accepting connections'), 'PostgreSQL')
    sql(database, 'postgres', `
      create schema auth;
      alter role postgres in database postgres set search_path = auth, public;
      create role anon nologin;
      create role authenticated nologin;
      create role service_role nologin bypassrls;
      create role authenticator login noinherit password 'fixture-only';
      grant anon, authenticated to authenticator;
    `)
    const auth = run('auth', ['--publish', '127.0.0.1::9999',
      '-e', 'GOTRUE_DB_DRIVER=postgres', '-e', `DATABASE_URL=postgres://postgres:fixture-only@${database}/postgres`,
      '-e', 'GOTRUE_API_HOST=0.0.0.0', '-e', 'GOTRUE_API_PORT=9999',
      '-e', `API_EXTERNAL_URL=${origin}/auth/v1`, '-e', `GOTRUE_SITE_URL=${origin}/lemma/`,
      '-e', `GOTRUE_JWT_SECRET=${secret}`, '-e', 'GOTRUE_JWT_AUD=authenticated',
      '-e', 'GOTRUE_JWT_DEFAULT_GROUP_NAME=authenticated', '-e', 'GOTRUE_JWT_ADMIN_ROLES=service_role',
      // OS-L6 statically checks the issuer string. Only this disposable Auth signs these fixture JWTs.
      '-e', 'GOTRUE_JWT_ISSUER=https://yemqnhnztlbyxmjxidis.supabase.co/auth/v1',
      '-e', 'GOTRUE_EXTERNAL_EMAIL_ENABLED=true', '-e', 'GOTRUE_MAILER_AUTOCONFIRM=true',
      '-e', 'GOTRUE_OAUTH_SERVER_ENABLED=true', '-e', 'GOTRUE_OAUTH_SERVER_AUTHORIZATION_PATH=/oauth/consent/',
    ], 'supabase/gotrue:v2.199.0')
    authPort = hostPort(auth, 9999)
    await waitFor(async () => (await fetch(`${origin}/auth/v1/health`)).ok, 'Supabase Auth')
    sql(database, 'postgres', migrations())
    const rest = run('rest', ['--publish', '127.0.0.1::3000',
      '-e', `PGRST_DB_URI=postgres://authenticator:fixture-only@${database}/postgres`,
      '-e', 'PGRST_DB_ANON_ROLE=anon', '-e', 'PGRST_DB_SCHEMAS=public', '-e', `PGRST_JWT_SECRET=${secret}`,
    ], 'postgrest/postgrest:v14.11')
    restPort = hostPort(rest, 3000)
    await waitFor(async () => (await fetch(`${origin}/rest/v1/`)).ok, 'PostgREST')
    if (browser) {
      // Build the standalone hosted entry with this stack's public configuration before the first navigation.
      siteDirectory = await mkdtemp(join(tmpdir(), 'lemma-consent-site-'))
      const siteConfig = {configFile: false, base: '/lemma/', logLevel: 'warn', build: {outDir: siteDirectory}} as const
      const previousNodeEnv = process.env.NODE_ENV
      try {
        process.env.NODE_ENV = 'production'
        await build({
          ...siteConfig,
          build: {...siteConfig.build, rolldownOptions: {input: 'oauth/consent/index.html'}},
          define: {
            'import.meta.env.VITE_SUPABASE_URL': JSON.stringify(origin),
            'import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY': JSON.stringify(anonKey),
            'import.meta.env.VITE_ALLOW_FLAG_OVERRIDES': JSON.stringify('1'),
          },
        })
        site = await preview({...siteConfig, preview: {host: '127.0.0.1', port: 0}})
      } finally {
        if (previousNodeEnv === undefined) delete process.env.NODE_ENV
        else process.env.NODE_ENV = previousNodeEnv
      }
    }
    return {origin, anonKey, serviceKey, close, query: (query: string) => sql(database, 'postgres', query)}
  } catch (error) {
    for (const container of containers) {
      try {console.error(docker(['logs', '--tail', '8', container]))} catch { /* Failed containers can already be gone. */ }
    }
    await close()
    throw error
  }
}
