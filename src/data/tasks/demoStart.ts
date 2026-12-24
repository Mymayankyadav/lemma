import {isFlagOn} from '../../flags';
import {getDemoProfile} from '../mode';

/** The example of a first day has no tasks yet in the new look. The older pages keep the sample tasks they were made with. */
export const demoStartsEmpty = () => getDemoProfile() === 'first-use' && isFlagOn('lineLook');
