import {useRef, useState, type FormEvent} from 'react';
import {useMutation, useQuery, useQueryClient, type QueryClient} from '@tanstack/react-query';
import type {SiteAccessEntry, SiteAccessList, SiteAccessRevokeArguments, SiteAccessRevokeInput, SiteAccessRevokeResult} from '../../../contracts';
import {authGeneration, authOwner} from '../../../data/authBoundary';
import {isFlagOn} from '../../../flags';
import {isIPadBrowser} from '../../../platform/ipad';
import {isNative} from '../../../platform/native';
import {Button, Sheet, Skeleton} from '../../../ui/v7/components';
import {Banner, Skeleton as V8Skeleton} from '../../../ui/v8/Feedback';
import {ConsentDetails} from '../../oauth-consent/ConsentDetails';
import {securityRpc} from '../data';
import {useDeferredRevocations} from '../useDeferredRevocations';
import {applyPhoneSiteRevoke, phoneRevokePending, phoneUpdateRequired, readPhoneSiteAccess} from './siteAccessPhone';
import {acceptedRevocation, revokeTarget, samePermission, sameSite} from './siteAccessRevocation';

type SiteSnapshot = SiteAccessList & {phoneOrigins?: readonly string[]; mirrorUnavailable?: boolean};
type Props = {generation: number; demo: boolean};
type PhoneOperation = {owner: string; command: SiteAccessRevokeArguments & {revoked_from: 'phone'}};
type PhoneFailure = {site: SiteAccessEntry; operation: PhoneOperation; message: string};

const emptyAccess: SiteAccessList = {sites: []};
const levelNames = {'read-only': 'Read only', everyday: 'Everyday', transaction: 'Transactions'};
const durationNames = {installed: 'While installed', session: 'This session', 'until-revoked': 'Until revoked'};
const revokeErrorMessage = 'Could not confirm site revocation. Check the current status.';

function currentOwner(generation: number) {
  const owner = authOwner();
  if (generation !== authGeneration() || !owner) throw new Error('The signed-in account changed.');
  return owner;
}

function phoneSiteAccess(mirror: SiteAccessList, phone: SiteAccessList): SiteSnapshot {
  const localSites = new Map(phone.sites.map(site => [site.origin, site]));
  const phoneOrigins: string[] = [];
  const listed = mirror.sites.map(site => {
    const local = localSites.get(site.origin);
    localSites.delete(site.origin);
    if (!local || !sameSite(local, site)) return site;
    phoneOrigins.push(local.origin);
    return {...local, status: site.status};
  });
  return {...mirror, sites: [...listed, ...localSites.values()], phoneOrigins: [...phoneOrigins, ...localSites.keys()]};
}

const siteAccessKey = (generation: number, demo: boolean) => ['life-site-access', generation, demo] as const;
const siteAccessPlatform = () => isNative() ? 'phone' : isIPadBrowser(navigator) ? 'ipad' : 'web';

async function readSiteAccess(cache: QueryClient, generation: number, from: SiteAccessRevokeInput['revoked_from'], signal?: AbortSignal): Promise<SiteSnapshot> {
  const owner = currentOwner(generation);
  let mirror: SiteAccessList;
  let mirrorUnavailable = false;
  try {
    mirror = await securityRpc<SiteAccessList>('life_site_access_list', {}, signal);
  } catch (error) {
    if (from !== 'phone') throw error;
    // Only a successful Core read can confirm a pending revocation.
    const cached = cache.getQueryData<SiteSnapshot>(siteAccessKey(generation, false));
    mirror = {sites: cached?.sites.filter(site => site.status === 'revoking') ?? []};
    mirrorUnavailable = true;
  }
  if (signal?.aborted) throw signal.reason;
  currentOwner(generation);
  if (from !== 'phone') return mirror;
  // A signed result can remove a pending row. Read the local store after
  // the mirror so a cached pre-acknowledgment list cannot restore it.
  const phone = await readPhoneSiteAccess(owner);
  if (signal?.aborted) throw signal.reason;
  currentOwner(generation);
  if (mirrorUnavailable && !phone) throw new Error('Site inventory is unavailable.');
  return phone ? {...phoneSiteAccess(mirror, phone), mirrorUnavailable} : mirror;
}

export function useSiteAccess(generation: number, demo: boolean, enabled = true) {
  const cache = useQueryClient();
  return useQuery<SiteSnapshot>({
    queryKey: siteAccessKey(generation, demo),
    enabled,
    queryFn: ({signal}) => demo ? emptyAccess : readSiteAccess(cache, generation, siteAccessPlatform(), signal),
    refetchInterval: demo ? false : 5_000,
  });
}

