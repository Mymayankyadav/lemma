import {isFlagOn} from '../../flags';

/** V11-01: the v11 look applies only on top of the v8 look. */
export const v11On = () => isFlagOn('v8Look') && isFlagOn('v11Look');
