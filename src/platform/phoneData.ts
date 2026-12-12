import {isFlagOn} from '../flags';
import {phoneDataAvailable, platformPort} from './port';

/** OS-L61: More › Phone data, only in an Android app that has a phone data screen (the Canary with A29). */
export async function phoneDataEntryAvailable(): Promise<boolean> {
  if (!isFlagOn('phoneDataEntry')) return false;
  try {
    return await phoneDataAvailable();
  } catch {
    return false;
  }
}

export async function openPhoneData(): Promise<'opened' | 'failed'> {
  try {
    return (await platformPort.life.phoneDataOpen()).ok ? 'opened' : 'failed';
  } catch {
    return 'failed';
  }
}
