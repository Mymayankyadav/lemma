import {parsedAction,type ReadInput,type RunContext} from './types';
import type {StoredAppearance} from '../features/settings/v8/appearancePreferences';

export interface TextSizeValues {size:'bigger'|'smaller'}
export interface DayNightValues {mode:'day'|'night'|'auto'}

const appearance=()=>import('../features/settings/v8/appearancePreferences');
type Settings=Awaited<ReturnType<typeof appearance>>;
function saved(api:Settings):StoredAppearance {
  const raw=localStorage.getItem(api.SETTINGS_APPEARANCE_KEY);
  if(!raw) return {};
  const value:unknown=JSON.parse(raw);
  if(!value || typeof value!=='object' || Array.isArray(value)) throw Error('Check Appearance in Settings.');
  return value as StoredAppearance;
}

function step(api:Settings,size:TextSizeValues['size']) {
  const {min,max,step}=api.textSizeRange;
  const before=api.resolveAppearancePreferences(saved(api),{mode:'auto'}).textSize;
  const next=before+(size==='bigger'?step:-step);
  return next<min || next>max ? null : next;
}

function change<K extends 'mode'|'textSize'>(api:Settings,key:K,value:StoredAppearance[K],c:RunContext) {
  c.assertCurrent();
  const before=saved(api)[key];
  api.writeAppearancePreference(key,value);
  const preflight=async()=>{
    c.assertCurrent();
    if(saved(api)[key]!==value) throw Error('Appearance changed.');
  };
  return {preflight,undo:async()=>{
    await preflight();
    c.assertCurrent();
    api.writeAppearancePreference(key,before);
  }};
}

export function textSizeWords(v:Partial<TextSizeValues>,_input?:ReadInput) {
  return {title:'Text one step '+v.size,button:'Do it'};
}
export function dayNightWords(v:Partial<DayNightValues>,_input?:ReadInput) {
  const title=v.mode==='auto'?'By the sun':v.mode==='night'?'Dark from now on':'Light from now on';
  return {title,button:'Do it'};
}

const device={area:'lemma',class:'runs',undo:'tested',offline:'works',leaves:'nothing',button:()=> 'Do it'} as const;
const atLimit=(size:TextSizeValues['size'])=>size==='bigger'?'The text is as big as it goes.':'The text is as small as it goes.';

export const textSize=parsedAction<TextSizeValues>({
  ...device,name:'Change text size',says:['bigger text','smaller text'],touches:()=> 'device:textSize',
  parse(line) {
    const words=line.toLowerCase().trim();
    if(!/^(?:(?:make (?:the )?)?(?:(?:text|font|letters) (?:bigger|larger|smaller)|(?:bigger|larger|smaller) (?:text|font|letters))|(?:increase|decrease) text size|text (?:bada|chhota) karo|akshar (?:bade|chhote) karo)$/.test(words)) return null;
    return {values:{size:/smaller|decrease|chhot/.test(words)?'smaller':'bigger'}};
  },
  tells:v=>textSizeWords(v).title,
  async check(v,c) {
    const api=await appearance();
    c.assertCurrent();
    return step(api,v.size)===null?{ok:false,why:'not-allowed',says:atLimit(v.size)}:{ok:true};
  },
  async run(v,c) {
    const api=await appearance();
    c.assertCurrent();
    const next=step(api,v.size);
    if(next===null) throw Error(atLimit(v.size));
    return {message:textSizeWords(v).title,...change(api,'textSize',next,c)};
  },
});

export const dayNight=parsedAction<DayNightValues>({
  ...device,name:'Change the look',says:['dark','light','by the sun'],touches:()=> 'device:mode',
  parse(line) {
    const words=line.toLowerCase().trim();
    if(/^(?:by the sun|automatic mode|follow the system|system theme)$/.test(words)) return {values:{mode:'auto'}};
    if(!/^(?:(?:switch to |use )?(?:dark|light|day|night)(?: mode)?(?: karo)?|(?:raat|din) ka mode)$/.test(words)) return null;
    return {values:{mode:/dark|night|raat/.test(words)?'night':'day'}};
  },
  tells:v=>dayNightWords(v).title,
  async check(v) {
    return ['day','night','auto'].includes(v.mode)?{ok:true}:{ok:false,why:'missing',says:'Choose a look.'};
  },
  async run(v,c) {
    const api=await appearance();
    return {message:dayNightWords(v).title,...change(api,'mode',v.mode,c)};
  },
});
