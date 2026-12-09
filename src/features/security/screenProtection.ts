import {useLayoutEffect, useMemo, useState} from 'react';
import {isNative} from '../../platform/native';
import {securityPlatform} from './platform';

type SecurityPort = ReturnType<typeof securityPlatform>;
type Acknowledgement = 'ready' | 'unavailable';
type WindowProtection = {port: SecurityPort; holders: number; acknowledgement: Promise<Acknowledgement>};

let protectedWindow: WindowProtection | undefined;

/** Capacitor protects the whole window, so the last departing surface releases it. */
function acquireProtection(port: SecurityPort) {
  // securityPlatform queues native requests across successive window leases, including delayed releases.
  const protection = protectedWindow ??= {
    port, holders: 0,
    acknowledgement: port.protect(true).then(() => 'ready' as const, () => 'unavailable' as const),
  };
  protection.holders++;
  let active = true;
  return {
    acknowledgement: protection.acknowledgement,
    isActive: () => active,
    release() {
      if (!active) return;
      active = false;
      if (--protection.holders !== 0) return;
      protectedWindow = undefined;
      void protection.port.protect(false).catch(() => {});
    },
  };
}

export function useScreenProtection(enabled = true, honorNativeMarker = false) {
  const android = isNative() || (honorNativeMarker && typeof document !== 'undefined' && document.documentElement.hasAttribute('data-native-app'));
  const port = useMemo(() => securityPlatform(undefined, android), [android]);
  const [result, setResult] = useState<{port: SecurityPort; lease: ReturnType<typeof acquireProtection>; status: Acknowledgement}>();

  useLayoutEffect(() => {
    if (!enabled || !port.android) return;
    const lease = acquireProtection(port);
    void lease.acknowledgement.then(status => {
      if (lease.isActive()) setResult({port, lease, status});
    });
    return lease.release;
  }, [enabled, port]);

  const state = !enabled ? 'inactive' : !port.android ? 'ready' :
    result?.port === port && result.lease.isActive() ? result.status : 'checking';
  return {state, port} as const;
}
