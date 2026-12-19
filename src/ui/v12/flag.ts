import {isFlagOn} from '../../flags';

/** V12: the v12 look applies only on top of the v8 look. */
export const v12On = () => isFlagOn('v8Look') && isFlagOn('v12Look');
