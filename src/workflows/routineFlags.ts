import {isFlagOn} from '../flags'

export const routinesOn=()=>isFlagOn('workflows') && isFlagOn('actionBar') && isFlagOn('universalSearch')