async function requestRevoke(cache: QueryClient, generation: number, demo: boolean,
  from: SiteAccessRevokeInput['revoked_from'], site: SiteAccessEntry): Promise<PhoneOperation | undefined> {
  const owner = currentOwner(generation);
  const target = revokeTarget(site);
  const receipt = await securityRpc<SiteAccessRevokeResult>('life_site_access_revoke', {p_target: target, p_from: from});
  if (!acceptedRevocation(receipt)) throw new Error('The revocation was not accepted.');
  const queryKey = siteAccessKey(generation, demo);
  await cache.cancelQueries({queryKey});
  currentOwner(generation);
  cache.setQueryData<SiteSnapshot>(queryKey, current => {
    const rows = current?.sites ?? [];
    const matching = rows.find(row => row.origin === site.origin);
    if (matching && !samePermission(matching, site)) return current;
    if (receipt.status === 'revoked') return {...current, sites: rows.filter(row => row !== matching)};
    const pending: SiteAccessEntry = {...site, status: 'revoking'};
    return {...current, sites: matching ? rows.map(row => row === matching ? pending : row) : [...rows, pending]};
  });
  if (from === 'phone' && receipt.status === 'revoking') return {owner, command: {operation_id: receipt.operation_id, target, revoked_from: from}};
}

function phoneError(error: unknown) {
  return error instanceof Error && error.message === phoneUpdateRequired ? phoneUpdateRequired : phoneRevokePending;
}

export function SiteAccess(props: Props) {
  return isFlagOn('v8Look') ? <SiteAccessV8 {...props}/> : <SiteAccessLegacy {...props}/>;
}

function SiteAccessV8({generation, demo}: Props) {
  const cache = useQueryClient();
  const access = useSiteAccess(generation, demo);
  const from = siteAccessPlatform();
  const deferred = useDeferredRevocations(generation, !demo && from !== 'phone');
  const [failedSites, setFailedSites] = useState<SiteAccessEntry[]>([]);
  const [phoneFailures, setPhoneFailures] = useState<Record<string, PhoneFailure>>({});
  const refresh = () => {
    if (generation === authGeneration()) void cache.invalidateQueries({queryKey: siteAccessKey(generation, demo)});
  };

  const retry = useMutation({
    networkMode: 'always',
    async mutationFn({site, operation}: PhoneFailure) {
      if (currentOwner(generation) !== operation.owner || siteAccessPlatform() !== 'phone') return;
      const fresh = await readSiteAccess(cache, generation, 'phone');
      if (!fresh.sites.some(row => row.status === 'revoking' && samePermission(site, row))) return;
      await applyPhoneSiteRevoke(operation.owner, operation.command);
      currentOwner(generation);
    },
    onSuccess(_, {site}) {
      setPhoneFailures(current => {
        const next = {...current};
        delete next[site.origin];
        return next;
      });
    },
    onError(error, failure) {
      if (generation === authGeneration()) {
        setPhoneFailures(current => ({...current, [failure.site.origin]: {...failure, message: phoneError(error)}}));
      }
    },
    onSettled: refresh,
  });

  function schedule(site: SiteAccessEntry) {
    if (!deferred.ready) return;
    const shownOnPhone = access.data?.phoneOrigins?.includes(site.origin) ?? false;
    setFailedSites(current => current.filter(previous => previous.origin !== site.origin));
    deferred.schedule({
      key: site.origin,
      operation: from === 'phone' ? undefined : {kind: 'site-access', site, from},
      async commit() {
        if (siteAccessPlatform() !== from) return 'changed';
        const fresh = await readSiteAccess(cache, generation, from);
        const current = fresh.sites.find(row => row.origin === site.origin);
        const currentOnPhone = fresh.phoneOrigins?.includes(site.origin) ?? false;
        if (siteAccessPlatform() !== from || current?.status !== 'active' || !samePermission(site, current) ||
            shownOnPhone !== currentOnPhone) return 'changed';
        const operation = await requestRevoke(cache, generation, demo, from, current);
        if (operation) {
          try {
            await applyPhoneSiteRevoke(operation.owner, operation.command);
            currentOwner(generation);
          } catch (error) {
            if (generation === authGeneration()) {
              setPhoneFailures(prior => ({...prior, [site.origin]: {site, operation, message: phoneError(error)}}));
            }
            throw error;
          }
        }
        return 'revoked';
      },
      revokedMessage: 'Site revocation requested',
      changedMessage: 'Site access changed. Review it and try again.',
      errorMessage: revokeErrorMessage,
      settled(outcome) {
        if (outcome === 'failed') setFailedSites(current => [...current, site]);
        if (outcome === 'revoked' && generation === authGeneration()) {
          // A browser worker can finish the command without touching this document's cache.
          // Keep the same grant pending until the owner list reports its current status.
          cache.setQueryData<SiteSnapshot>(siteAccessKey(generation, demo), current => current && {
            ...current,
            sites: current.sites.map(row => row.status === 'active' && samePermission(row, site) ? {...row, status: 'revoking'} : row),
          });
        }
        refresh();
      },
    });
  }

  return <section className="v8-security-panel" aria-label="Site access" data-setting-id="site-access">
    <p>See which sites Claude can use. New or broader access requires your phone and its lock.</p>
    {access.isPending && <V8Skeleton label="Loading site access…"/>}
    {access.isError && <Banner kind="error" title="Could not load site access" onRetry={() => void access.refetch()}/>}
    {access.data?.mirrorUnavailable && <p role="status">Showing this phone’s site access. Other devices are unavailable.</p>}
    {access.data?.sites.map(site => {
      const status = deferred.status(site.origin);
      const failure = phoneFailures[site.origin];
      return <article key={site.origin} className="v8-security-card" data-setting-id={`site-access-${site.origin}`}>
        <div className="v8-security-row">
          <h2><bdi>{site.origin}</bdi></h2>
          <span>{levelNames[site.level]}</span>
        </div>
        <ConsentDetails
          canRead="Pages this site’s rules permit Claude to read."
          canPropose={site.level === 'read-only' ? 'No site changes.' : 'Prepare changes within the site rules. Steps that require you still need your approval.'}
          cannot="See passwords, codes or payment details, pay for you, or change the site rules."
          expires={durationNames[site.duration]}
          revoke={status || site.status === 'revoking' ? <>
            <span role="status">Revoking…</span>
            {status === 'waiting' && <button type="button" className="v8-control v8-action-button"
              aria-label={'Undo revoke ' + site.origin} onClick={() => deferred.undo(site.origin)}>Undo</button>}
          </> : <button type="button" className="v8-control v8-action-button v8-security-danger"
            disabled={demo || access.isError || !deferred.ready} aria-label={'Revoke ' + site.origin} onClick={() => schedule(site)}>Revoke</button>}
        />
        {site.status === 'active' && failedSites.some(previous => samePermission(previous, site)) &&
          <p role="alert">{revokeErrorMessage}</p>}
        {site.status === 'revoking' && failure && samePermission(failure.site, site) && <>
          <p role="alert">{failure.message}</p>
          <button type="button" className="v8-control v8-action-button" disabled={retry.isPending || access.isError}
            onClick={() => retry.mutate(failure)}>Retry phone revocation</button>
        </>}
      </article>;
    })}
    {access.data?.sites.length === 0 && !access.data.mirrorUnavailable && <p>{access.data.syncing ? 'Checking site access on your phone…' : 'No sites have AI access.'}</p>}
  </section>;
}

