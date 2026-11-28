import {schemes} from './lib.mjs';
import {applies} from './scene.mjs';
import {coreScenes} from './selection.mjs';

export const baselineDevices=['phone-p','ipad-p','ipad-l','desktop'];
export {schemes};
export const scenesFor=device=>coreScenes().filter(scene=>applies(scene,device));
