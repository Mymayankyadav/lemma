import { useRef, useState } from 'react';
import { authGeneration, authOwner } from '../../data/authBoundary';
import type { MoneySnapshot } from '../../data/money/contract';
import { getDemoProfile } from '../../data/mode';
import { isFlagOn } from '../../flags';
import { browserAvailable } from '../../platform/browser';
import { toast } from '../../ui/Toast';
import { Button, Field, Sheet, Switch } from '../../ui/v7/components';
import { miniBrowserAvailable, openMiniBrowser, useMiniBrowserAvailable } from '../mini/browser';
import { MoneyError, MoneyLink, MoneySection } from './components';
import { maskMoney } from './format';

const shoppingSites = [
  { id: 'amazon-in', label: 'Amazon India', url: 'https://www.amazon.in/s', query: 'k' },
  { id: 'flipkart', label: 'Flipkart', url: 'https://www.flipkart.com/search', query: 'q' },
  { id: 'google', label: 'Google Search', url: 'https://www.google.com/search', query: 'q' },
] as const;
type ShoppingSite = typeof shoppingSites[number];
type Mode = MoneySnapshot['mode'];
type LookupDraft = { name: string; scope: string };

export function priceCheckAvailable() {
  return isFlagOn('miniBrowser') && (miniBrowserAvailable() || browserAvailable());
}

export function usePriceCheckAvailable() {
  const mini = useMiniBrowserAvailable();
  return isFlagOn('miniBrowser') && (mini || browserAvailable());
}

function shoppingSitesKey(mode: Mode) {
  const owner = authOwner();
  const scope = mode === 'demo' ? `demo.${getDemoProfile()}` : owner ? `owner.${owner}` : null;
  return scope ? `lemma.money.shopping-sites.v1.${scope}` : null;
}

function readShoppingSites(key: string): ShoppingSite[] {
  try {
    const saved: unknown = JSON.parse(window.localStorage.getItem(key) ?? '[]');
    return Array.isArray(saved) ? shoppingSites.filter(site => saved.includes(site.id)) : [];
  } catch { return []; }
}

export function ShoppingSitesSettings({ mode }: { mode: Mode }) {
  const available = usePriceCheckAvailable();
  if (!available) return null;
  const key = shoppingSitesKey(mode);
  return key ? <ShoppingSiteChoices key={key} storageKey={key}/> : null;
}

function ShoppingSiteChoices({ storageKey }: { storageKey: string }) {
  const [sites, setSites] = useState(() => readShoppingSites(storageKey));
  const [error, setError] = useState(false);
  function toggle(site: ShoppingSite, enabled: boolean) {
    const selected = readShoppingSites(storageKey).filter(item => item !== site);
    if (enabled) selected.push(site);
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(selected.map(item => item.id)));
      setSites(selected);
      setError(false);
    } catch { setError(true); }
  }
  return <MoneySection title="Shopping sites"><div className="v7-card money-stack">
    <p className="money-meta">Choose where Check price searches on this device.</p>
    {shoppingSites.map(site => <Switch key={site.id} label={site.label} checked={sites.includes(site)}
      onChange={enabled => toggle(site, enabled)}/>)}
    {error && <MoneyError>This device could not save your shopping sites.</MoneyError>}
  </div></MoneySection>;
}

/** Supply the name from a dedicated item field, or let the Owner enter it for this search. */
export function CheckPrice({ itemName, mode }: { itemName?: string; mode: Mode }) {
  const [draft, setDraft] = useState<LookupDraft | null>(null);
  const [opening, setOpening] = useState(false);
  const pending = useRef(false);
  const available = usePriceCheckAvailable();
  const key = shoppingSitesKey(mode);
  if (!available || !key) return null;
  const generation = authGeneration();
  const scope = `${generation}/${key}`;
  const lookup = draft?.scope === scope ? draft : null;
  const item = itemName?.trim();
  // A dedicated supply label can still include a price that Money masks on screen.
  const knownName = item && maskMoney(item) === item ? item : undefined;
  const sites = readShoppingSites(key);
  const label = knownName ? `Check price for ${knownName}` : 'Check price';
  const needsSheet = !knownName || sites.length !== 1;
  const searchName = knownName || lookup?.name.trim() || '';
  const isCurrent = () => generation === authGeneration() && key === shoppingSitesKey(mode);

  const search = async (site: ShoppingSite, name: string) => {
    if (!name || pending.current || !isCurrent() || !priceCheckAvailable()) return;
    if (!readShoppingSites(key).includes(site)) { setDraft({name: lookup?.name ?? '', scope}); return; }
    const url = new URL(site.url);
    url.searchParams.set(site.query, name);
    pending.current = true;
    setDraft(null);
    setOpening(true);
    try {
      const result = await openMiniBrowser({ url: url.href, from: 'money' }).catch(() => 'failed');
      if (result === 'opened' || result === 'cancelled') return;
    } finally {
      pending.current = false;
      setOpening(false);
    }
    if (isCurrent()) toast('Could not open the browser. Try Check price again.', { tone: 'danger' });
  };

  return <>
    <Button loading={opening} aria-label={label} aria-haspopup={needsSheet ? 'dialog' : undefined}
      onClick={() => needsSheet ? setDraft({name: '', scope}) : void search(sites[0], searchName)}>Check price</Button>
    {lookup && <Sheet open title={label} className="money-sheet" onClose={() => setDraft(null)}>
      <div className="money-stack">
        {sites.length ? <>
          {!knownName && <Field name="lookupItem" label="Item name" autoFocus autoComplete="off" value={lookup.name}
            hint="Enter just the product name to search for." onChange={event => setDraft({name: event.target.value, scope})}/>}
          {sites.map(site => <Button key={site.id} disabled={!searchName} onClick={() => void search(site, searchName)}>{site.label}</Button>)}
        </>
          : <MoneyLink to="/money/settings" primary>Choose shopping sites</MoneyLink>}
      </div>
    </Sheet>}
  </>;
}
