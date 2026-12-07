// @vitest-environment node
import {describe, expect, it, vi} from 'vitest';
import {fakeContext, OWNER} from '../unit/adaptive/fakedb';
import {buildServer} from '../../supabase/functions/mcp/server';

const callbacks = vi.hoisted(() => new Map<string, (args: any) => Promise<any>>());
vi.mock('../../supabase/functions/mcp/deps.ts', () => {
  const builder: any = new Proxy(() => builder, {
    get: (_, key) => key === '~standard' ? {jsonSchema: {input: () => ({}), output: () => ({})}} : builder,
  });
  return {
    createClient: vi.fn(), z: builder,
    McpServer: class {registerTool(name: string, _options: unknown, callback: any) {callbacks.set(name, callback)}},
  };
});

function fixture(failure: 'after' | 'before' | 'none') {
  const settings = {
    connector_last_client: 'chatgpt', time_zone: 'UTC', rollover_hour: 0,
    reviews_per_day: 200, new_per_day: 20, learn_ahead_minutes: 20, mix_decks: false,
    learn_steps: '1m 10m', relearn_steps: '10m', desired_retention: .9,
    max_interval_days: 36500, fuzz: false, load_balance: false,
  };
  const cards = [{id: 'card', note_id: 'note', ord: 1, version: 1, state: 0,
    due: '2026-11-25T12:00:00Z', stability: 0, difficulty: 0, reps: 0,
    lapses: 0, step: 0, last_review: null}];
  const reviews: any[] = [];
  const c = fakeContext({
    settings: [settings], projects: [{id: 'project', status: 'active', system: false}],
    notes: [{id: 'note', no: 1, project_id: 'project', status: 'active', type: 'basic', front: 'A', back: 'B'}],
    cards, reviews,
  }, [], {project: true});
  const trace: string[] = [];
  const from = c.db.from;
  let failRead = false;
  let commits = 0;
  c.db.from = table => {
    if (table === 'settings') {
      if (failRead) {
        failRead = false;
        trace.push('post-commit settings read failed');
        return {select: () => ({eq: () => ({maybeSingle: async () => ({
          data: null, error: {message: 'Read failed'},
        })})})};
      }
      trace.push('settings read');
    }
    return from(table);
  };
  c.db.rpc = async (name, args) => {
    if (name === 'mcp_seen') return {data: null, error: null};
    expect(name).toBe('mcp_commit');
    expect(args).toMatchObject({p_user: OWNER, p_tool: 'grade', p_source: 'chatgpt'});
    const commands = args!.p_commands as any[];
    expect(commands).toHaveLength(1);
    const command = commands[0];
    expect(command).toMatchObject({op: 'rpc', fn: 'record_review', args: {
      p_card: 'card', p_rating: 3, p_next: {expected_version: cards[0].version, reps: cards[0].reps + 1},
    }});
    commits++;
    if (failure === 'before') {
      trace.push('commit failed');
      return {data: null, error: {message: 'Commit failed'}};
    }
    // Simulate the successful RPC boundary: persist one review and the new
    // card state before permitting the follow-up read to fail.
    const {expected_version, ...next} = command.args.p_next;
    reviews.push({id: reviews.length + 1, card_id: 'card', state_before: cards[0].state,
      reviewed_at: next.last_review, undone_at: null, rating: command.args.p_rating});
    cards[0] = {...cards[0], ...next, version: expected_version + 1};
    trace.push('committed');
    failRead = failure === 'after';
    return {data: {action: 42}, error: null};
  };
  callbacks.clear();
  buildServer(c);
  const grade = () => callbacks.get('grade')!({answers: [{card: 'N1.1', rating: 'good'}]});
  const review = () => callbacks.get('review')!({count: 1});
  return {grade, review, trace, cards, reviews, commits: () => commits};
}

describe('BUG1810: committed grade acknowledgement', () => {
  it('returns success, a separate lookup warning and Undo after committing exactly one review', async () => {
    const f = fixture('after');
    const result = await f.grade();
    expect(f.trace).toEqual(['settings read', 'settings read', 'committed', 'post-commit settings read failed']);
    expect(f.reviews).toHaveLength(1);
    expect(f.cards[0]).toMatchObject({reps: 1, version: 2});
    expect(result.isError).not.toBe(true);
    expect(result.content[0].text).toContain('graded 1');
    expect(result.content[0].text).toContain('Grade saved; next-card lookup unavailable.');
    expect(result.content[0].text).toContain('Undo: A42');
    expect(result.content[0].text).not.toContain('run bootstrap first');
    // Recover only the missing read, without resubmitting the write.
    const queue = await f.review();
    expect(queue.isError).not.toBe(true);
    expect(f.commits()).toBe(1);
    expect(f.reviews).toHaveLength(1);
    expect(f.cards[0]).toMatchObject({reps: 1, version: 2});
  });

  it('still reports an actual commit failure, with no stored review or post-commit read', async () => {
    const f = fixture('before');
    const result = await f.grade();
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toBe('Commit failed');
    expect(f.trace).toEqual(['settings read', 'settings read', 'commit failed']);
    expect(f.commits()).toBe(1);
    expect(f.reviews).toHaveLength(0);
    expect(f.cards[0]).toMatchObject({reps: 0, version: 1});
  });

  it('keeps the normal grade acknowledgement and queue count on a healthy follow-up read', async () => {
    const f = fixture('none');
    const result = await f.grade();
    expect(result.isError).not.toBe(true);
    expect(result.content[0].text).toContain('graded 1');
    expect(result.content[0].text).toMatch(/\d+ due\. still/);
    expect(result.content[0].text).toContain('Undo: A42');
    expect(result.content[0].text).not.toContain('lookup unavailable');
    expect(f.trace).toEqual(['settings read', 'settings read', 'committed', 'settings read']);
    expect(f.commits()).toBe(1);
    expect(f.reviews).toHaveLength(1);
  });
});
