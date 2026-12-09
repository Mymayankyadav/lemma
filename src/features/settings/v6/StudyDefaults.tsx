import '../section-controls.css';
import { useEffect, useRef, useState } from 'react';
import { useReviewLog, useStyles, useUpdateSettings } from '../../../data/hooks';
import type { SettingsPatch } from '../../../data/api';
import type { Settings } from '../../../data/types';
import type { OptimizerMessage, OptimizerRequest } from '../../../lib/optimizer.worker';
import { renderMarkdown } from '../../../lib/render';
import { Sheet as LegacySheet } from '../../../ui/Sheet';
import {Button, Sheet} from '../../../ui/v7/components';
import {RadioGroup} from '../../../ui/v7/RadioGroup';
import {requestSettingsClose} from '../v7/SettingsLists';
import { useToast } from '../../../ui/Toast';
import {isFlagOn} from '../../../flags';
import {Skeleton,useSnackbar} from '../../../ui/v8';
import {SettingSelect,SettingText,SettingsGroup} from '../v8/SettingControls';
import {useAutoSaveSettings} from '../v8/useAutoSaveSettings';

const button = 'min-h-11 rounded-ctl border settings-section-button px-3 py-2 text-label font-semibold settings-section-text focus-visible:outline-2  disabled:opacity-50';
const field = 'mt-2 min-h-32 w-full rounded-ctl border settings-section-field p-3 text-body settings-section-text';
type OptimizerResult = Extract<OptimizerMessage, { type: 'result' }>['result'];
type Editor = 'rules' | 'macros' | 'optimizer' | null;
type StudyDefaultsProps = {settings: Settings; part?: 'all' | 'tutor' | 'study'; v7?: boolean};

export {rovingDestination as teachingStyleDestination} from '../../../ui/v7/RadioGroup';

/** N28.2.1: v6 Study defaults. All writes use the existing updateSettings mutation. */
/** N121 F9: `part` splits the page between Tutor (teaching style, tutor rules) and Study & review (memory, shortcuts). */
export default function StudyDefaults(props: StudyDefaultsProps) {
  return props.v7 && isFlagOn('v8Look') ? <StudyDefaultsV8 settings={props.settings} part={props.part}/> : <LegacyStudyDefaults {...props}/>;
}

function useReviewTuning(report: (message: string) => void) {
  const [progress, setProgress] = useState<number | null>(null);
  const [result, setResult] = useState<OptimizerResult | null>(null);
  const worker = useRef<Worker | null>(null);
  const operationId = useRef('');

  function stop() {
    operationId.current = '';
    worker.current?.terminate();
    worker.current = null;
  }

  useEffect(() => stop, []);

  function reset() {
    stop();setProgress(null);setResult(null);
  }

  function start(settings: Settings, reviews: OptimizerRequest['reviews'], onTuned?: (result: OptimizerResult) => void) {
    reset();
    const id = globalThis.crypto?.randomUUID?.() ?? 'optimizer-' + Date.now();
    try {
      const next = new Worker(new URL('../../../lib/optimizer.worker.ts', import.meta.url), { type: 'module' });
      worker.current = next;
      operationId.current = id;
      setProgress(0);
      next.onmessage = (event: MessageEvent<OptimizerMessage>) => {
        const message = event.data;
        if (message.id !== operationId.current) return;
        if (message.type === 'progress') {setProgress(message.fraction);return;}
        setProgress(null);stop();
        if (message.type === 'result') {setResult(message.result);onTuned?.(message.result);}
        else report(message.message);
      };
      next.onerror = () => {
        if (operationId.current !== id) return;
        setProgress(null);stop();report('Optimization failed.');
      };
      const request: OptimizerRequest = {type: 'optimize', id, reviews, settings};
      next.postMessage(request);
      return true;
    } catch {
      reset();report('Optimization could not start.');return false;
    }
  }

  return {progress, result, reset, start};
}

