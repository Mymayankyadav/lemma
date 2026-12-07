import { useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { LemmaError } from '../../../data/api';
import type { ReaderCheck, ReaderCheckAnswer } from '../../../data/reader';
import { QuickCheck } from '../plan/QuickCheck';
import { createPlanCommands, PlanSaveConflictError } from '../plan/planCommands';
import { cacheCheckAnswer, type CheckAnswer } from '../plan/quickCheckModel';
import { readCheckAnswers, readerIdentity, writeReaderCommand } from './readerApi';
import '../plan/plan.css';

export default function PassageQuickCheck({ owner, check }: { owner: string; check: ReaderCheck }) {
  const { source_id: book, id } = check;
  const client = useQueryClient();
  const queryKey = ['reader-check-responses', owner, book, id];
  const answers = useQuery({
    queryKey,
    queryFn: ({ signal }) => readCheckAnswers(owner, book, id, signal),
  });
  const commands = useMemo(() => createPlanCommands({
    command: command => writeReaderCommand(owner, command),
    identity: () => readerIdentity(owner),
    newId: () => crypto.randomUUID(),
  }), [owner]);

  async function saveAnswer(questionId: string, answer: CheckAnswer, retry?: () => Promise<ReaderCheckAnswer>) {
    await client.cancelQueries({ queryKey, exact: true });
    try {
      const previous = client.getQueryData<ReaderCheckAnswer[]>(queryKey)?.find(row => row.question_id === questionId);
      const saved = await (retry ? retry() : commands.answer(book, id, questionId, answer, previous));
      client.setQueryData<ReaderCheckAnswer[]>(queryKey, current => cacheCheckAnswer(current, saved));
      await client.invalidateQueries({ queryKey, exact: true });
    } catch (error) {
      if (error instanceof PlanSaveConflictError || (error instanceof LemmaError && error.code === 'conflict')) {
        await client.invalidateQueries({ queryKey, exact: true });
      }
      throw error;
    }
  }

  if (answers.isError) return <p role="status">Could not load your answers. <button type="button" className="reader-text-button"
    onClick={() => { void answers.refetch(); }}>Try again</button></p>;
  if (!answers.data) return <p role="status">Loading quick check…</p>;
  return <QuickCheck check={check} answers={answers.data} onSave={saveAnswer} refreshing={answers.isFetching}
    paragraphLink={() => null} pendingAnswer={questionId => {
      try {
        const pending = commands.pendingAnswer(book, id, questionId);
        return pending && { answer: pending.answer, retry: () => saveAnswer(questionId, pending.answer, pending.retry) };
      } catch (error) {
        if (!(error instanceof LemmaError) || error.code !== 'auth') throw error;
      }
    }}/>;
}
