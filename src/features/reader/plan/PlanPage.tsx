import {useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode} from 'react';
import {useMutation, useQuery, useQueryClient} from '@tanstack/react-query';
import {Link, useLocation, useNavigate, useNavigationType} from 'react-router';
import {ChevronLeft, Clock3} from 'lucide-react';
import {LemmaError} from '../../../data/api';
import type {ReaderCheckAnswer, ReaderPlan, ReaderPlanBlock} from '../../../data/reader';
import {liveReader, type LiveReadingBook} from '../shared/liveReader';
import {LAYER_TITLE, readingProgressKey, sectionPath, type ReadingLayer, type ReadingProgress} from '../shared/readingModel';
import {
  applyPlanProgress, buildPlanBlocks, currentPlanBlock, planBudget, planReadingBlock, planReadingLayer, replanBlocks, type PlanSection,
} from './planner';
import {
  completeCrashPlanBlock, createCrashPlan, loadCrashPlanAnswers, loadCrashPlanData, loadCrashPlanQuoteSources, pendingCrashPlanAnswer,
  pendingCrashPlanSave, saveCrashPlanAnswer, updateCrashPlan,
} from './planData';
import {isUncertainPlanSave, PlanSaveConflictError} from './planCommands';
import {canRefreshBookStructure, resolvePlanNavigation, type PlanReadingContext} from './planNavigation';
import {QuickCheck} from './QuickCheck';
import {blockHasQuickCheck, cacheCheckAnswer, checkForPlanBlock, isQuickCheckComplete, makeCheckParagraphLinks} from './quickCheckModel';
import './plan.css';

type CrashPlanData = Awaited<ReturnType<typeof loadCrashPlanData>>;
type Exam = CrashPlanData['exams'][number];
type PlanDraft = Parameters<typeof createCrashPlan>[1];
type PlanWrite = {
  run: () => Promise<ReaderPlan>;
  message: string;
  select?: boolean;
  afterSave?: () => void;
};

const dayTime = new Intl.DateTimeFormat(undefined, {dateStyle: 'medium', timeStyle: 'short'});
const stateTitle = {todo: 'To do', doing: 'Reading', done: 'Done', skipped: 'Skipped'};

type PlanEntryProps = {
  bookId: string;
  sectionId: string;
  layer: ReadingLayer;
  onFinishSection?: () => Promise<void>;
  onRetryEligibility?: () => void;
};

export function CrashPlanEntry({bookId, sectionId, layer, onFinishSection, onRetryEligibility}: PlanEntryProps) {
  const {search} = useLocation();
  const [finishStatus, setFinishStatus] = useState<'idle' | 'saving' | 'done' | 'error'>('idle');
  const query = new URLSearchParams({plan: '1', layer});
  const planId = new URLSearchParams(search).get('planId');
  if (planId) query.set('planId', planId);
  const blockId = new URLSearchParams(search).get('blockId');
  if (blockId) query.set('blockId', blockId);

  async function finishSection() {
    if (!onFinishSection) return;
    setFinishStatus('saving');
    try {
      await onFinishSection();
      setFinishStatus('done');
    } catch {
      setFinishStatus('error');
    }
  }

  return <div className="reader-plan-entry">
    {onFinishSection && <button type="button" className="reader-control reader-plan-finish-section"
      disabled={finishStatus === 'saving' || finishStatus === 'done'} onClick={() => {void finishSection();}}>
      {finishStatus === 'saving' ? 'Saving section…' : finishStatus === 'done' ? 'Plan section finished' : 'Finish plan section'}
    </button>}
    <Link className="reader-control" to={`${sectionPath(bookId, {sectionId})}?${query}`}>
      <Clock3 size={17} aria-hidden="true"/> Crash plan
    </Link>
    {finishStatus === 'error' && <p className="reader-plan-finish-error" role="alert">This plan section could not be saved. Try again.</p>}
    {onRetryEligibility && <p className="reader-plan-finish-error" role="alert">Plan progress could not be checked.{' '}
      <button type="button" className="reader-control" onClick={onRetryEligibility}>Try again</button>
    </p>}
  </div>;
}

