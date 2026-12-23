import {dateOf} from '../ui/line/words';
import {parsedAction, type RunContext} from './types';

/** These words belong to one page. A task containing the same words elsewhere
 * must continue through the usual local reader. */
export function morningView(page: string) {
  const [path,query] = page.split('?');
  if (path !== '/') return null;
  const view = new URLSearchParams(query).get('view');
  return view === 'morning' || view === 'aim' ? view : null;
}

export function readBriefLength(line: string, page: string): boolean | null {
  if (morningView(page) !== 'morning') return null;
  const words = line.trim().toLowerCase().replace(/\s+/g,' ').replace(/[.!]$/,'')
    .replace(/^please,? /,'').replace(/,? please$/,'');
  if (['shorter tomorrow','three lines','3 lines','teen lines','kal chhota'].includes(words)) return true;
  if (['longer again','phir lamba','phir se lamba'].includes(words)) return false;
  return null;
}

export function readAim(line: string, page: string) {
  if (morningView(page) !== 'aim') return null;
  const text = line.trim();
  return text ? {text, valid: Array.from(text).length <= 200} : null;
}

export const briefLengthTitle = (short:boolean) => short ? 'Three lines from tomorrow on' : 'Five lines from tomorrow on';
const changed = {ok:false, why:'changed', says:'This changed in the meantime. Look at it?'} as const;
const clock = (ctx: RunContext) => ctx.now?.() ?? new Date();

export const morningLength = parsedAction<{short:boolean}>({
  name:'The length of the morning', area:'lemma', says:['shorter tomorrow','three lines','longer again'],
  class:'one-yes', undo:'tested', offline:'works', leaves:'nothing',
  parse(line,context) {
    const short = readBriefLength(line,context.page);
    return short === null ? null : {values:{short}};
  },
  needs:[{field:'short',slot:'text',ask:'Shorter tomorrow'}],
  button:()=>'Set it', tells:({short})=>briefLengthTitle(short), touches:()=>'device:morningLines',
  async check({short},ctx) {
    return typeof short === 'boolean' && morningView(ctx.getLocation()) === 'morning' ? {ok:true} : changed;
  },
  async run({short},ctx) {
    const {setBriefLength} = await import('../features/home/line/morningLines');
    ctx.assertCurrent();
    if (morningView(ctx.getLocation()) !== 'morning') throw Error('Reopen the morning.');
    const effect = setBriefLength(short);
    return {message:effect.title, undo:effect.undo};
  },
});

export const todayAim = parsedAction<{text:string;date:string}>({
  name:'What today is for', area:'calendar', says:['One proof, slowly','A quiet day'],
  class:'one-yes', undo:'tested', offline:'needs', leaves:'account',
  parse(line,context) {
    const aim = readAim(line,context.page);
    if (!aim) return null;
    return {values:{text:aim.text,date:context.today}, assumed:['date'], asks:aim.valid ? [] : ['text']};
  },
  needs:[{field:'text',slot:'text',ask:'What is today for?'},{field:'date',slot:'date',ask:'Which day?'}],
  button:()=>'Set it', tells:({text})=>'For today: '+text, touches:({date})=>'aim:'+date,
  async check({text,date},ctx) {
    if (morningView(ctx.getLocation()) !== 'aim' || dateOf(clock(ctx),ctx.zone) !== date) return changed;
    return text.trim() && Array.from(text).length <= 200 ? {ok:true} :
      {ok:false,why:'not-allowed',says:'Choose an aim of up to 200 letters.'};
  },
  async run({text,date},ctx) {
    const {saveAim} = await import('../features/home/line/aims');
    ctx.assertCurrent();
    const now = clock(ctx);
    if (morningView(ctx.getLocation()) !== 'aim' || dateOf(now,ctx.zone) !== date) throw Error('Reopen Today.');
    const effect = await saveAim(text,{clock:now,zone:ctx.zone,assertCurrent:ctx.assertCurrent});
    ctx.assertCurrent();
    const refresh=()=>ctx.invalidate?.(['home','day-plans']);
    refresh();
    if (morningView(ctx.getLocation()) === 'aim') ctx.navigate('/',{replace:true});
    return {message:effect.title,undo:async () => { await effect.undo(); refresh(); }};
  },
});
