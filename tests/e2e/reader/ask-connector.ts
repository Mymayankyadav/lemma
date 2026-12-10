import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import type { Page, Route } from '@playwright/test';
import type { ReaderCheck, ReaderCommand, ReaderMark, ReaderCheckAnswer } from '../../../src/data/reader/types';
import type { PassageTurn } from '../../../src/features/reader/ask/model';

const writeReply = readFileSync(new URL('../../fixtures/reader/ask-reply.sql', import.meta.url), 'utf8');
const figure = JSON.parse(readFileSync(new URL('../../../contracts/v2/reader-figure.fixtures.json', import.meta.url), 'utf8')).valid[0];
const code = 'A1B2C3D4-55667788';

type TurnRow = Omit<PassageTurn, 'anchor' | 'answer_refs'> & { anchor: string; answer_refs: string; request_kind: string };
const turnFromSql = (row: TurnRow) => ({ ...row, anchor: JSON.parse(row.anchor), answer_refs: JSON.parse(row.answer_refs) });

function rows(route: Route, values: unknown[]) {
  return route.fulfill({ json: route.request().headers().accept?.includes('vnd.pgrst.object') ? values[0] ?? null : values });
}

export function fakeReaderConnector(book: string, section: string, citedSection: string,
  options: { chapter?: string; needsEnable?: boolean; citationPage?: number; answer?: string; attachments?: boolean } = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec(`create table reader_turns (
    id text primary key, source_id text not null, section_id text not null, layer text not null, anchor text not null,
    passage_text text, question text not null, request_kind text not null, requested_at text not null, version integer not null default 1,
    state text not null default 'waiting', answer text, answer_refs text not null default '[]', figure_id text, check_id text
  ); create table reader_layers (section_id text, layer text, body text, primary key (section_id, layer));
  create table standalone_writes (action_no integer primary key, table_name text, section text, created_at text,
    layer text, cleared text, handoff text, caller text)`);
  const insert = db.prepare(`insert or ignore into reader_turns
    (id, source_id, section_id, layer, anchor, question, request_kind, requested_at, passage_text) values (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const select = db.prepare('select * from reader_turns where source_id = ? and section_id = ? order by requested_at, id');
  const reply = db.prepare(writeReply);
  const writeLayer = db.prepare('insert or replace into reader_layers (section_id, layer, body) values (?, ?, ?)');
  const selectLayers = db.prepare('select * from reader_layers where ? is null or section_id = ?');
  const removeCrash = db.prepare("delete from reader_layers where layer = 'crash'");
  const id = '88888888-8888-4888-8888-000000000091';
  const figureId = '88888888-8888-4888-8888-000000000092';
  const checkId = '88888888-8888-4888-8888-000000000093';
  const layerId = '88888888-8888-4888-8888-000000000094';
  const projectId = '88888888-8888-4888-8888-000000000095';
  const answer = options.answer ?? 'The winding count is locally constant.\n\n$$n(\\gamma,z_0)\\in\\mathbb{Z}.$$';
  const crashBody = 'The count only changes when the point crosses the curve.';
  const check: ReaderCheck = { id: checkId, source_id: book, section_id: section, plan_id: null, block_id: null, version: 1,
    questions: [{ id: 'check-1', kind: 'mcq', prompt: 'When can the count change?', options: ['At a crossing', 'At any point'],
      answer: 'At a crossing', explanation: 'Moving inside a region leaves the count unchanged.',
      anchor: { exact: 'The total number of turns is the winding number.', prefix: '', suffix: '' } }] };
  let version = 0, polls = 0;
  const marks: ReaderMark[] = [];
  const checkAnswers: ReaderCheckAnswer[] = [];
  const cards: Array<{ front: string; back: string }> = [];
  let share: { id: string; sourceId: string; sectionId: string; expiresAt: string; activityFrom: string; activityUntil: string; state: 'waiting' | 'listening' | 'stopped' } | undefined;
  let startCount = 0;
  let flags: Record<string, boolean> = { reader: !options.needsEnable, anotherFlag: true };
  let flagWrites = 0;
  let replaceDuringJournal = false;
  let crashUndone = false;
  const selectedTurns = (source = book, inSection = section) => (select.all(source, inSection) as TurnRow[]).map(turnFromSql);
  function savedReply(turn: string) {
    return reply.get(answer, JSON.stringify([options.citationPage ? {kind: 'page', page: options.citationPage} :
      { kind: 'section', section_id: citedSection }]), options.attachments === false ? null : figureId, options.attachments === false ? null : checkId, turn);
  }

  function standaloneWrite(table: 'reader_figures' | 'reader_checks' | 'reader_plans', handoffCode?: string) {
    if (handoffCode !== undefined && (handoffCode !== code || share?.state !== 'listening')) throw new Error('Reader handoff unavailable');
    // The action records the verified grant independently of the changed resource.
    const action = 90 + Number((db.prepare('select count(*) as n from standalone_writes').get() as {n: number}).n);
    db.prepare('insert into standalone_writes (action_no, table_name, section, created_at, caller) values (?, ?, ?, ?, ?)')
      .run(action, table, handoffCode ? section : citedSection, new Date().toISOString(), handoffCode ? id : null);
  }

  function clearLayer(layer: 'explained' | 'crash', handoffCode?: string) {
    if (handoffCode !== undefined && (handoffCode !== code || share?.state !== 'listening')) throw new Error('Reader handoff unavailable');
    const row = db.prepare('select section_id from reader_layers where layer = ?').get(layer) as {section_id: string} | undefined;
    if (!row) throw new Error('Expected a previously written layer');
    db.prepare('delete from reader_layers where layer = ?').run(layer);
    const action = 90 + Number((db.prepare('select count(*) as n from standalone_writes').get() as {n: number}).n);
    // The landed clear operation keeps the original author's handoff ID,
    // whether or not the clearing request supplied a handoff code.
    db.prepare('insert into standalone_writes values (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(action, 'reader_layers', row.section_id, new Date().toISOString(), layer, 'true', id, handoffCode ? id : null);
  }

  async function install(page: Page) {
    await page.route('**/rest/v1/**', async route => {
      const request = route.request();
      const url = new URL(request.url());
      const table = url.pathname.split('/rest/v1/')[1];
      const eq = (name: string) => url.searchParams.get(name)?.replace(/^eq\./, '');
      if (table === 'settings' && options.needsEnable) {
        if (request.method() === 'PATCH') {
          if (eq('flags') !== JSON.stringify(flags)) return rows(route, []);
          flags = request.postDataJSON().flags;
          flagWrites++;
        }
        return rows(route, [{ flags, desired_retention: .9, new_per_day: 20, reviews_per_day: 200, rollover_hour: 4, time_zone: 'UTC' }]);
      }
      if (table === 'rpc/reader_handoff_command') {
        const { p } = request.postDataJSON();
        if (p.operation === 'start') {
          if (!flags.reader) return route.fulfill({ status: 403, json: { code: '42501', message: 'Reader unavailable' } });
          startCount++;
          const expiresAt = new Date(Date.now() + 600_000).toISOString();
          share = {id, sourceId: p.sourceId, state: 'waiting', sectionId: section, expiresAt,
            activityFrom: new Date().toISOString(), activityUntil: expiresAt};
          return route.fulfill({ json: { ...share, code } });
        }
        if (!share || p.id !== share.id) return route.fulfill({ status: 404 });
        if (p.operation === 'stop' && share.state !== 'stopped') {
          share.state = 'stopped';
          share.activityUntil = new Date().toISOString();
        }
        return route.fulfill({ json: share });
      }
      if (table === 'rpc/reader_handoff_ask') {
        const { p, p_intent } = request.postDataJSON();
        const patch = p.patch;
        if (share?.state !== 'listening' || share.sourceId !== p.target.source_id) return route.fulfill({ status: 403 });
        insert.run(p.target.id, p.target.source_id, patch.section_id, patch.layer, JSON.stringify(patch.anchor), patch.question,
          p_intent, new Date().toISOString(), patch.passage_text ?? null);
        return route.fulfill({ json: { status: 'ok', operationId: p.operationId, actionNo: ++version,
          changed: [{ id: p.target.id, version: 1 }] } });
      }
      if (table === 'rpc/undo_action') {
        const { p_no } = request.postDataJSON();
        if (p_no !== 1 || crashUndone) return route.fulfill({ status: 409 });
        crashUndone = true;
        removeCrash.run();
        return route.fulfill({ json: { undone: 1, as: 9, changes: 1 } });
      }
      if (table === 'rpc/reader_command') {
        const { p }: { p: ReaderCommand } = request.postDataJSON();
        if (p.resource === 'reader_marks' && p.operation === 'create') {
          if (!marks.some(mark => mark.id === p.target.id)) marks.push({ ...p.patch, id: p.target.id!, source_id: p.target.source_id,
            colour: p.patch.colour ?? null, note: p.patch.note ?? null, version: ++version });
          return route.fulfill({ json: { status: 'ok', operationId: p.operationId, actionNo: version,
            changed: [{ id: p.target.id, version }] } });
        }
        if (p.resource === 'reader_check_answers') {
          checkAnswers.push({ ...p.target, answer: p.patch.answer, id: p.operationId, version: ++version });
          return route.fulfill({ json: { status: 'ok', operationId: p.operationId, actionNo: version,
            changed: [{ id: p.operationId, version }] } });
        }
      }
      if (table === 'reader_turns') {
        polls++;
        return rows(route, selectedTurns(eq('source_id'), eq('section_id')));
      }
      if (table === 'reader_marks') return rows(route, marks.filter(mark =>
        (!eq('source_id') || mark.source_id === eq('source_id')) && (!eq('section_id') || mark.section_id === eq('section_id')) &&
        (!eq('kind') || mark.kind === eq('kind')) && (!eq('id') || mark.id === eq('id'))));
      if (table === 'reader_figures' && eq('id') === figureId) return rows(route, [{ id: figureId, spec: figure, caption: 'Move the point between the loops.' }]);
      if (table === 'reader_checks' && eq('id') === checkId) return rows(route, [check]);
      if (table === 'reader_check_answers') return rows(route, checkAnswers.filter(row => row.check_id === eq('check_id')));
      if (table === 'action_changes' && url.searchParams.has('actions.tool')) {
        if (replaceDuringJournal && share) {
          replaceDuringJournal = false;
          share.state = 'stopped';
          share.activityUntil = new Date().toISOString();
          const later = '88888888-8888-4888-8888-000000000099';
          insert.run(later, book, section, 'original', JSON.stringify({ exact: 'Later handoff', prefix: '', suffix: '', page: 97 }),
            'From a later handoff', 'question', new Date().toISOString(), null);
          savedReply(later);
        }
        const written = selectedTurns().filter(turn => turn.state === 'answered');
        const journal = written.flatMap((turn, i) => ['reader_turns', 'reader_figures', 'reader_checks'].map(table_name =>
          ({ action_no: 2 + i, table_name, op: 'update', section,
            turn_state: turn.state, page: turn.anchor.page, actions: { created_at: turn.requested_at } })));
        const layers = written.length && !crashUndone ? [{ action_no: 1, table_name: 'reader_layers', op: 'insert', section: options.chapter ?? section,
          handoff: id, layer: 'crash', actions: { created_at: written[0].requested_at } }] : [];
        const standalone = db.prepare('select * from standalone_writes').all()
          .map(({created_at, caller, ...row}) => ({...row, op: row.table_name === 'reader_layers' ? 'update' : 'insert', actions: {created_at, reader_handoff_id: caller}}));
        const bounds = url.searchParams.getAll('actions.created_at');
        const from = bounds.find(value => value.startsWith('gte.'))?.slice(4);
        const until = bounds.find(value => value.startsWith('lt.'))?.slice(3);
        return rows(route, [...journal, ...layers, ...standalone].filter(row => {
          const at = String(row.actions.created_at);
          return (!from || at >= from) && (!until || at < until);
        }));
      }
      if (table === 'reader_layers' && (!eq('source_id') || eq('source_id') === book)) {
        const sectionId = eq('section_id') ?? null;
        const layerRows = selectLayers.all(sectionId, sectionId);
        if (layerRows.length) return rows(route, layerRows.map((layer, i) => ({ ...layer, id: `${layerId}-${i}`, source_id: book,
          refs: [{ kind: 'section', section_id: citedSection }], author: 'claude', handoff_id: id, stale: false, cleared: false, version: 1 })));
      }
      if (table === 'projects' && eq('slug') === 'logic') return rows(route, [{ id: projectId, slug: 'logic' }]);
      if (table === 'rpc/create_note_atomic') {
        const { p_input, p_operation } = request.postDataJSON();
        cards.push(p_input);
        return route.fulfill({ json: { status: 'ok', operationId: p_operation, noteNo: 42 } });
      }
      return route.fallback();
    });
  }

  return { install, code, answer, crashBody, marks, cards, checkAnswers, turns: selectedTurns, polls: () => polls,
    startCount: () => startCount, state: () => share?.state, settings: () => ({ flags, flagWrites }),
    supersedeDuringJournal() { replaceDuringJournal = true; },
    standaloneWrite, clearLayer,
    independentWrites() {
      standaloneWrite('reader_plans'); standaloneWrite('reader_figures'); standaloneWrite('reader_checks');
    },
    attach() { if (share) share.state = 'listening'; },
    reply(turn: string) {
      if (share?.state !== 'listening') throw new Error('No attached chat');
      if (!savedReply(turn)) {
        throw new Error('Expected a waiting turn for the SQL reply');
      }
      const chapter = options.chapter ?? section;
      writeLayer.run(chapter, 'explained', 'A local move leaves the count unchanged.');
      writeLayer.run(chapter, 'crash', crashBody);
    },
    close() { db.close(); },
  };
}
