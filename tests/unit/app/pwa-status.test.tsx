import {expect,test,vi} from 'vitest';
import {offlineReadyNotice,OFFLINE_READY_MESSAGE,offlineSetupFailed,reportOfflineSetupFailure,subscribeOfflineSetup} from '../../../src/app/pwa-notice';

test('demo mode never shows a network-persistence warning',()=>{
 expect(offlineReadyNotice('demo')).toBeNull();
});
test('live mode retains the PWA offline-ready notice',()=>{
 expect(offlineReadyNotice('live')).toBe(OFFLINE_READY_MESSAGE);
});
test('registration setup failures publish one notice per app visit',()=>{
 const listener=vi.fn(),unsubscribe=subscribeOfflineSetup(listener);
 try{
  expect(offlineSetupFailed()).toBe(false);
  expect(reportOfflineSetupFailure()).toBe(true);
  expect(offlineSetupFailed()).toBe(true);
  expect(reportOfflineSetupFailure()).toBe(false);
  expect(listener).toHaveBeenCalledOnce();
 }finally{unsubscribe();}
});
