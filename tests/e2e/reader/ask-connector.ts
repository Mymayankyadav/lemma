import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import type { Page, Route } from '@playwright/test';
import type { ReaderCommand, ReaderMark, ReaderCheckAnswer } from '../../../src/data/reader/types';
import type { PassageTurn } from '../../../src/features/reader/ask/model';

const writeReply = readFileSync(new URL('../../fixtures/reader/ask-reply.sql', import.meta.url), 'utf8');
const figure = JSON.parse(readFileSync(new URL('../../../contracts/v2/reader-figure.fixtures.json', import.meta.url), 'utf8')).valid[0];
const code = 'A1B2C3D4-55667788';

type TurnRow = Omit<PassageTurn, 'anchor' | 'answer_refs'> & { anchor: string; answer_refs: string; intent: string };
const turnFromSql = (row: TurnRow) => ({ ...row, anchor: JSON.parse(row.anchor), answer_refs: JSON.parse(row.answer_refs) });

function rows(route: Route, values: unknown[]) {
  return route.fulfill({ json: route.request().headers().accept?.includes('vnd.pgrst.object') ? values[0] ?? null : values });
}

export function fakeReaderConnector(book: string, section: string, citedSection: string) {
  const db = new DatabaseSync(':memory:');
  db.exec(`create table reader_turns (
    id text primary key, source_id text not null, section_id text not null, layer text not null, anchor text not null,
    question text not null, intent text not null, requested_at text not null, version integer not null default 1,
    state text not null default 'waiting', answer text, answer_refs text not null default '[]', figure_id text, check_id text
  )`);
  const insert = db.prepare(`insert or ignore into reader_turns
    (id, source_id, section_id, layer, anchor, question, intent, requested_at) values (?, ?, ?, ?, ?, ?, ?, ?)`);
  const select = db.prepare('select * from reader_turns where source_id = ? and section_id = ? order by requested_at, id');
  const reply = db.prepare(writeReply);
  const id = '88888888-8888-4888-8888-000000000091';
  const figureId = '88888888-8888-4888-8888-000000000092';
  const checkId = '88888888-8888-4888-8888-000000000093';
  const noteId = '88888888-8888-4888-8888-000000000094';
  const projectId = '88888888-8888-4888-8888-000000000095';
  const answer = 'The winding count is locally constant.\n\n$$n(\\gamma,z_0)\\in\\mathbb{Z}.$$';
  const crashBody = 'The count only changes when the point crosses the curve.';
  const question = { id: 'check-1', kind: 'mcq', prompt: 'When can the count change?', options: ['At a crossing', 'At any point'],
    answer: 'At a crossing', explanation: 'Moving inside a region leaves the count unchanged.' };
  let version = 0, polls = 0;
  const marks: ReaderMark[] = [];
  const checkAnswers: ReaderCheckAnswer[] = [];
  const cards: Array<{ front: string; back: string }> = [];
  let share: { id: string; sourceId: string; sectionId: string; expiresAt: string; state: 'waiting' | 'listening' | 'stopped' } | undefined;
  let startCount = 0;
  const selectedTurns = (source = book, inSection = section) => (select.all(source, inSection) as TurnRow[]).map(turnFromSql);

  async function install(page: Page) {
    await page.route('**/rest/v1/**', async route => {
      const request = route.request();
      const url = new URL(request.url());
      const table = url.pathname.split('/rest/v1/')[1];
      const eq = (name: string) => url.searchParams.get(name)?.replace(/^eq\./, '');
      if (table === 'rpc/reader_handoff_command') {
        const { p } = request.postDataJSON();
        if (p.operation === 'start') {
          startCount++;
          share = { id, sourceId: p.sourceId, state: 'waiting', sectionId: section, expiresAt: new Date(Date.now() + 600_000).toISOString() };
          return route.fulfill({ json: { ...share, code } });
        }
        if (!share || p.id !== share.id) return route.fulfill({ status: 404 });
        if (p.operation === 'stop') share.state = 'stopped';
        return route.fulfill({ json: share });
      }
      if (table === 'rpc/reader_handoff_ask') {
        const { p, p_intent } = request.postDataJSON();
        const patch = p.patch;
        if (share?.state !== 'listening' || share.sourceId !== p.target.source_id) return route.fulfill({ status: 403 });
        insert.run(p.target.id, p.target.source_id, patch.section_id, patch.layer, JSON.stringify(patch.anchor), patch.question,
          p_intent, new Date().toISOString());
        return route.fulfill({ json: { status: 'ok', operationId: p.operationId, changed: [{ id: p.target.id, version: 1 }] } });
      }
      if (table === 'rpc/reader_command') {
        const { p }: { p: ReaderCommand } = request.postDataJSON();
        if (p.resource === 'reader_marks' && p.operation === 'create') {
          if (!marks.some(mark => mark.id === p.target.id)) marks.push({ ...p.patch, id: p.target.id!, source_id: p.target.source_id,
            colour: p.patch.colour ?? null, note: p.patch.note ?? null, version: ++version });
          return route.fulfill({ json: { status: 'ok', operationId: p.operationId, changed: [{ id: p.target.id, version }] } });
        }
        if (p.resource === 'reader_check_answers') {
          checkAnswers.push({ ...p.target, answer: p.patch.answer, id: p.operationId, version: ++version });
          return route.fulfill({ json: { status: 'ok', operationId: p.operationId, changed: [{ id: p.operationId, version }] } });
        }
      }
      if (table === 'reader_turns') {
        polls++;
        return rows(route, selectedTurns(eq('source_id'), eq('section_id')));
      }
      if (table === 'reader_marks') return rows(route, marks.filter(mark => mark.kind === eq('kind') && mark.section_id === eq('section_id')));
      if (table === 'reader_figures' && eq('id') === figureId) return rows(route, [{ id: figureId, spec: figure, caption: 'Move the point between the loops.' }]);
      if (table === 'reader_checks' && eq('id') === checkId) return rows(route, [{ id: checkId, questions: [question] }]);
      if (table === 'reader_check_answers') return rows(route, checkAnswers.filter(row => row.check_id === eq('check_id')));
      if (table === 'action_changes' && url.searchParams.has('actions.tool')) {
        return rows(route, selectedTurns().filter(turn => turn.state === 'answered').flatMap(turn => [
          { action_no: 2, table_name: 'reader_turns', op: 'update', section, turn_state: turn.state, actions: { created_at: turn.requested_at } },
          { action_no: 1, table_name: 'reader_layers', op: 'insert', section, handoff: id, layer: 'crash', actions: { created_at: turn.requested_at } },
        ]));
      }
      if (table === 'reader_layers' && eq('section_id') === section && selectedTurns().some(turn => turn.state === 'answered')) {
        return rows(route, [{ id: noteId, source_id: book, section_id: section, layer: 'crash', body: crashBody,
          refs: [{ kind: 'section', section_id: citedSection }], author: 'claude', handoff_id: id, stale: false, cleared: false, version: 1 }]);
      }
      if (table === 'projects' && eq('slug') === 'logic') return rows(route, [{ id: projectId, slug: 'logic' }]);
      if (table === 'notes' && request.method() === 'POST') {
        cards.push(request.postDataJSON());
        return rows(route, [{ id: noteId, no: 42 }]);
      }
      if (table === 'cards' && request.method() === 'POST') return route.fulfill({ status: 201 });
      return route.fallback();
    });
  }

  return { install, code, answer, crashBody, marks, cards, checkAnswers, turns: selectedTurns, polls: () => polls,
    startCount: () => startCount, state: () => share?.state,
    attach() { if (share) share.state = 'listening'; },
    reply(turn: string) {
      if (share?.state !== 'listening') throw new Error('No attached chat');
      if (!reply.get(answer, JSON.stringify([{ kind: 'section', section_id: citedSection }]), figureId, checkId, turn)) {
        throw new Error('Expected a waiting turn for the SQL reply');
      }
    },
    close() { db.close(); },
  };
}
