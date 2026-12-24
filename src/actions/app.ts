import {instantInZone} from '../features/calendar/block-sheet/blockTime';
import {clock} from '../ui/line/words';
import {isNative} from '../platform/native';
import {parsedAction, type RunContext} from './types';
import {addDays,readDay,readTime,readLength} from './words';

function refreshQuiet(c:RunContext) {
  c.invalidate?.(['notify-holds']);
  if (!isNative()) return;
  void import('../platform/start').then(({refreshChosenReminders}) => {
    c.assertCurrent();
    return refreshChosenReminders();
  }).catch(() => { /* Re-read the phone schedule on the next resume. */ });
}

type Quiet = {until:string};
const week = 7 * 86_400_000;
export const quietUntil = parsedAction<Quiet>({
  name:'Quiet', area:'lemma', says:['quiet till 6','quiet for two hours','quiet tonight'],
  class:'one-yes', undo:'tested', leaves:'account', offline:'needs',
  parse(text,c) {
    if (!/^quiet\b/i.test(text)) return null;
    const length = readLength(text), time = readTime(text,c.clock), day = readDay(text,c,time?.value);
    const endOfDay = /^quiet (?:today|tonight|aaj)$/i.test(text);
    let until: string | null = null;
    if (length && /^quiet for /i.test(text) && length.value <= 7*24*60) {
      until = new Date(c.now.getTime()+length.value*60_000).toISOString();
    } else if (endOfDay) {
      until = instantInZone(addDays(c.today,1)+'T00:00',c.zone);
    } else if (time) {
      const date = day?.value ?? (time.value <= c.clock ? addDays(c.today,1) : c.today);
      until = instantInZone(date+'T'+time.value,c.zone);
    }
    if (!until) return null;
    return {values:{until},marks:[{field:'until', start:6,end:text.length}]};
  },
  needs:[{field:'until',slot:'time',ask:'Until when?'}],
  button:() => 'Be quiet',tells:() => 'Quiet',touches:() => 'notify:all',
  async check(v,c) {
    const span = Date.parse(v.until)-(c.now?.() ?? new Date()).getTime();
    return span > 0 && span <= week ? {ok:true} : {ok:false,why:'not-allowed',says:'Up to seven days at a time.'};
  },
  async run({until},c) {
    const message = 'Quiet until '+clock(until,{zone:c.zone,in:'list'});
    const {getMode,getDemoProfile} = await import('../data/mode');
    c.assertCurrent();
    if (getMode() === 'demo') {
      const key = 'lemma.quiet.'+getDemoProfile();
      const before = sessionStorage.getItem(key);
      sessionStorage.setItem(key,until);
      refreshQuiet(c);
      return {message,undo:async () => {
        if (sessionStorage.getItem(key) !== until) throw Error('Quiet hours changed.');
        if (before == null) sessionStorage.removeItem(key);
        else sessionStorage.setItem(key,before);
        refreshQuiet(c);
      }};
    }
    const {actionNo,undo} = await hold(until,c);
    return {message,actionNo,undo};
  },
});

async function hold(until:string, c:RunContext) {
  const [{liveClient},{owner}] = await Promise.all([import('../data/live/client'),import('../data/live/helpers')]);
  const db = liveClient(), user = await owner(db);
  c.assertCurrent();
  const current = await db.from('notify_holds').select('version').eq('user_id',user).eq('scope','all').maybeSingle();
  if (current.error) throw Error('Could not read quiet hours.');
  const version = current.data?.version;
  const command = {schemaVersion:1,resource:'notify_holds',operationId:c.operationId,
    ...(version ? {operation:'update',expectedVersion:version,target:{id:'all'},patch:{until}}
      : {operation:'create',patch:{scope:'all',until}})};
  c.assertCurrent();
  const {data,error} = await db.rpc('notify_command',{p:command});
  if (error || data?.status !== 'ok' || !data.actionNo) throw Error('Could not change quiet hours.');
  const actionNo = data.actionNo as number;
  refreshQuiet(c);
  return {actionNo,undo: async () => {
    c.assertCurrent();
    const restored = await db.rpc('undo_action',{p_user:user,p_no:actionNo});
    if (restored.error) throw Error('Quiet hours changed.');
    refreshQuiet(c);
  }};
}
