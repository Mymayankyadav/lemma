import {LemmaError} from '../../../data/api';
import type {
  ReaderCheckAnswer, ReaderCommand, ReaderPlan, ReaderReceipt,
} from '../../../data/reader';

export type CrashPlanDraft = Pick<ReaderPlan, 'goal' | 'ends_at' | 'minutes' | 'blocks' | 'exam_id'>;
export type CrashPlanPatch = Partial<CrashPlanDraft>;
export type PlanIdentity = {key: string; verify: () => void};
export type PendingCheckAnswer = {answer: ReaderCheckAnswer['answer']; retry: () => Promise<ReaderCheckAnswer>};
type PendingWrite = {input: string; command: ReaderCommand};
type Dependencies = {
  command: (command: ReaderCommand) => Promise<ReaderReceipt>;
  identity: () => PlanIdentity;
  newId: () => string;
};

export class PlanSaveConflictError extends Error {
  constructor() {
    super('This book changed on another device. Refresh the plan and try again.');
    this.name = 'PlanSaveConflictError';
  }
}

export function isUncertainPlanSave(error: unknown) {
  return !(error instanceof PlanSaveConflictError) &&
    (!(error instanceof LemmaError) || error.code === 'server' || error.code === 'offline');
}

/** Keep an issued envelope until its result is known, including after a lost response. */
export function createPlanCommands({command, identity, newId}: Dependencies) {
  const pending = new Map<string, PendingWrite>();

  async function issue(
    account: PlanIdentity, key: string, input: unknown, make: () => ReaderCommand, replay?: PendingWrite,
  ) {
    account.verify();
    const scopedKey = JSON.stringify([account.key, key]);
    const serialized = JSON.stringify(input);
    const previous = pending.get(scopedKey);
    if (!replay && previous && previous.input !== serialized) {
      throw new Error('Retry the previous save before changing it. Its response has not arrived yet.');
    }
    const work = replay ?? previous ?? {input: serialized, command: structuredClone(make())};
    // Recovery retains the original envelope even after it settles. It must not displace a newer pending write.
    if (!replay || !previous) pending.set(scopedKey, work);
    const settle = () => {
      // An original request can finish after its retry and a newer command have started.
      if (pending.get(scopedKey) === work) pending.delete(scopedKey);
    };
    let receipt: ReaderReceipt;
    try {
      receipt = await command(work.command);
    } catch (error) {
      // A rejected command did not commit. Let the user correct its input.
      if (!isUncertainPlanSave(error)) settle();
      throw error;
    }
    account.verify();
    if (receipt.status === 'conflict') {
      settle();
      throw new PlanSaveConflictError();
    }
    const changed = receipt.changed.find(row => !row.resource || row.resource === work.command.resource);
    if (!changed) throw new Error('The save could not be confirmed. Refresh the plan before continuing.');
    settle();
    return changed;
  }

  return {
    clear() { pending.clear(); },
    pendingPlan(bookId: string) {
      const account = identity();
      account.verify();
      for (const [scopedKey, work] of pending) {
        const [owner, key] = JSON.parse(scopedKey) as [string, string];
        if (owner !== account.key || work.command.resource !== 'reader_plans' ||
          work.command.target.source_id !== bookId) continue;
        return {
          retry: () => issue(account, key, JSON.parse(work.input), () => work.command, work),
        };
      }
      return null;
    },
    pendingAnswer(bookId: string, checkId: string, questionId: string): PendingCheckAnswer | undefined {
      const account = identity();
      account.verify();
      const key = JSON.stringify(['answer', bookId, checkId, questionId]);
      const work = pending.get(JSON.stringify([account.key, key]));
      if (work?.command.resource === 'reader_check_answers' && work.command.operation === 'answer') {
        const issued = work.command;
        return {
          answer: structuredClone(issued.patch.answer),
          async retry() {
            const saved = await issue(account, key, JSON.parse(work.input), () => issued, work);
            return {source_id: bookId, check_id: checkId, question_id: questionId,
              answer: structuredClone(issued.patch.answer), ...saved};
          },
        };
      }
    },
    async create(bookId: string, draft: CrashPlanDraft): Promise<ReaderPlan> {
      const account = identity();
      const saved = await issue(account, 'create:' + bookId, draft, () => ({
        operationId: newId(), resource: 'reader_plans', operation: 'create',
        target: {source_id: bookId, id: newId()}, expectedVersion: 0, patch: draft,
      }));
      return {...structuredClone(draft), source_id: bookId, ...saved};
    },
    async update(plan: ReaderPlan, patch: CrashPlanPatch): Promise<ReaderPlan> {
      const account = identity();
      const saved = await issue(account, 'plan:' + plan.id, {version: plan.version, patch}, () => ({
        operationId: newId(), resource: 'reader_plans', operation: 'update',
        target: {source_id: plan.source_id, id: plan.id}, expectedVersion: plan.version, patch,
      }));
      return {...structuredClone(plan), ...structuredClone(patch), ...saved};
    },
    async answer(
      bookId: string, checkId: string, questionId: string, answer: string | string[],
      previous?: ReaderCheckAnswer,
    ): Promise<ReaderCheckAnswer> {
      if (previous && (previous.source_id !== bookId || previous.check_id !== checkId || previous.question_id !== questionId)) {
        throw new Error('The saved answer belongs to a different question. Refresh the plan.');
      }
      const account = identity();
      const version = previous?.version ?? 0;
      // A refresh can observe the committed row before a lost response is retried.
      // The issued envelope keeps its own expected version; the user's answer identifies the retry.
      const saved = await issue(account, JSON.stringify(['answer', bookId, checkId, questionId]), {answer}, () => ({
        operationId: newId(), resource: 'reader_check_answers', operation: 'answer',
        target: {source_id: bookId, check_id: checkId, question_id: questionId}, expectedVersion: version,
        patch: {answer},
      }));
      return {source_id: bookId, check_id: checkId, question_id: questionId, answer: structuredClone(answer), ...saved};
    },
  };
}
