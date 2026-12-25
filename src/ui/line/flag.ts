import {isFlagOn} from '../../flags';
import {v12On} from '../v12/flag';

/** OS-L109: the new look applies only on top of the v12 look, whose pages it frames until they have a new version. */
export const lineOn = () => v12On() && isFlagOn('lineLook');
