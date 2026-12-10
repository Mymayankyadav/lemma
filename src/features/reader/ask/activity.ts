import { LAYER_TITLE, type SectionIndex } from '../shared/readingModel';
import type { ActivityRow } from './readerApi';

export type SessionWrite = { action: number; labels: string[]; undoable: boolean };

export function sessionWrites(rows: readonly ActivityRow[], handoff: string, index: SectionIndex): SessionWrite[] {
  const actions = new Map<number, SessionWrite>();
  // Replies require the active handoff; layers carry its ID. Other writes
  // in the same atomic action can be attributed with them.
  const related = new Set(rows.filter(row => row.table_name === 'reader_turns' && row.turn_state === 'answered' ||
    row.table_name === 'reader_layers' && row.handoff === handoff && row.cleared !== 'true')
    .map(row => row.action_no));
  for (const row of rows) {
    const caller = row.actions.reader_handoff_id;
    if (caller && caller !== handoff) continue;
    const attached = caller === handoff;
    const section = index.byId.get(row.section ?? row.previous_section ?? '');
    const title = section?.label || section?.title;
    const where = title ? ` · ${title}` : '';
    let label: string;
    switch (row.table_name) {
      case 'reader_layers': {
        if (row.layer !== 'crash' && row.layer !== 'explained') continue;
        if (!attached && (row.cleared === 'true' || row.handoff !== handoff)) continue;
        label = LAYER_TITLE[row.layer] + (row.cleared === 'true' ? ' cleared' : '') + where;
        break;
      }
      case 'reader_turns':
        if (row.turn_state !== 'answered') continue;
        label = row.page ? `Answer pinned to p. ${row.page}` : `Answer pinned to passage${where}`;
        break;
      case 'reader_figures':
        if (!attached && row.handoff !== handoff && !related.has(row.action_no)) continue;
        label = `Figure${row.op === 'delete' ? ' removed' : ''}${where}`;
        break;
      case 'reader_checks':
        if (!attached && row.handoff !== handoff && !related.has(row.action_no)) continue;
        label = `Quick check${where}`;
        break;
      case 'reader_plans':
        if (!attached && row.handoff !== handoff && !related.has(row.action_no)) continue;
        label = 'Crash plan';
        break;
      default: continue;
    }
    const write = actions.get(row.action_no) ?? { action: row.action_no, labels: [], undoable: false };
    write.labels.push(label);
    write.undoable ||= attached || row.table_name === 'reader_layers' || row.table_name === 'reader_turns';
    actions.set(row.action_no, write);
  }
  return [...actions.values()];
}

/** Writes without evidence of a calling handoff remain visible as book updates. */
export function recentBookWrites(rows: readonly ActivityRow[], handoff: string, index: SectionIndex): SessionWrite[] {
  const attributed = new Set(sessionWrites(rows, handoff, index).map(write => write.action));
  const actions = new Map<number, SessionWrite>();
  for (const row of rows) {
    const cleared = row.table_name === 'reader_layers' && row.cleared === 'true' &&
      (row.layer === 'explained' || row.layer === 'crash');
    if (attributed.has(row.action_no) && (!cleared || row.actions.reader_handoff_id === handoff)) continue;
    const section = index.byId.get(row.section ?? row.previous_section ?? '');
    const title = section?.label || section?.title;
    const where = title ? ` · ${title}` : '';
    const label = cleared ? `${LAYER_TITLE[row.layer as 'explained' | 'crash']} cleared${where}` :
      row.table_name === 'reader_figures' ? `Figure${row.op === 'delete' ? ' removed' : ''}${where}` :
      row.table_name === 'reader_checks' ? `Quick check${where}` : row.table_name === 'reader_plans' ? 'Crash plan' : null;
    if (!label) continue;
    const write = actions.get(row.action_no) ?? {action: row.action_no, labels: [], undoable: false};
    write.labels.push(label);
    actions.set(row.action_no, write);
  }
  return [...actions.values()];
}
