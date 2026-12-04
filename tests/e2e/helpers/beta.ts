import type {BrowserContext,Page} from '@playwright/test';

/** Exercise the same persisted Beta testing choice as Settings, including first paint. */
export async function setBetaTesting(target:Page|BrowserContext,enabled=true){
 await target.addInitScript(value=>localStorage.setItem('lemma.v7.beta-testing',value?'1':'0'),enabled);
}