function StudyDefaultsV8({settings, part = 'all'}: Omit<StudyDefaultsProps, 'v7'>) {
  const styles = useStyles(), reviews = useReviewLog(), snackbar = useSnackbar();
  const {settings: current, update, pending} = useAutoSaveSettings(settings);
  const {progress, result, start} = useReviewTuning(message => snackbar.show({message}));
  const count = reviews.data?.length ?? 0;
  const canTune = reviews.isSuccess && count >= 400;

  function tune() {
    if (!canTune || !reviews.data || pending || progress !== null) return;
    start(current, reviews.data, optimized => {
      if (!optimized.skipped) void update({fsrsWeights: optimized.w, fsrsTunedAt: new Date().toISOString()});
    });
  }

  return <div className="v7-settings-body">
    {part !== 'study' && <SettingsGroup title="Teaching style">
      {styles.isPending ? <Skeleton label="Loading teaching styles" rows={2}/> : styles.isError ?
        <p role="alert">Teaching styles unavailable. <button className="v8-control" type="button" onClick={() => void styles.refetch()}>Retry styles</button></p> :
        styles.data?.length ? <SettingSelect id="teaching-style" label="Teaching style" value={current.defaultStyle}
          options={styles.data.map(style => ({value: style.key, label: style.name}))} onChange={defaultStyle => void update({defaultStyle})}/> :
          <p>No teaching styles available.</p>}
      <SettingText id="tutor-rules" label="Tutor rules" multiline value={current.tutorRules ?? ''}
        onSave={rules => update({tutorRules: rules.trim() || null})}/>
      {!!current.tutorRules && <div className="v8-settings-actions">
        <button type="button" className="v8-control" data-setting-id="reset-tutor-rules"
          onClick={() => void update({tutorRules: null})}>Reset to default</button>
      </div>}
    </SettingsGroup>}
    {part !== 'tutor' && <>
      <SettingsGroup title="Math shortcuts">
        <SettingText id="math-shortcuts" label="KaTeX macros" multiline value={current.macros} onSave={macros => update({macros})}/>
        <div role="group" aria-label="Math notation" className="lemma-math" dangerouslySetInnerHTML={{__html: renderMarkdown('$\\R \\quad \\norm{x}$', {macros: current.macros})}}/>
      </SettingsGroup>
      <SettingsGroup title="Memory model tuning" id="review-tuning">
        <p className="v8-settings-note">Tuning uses your review history to adjust how cards are scheduled.</p>
        {reviews.isPending && <Skeleton label="Loading review history" rows={2}/>}
        {reviews.isError && <p role="alert">Review history unavailable. <button type="button" className="v8-control" onClick={() => void reviews.refetch()}>Retry reviews</button></p>}
        {reviews.isSuccess && !canTune && <p className="v8-settings-note">Tuning needs 400 reviews. You have {count}.</p>}
        <div className="v8-settings-actions"><button type="button" className="v8-control" data-setting-id="tune-to-my-reviews"
          disabled={!canTune || pending || progress !== null}
          onClick={tune}>Tune to my reviews</button></div>
        {progress !== null && <p role="status">Analyzing reviews… {Math.round(progress * 100)}%</p>}
        {result && <p className="v8-settings-note">{result.skipped ? 'There was not enough usable history to tune the model.' :
          `Log loss ${result.before.logLoss.toFixed(3)} → ${result.after.logLoss.toFixed(3)} · ${result.items} answers`}</p>}
      </SettingsGroup>
    </>}
  </div>;
}

