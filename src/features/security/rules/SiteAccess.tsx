import {useRef, useState, type FormEvent} from 'react';
import {useMutation, useQuery, useQueryClient} from '@tanstack/react-query';
import type {SiteAccessEntry, SiteAccessList, SiteAccessRevokeInput, SiteAccessRevokeResult} from '../../../contracts';
import {authGeneration, authOwner} from '../../../data/authBoundary';
import {isIPadBrowser} from '../../../platform/ipad';
import {isNative} from '../../../platform/native';
import {Button, Sheet, Skeleton} from '../../../ui/v7/components';
import {securityRpc} from '../data';
import {applyPhoneSiteRevoke, phoneRevokePending, phoneUpdateRequired, readPhoneSiteAccess} from './siteAccessPhone';

const emptyAccess: SiteAccessList = {sites: []};
const levelNames = {'read-only': 'Read only', everyday: 'Everyday', transaction: 'Transactions'};
const durationNames = {installed: 'While installed', session: 'This session', 'until-revoked': 'Until revoked'};

function revokeTarget(site: SiteAccessEntry): SiteAccessRevokeInput['target'] {
  if (site.source === 'installed') return {kind: 'installed', origin: site.origin};
  if (site.grant_id) return {kind: 'grant', grant_id: site.grant_id};
  throw new Error('The grant is unavailable.');
}

function sameSite(left: SiteAccessEntry, right: SiteAccessEntry) {
  return left.origin === right.origin && left.source === right.source && left.grant_id === right.grant_id;
}

function currentOwner(generation: number) {
  const owner = authOwner();
  if (generation !== authGeneration() || !owner) throw new Error('The signed-in account changed.');
  return owner;
}

function phoneSiteAccess(mirror: SiteAccessList, phone: SiteAccessList): SiteAccessList {
  const localSites = new Map(phone.sites.map(site => [site.origin, site]));
  const listed = mirror.sites.map(site => {
    const local = localSites.get(site.origin);
    localSites.delete(site.origin);
    return local && sameSite(local, site) ? {...local, status: site.status} : site;
  });
  return {...mirror, sites: [...listed, ...localSites.values()]};
}

export function SiteAccess({generation, demo}: {generation: number; demo: boolean}) {
  const cache = useQueryClient();
  const queryKey = ['life-site-access', generation, demo] as const;
  const [confirm, setConfirm] = useState<SiteAccessEntry | null>(null);
  const submitting = useRef(false);
  const from = isNative() ? 'phone' : isIPadBrowser(navigator) ? 'ipad' : 'web';
  const access = useQuery({
    queryKey,
    async queryFn({signal}) {
      if (demo) return emptyAccess;
      const owner = currentOwner(generation);
      const mirror = await securityRpc<SiteAccessList>('life_site_access_list', {}, signal);
      if (from !== 'phone') return mirror;
      if (signal.aborted) throw signal.reason;
      currentOwner(generation);
      // A signed result can remove a pending row. Read the local store after
      // the mirror so a cached pre-acknowledgment list cannot restore it.
      const phone = await readPhoneSiteAccess(owner);
      if (signal.aborted) throw signal.reason;
      currentOwner(generation);
      return phone ? phoneSiteAccess(mirror, phone) : mirror;
    },
    refetchInterval: demo ? false : 5_000,
  });
  const revoke = useMutation({
    networkMode: 'always',
    async mutationFn(site: SiteAccessEntry) {
      const owner = currentOwner(generation);
      const target = revokeTarget(site);
      const receipt = await securityRpc<SiteAccessRevokeResult>('life_site_access_revoke', {p_target: target, p_from: from});
      if (typeof receipt.operation_id !== 'string' || (receipt.status !== 'revoking' && receipt.status !== 'revoked')) {
        throw new Error('The revocation was not accepted.');
      }
      await cache.cancelQueries({queryKey});
      currentOwner(generation);
      cache.setQueryData<SiteAccessList>(queryKey, current => {
        const rows = current?.sites ?? [];
        const matching = rows.find(row => row.origin === site.origin);
        if (matching && !sameSite(matching, site)) return current;
        if (receipt.status === 'revoked') return {sites: rows.filter(row => row !== matching)};
        const pending: SiteAccessEntry = {...site, status: 'revoking'};
        return {sites: matching ? rows.map(row => row === matching ? pending : row) : [...rows, pending]};
      });
      if (from === 'phone' && receipt.status === 'revoking') {
        await applyPhoneSiteRevoke(owner, {operation_id: receipt.operation_id, target, revoked_from: from});
        currentOwner(generation);
      }
    },
    onSuccess: () => setConfirm(null),
    onSettled() {
      if (generation === authGeneration()) void cache.invalidateQueries({queryKey});
    },
  });
  const error = revoke.error?.message;

  function selectSite(site: SiteAccessEntry | null) {
    if (submitting.current) return;
    revoke.reset();
    setConfirm(site);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!confirm || submitting.current) return;
    submitting.current = true;
    try {
      await revoke.mutateAsync(confirm);
    } catch {
      // The confirmation remains open for retry. An already queued revocation retains its operation ID.
    } finally {
      submitting.current = false;
    }
  }

  return <section className="life-security-panel" aria-labelledby="life-site-access-title">
    <h2 id="life-site-access-title">Site access</h2>
    {access.isPending && <Skeleton/>}
    {access.isError && <p role="alert">Could not load site access. <Button onClick={() => void access.refetch()}>Retry</Button></p>}
    {access.data && (access.data.sites.length ? <ul className="life-security-connections">
      {access.data.sites.map(site => <li key={site.origin}>
        <div>
          <strong>{site.origin}</strong><span className="life-security-state">{site.source}</span>
          <small>{levelNames[site.level]} · {durationNames[site.duration]}</small>
          <small>Since <time dateTime={site.since}>{new Date(site.since).toLocaleString()}</time></small>
          {site.grant_id && <small>Grant ID {site.grant_id}</small>}
        </div>
        {site.status === 'revoking' ? <span role="status">Revoking…</span> :
          <Button disabled={demo || revoke.isPending} aria-label={'Revoke ' + site.origin} onClick={() => selectSite(site)}>Revoke</Button>}
      </li>)}
    </ul> : <p>{access.data.syncing ? 'Checking site access on your phone…' : 'No sites have AI access.'}</p>)}
    {confirm && <Sheet open title="Revoke site access" onClose={() => selectSite(null)}>
      <form className="life-security-confirm" onSubmit={event => void submit(event)}>
        <p>Revoke AI access to <strong>{confirm.origin}</strong>?</p>
        {revoke.isError && <p role="alert">{error === phoneUpdateRequired || error === phoneRevokePending ? error : 'Could not request revocation. Try again.'}</p>}
        <div className="life-security-actions">
          <Button data-v7-autofocus="true" disabled={revoke.isPending} onClick={() => selectSite(null)}>Cancel</Button>
          <Button type="submit" variant="danger" loading={revoke.isPending}>Confirm revoke</Button>
        </div>
      </form>
    </Sheet>}
  </section>;
}
