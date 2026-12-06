import { LAYER_TITLE, type SectionIndex } from '../shared/readingModel';
import type { ActivityRow } from './readerApi';

export type SessionWrite = { action: number; labels: string[]; undoable: boolean };

export function sessionWrites(rows: readonly ActivityRow[], handoff: string, index: SectionIndex): SessionWrite[] {
  const actions = new Map<number, SessionWrite>();
  for (const row of rows) {
    const section = index.byId.get(row.section ?? row.previous_section ?? '');
    const title = section?.label || section?.title;
    const where = title ? ` · ${title}` : '';
    let label: string;
    switch (row.table_name) {
      case 'reader_layers': {
        if (row.handoff !== handoff || (row.layer !== 'crash' && row.layer !== 'explained')) continue;
        const layer = LAYER_TITLE[row.layer];
        label = row.cleared === 'true' ? `${layer} cleared${where}` : `${layer}${where}`;
        break;
      }
      case 'reader_turns':
        if (row.turn_state !== 'answered') continue;
        label = row.page ? `Answer pinned to p. ${row.page}` : `Answer pinned to passage${where}`;
        break;
      case 'reader_figures': label = `Figure${row.op === 'delete' ? ' removed' : ''}${where}`; break;
      case 'reader_checks': label = `Quick check${where}`; break;
      case 'reader_plans': label = 'Crash plan'; break;
      default: continue;
    }
    const write = actions.get(row.action_no) ?? { action: row.action_no, labels: [], undoable: false };
    write.labels.push(label);
    write.undoable ||= row.table_name === 'reader_layers' || row.table_name === 'reader_turns';
    actions.set(row.action_no, write);
  }
  return [...actions.values()];
}
