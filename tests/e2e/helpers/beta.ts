import type {BrowserContext,Page} from '@playwright/test';

export function initializeBetaPreference(enabled:boolean){
 localStorage.setItem('lemma.v7.beta-testing',enabled?'1':'0');
}

/** Exercise the same persisted Beta testing choice as Settings, including first paint. */
export async function setBetaTesting(target:Page|BrowserContext,enabled=true){
 await target.addInitScript(initializeBetaPreference,enabled);
}
