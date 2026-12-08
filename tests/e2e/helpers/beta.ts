import type {BrowserContext,Page} from '@playwright/test';

/** Keep existing capture baselines on their v7 look; v8 suites opt in explicitly. */
export function initializeBetaCapture(enabled:boolean){
 localStorage.setItem('lemma.v7.beta-testing',enabled?'1':'0');
 const url=new URL(window.location.href),flags=(url.searchParams.get('flags')??'').split(',').map(flag=>flag.trim()).filter(Boolean);
 // Product links without test overrides keep their exact address and defaults.
 if(!url.searchParams.has('flags'))return;
 if(flags.some(flag=>flag==='v8Look'||flag==='-v8Look'))return;
 url.searchParams.set('flags',[...flags,'-v8Look'].join(','));
 history.replaceState(history.state,'',url);
}

/** Exercise the persisted Beta testing choice with an explicit look for captures. */
export async function setBetaTesting(target:Page|BrowserContext,enabled=true){
 await target.addInitScript(initializeBetaCapture,enabled);
}
