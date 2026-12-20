import {Link} from 'react-router';

/** V12 (frames path and session, .v92-goal-entry): where a page offers to make it a goal. Goals & habits are a preview
 *  (Q5, Q16), so the entry opens that preview and says it is coming. */
export function V12GoalEntry({label}: {label: string}) {
  return <div className="v12-goal-entry">
    <Link className="v12-link-button" to="/goals">{label}</Link>
    <span className="v12-goal-entry-status">Coming soon</span>
  </div>;
}
