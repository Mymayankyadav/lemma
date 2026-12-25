import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {read} from '../../../src/actions/read';
import {run} from '../../../src/actions/run';
import {SETTINGS_APPEARANCE_KEY,writeAppearancePreference} from '../../../src/features/settings/v8/appearancePreferences';
import {dayNightLines,textSizeLines} from './lookLines';

const original=location.href;
const input={page:'/',zone:'Asia/Kolkata',source:'typed',known:{},clock:'2026-12-23T10:10:00Z'} as const;
const context={zone:input.zone,getLocation:()=>input.page,navigate:vi.fn(),online:false};
const stored=()=>JSON.parse(localStorage.getItem(SETTINGS_APPEARANCE_KEY) ?? '{}');
const apply=(line:string)=>run(read(line,input).parts[0],context);

beforeEach(()=>{
  localStorage.clear();
  history.replaceState({},'', '/?demo=first-use&flags=v8Look,v12Look,lineLook');
  vi.stubGlobal('matchMedia',(media:string)=>Object.assign(new EventTarget(),{media,matches:false}));
});
afterEach(()=>{
  history.replaceState({},'',original);
  localStorage.clear();
  vi.unstubAllGlobals();
  document.documentElement.style.removeProperty('--settings-text-size');
});
it('recognises the two sets of twenty device lines, without taking over longer prose',()=>{
  for(const line of textSizeLines) expect(read(line,input).parts[0]?.action,line).toBe('textSize');
  for(const line of dayNightLines) expect(read(line,input).parts[0]?.action,line).toBe('dayNight');
  expect(read('dark chocolate is good',input).parts[0]?.action).not.toBe('dayNight');
});
it('changes exactly one step offline and Undo restores the absent setting without touching a later theme',async()=>{
  const done=await apply('bigger text');
  expect(stored().textSize).toBe(105);
  expect(document.documentElement.style.getPropertyValue('--settings-text-size')).toBe('105%');
  writeAppearancePreference('mode','night');
  await done.undo!();
  expect(stored()).toEqual({mode:'night'});
  expect(document.documentElement.style.getPropertyValue('--settings-text-size')).toBe('');
});
it('never wraps around the upper or lower text limit',async()=>{
  writeAppearancePreference('textSize',85);
  await expect(apply('smaller text')).rejects.toMatchObject({why:'not-allowed'});
  expect(stored().textSize).toBe(85);
  writeAppearancePreference('textSize',200);
  await expect(apply('bigger text')).rejects.toMatchObject({why:'not-allowed'});
  expect(stored().textSize).toBe(200);
});
it('switches modes through the device preference and protects a later edit from stale Undo',async()=>{
  writeAppearancePreference('mode','day');
  const done=await apply('dark');
  expect(stored().mode).toBe('night');
  await done.undo!();
  expect(stored().mode).toBe('day');
  const auto=await apply('by the sun');
  expect(stored().mode).toBe('auto');
  writeAppearancePreference('mode','night');
  await expect(auto.undo!()).rejects.toThrow(/changed/);
  expect(stored().mode).toBe('night');
});
