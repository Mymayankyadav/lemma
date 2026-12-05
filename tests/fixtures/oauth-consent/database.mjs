import {execFileSync} from 'node:child_process'
import {readFileSync} from 'node:fs'

export function docker(args, input) {
  return execFileSync('docker', ['--host=unix:///var/run/docker.sock', ...args], {
    encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], timeout: 60_000, input,
  }).trim()
}

export function sql(container, database, source) {
  return docker(['exec', '-i', container, 'psql', '-XAtqw', '-v', 'ON_ERROR_STOP=1',
    '-h', '/var/run/postgresql', '-U', 'postgres', '-d', database], source)
}

export function consentMigrations() {
  return ['20261203083839_life_01_access.sql', '20261204214257_life_oauth_consent.sql']
    .map(name => readFileSync(new URL(`../../../supabase/migrations/${name}`, import.meta.url), 'utf8')).join('\n')
}
