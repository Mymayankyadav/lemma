import {expect,it,vi} from 'vitest';
import {openTodayLemmaBar} from '../../../src/features/home/v7/lemmaBar';

const flags = vi.hoisted(() => ({
 defaults: {} as Record<string,boolean>,
 isOn: vi.fn<(name:string)=>boolean>(),
}));
vi.mock('../../../src/flags', () => ({FLAG_DEFAULTS:flags.defaults,isFlagOn:flags.isOn}));

it.each([
 {state:'OS-F5 is absent',enabled:undefined},
 {state:'OS-F5 is installed with its flag off',enabled:false},
 {state:'OS-F5 is enabled',enabled:true},
])('opens search when $state', ({enabled}) => {
 delete flags.defaults.universalSearch;
 if (enabled!==undefined) flags.defaults.universalSearch=false;
 flags.isOn.mockReset().mockReturnValue(enabled===true);
 const slot=document.createElement('button');
 const openSearchSheet=vi.fn(),openOverlay=vi.fn();
 const receive=(event:Event)=>openOverlay((event as CustomEvent<HTMLButtonElement>).detail);
 window.addEventListener('v7:search',receive);
 try {
  openTodayLemmaBar(slot,openSearchSheet);
  if (enabled===true) {
   expect(openOverlay).toHaveBeenCalledExactlyOnceWith(slot);
   expect(openSearchSheet).not.toHaveBeenCalled();
  } else {
   expect(openSearchSheet).toHaveBeenCalledTimes(1);
   expect(openOverlay).not.toHaveBeenCalled();
  }
  if (enabled===undefined) expect(flags.isOn).not.toHaveBeenCalled();
  else expect(flags.isOn).toHaveBeenCalledExactlyOnceWith('universalSearch');
 } finally {
  window.removeEventListener('v7:search',receive);
 }
});
