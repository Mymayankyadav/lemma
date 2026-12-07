import type {SiteAccessEntry, SiteAccessList, SiteAccessRevokeArguments} from '../../../contracts';
import type {LemmaLifePlugin} from '../../../platform/bridge';
import {platformPort} from '../../../platform/port';
import {siteAccessListSemantics} from '../../../../contracts/v2/site-access-list.validate';

type PhoneRevoke = SiteAccessRevokeArguments & {revoked_from: 'phone'};
type AccessMethod = 'siteAccessList' | 'siteAccessRevoke';
type AccessTransport = {nativePromise(plugin: 'LemmaLife', method: AccessMethod, args: unknown): Promise<unknown>};

export const phoneUpdateRequired = 'Update the app to apply this revocation on your phone.';
export const phoneRevokePending = 'The phone could not apply this revocation yet. You can retry or wait for it to confirm.';

function supports(method: AccessMethod) {
  // The existing port checks the app origin, native transport and advertised method header.
  return platformPort.life.supports(method as keyof LemmaLifePlugin);
}

function isAccessTransport(value: unknown): value is AccessTransport {
  return typeof value === 'object' && value !== null &&
    'nativePromise' in value && typeof value.nativePromise === 'function';
}

async function callPhoneSiteAccess(method: AccessMethod, owner: string, args: PhoneRevoke | Record<string, never>) {
  try {
    const capacitor: unknown = 'Capacitor' in window ? window.Capacitor : undefined;
    if (!isAccessTransport(capacitor)) return null;
    const result = await capacitor.nativePromise('LemmaLife', method, {...args, expected_owner: owner});
    if (!result || typeof result !== 'object' || Array.isArray(result)) return null;
    const reply = result as Record<string, unknown>;
    return reply.ok === true && reply.owner_id === owner ? reply : null;
  } catch {
    return null;
  }
}

function isSiteAccessEntry(value: unknown): value is SiteAccessEntry {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const site = value as Partial<SiteAccessEntry>;
  if (typeof site.origin !== 'string' || typeof site.since !== 'string' || !Number.isFinite(Date.parse(site.since)) ||
    (site.status !== 'active' && site.status !== 'revoking')) return false;
  try {
    const origin = new URL(site.origin);
    if (origin.protocol !== 'https:' || origin.origin !== site.origin) return false;
  } catch {
    return false;
  }
  const grantLevel = site.level === 'read-only' || site.level === 'everyday';
  return site.source === 'installed' ? site.grant_id === null && site.duration === 'installed' && (grantLevel || site.level === 'transaction') :
    site.source === 'granted' && typeof site.grant_id === 'string' && /^[a-z0-9_-]{1,64}$/.test(site.grant_id) &&
    grantLevel && (site.duration === 'session' || site.duration === 'until-revoked');
}

export async function readPhoneSiteAccess(owner: string): Promise<SiteAccessList | null> {
  if (!supports('siteAccessList')) return null;
  const result = await callPhoneSiteAccess('siteAccessList', owner, {});
  const sites = result?.sites;
  if (!Array.isArray(sites) || !sites.every(isSiteAccessEntry) || !siteAccessListSemantics({sites})) return null;
  return {sites};
}

export async function applyPhoneSiteRevoke(owner: string, command: PhoneRevoke) {
  if (!supports('siteAccessRevoke')) throw new Error(phoneUpdateRequired);
  if (!await callPhoneSiteAccess('siteAccessRevoke', owner, command)) throw new Error(phoneRevokePending);
}