export function CrashPlanReading({children, ...entry}: PlanEntryProps & {children: ReactNode}) {
  return <div className="reader-plan-entry-layout">
    <CrashPlanEntry {...entry}/>
    {children}
  </div>;
}

/** Reader links and keyboard/layer controls share the current book's plan context. */
export function useCrashPlanNavigation(bookId: string) {
  const {pathname, search} = useLocation();
  const navigation = useNavigationType();
  const previous = useRef<PlanReadingContext | null>(null);
  const {context, redirectSearch} = resolvePlanNavigation(previous.current, bookId, search, navigation);
  previous.current = context;
  return redirectSearch ? {pathname, search: redirectSearch} : null;
}

function withPlan(path: string, planId: string, blockId: string) {
  return `${path}${path.includes('?') ? '&' : '?'}planId=${encodeURIComponent(planId)}&blockId=${encodeURIComponent(blockId)}`;
}

function formatTimeLeft(endsAt: string, now: number) {
  const minutes = Math.max(0, Math.ceil((Date.parse(endsAt) - now) / 60_000));
  if (!minutes) return '0 min';
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return [hours ? `${hours} h` : '', rest ? `${rest} min` : ''].filter(Boolean).join(' ');
}

function activateCurrent(blocks: ReaderPlanBlock[]) {
  const current = currentPlanBlock(blocks);
  return blocks.map(block => block === current && block.state === 'todo' ? {...block, state: 'doing' as const} : block);
}

function updateProgress(previous: readonly ReadingProgress[], saved: readonly ReadingProgress[]) {
  const keys = new Set(saved.map(row => readingProgressKey(row.sectionId, row.layer)));
  return [...previous.filter(row => !keys.has(readingProgressKey(row.sectionId, row.layer))), ...saved];
}

function PlanForm({data, saving, blocked, onCreate, onCancel}: {
  data: CrashPlanData;
  saving: boolean;
  blocked: boolean;
  onCreate: (draft: PlanDraft) => void;
  onCancel?: () => void;
}) {
  const [mode, setMode] = useState<'hours' | 'end'>('hours');
  const [hours, setHours] = useState('2');
  const [endsAt, setEndsAt] = useState('');
  const [examId, setExamId] = useState('');
  const [error, setError] = useState('');

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const now = Date.now();
    const end = new Date(endsAt);
    const budget = mode === 'hours' ? planBudget({hours: Number(hours)}, now) :
      Number.isFinite(end.valueOf()) ? planBudget({endsAt: end.toISOString()}, now) : null;
    if (!budget) {
      setError(mode === 'hours' ? 'Enter the hours you have available.' : 'Choose an end time at least a minute from now.');
      return;
    }
    const exam = data.exams.find(record => record.id === examId);
    const blocks = buildPlanBlocks({
      sections: data.sections, minutes: budget.minutes, examSectionIds: exam?.sectionIds, progress: data.progress, includeRead: true,
    });
    if (!blocks.length) {
      setError('No section fits this time. Try a longer session.');
      return;
    }
    setError('');
    onCreate({...budget, blocks: activateCurrent(blocks), goal: exam ? 'exam' : 'skim', exam_id: exam?.id ?? null});
  }

  return <form className="reader-plan-form" onSubmit={submit}>
    <fieldset>
      <legend>Set your time</legend>
      <label><input type="radio" name="budget" checked={mode === 'hours'} onChange={() => setMode('hours')}/> Hours</label>
      <label><input type="radio" name="budget" checked={mode === 'end'} onChange={() => setMode('end')}/> End time</label>
    </fieldset>
    {mode === 'hours' ? <label className="reader-plan-field">Hours available
      <input type="number" min="0" step="any" required value={hours} onChange={event => setHours(event.target.value)}/>
    </label> : <label className="reader-plan-field">Finish by
      <input type="datetime-local" required value={endsAt} onChange={event => setEndsAt(event.target.value)}/>
    </label>}
    {data.exams.length > 0 && <label className="reader-plan-field">Link to exam
      <select value={examId} onChange={event => setExamId(event.target.value)}>
        <option value="">No exam</option>
        {data.exams.map(exam => <option key={exam.id} value={exam.id}>{exam.title}</option>)}
      </select>
    </label>}
    {error && <p role="alert" className="reader-plan-error">{error}</p>}
    <div className="reader-plan-form-actions">
      <button type="submit" className="reader-plan-primary" disabled={blocked}>{saving ? 'Building…' : 'Build plan'}</button>
      {onCancel && <button type="button" className="reader-plan-secondary" onClick={onCancel} disabled={blocked}>Cancel</button>}
    </div>
  </form>;
}

