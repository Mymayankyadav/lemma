import {authGeneration, authOwner, onAccountChange} from '../../data/authBoundary';
import {getMode} from '../../data/mode';
import {isFlagOn} from '../../flags';
import {SURFACE_BETA_CHANGED} from '../../app/surfaceBetaPreference';

export const pendingConnectionPrefix = 'lemma.security.pending-revocation.';
let booted = false;

/** Resume durable restrictive work from every normal authenticated app entry.
 * Load Security only when this owner has an outstanding job.
 */
export function bootConnectionRevocations() {
  if (typeof window === 'undefined' || booted) return () => {};
  booted = true;
  let active = true;
  const recover = () => {
    const owner = authOwner();
    const generation = authGeneration();
    if (!owner || !isFlagOn('v8Look') || getMode() !== 'live') return;
    let pending = false;
    try {pending = Object.keys(localStorage).some(key => key.startsWith(`${pendingConnectionPrefix}${owner}:`));}
    catch {return;}
    if (!pending) return;
    void import('./connectionRevocation').then(({recoverConnectionRevocations}) => {
      if (active && generation === authGeneration() && owner === authOwner() && isFlagOn('v8Look') && getMode() === 'live') {
        recoverConnectionRevocations(generation);
      }
    }).catch(() => { /* Retry on the next online event or app entry; never resume access. */ });
  };
  const storage = (event: StorageEvent) => {
    if (event.key === null || event.key.startsWith(pendingConnectionPrefix)) recover();
  };
  const unsubscribe = onAccountChange(recover);
  window.addEventListener('online', recover);
  window.addEventListener('storage', storage);
  window.addEventListener(SURFACE_BETA_CHANGED, recover);
  recover();
  return () => {
    active = false;
    booted = false;
    unsubscribe();
    window.removeEventListener('online', recover);
    window.removeEventListener('storage', storage);
    window.removeEventListener(SURFACE_BETA_CHANGED, recover);
  };
}
