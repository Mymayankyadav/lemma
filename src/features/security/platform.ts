import {isNative} from '../../platform/native';
import {platformPort, type PlatformPort} from '../../platform/port';

type SecurityNative = {
  setSecureWindow(options: {enabled: boolean}): Promise<{ok: boolean}>;
  confirmAppLock(): Promise<{authenticated: boolean}>;
};
let screenChanges = Promise.resolve();

async function method<K extends keyof SecurityNative>(port: PlatformPort, key: K): Promise<SecurityNative[K]> {
  if (!(port.discover().methods as readonly string[]).includes(key)) throw new Error('This Android host does not support Life security.');
  const native = await port.native();
  const candidate = Reflect.get(native, key);
  if (typeof candidate !== 'function') throw new Error('This Android host does not support Life security.');
  return candidate.bind(native) as SecurityNative[K];
}

export function securityPlatform(port: PlatformPort = platformPort, android = isNative()) {
  return {
    android,
    protect(enabled: boolean) {
      if (!android) return Promise.resolve();
      const change = screenChanges.then(async () => {
        const setSecureWindow = await method(port, 'setSecureWindow');
        if (!(await setSecureWindow({enabled})).ok) throw new Error('Could not set Android screen protection.');
      });
      screenChanges = change.catch(() => {});
      return change;
    },
    async confirm() {
      if (!android) return true;
      const confirmAppLock = await method(port, 'confirmAppLock');
      return (await confirmAppLock()).authenticated === true;
    },
  };
}
