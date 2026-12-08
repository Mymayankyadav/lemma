import {platformPort} from './port';

/** Whether the Android host advertises the browser bridge method. */
export function browserAvailable(): boolean {
  try {
    return platformPort.life.supports('browserOpen');
  } catch {
    return false;
  }
}

export type BrowserOpenResult = 'opened' | 'unsupported' | 'failed';

/** Omitting the address resumes the personal browser's last tab. Refusals never trigger a fallback. */
export async function openBrowser(url?: string): Promise<BrowserOpenResult> {
  if (!browserAvailable()) return 'unsupported';
  try {
    const result = await platformPort.life.browserOpen(url === undefined ? {} : {url});
    return result.ok ? 'opened' : result.error === 'unsupported' ? 'unsupported' : 'failed';
  } catch {
    return 'failed';
  }
}