function SiteAccessLegacy({generation, demo}: Props) {
  const cache = useQueryClient();
  const queryKey = siteAccessKey(generation, demo);
  const [confirm, setConfirm] = useState<SiteAccessEntry | null>(null);
  const submitting = useRef(false);
  const from = siteAccessPlatform();
  const access = useSiteAccess(generation, demo);
  const revoke = useMutation({
    networkMode: 'always',
    async mutationFn(site: SiteAccessEntry) {
      const operation = await requestRevoke(cache, generation, demo, from, site);
      if (operation) {
        await applyPhoneSiteRevoke(operation.owner, operation.command);
        currentOwner(generation);
      }
    },
    onSuccess: () => setConfirm(null),
    onSettled() {
      if (generation === authGeneration()) void cache.invalidateQueries({queryKey});
    },
  });
  const error = revoke.error?.message;
  const revokeError = error === phoneUpdateRequired || error === phoneRevokePending ? error : 'Could not request revocation. Try again.';

  function selectSite(site: SiteAccessEntry | null) {
    if (submitting.current) return;
    revoke.reset();
    setConfirm(site);
  }

  async function finishRevoke() {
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

  function submit(event: FormEvent) {
    event.preventDefault();
    void finishRevoke();
  }

  return <section className="life-security-panel" aria-labelledby="life-site-access-title">
    <h2 id="life-site-access-title">Site access</h2>
    {access.isPending && <Skeleton/>}
    {access.isError && <p role="alert">Could not load site access. <Button onClick={() => void access.refetch()}>Retry</Button></p>}
    {access.data?.mirrorUnavailable && <p role="status">Showing this phone’s site access. Other devices are unavailable.</p>}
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
    </ul> : !access.data.mirrorUnavailable && <p>{access.data.syncing ? 'Checking site access on your phone…' : 'No sites have AI access.'}</p>)}
    {confirm && <Sheet open title="Revoke site access" onClose={() => selectSite(null)}>
      <form className="life-security-confirm" onSubmit={submit}>
        <p>Revoke AI access to <strong>{confirm.origin}</strong>?</p>
        {revoke.isError && <p role="alert">{revokeError}</p>}
        <div className="life-security-actions">
          <Button data-v7-autofocus="true" disabled={revoke.isPending} onClick={() => selectSite(null)}>Cancel</Button>
          <Button type="submit" variant="danger" loading={revoke.isPending}>Confirm revoke</Button>
        </div>
      </form>
    </Sheet>}
  </section>;
}
