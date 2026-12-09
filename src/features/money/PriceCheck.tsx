import { useRef, useState } from 'react';
import { authGeneration, authOwner } from '../../data/authBoundary';
import type { MoneySnapshot } from '../../data/money/contract';
import { getDemoProfile } from '../../data/mode';
import { isFlagOn } from '../../flags';
import { browserAvailable } from '../../platform/browser';
import { toast } from '../../ui/Toast';
import { Button, Sheet, Switch } from '../../ui/v7/components';
import { miniBrowserAvailable, openMiniBrowser, useMiniBrowserAvailable } from '../mini/browser';
import { MoneyError, MoneyLink, MoneySection } from './components';
import { hiddenAmount, maskMoney } from './format';

const shoppingSites = [
  { id: 'amazon-in', label: 'Amazon India', url: 'https://www.amazon.in/s', query: 'k' },
  { id: 'flipkart', label: 'Flipkart', url: 'https://www.flipkart.com/search', query: 'q' },
  { id: 'google', label: 'Google Search', url: 'https://www.google.com/search', query: 'q' },
] as const;
type ShoppingSite = typeof shoppingSites[number];
type Mode = MoneySnapshot['mode'];

function lookupItemName(name: string) {
  // Match Money capture's amount spelling, including alternatives left in a
  // purchase title after its first price was moved to the separate price field.
  const scale = '(?:\\s*(?:lakh|lac|crore|cr|k|l)\\b)?';
  const amount = '[+−–-]?\\s*\\d[\\d,]*(?:\\.\\d+)?' + scale;
  const amountEnd = '(?![\\p{L}\\p{N}.,])';
  const masked = hiddenAmount + scale;
  const bound = `(?:${masked}|${amount})${amountEnd}`;
  const between = `\\bbetween\\s+(?:${bound}(?:\\s+and\\b(?:\\s+${bound})?|\\s*$)|and\\s+${bound})`;
  const costLabel = '(?:budget|(?:shipping|delivery)(?:\\s+(?:costs?|fees?|charges?))?|tax(?:es)?|fees?)\\b';
  const labelBeforeAmount = `${costLabel}(?:\\s+(?:of|is)\\s+|\\s*[:=]\\s*)${bound}`;
  const labelAfterAmount = `${bound}\\s+(?:for\\s+)?${costLabel}(?=\\s*(?:$|[,.!?;]|(?:and|plus|with)\\b))`;
  const labeledCost = `(?<![\\p{L}\\p{N}])(?:with\\s+(?:an?\\s+)?|(?:plus|and)\\s+|\\+\\s*)?(?:${labelBeforeAmount}|${labelAfterAmount})`;
  const rangeSeparator = '(?:[−–—-]\\s*|(?:(?:up[\\s-]*)?to|through|thru|till|until|से)\\s+)';
  const item = name.split(' · ', 1)[0].normalize('NFKC').replace(/[०-९]/g, digit => String(digit.charCodeAt(0) - 0x0966));
  // Capture can remove either range bound. Strip the remaining bound while the
  // range words and masked amounts still identify it as a price.
  const withoutPrices = maskMoney(item)
    .replace(new RegExp(between, 'giu'), '')
    .replace(new RegExp(labeledCost, 'giu'), '')
    .replace(new RegExp(masked + '(?:\\s*[−–-]\\s*' + amount + ')?', 'gi'), '')
    .replace(new RegExp('\\b(?:or|for|at|paid|spent|cost)\\s+(?:(?:₹|rs\\.?|inr)\\s*)?' + amount + '(?![\\d.,])', 'gi'), '')
    .replace(new RegExp('(?:₹|\\b(?:rs\\.?|inr))\\s*' + amount + '(?![\\d.,])', 'gi'), '')
    .replace(new RegExp('(?:^|\\s)' + rangeSeparator + amount + amountEnd, 'giu'), ' ')
    .replace(new RegExp('(?:^|\\s)[~/]\\s*' + amount + '(?:\\s+each)?\\s*$', 'iu'), '');
  return withoutPrices.replace(/\b(?:or|for|at|paid|spent|cost)\s*$/i, '').replace(/\s+/g, ' ').trim();
}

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

export function CheckPrice({ name, mode }: { name: string; mode: Mode }) {
  const [choosing, setChoosing] = useState(false);
  const [opening, setOpening] = useState(false);
  const pending = useRef(false);
  const available = usePriceCheckAvailable();
  if (!available) return null;
  const key = shoppingSitesKey(mode);
  const generation = authGeneration();
  // Purchase titles (also copied into wishlists) persist "item · store".
  // Keep only the item, then remove any inline rupee amount before searching.
  const itemName = lookupItemName(name);
  if (!key || !itemName) return null;
  const sites = readShoppingSites(key);

  const search = async (site: ShoppingSite) => {
    if (pending.current || generation !== authGeneration() || key !== shoppingSitesKey(mode) || !priceCheckAvailable()) return;
    if (!readShoppingSites(key).includes(site)) { setChoosing(true); return; }
    const url = new URL(site.url);
    url.searchParams.set(site.query, itemName);
    pending.current = true;
    setChoosing(false);
    setOpening(true);
    try {
      if (await openMiniBrowser({ url: url.href, from: 'money' }).catch(() => 'failed') === 'opened') return;
    } finally {
      pending.current = false;
      setOpening(false);
    }
    if (generation === authGeneration()) toast('Could not open the browser. Try Check price again.', { tone: 'danger' });
  };

  return <>
    <Button loading={opening} aria-label={`Check price for ${itemName}`} aria-haspopup={sites.length === 1 ? undefined : 'dialog'}
      onClick={() => sites.length === 1 ? void search(sites[0]) : setChoosing(true)}>Check price</Button>
    {choosing && <Sheet open title={`Check price for ${itemName}`} className="money-sheet" onClose={() => setChoosing(false)}>
      <div className="money-stack">
        {sites.length ? sites.map(site => <Button key={site.id} onClick={() => void search(site)}>{site.label}</Button>)
          : <MoneyLink to="/money/settings" primary>Choose shopping sites</MoneyLink>}
      </div>
    </Sheet>}
  </>;
}
