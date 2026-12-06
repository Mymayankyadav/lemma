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

/** Keep unsupported hosts distinct from validation or policy refusals, which must not trigger a fallback. */
export async function openBrowser(url: string): Promise<BrowserOpenResult> {
  if (!browserAvailable()) return 'unsupported';
  try {
    const result = await platformPort.life.browserOpen({url});
    return result.ok ? 'opened' : result.error === 'unsupported' ? 'unsupported' : 'failed';
  } catch {
    return 'failed';
  }
}
