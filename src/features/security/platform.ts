import {isNative} from '../../platform/native';
import {platformPort, type PlatformPort} from '../../platform/port';

let screenChanges = Promise.resolve();

export function securityPlatform(port: PlatformPort = platformPort, android = isNative()) {
  return {
    android,
    get canConfirm() {return !android || port.life.supports('confirmAppLock');},
    protect(enabled: boolean) {
      if (!android) return Promise.resolve();
      const change = screenChanges.then(async () => {
        if (!port.life.supports('setSecureWindow')) throw new Error('Update the app');
        if (!(await port.life.setSecureWindow({enabled})).ok) throw new Error('Could not set Android screen protection.');
      });
      screenChanges = change.catch(() => {});
      return change;
    },
    async confirm() {
      if (!android) return true;
      if (!port.life.supports('confirmAppLock')) return false;
      return (await port.life.confirmAppLock()).authenticated === true;
    },
  };
}