function LegacyStudyDefaults({ settings, part = 'all', v7 = false }: StudyDefaultsProps) {
  const styles = useStyles();
  const reviews = useReviewLog();
  const update = useUpdateSettings();
  const notify = useToast();
  const busy = update.isPending;
  const [editor, setEditor] = useState<Editor>(null);
  const [rules, setRules] = useState('');
  const [macros, setMacros] = useState('');
  const [retention, setRetention] = useState<number | null>(null);
  const {progress, result, reset, start} = useReviewTuning(message => notify(message, {tone:'danger'}));

  async function save(patch: SettingsPatch, message = 'Saved', undo?:SettingsPatch): Promise<boolean> {
    try {
      await update.mutateAsync(patch);
      notify(message, {tone:'success',action:undo?{label:'Undo',onClick:async()=>{
        try{await update.mutateAsync(undo);}
        catch{notify("Couldn't undo settings.",{tone:'danger'});}
      }}:undefined});
      return true;
    } catch {
      notify("Couldn't save settings.", { tone: 'danger' });
      return false;
    }
  }
  const selectedStyle = busy ? update.variables?.defaultStyle ?? settings.defaultStyle : settings.defaultStyle;
  function chooseStyle(key: string) {
    if (busy) return;
    const name = styles.data?.find(style => style.key === key)?.name;
    void save({defaultStyle:key},v7?'Teaching style set to '+name:undefined,v7?{defaultStyle:settings.defaultStyle}:undefined);
  }
  function saveRetention(value: number) {
    if (busy) return;
    void save({ desiredRetention: value }).then(() => setRetention(null));
  }
  function openRules() {
    setRules(settings.tutorRules ?? '');
    setEditor('rules');
  }
  function openMacros() {
    setMacros(settings.macros);
    setEditor('macros');
  }
  function closeOptimizer() {
    reset();
    setEditor(null);
  }
  function tune() {
    if (busy || reviews.isPending || reviews.isError || !reviews.data || reviews.data.length < 400) return;
    closeOptimizer();
    if (start(settings, reviews.data)) setEditor('optimizer');
  }
  const reviewCount = reviews.data?.length;
  const canTune = !reviews.isPending && !reviews.isError && (reviewCount ?? 0) >= 400;
  const rulesChanged=rules.trim()!==(settings.tutorRules??'').trim();
  const macrosChanged=macros!==settings.macros;
  const saveRules=async()=>{if(await save({tutorRules:rules.trim()||null},'Tutor rules saved'))setEditor(null);};
  const saveMacros=async()=>{if(await save({macros},'Math shortcuts saved'))setEditor(null);};
  const applyTuning=async()=>{
    if(result&&!result.skipped&&await save({fsrsWeights:result.w,fsrsTunedAt:new Date().toISOString()},'Memory model updated'))
      closeOptimizer();
  };
  const Control=v7?Button:'button';
  const preview = renderMarkdown('$\\R \\quad \\norm{x}$', { macros });

  return <section aria-labelledby="v6-study-title" className="flex flex-col gap-4 pb-8">
    <h2 id="v6-study-title" className="text-title-s font-semibold settings-section-text">{part === 'tutor' ? 'Teaching style' : 'Study defaults'}</h2>
    {part !== 'study' && <section className="rounded-slab border settings-section-card p-4">
      {part==='all'&&<h3 className="mb-2 text-body font-semibold settings-section-text">Teaching style</h3>}
      {styles.isPending ? <p role="status">Loading teaching styles…</p> :
        styles.isError ? <div role="alert">Teaching styles unavailable.
          <Control type="button" className={button} onClick={() => void styles.refetch()}>Retry styles</Control>
        </div> : !styles.data?.length ? <p>No teaching styles available.</p> :
        <RadioGroup label="Teaching style" data-teaching-styles className="flex flex-col gap-2" aria-disabled={busy || undefined}
          value={selectedStyle} onChange={chooseStyle} onActivate={key => { if (key !== selectedStyle) chooseStyle(key); }}
          options={styles.data.map(style => ({
            value: style.key,
            className: 'flex min-h-11 w-full items-center gap-3 rounded-[8px] px-2 text-left text-body settings-section-text settings-section-radio focus-visible:outline-2' + (busy ? ' opacity-50' : ''),
            children: <><span aria-hidden="true" className="settings-section-radio-mark flex size-5 shrink-0 items-center justify-center rounded-full border-2"/>{style.name}</>,
          }))}/>}
      <Control type="button" className={button + ' mt-3'} disabled={busy} onClick={openRules}>Tutor rules</Control>
    </section>}
    {part !== 'tutor' && <section className="rounded-slab border settings-section-card p-4">
      <h3 className="mb-3 text-body font-semibold settings-section-text">Memory</h3>
      <label className="flex items-center justify-between gap-2 text-label font-semibold settings-section-text" htmlFor="v6-retention">
        <span>Target recall</span><output htmlFor="v6-retention">{Math.round((retention ?? settings.desiredRetention) * 100)}%</output>
      </label>
      <input id="v6-retention" aria-label="Target recall" type="range" min="80" max="97" step="1"
        className="my-3 min-h-11 w-full settings-section-accent"
        disabled={busy} value={Math.round((retention ?? settings.desiredRetention) * 100)}
        onChange={event => setRetention(Number(event.target.value) / 100)}
        onPointerUp={event => saveRetention(Number(event.currentTarget.value) / 100)}
        onKeyUp={event => {
          if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(event.key))
            saveRetention(Number(event.currentTarget.value) / 100);
        }}/>
      <p className="text-caption settings-section-meta">Higher recall means more reviews each day.</p>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <span className="text-label font-semibold settings-section-text">New cards a day</span>
        <div className="flex items-center gap-3">
          <Control type="button" aria-label="Fewer new cards" className={button} disabled={busy || settings.newPerDay <= 0}
            onClick={() => { void save({ newPerDay: Math.max(0, settings.newPerDay - 5) }); }}>−</Control>
          <output className="min-w-7 text-center tabular-nums">{settings.newPerDay}</output>
          <Control type="button" aria-label="More new cards" className={button} disabled={busy || settings.newPerDay >= 60}
            onClick={() => { void save({ newPerDay: Math.min(60, settings.newPerDay + 5) }); }}>+</Control>
        </div>
      </div>
      {reviews.isPending ? <p role="status" className="mt-3 text-label">Loading review history…</p> :
        reviews.isError ? <div role="alert" className="mt-3 text-label">Review history unavailable.
          <Control type="button" className={button} onClick={() => void reviews.refetch()}>Retry reviews</Control>
        </div> : !canTune ? <p className="mt-3 text-label settings-section-meta">
          Needs 400 reviews (you have {reviewCount ?? 0})
        </p> : null}
      <Control type="button" className={button + ' mt-3 w-full'} disabled={busy || !canTune} onClick={tune}>
        Tune to my reviews
      </Control>
    </section>}
    {part !== 'tutor' && <section className="rounded-slab border settings-section-card p-4">
      <h3 className="mb-3 text-body font-semibold settings-section-text">Math shortcuts</h3>
      <Control type="button" className={button} disabled={busy} onClick={openMacros}>Edit math shortcuts</Control>
    </section>}
    {v7 ? <>
      <Sheet open={editor==='rules'} onClose={()=>{if(!busy)setEditor(null);}} title="Tutor rules" dirty={rulesChanged&&!busy}
        footer={<><Button variant="ghost" disabled={busy} onClick={requestSettingsClose}>Cancel</Button>
          <Button disabled={busy||!rules} onClick={()=>setRules('')}>Reset to default</Button>
          <Button variant="primary" disabled={!rulesChanged} loading={busy} onClick={()=>void saveRules()}>Save rules</Button></>}>
        <label className="v7-settings-staged-field">Rules
          <textarea aria-label="Tutor rules text" data-v7-autofocus="true" className="v7-field" value={rules}
            onChange={event=>setRules(event.target.value)}/>
        </label>
      </Sheet>
      <Sheet open={editor==='macros'} onClose={()=>{if(!busy)setEditor(null);}} title="Math shortcuts" dirty={macrosChanged&&!busy}
        footer={<><Button variant="ghost" disabled={busy} onClick={requestSettingsClose}>Cancel</Button>
          <Button variant="primary" disabled={!macrosChanged} loading={busy} onClick={()=>void saveMacros()}>Save shortcuts</Button></>}>
        <label className="v7-settings-staged-field">KaTeX macros
          <textarea aria-label="Math shortcuts text" data-v7-autofocus="true" className="v7-field font-mono" value={macros}
            onChange={event=>setMacros(event.target.value)}/>
        </label>
        <p className="v7-meta">Preview</p>
        <div className="lemma-math" dangerouslySetInnerHTML={{__html:preview}}/>
      </Sheet>
      <Sheet open={editor==='optimizer'} onClose={()=>{if(!busy)closeOptimizer();}} title="Tune to your reviews" focusTitle
        dirty={!!result&&!result.skipped&&!busy}
        footer={<><Button variant="ghost" disabled={busy} onClick={requestSettingsClose}>Cancel</Button>
          <Button variant="primary" disabled={!result||result.skipped} loading={busy} onClick={()=>void applyTuning()}>Apply tuning</Button></>}>
        {progress!==null?<p role="status">Analyzing reviews… {Math.round(progress*100)}%</p>:result?<>
          <p>Log loss: {result.before.logLoss.toFixed(3)} → {result.after.logLoss.toFixed(3)} · {result.items} answers</p>
          {result.skipped&&<p>There was not enough usable history to tune the model.</p>}
        </>:<p>Optimization did not finish. Try again.</p>}
      </Sheet>
    </> : <>
    <LegacySheet open={editor === 'rules'} onClose={() => setEditor(null)} title="Tutor rules" footer={<>
        <button type="button" className={button} onClick={() => setRules('')}>Reset to default</button>
        <button type="button" className={button} disabled={busy}
          onClick={async () => { if (await save({ tutorRules: rules.trim() || null }, 'Tutor rules saved')) setEditor(null); }}>Save rules</button>
      </>}>
      <label className="text-label settings-section-text">Rules
        <textarea aria-label="Tutor rules text" className={field} value={rules}
          onChange={event => setRules(event.target.value)}/>
      </label>
    </LegacySheet>
    <LegacySheet open={editor === 'macros'} onClose={() => setEditor(null)} title="Math shortcuts" footer={
      <button type="button" className={button + ' w-full'} disabled={busy}
        onClick={async () => { if (await save({ macros }, 'Math shortcuts saved')) setEditor(null); }}>Save shortcuts</button>}>
      <label className="text-label settings-section-text">KaTeX macros
        <textarea aria-label="Math shortcuts text" className={field + ' font-mono'} value={macros}
          onChange={event => setMacros(event.target.value)}/>
      </label>
      <p className="mt-3 text-label settings-section-meta">Preview</p>
      <div className="lemma-math my-3" dangerouslySetInnerHTML={{ __html: preview }}/>
    </LegacySheet>
    <LegacySheet open={editor === 'optimizer'} onClose={closeOptimizer} title="Tune to your reviews">
      {progress !== null ? <p role="status">Analyzing reviews… {Math.round(progress * 100)}%</p> :
        result ? <>
          <p>Log loss: {result.before.logLoss.toFixed(3)} → {result.after.logLoss.toFixed(3)} · {result.items} answers</p>
          {result.skipped && <p>There was not enough usable history to tune the model.</p>}
          <button type="button" className={button + ' mt-3 w-full'} disabled={busy || result.skipped}
            onClick={async () => {
              if (await save({ fsrsWeights: result.w, fsrsTunedAt: new Date().toISOString() }, 'Memory model updated'))
                closeOptimizer();
            }}>Apply tuning</button>
        </> : <p>Optimization did not finish. Try again.</p>}
    </LegacySheet>
    </>}
  </section>;
}
