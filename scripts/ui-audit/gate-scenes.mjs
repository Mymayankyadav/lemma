import {schemes} from './lib.mjs';
import {applies} from './scene.mjs';
import {coreScenes} from './selection.mjs';

export const baselineDevices=['phone-p','ipad-p','ipad-l','desktop'];
export {schemes};
export const scenesFor=device=>coreScenes().filter(scene=>applies(scene,device));

// The screenshot report (N263, narrowed by the Owner on 29 Nov 2026): one representative state of each main screen,
// on a phone and an iPad in landscape, in Day and Night, Chromium only. It reports differences instead of blocking.
export const visualDevices=['phone-p','ipad-l'];
export const visualSceneIds=['today','capture-task-typed','search-query','task-editor','paths','path-plan','checkpoint',
  'review-hub','cards','calendar-day','calendar-week','tasks-todo','progress-overview','inbox-cards','settings-index'];
export const visualScenesFor=device=>{
  const scenes=scenesFor(device);
  return visualSceneIds.map(id=>{
    const scene=scenes.find(candidate=>candidate.id===id);
    if(!scene)throw new Error('Visual scene '+id+' does not apply to '+device);
    return scene;
  });
};
