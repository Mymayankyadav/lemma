import type {SearchSnapshot} from '../../app/v7/searchModel';
import {retainForBack,type Intake} from '../../data/attachments/intake';

// Search visits are already bounded in V7Shell. No file metadata enters router state.
const drafts = new WeakMap<SearchSnapshot,string>();
export function attachDraft(snapshot:SearchSnapshot,draft:Intake) {
  retainForBack(draft);
  drafts.set(snapshot,draft.draftId);
  return snapshot;
}
export function draftFor(snapshot?:SearchSnapshot) {
  return snapshot ? drafts.get(snapshot) : undefined;
}
