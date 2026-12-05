import {isNative} from '../../platform/native';
import {platformPort, type PlatformMethod, type PlatformPort} from '../../platform/port';

let screenChanges = Promise.resolve();

export function securityPlatform(port: PlatformPort = platformPort, android = isNative()) {
  const supports = (method: PlatformMethod) => port.discover().methods.some(advertised => advertised === method);
  return {
    android,
    get canConfirm() {return !android || supports('confirmAppLock');},
    protect(enabled: boolean) {
      if (!android) return Promise.resolve();
      const change = screenChanges.then(async () => {
        if (!supports('setSecureWindow')) throw new Error('Update the app');
        const native = await port.native();
        if (!(await native.setSecureWindow({enabled})).ok) throw new Error('Could not set Android screen protection.');
      });
      screenChanges = change.catch(() => {});
      return change;
    },
    async confirm() {
      if (!android) return true;
      if (!supports('confirmAppLock')) return false;
      const native = await port.native();
      return (await native.confirmAppLock()).authenticated === true;
    },
  };
}
