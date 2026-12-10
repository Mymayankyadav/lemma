import {useSyncExternalStore} from 'react';
import {Globe, KeyRound, Link2, Smartphone} from 'lucide-react';
import {authGeneration, authOwner, onAccountChange} from '../../data/authBoundary';
import {getMode} from '../../data/mode';
import {isFlagOn} from '../../flags';
import {amountCheckName} from '../money/amountReveal';
import {usePasskeyStatus} from './Passkeys';
import {useSecurityOverview} from './queries';
import {securityView} from './routes';
import {useSiteAccess} from './rules/SiteAccess';
import {SecurityLink} from './SecurityLink';
import './security-v8.css';

function countStatus(count: number, singular: string, plural: string) {
  return `${count || 'No'} ${count === 1 ? singular : plural}`;
}

export function SafetyCheck() {
  const generation = useSyncExternalStore(onAccountChange, authGeneration, authGeneration);
  const demo = getMode() === 'demo';
  const life = isFlagOn('life');
  const security = useSecurityOverview(generation, demo, life);
  const sites = useSiteAccess(generation, demo, life && (demo || !!authOwner()));
  const passkeys = usePasskeyStatus(generation, demo);
  const connected = security.data?.connections.filter(client => client.state === 'active' && client.scopes.length).length ?? 0;
  const devices = security.data?.phones.filter(phone => !phone.revokedAt).length ?? 0;
  const granted = sites.data?.sites.filter(site => site.status === 'active').length ?? 0;
  const siteStatus = sites.data?.mirrorUnavailable ? 'Other devices unavailable' :
    sites.data?.syncing ? (granted ? `${granted} sites · Syncing` : 'Checking your phone…') :
      countStatus(granted, 'site with access', 'sites with access');
  const name = amountCheckName();
  const status = (query: {isPending: boolean; isError: boolean}, loaded: string) => !life ? 'Life access is off' :
    query.isError ? 'Could not check status' : query.isPending ? 'Checking…' : loaded;

  return <section className="v8-security-safety" aria-labelledby="v8-safety-heading" data-setting-id="safety-check">
    <h2 id="v8-safety-heading">Safety check</h2>
    <div className="v8-security-links">
      <SecurityLink to={securityView('connections')} title="Connections" icon={<Link2/>}
        status={status(security, countStatus(connected, 'active connection', 'active connections'))}/>
      <SecurityLink to={securityView('sites')} title="Sites Claude may use" icon={<Globe/>}
        status={status(sites, siteStatus)}/>
      <SecurityLink to={securityView('devices')} title="Devices" icon={<Smartphone/>}
        status={status(security, countStatus(devices, 'registered phone', 'registered phones'))}/>
      <SecurityLink to={securityView('passkeys')} title="Passkeys" icon={<KeyRound/>}
        status={passkeys.isError ? 'Could not check status' : passkeys.isPending ? 'Checking…' : passkeys.data.saved ?
          `${name === 'passkey' ? 'Passkey' : 'Screen lock'} set up` : passkeys.data.available ? `No ${name} set up` : 'Unavailable on this device'}/>
    </div>
  </section>;
}
