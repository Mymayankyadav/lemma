// The adjacent file is the unmodified BUG2103 JS implementation from
// c1c8ba53, blob 007b56bbe613aa2f83f08dc470b9522a214a9f66. Resolve its
// template dependency to the production module shared by both stages.
export {promptFor, type Level} from '../../../supabase/functions/_shared/adaptive/recheck.ts';