function ExamLabel({exam}: {exam: Exam}) {
  const date = exam.startsAt ? new Date(exam.startsAt) : null;
  return <p className="reader-plan-exam">{exam.title}{date && Number.isFinite(date.valueOf()) &&
    <> · <time dateTime={date.toISOString()}>{dayTime.format(date)}</time></>}</p>;
}

function ReadBlock({block, plan, sections}: {
  block: ReaderPlanBlock; plan: ReaderPlan; sections: ReadonlyMap<string, PlanSection>;
}) {
  return <div className="reader-plan-read-links">
    {block.section_ids.map(id => {
      const section = sections.get(id);
      if (!section) return null;
      const layer = planReadingLayer(section)?.layer ?? 'original';
      const label = block.section_ids.length === 1 ? `Read ${LAYER_TITLE[layer]}` : `${section.title} · ${LAYER_TITLE[layer]}`;
      return <Link key={id} to={withPlan(sectionPath(plan.source_id, {sectionId: id}, layer), plan.id, block.id)}>{label}</Link>;
    })}
  </div>;
}

export function PlanPage({book, owner, returnTo, returnSectionId}: {
  book: LiveReadingBook; owner: string | null; returnTo: string; returnSectionId?: string;
}) {
  const {pathname, search} = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const dataKey = useMemo(() => ['reader-crash-plan', owner, book.id, book.structureVersion], [book.id, book.structureVersion, owner]);
  const bookKey = useMemo(() => ['reader-book', owner, book.id], [book.id, owner]);
  // Reading updates a separate cache. Always load its latest progress on return to the plan.
  const dataQuery = useQuery({queryKey: dataKey, queryFn: async ({signal}) => {
    const before = queryClient.getQueryData<LiveReadingBook | null>(bookKey);
    const loaded = await loadCrashPlanData(book);
    if (!signal.aborted && loaded.book.structureVersion !== book.structureVersion) {
      // Undo can restore a lower token. Only replace the cache revision observed before this load.
      queryClient.setQueryData<LiveReadingBook | null>(bookKey, previous => {
        if (!previous || !canRefreshBookStructure(previous.structureVersion, book.structureVersion, loaded.book.structureVersion)) return;
        return {...loaded.book,
          position: previous.position !== before?.position ? previous.position : loaded.book.position,
          progress: previous.progress !== before?.progress ? previous.progress : loaded.book.progress};
      });
    }
    return loaded;
  }, staleTime: 0, refetchOnMount: 'always'});
  const data = dataQuery.data;
  const observedBookProgress = useRef(book.progress);
  useEffect(() => {
    if (observedBookProgress.current === book.progress) return;
    observedBookProgress.current = book.progress;
    // A reader save can finish after navigation and after this screen's first progress read.
    void queryClient.invalidateQueries({queryKey: dataKey});
  }, [book.progress, dataKey, queryClient]);
  const [now, setNow] = useState(Date.now);
  const [creating, setCreating] = useState(false);
  const [answerWrites, setAnswerWrites] = useState(0);
  const [selection, setSelection] = useState<{planId: string; blockId: string} | null>(null);
  const [recovery] = useState(() => pendingCrashPlanSave(book.id));
  const [notice, setNotice] = useState(recovery ? 'An earlier save still needs confirmation. Retry it to continue.' : '');
  const [failedWrite, setFailedWrite] = useState<PlanWrite | null>(() => recovery ? {
    run: recovery, message: 'The earlier plan save could not be confirmed.', select: true,
  } : null);
  const mounted = useRef(true);
  const writing = useRef(false);
  const syncAttempt = useRef('');
  const completionAttempt = useRef('');
  const requested = new URLSearchParams(search).get('planId');
  const plans = useMemo(() => data?.plans.slice().sort((a, b) => Date.parse(b.ends_at) - Date.parse(a.ends_at) ||
    b.version - a.version) ?? [], [data?.plans]);
  const plan = plans.find(row => row.id === requested) ?? plans[0];

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const selectPlan = useCallback((id: string) => {
    const params = new URLSearchParams(search);
    params.set('planId', id);
    params.delete('blockId');
    setSelection(null);
    setCreating(false);
    navigate({pathname, search: '?' + params}, {replace: true});
  }, [navigate, pathname, search]);

  const {mutate, isPending: saving} = useMutation({
    mutationFn: async (write: PlanWrite) => {
      await queryClient.cancelQueries({queryKey: dataKey});
      return write.run();
    },
    onSuccess: (saved, write) => {
      queryClient.setQueryData<CrashPlanData>(dataKey, current => {
        const observed = current?.plans.find(row => row.id === saved.id);
        if (!current || (observed && observed.version > saved.version)) return current;
        return {...current, plans: [...current.plans.filter(row => row.id !== saved.id), saved]};
      });
      if (mounted.current) {
        setFailedWrite(null);
        if (write.select) selectPlan(saved.id);
        write.afterSave?.();
      }
      void queryClient.invalidateQueries({queryKey: dataKey});
    },
    onError: (error, write) => {
      setNotice(error.message || write.message);
      setFailedWrite(isUncertainPlanSave(error) ? write : null);
      void queryClient.invalidateQueries({queryKey: dataKey});
    },
    onSettled: () => { writing.current = false; },
  });

  const writePlan = useCallback((write: PlanWrite) => {
    if (writing.current) return;
    writing.current = true;
    setNotice('');
    mutate(write);
  }, [mutate]);
  const blocked = saving || !!failedWrite || dataQuery.isFetching || dataQuery.isError;

  const progress = useMemo(() => {
    const latest = data?.progress ?? book.progress;
    // Lifetime book completion is not completion of a new review session. Explicit finishes
    // from plan reading links, Finish block, and saved checks persist the plan's own states.
    const ordinary = latest.map(row => row.state === 'done' ? {...row, state: 'unread' as const, seconds: 0} : row);
    const completed = data?.planProgress.filter(row => row.planId === plan?.id).map(row => ({
      blockId: row.blockId, sectionId: row.sectionId, layer: row.layer, state: 'done' as const, seconds: 0,
    })) ?? [];
    return [...ordinary, ...completed];
  }, [book.progress, data?.progress, data?.planProgress, plan?.id]);
  const blocks = useMemo(() => plan ? applyPlanProgress(plan.blocks, progress) : [], [plan, progress]);
  const progressChanged = plan && blocks.some((block, index) => block.state !== plan.blocks[index]?.state);
  useEffect(() => {
    if (!plan || !progressChanged || blocked) return;
    const key = `${plan.id}:${plan.version}`;
    if (syncAttempt.current === key) return;
    syncAttempt.current = key;
    writePlan({run: () => updateCrashPlan(plan, {blocks}), message: 'Reading progress could not be saved to your plan.'});
  }, [blocked, blocks, plan, progressChanged, writePlan]);

  const endTime = plan?.ends_at;
  useEffect(() => {
    if (!endTime) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [endTime]);

  const current = currentPlanBlock(blocks);
  const selected = (selection && selection.planId === plan?.id && blocks.find(block => block.id === selection.blockId)) || current;
  const check = selected && plan && data ? checkForPlanBlock(selected, data.checks, plan.id) : undefined;
  const sections = useMemo(() => new Map(data?.sections.map(section => [section.id, section])), [data?.sections]);
  const answerKey = ['reader-crash-plan-answers', owner, book.id, check?.id] as const;
  const answers = useQuery({queryKey: answerKey, enabled: !!check && !creating,
    staleTime: 0, refetchOnMount: 'always',
    queryFn: () => loadCrashPlanAnswers(book.id, check!.id)});
  const paragraphs = useQuery({
    queryKey: [...dataKey, 'check-paragraphs', check?.id, check?.version, selected?.section_ids], enabled: !!check && !creating,
    staleTime: 0, refetchOnMount: 'always',
    queryFn: async () => {
      const sources = book.sections.filter(section => selected?.section_ids.includes(section.id));
      const content = await Promise.all(sources.map(async section => {
        const [layers, source] = await Promise.all([
          queryClient.fetchQuery({queryKey: [...bookKey, 'section', section.id, book.structureVersion],
            queryFn: () => liveReader.section(book, section), staleTime: 0}),
          loadCrashPlanQuoteSources(book.id, section.id),
        ]);
        return (['original', 'crash', 'explained'] as const).flatMap(layer => {
          const blocks = layers[layer]?.blocks;
          return blocks ? [{sectionId: section.id, layer, blocks, source: source[layer]}] : [];
        });
      }));
      const first = selected?.section_ids[0];
      const section = first ? sections.get(first) : undefined;
      return makeCheckParagraphLinks(book.id, content.flat(), section ? planReadingLayer(section)?.layer : undefined);
    },
  });

  const isAnswered = isQuickCheckComplete(check, answers.data, answerWrites > 0 || answers.isFetching || answers.isError);

  const finish = useCallback((block: ReaderPlanBlock, keepCheck = false) => {
    if (!plan || block.state === 'done' || block.state === 'skipped') return;
    if (!keepCheck && blockHasQuickCheck(block, data?.checks ?? [], plan.id)) return;
    const reading = [...new Set(block.section_ids)].map(sectionId => {
      const section = sections.get(sectionId);
      return {sectionId, layer: (section && planReadingLayer(section)?.layer) || 'original' as const};
    });
    const next = activateCurrent(blocks.map(row => row.id === block.id ? {...row, state: 'done' as const} : row));
    writePlan({
      async run() {
        try {
          const saved = await completeCrashPlanBlock(book.id, reading);
          queryClient.setQueryData<LiveReadingBook | null>(bookKey, value => value && ({
            ...value, progress: updateProgress(value.progress, saved),
          }));
          queryClient.setQueryData<CrashPlanData>(dataKey, value => value && ({
            ...value, progress: updateProgress(value.progress, saved),
          }));
          return await updateCrashPlan(plan, {blocks: next});
        } finally {
          void queryClient.invalidateQueries({queryKey: bookKey, exact: true});
        }
      },
      afterSave: keepCheck ? () => setSelection({planId: plan.id, blockId: block.id}) : undefined,
      message: 'Your block could not be finished. Try again.',
    });
  }, [blocks, book.id, bookKey, data?.checks, dataKey, plan, queryClient, sections, writePlan]);

  useEffect(() => {
    if (!plan || !selected || !check || !isAnswered || creating || blocked || selected.state === 'done' || selected.state === 'skipped') return;
    const key = `${check.id}:${plan.version}:${answers.data?.map(row => row.version).join(',')}`;
    if (completionAttempt.current === key) return;
    completionAttempt.current = key;
    finish(selected, true);
  }, [answers.data, blocked, check, creating, finish, isAnswered, plan, selected]);

  async function saveAnswer(questionId: string, answer: ReaderCheckAnswer['answer'], retry?: () => Promise<ReaderCheckAnswer>) {
    if (!check) return;
    setAnswerWrites(count => count + 1);
    try {
      await queryClient.cancelQueries({queryKey: answerKey, exact: true});
      const previous = queryClient.getQueryData<ReaderCheckAnswer[]>(answerKey)?.find(row => row.question_id === questionId);
      const saved = await (retry ? retry() : saveCrashPlanAnswer(book.id, check.id, questionId, answer, previous));
      queryClient.setQueryData<ReaderCheckAnswer[]>(answerKey, current => cacheCheckAnswer(current, saved));
      // A replay is historical, and a later answer or Undo may already exist. Keep completion
      // and grading paused until a fresh query replaces the receipt with authoritative rows.
      await queryClient.invalidateQueries({queryKey: answerKey, exact: true, refetchType: 'all'});
    } catch (error) {
      if (error instanceof PlanSaveConflictError || (error instanceof LemmaError && error.code === 'conflict')) {
        await queryClient.invalidateQueries({queryKey: answerKey});
      }
      throw error;
    } finally {
      setAnswerWrites(count => count - 1);
    }
  }

  function replan() {
    if (!plan || !data) return;
    const next = replanBlocks({
      sections: data.sections, plan: {...plan, blocks}, nowMs: Date.now(), progress,
      examSectionIds: data.exams.find(row => row.id === plan.exam_id)?.sectionIds,
    });
    writePlan({run: () => updateCrashPlan(plan, {blocks: activateCurrent(next)}),
      afterSave: () => setSelection(null), message: 'The plan could not be recalculated. Try Replan again.'});
  }

  function skip() {
    if (!plan || !current) return;
    const next = blocks.map(block => block.id === current.id ? {...block, state: 'skipped' as const} : block);
    writePlan({run: () => updateCrashPlan(plan, {blocks: activateCurrent(next)}),
      afterSave: () => setSelection(null), message: 'The block could not be skipped. Try Skip again.'});
  }

  const exam = data?.exams.find(row => row.id === plan?.exam_id);
  const done = blocks.filter(block => block.state === 'done').length;
  const showingPlan = !!plan && !creating;
  const returnBlock = showingPlan && requested === plan.id && returnSectionId && !new URLSearchParams(search).has('blockId')
    ? planReadingBlock(blocks, returnSectionId) : undefined;
  const readingLink = returnBlock ? `${returnTo}&blockId=${encodeURIComponent(returnBlock.id)}` : returnTo;
  return <div className="reader-crash-plan">
    <header className="reader-plan-header">
      <Link className="reader-control" to={readingLink}><ChevronLeft size={20} aria-hidden="true"/> Back to reading</Link>
      {showingPlan && <button type="button" className="reader-control" disabled={blocked} onClick={() => {
        setNotice('');
        setCreating(true);
      }}>New plan</button>}
    </header>
    <div className="reader-plan-scroll">
      <div className="reader-plan-inner">
        <h1>Crash plan</h1>
        <p className="reader-plan-book">{book.title}</p>
        {dataQuery.isPending && <p role="status">Opening crash plans…</p>}
        {dataQuery.isError && <p role="alert" className="reader-plan-error">Crash plans could not be refreshed.{' '}
          <button type="button" className="reader-control" onClick={() => { void dataQuery.refetch(); }}>Try again</button>
        </p>}
        {notice && <p role="alert" className="reader-plan-error">{notice}{' '}{failedWrite &&
          <button type="button" className="reader-control" disabled={saving} onClick={() => writePlan(failedWrite)}>Retry save</button>
        }</p>}
        {data && (!plan || creating) && <PlanForm data={data} saving={saving} blocked={blocked} onCreate={draft => writePlan({
          run: () => createCrashPlan(book.id, draft), message: 'The crash plan could not be saved. Try again.', select: true,
        })} onCancel={plan ? () => {setNotice(''); setCreating(false);} : undefined}/>}
        {showingPlan && <>
          {plans.length > 1 && <label className="reader-plan-field reader-plan-pick">Saved plan
            <select value={plan.id} onChange={event => selectPlan(event.target.value)} disabled={blocked}>
              {plans.map(row => <option key={row.id} value={row.id}>{dayTime.format(new Date(row.ends_at))} · {row.minutes} min</option>)}
            </select>
          </label>}
          {exam && <ExamLabel exam={exam}/>}
          <div className="reader-plan-overview">
            <p className="reader-plan-countdown"><strong>{formatTimeLeft(plan.ends_at, now)}</strong> left in this plan</p>
            <progress aria-label="Blocks done" max={blocks.length} value={done}/>
            <p className="reader-plan-count">{done} of {blocks.length} blocks done</p>
          </div>
          <div className="reader-plan-columns">
            <section aria-labelledby="reader-plan-blocks-heading">
              <h2 id="reader-plan-blocks-heading">Study blocks</h2>
              <ol className="reader-plan-blocks" role="list">
                {blocks.map(block => {
                  const active = block.id === current?.id;
                  const hasCheck = blockHasQuickCheck(block, data?.checks ?? [], plan.id);
                  return <li key={block.id} className="reader-plan-block" aria-current={active ? 'step' : undefined}>
                    <div className="reader-plan-block-heading">
                      <h3>{block.title}</h3><span>{block.minutes} min</span>
                    </div>
                    <p className="reader-plan-block-state">{active ? 'Current block' : stateTitle[block.state]}</p>
                    {active && <ReadBlock block={block} plan={plan} sections={sections}/>}
                    {active && !hasCheck && <button type="button" className="reader-plan-check-link" disabled={blocked}
                      onClick={() => finish(block)}>Finish block</button>}
                    {hasCheck && block.id !== selected?.id && <button type="button" className="reader-plan-check-link"
                      aria-label={`Quick check for ${block.title}`}
                      onClick={() => setSelection({planId: plan.id, blockId: block.id})}>Quick check</button>}
                  </li>;
                })}
              </ol>
              {!current && <p role="status">All blocks in this plan are done or skipped.</p>}
            </section>
            {selected && <section className="reader-plan-check-panel" aria-label="Block quick check">
              {selection?.planId === plan.id && current && selected.id !== current.id &&
                <button type="button" className="reader-control" onClick={() => setSelection(null)}>Return to current block</button>}
              {check ? <>{answers.isError && <p role="alert">Saved answers could not be opened.{' '}
                <button type="button" className="reader-control" onClick={() => {void answers.refetch();}}>Try again</button>
              </p>}{answers.data ? <QuickCheck key={check.id} check={check} answers={answers.data} onSave={saveAnswer}
                refreshing={answers.isFetching || answers.isError}
                pendingAnswer={questionId => {
                  const pending = pendingCrashPlanAnswer(book.id, check.id, questionId);
                  return pending && {answer: pending.answer, retry: () => saveAnswer(questionId, pending.answer, pending.retry)};
                }}
                paragraphLink={question => {
                  const link = paragraphs.data?.(question);
                  return link ? withPlan(link, plan.id, selected.id) : null;
                }} onFollowParagraph={async question => {
                  const fresh = await paragraphs.refetch();
                  const link = !fresh.isError && fresh.data?.(question);
                  return link ? withPlan(link, plan.id, selected.id) : null;
                }}/>
                : !answers.isError && <p role="status">Opening quick check…</p>}</>
                : selected.check_id ? <p role="status">This block’s quick check is still loading.{' '}
                    <button type="button" className="reader-control" disabled={dataQuery.isFetching}
                      onClick={() => {void dataQuery.refetch();}}>Refresh check</button>
                  </p> : <p>No quick check for this block.</p>}
              {!!notice && !failedWrite && isAnswered && selected.state !== 'done' && selected.state !== 'skipped' &&
                <button type="button" className="reader-control" disabled={blocked} onClick={() => finish(selected, true)}>Retry block completion</button>}
            </section>}
          </div>
        </>}
      </div>
    </div>
    {showingPlan && <footer className="reader-plan-footer">
      <div>
        <button type="button" className="reader-plan-primary" onClick={skip} disabled={blocked || !current}>Skip</button>
        <button type="button" className="reader-plan-secondary" onClick={replan} disabled={blocked}>Replan</button>
      </div>
    </footer>}
  </div>;
}
