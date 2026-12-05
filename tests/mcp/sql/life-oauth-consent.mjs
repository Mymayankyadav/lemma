import {randomUUID} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {consentMigrations, docker, sql} from '../../fixtures/oauth-consent/database.mjs'
import {oauthProviderSchemaSql} from '../../fixtures/oauth-consent/provider-schema.mjs'

const service = new URL(process.env.NOTIF_TEST_DATABASE_URL ?? 'postgres://invalid')
if (!['postgres:', 'postgresql:'].includes(service.protocol) || !['localhost', '127.0.0.1', '[::1]'].includes(service.hostname) ||
  service.username !== 'postgres' || service.password !== 'test-only' || service.pathname !== '/lemma_test' || service.search || service.hash) {
  throw new Error('OS-L15 requires the isolated localhost lemma_test PostgreSQL service')
}

const bindings = ['0.0.0.0', '::', '127.0.0.1', '::1']
const containers = docker(['ps', '--filter', 'ancestor=postgres:17', '--format', '{{.ID}}']).split('\n').filter(Boolean).filter(id => {
  const ports = JSON.parse(docker(['inspect', '--format', '{{json (index .NetworkSettings.Ports "5432/tcp")}}', id]))
  return ports?.some(port => port.HostPort === (service.port || '5432') && bindings.includes(port.HostIp))
})
if (containers.length !== 1) throw new Error('OS-L15 requires one postgres:17 container on the fixture port')

const [container] = containers
const database = `lemma_os_l15_test_${randomUUID().replaceAll('-', '')}`
const fixture = name => readFileSync(new URL(`../../fixtures/oauth-consent/${name}`, import.meta.url), 'utf8')
sql(container, 'lemma_test', `create database ${database} template template0;`)
try {
  const fixtureSql = [fixture('auth-schema.sql'), oauthProviderSchemaSql, consentMigrations(), fixture('fixed-scopes.sql')]
  const result = sql(container, database, fixtureSql.join('\n'))
  console.log(result.split('\n').find(line => line.startsWith('OS-L15 ')))
} finally {
  sql(container, 'lemma_test', `drop database ${database} with (force);`)
}
