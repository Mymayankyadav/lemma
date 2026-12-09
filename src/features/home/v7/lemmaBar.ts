import {FLAG_DEFAULTS,isFlagOn,type FlagName} from '../../../flags';

// OS-F5 adds this flag and opens its overlay through the existing shell event.
const universalSearch = 'universalSearch' as FlagName;

export function openTodayLemmaBar(trigger: HTMLButtonElement, openSearchSheet: () => void) {
 if (universalSearch in FLAG_DEFAULTS && isFlagOn(universalSearch)) {
  window.dispatchEvent(new CustomEvent('v7:search',{detail:trigger}));
 } else {
  openSearchSheet();
 }
}
