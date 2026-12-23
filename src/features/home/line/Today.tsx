import {useEffect, useRef, useState} from 'react';
import {useLocation, useNavigate, useSearchParams} from 'react-router';
import {isFlagOn} from '../../../flags';
import {lastMorning,morningDue,morningPref} from './morningLines';
import {shouldAsk} from './aims';
import {FirstDay} from './FirstDay';
import {openBar} from '../../../app/line/barText';
import {LinePage} from '../../../app/line/Page';
import {useMinWidth} from '../../../app/v7/useMinWidth';
import {Button, Check, Field, Icon, IconButton, KolamLine, NotOpened, Sheet} from '../../../ui/line';
import {clock, dateOf} from '../../../ui/line/words';
import {localMinute} from '../v7/todayModel';
import type {DayActions} from './actions';
import {bigDetail, dayRows, sessionText, weekday} from './dayRows';
import {daySentence} from './daySentence';
import {countWords, dayThings, itemEnd, itemTitle, type DayFacts} from './dayThings';
import {WeekMinutes} from './WeekMinutes';
import {useDayFacts} from './useDayFacts';
import {ClosedDay, ClosePrompt, OpenThoughts, Timer, WaitingField, Yesterday} from './Fields';
import {timerProgress, useDayColour} from './night';
import {NoPlan} from './NoPlan';
import {TooMuch} from './TooMuch';
import {threeThatMatter} from './threeThatMatter';
import './today.css';

export type TodayProps = {facts: DayFacts; actions: DayActions};

function Loading() {
  return <div className="ln-day-skeleton" aria-hidden="true">
    <div><span/><span/><i/></div>
    {[122,140,108].map(size => <div key={size}><span/><span style={{width:size}}/></div>)}
  </div>;
}

function Notice({facts, actions}: TodayProps) {
  const {offline, failed} = facts;
  if (offline) {
    const count = offline.waiting;
    return <Field colour="sea" className="ln-day-band"><button type="button" onClick={() => actions.go('/?view=lines&filter=offline')}>
      <strong>You’re offline</strong>
      <span>Your day as of {clock(offline.savedAt, facts)}.{count > 0 && (' ' + count + (count === 1 ? ' line waits.' : ' lines wait.'))}</span>
    </button>{count > 0 && <Button small kind="gold" onClick={() => actions.go('/?view=lines&filter=offline')}>See them</Button>}</Field>;
  }
  if (failed) return <section className="ln-day-band ln-day-error">
    <button type="button" onClick={actions.retry}><strong>The {failed} didn’t come</strong><span>The rest is here. Nothing is lost.</span></button>
    <Button small onClick={actions.retry}>Try again</Button>
  </section>;
  return <WaitingField facts={facts} actions={actions}/>;
}

export function TodayView({facts, actions}: TodayProps) {
  const tablet = useMinWidth(900), narrow = !useMinWidth(360);
  const {now, zone, loading, waiting, cards, update, closed} = facts;
  const date = dateOf(now, zone), minute = localMinute(new Date(now), zone);
  const projection = dayThings(facts);
  const label = countWords(projection, closed);
  const tooMuch = !facts.timer && !facts.closed && !loading && !waiting &&
    (facts.tooMuch ?? threeThatMatter(facts,projection).crowded);
  const sentence = daySentence({...facts,tooMuch}, projection);
  const rows = dayRows(facts, projection, tablet);
  const {big, parcel, supply} = rows;
  const list = () => actions.go('/?view=list');
  const session = () => actions.go('/proposals?session=' + encodeURIComponent(cards?.session ?? ''));
  const colour = useDayColour(now,zone), night = colour === 'night';
  const thoughts = night && !!facts.openThoughts?.length && !facts.timer;
  const props = {facts,actions};
  const settings = update ? 'Settings. A new version is ready' : 'Settings';
  if (facts.unavailable) return <LinePage label="Today"><NotOpened title="Your day didn’t open"
    text="Try again when you’re online." onRetry={actions.retry}/></LinePage>;

  if (!closed && !waiting && !loading && !facts.timer && !facts.failed && !facts.offline &&
    (facts.rest || (!projection.total && !facts.cards && !facts.question && !facts.reading))) return <NoPlan {...props}/>;
  return <LinePage label="Today" placeholder={tooMuch?'“I only have two hours”':undefined} className="ln-day"  scene={night ? 'night' : undefined}>
    <Field colour={colour} className="ln-day-sky">
      <header>
        <button type="button" className="ln-day-date" onClick={() => actions.go('/calendar?view=day&date=' + date)}>
          {weekday(date, narrow) + ' ' + Number(date.slice(-2))}{!tablet && <Icon name="down"  size={20}/>}
        </button>
        {!loading && !waiting && <button type="button" className="ln-day-count" onClick={list}>{label}</button>}
        <div className="ln-day-settings" data-update={update || undefined}>
          <IconButton label={settings} icon="tune" size={24} onClick={() => actions.go('/settings')}/>
        </div>
      </header>
      <button type="button" className="ln-day-art" aria-label={loading || waiting ? 'Today is loading' : (closed ? 'All ' + projection.total + ' done' : label) + '. See them as a list'}
        onClick={list} disabled={loading}>
        {(projection.total > 0 || loading) && <KolamLine total={loading ? 13 : Math.min(60, projection.total)}
          done={loading || waiting ? 0 : closed ? projection.total : projection.done} now={!loading && !waiting && !closed && (thoughts || !!projection.now)}
          label={loading || waiting ? 'Today is loading' : projection.done + ' of ' + projection.total + ' things done'}
          unit={tablet && projection.total < 18 ? 66 : night && projection.total <= 13 ? 40 : tooMuch && projection.total <= 17 ? 34 : undefined} width={tablet ? 440 : 300}
          part={facts.timer && timerProgress(facts.timer)?.part} height={tablet ? 400 : tooMuch ? 216 : night ? 230 : 236}/>}
      </button>
      {loading ? <div className="ln-day-loading" aria-hidden="true"><i/><i/><i/></div> :
        <h1 aria-live="polite" aria-atomic="true" data-reading-anchor="" tabIndex={-1}>{sentence}</h1>}
    </Field>
    <div className="ln-day-body">
      {loading ? <Loading/> : closed ? <ClosedDay {...props}/> : tooMuch ? <TooMuch {...props} projection={projection}/> : <>
        <Notice facts={facts} actions={actions}/>
        {thoughts ? <OpenThoughts {...props}/> : <>
        {big && facts.timer ? <Timer {...props} item={big}/> : big && <section className="ln-day-main">
          <button type="button" onClick={() => actions.go(big.open)}>
            <strong>{big.title}</strong><span>{bigDetail(big, facts)}</span>
          </button>
          <button type="button" aria-label={'Start ' + big.title} onClick={() => actions.start(big)}><Icon name="play" size={28}/></button>
        </section>}
        {facts.yesterdayOpen && <Yesterday {...props}/>}
        {rows.cards && cards && <Field colour="tint" className="ln-day-cards">
          <button type="button" onClick={session} disabled={!!facts.offline}>{sessionText(cards, facts)}{facts.offline && <small>You can answer when you’re back.</small>}</button>
          <Button small onClick={actions.keep} disabled={!!facts.offline}>Keep all</Button>
          <Button small kind="outline" onClick={session} disabled={!!facts.offline}>Look</Button>
        </Field>}
        {(parcel || supply) && <div className="ln-day-tiles">
          {[parcel, supply].map(tile => tile && <button type="button" key={tile.thing.key} onClick={() => actions.go(tile.thing.open)}
            className="ln-field" data-colour={tile.thing.kind === 'parcel' ? 'sea' : 'lotus'}>
            <strong>{tile.title}</strong><span>{tile.second}</span>
          </button>)}
        </div>}
        {tablet && facts.week && <WeekMinutes week={facts.week} subjects={facts.subjects}/>}
        {waiting || facts.failed ? <div className="ln-day-remaining">
          {rows.remaining.map(item => <div key={item.key}>
            <Check round colour={item.kind === 'cards' ? 'neel' : undefined} checked={false} label={itemTitle(item)} onChange={() => actions.tick(item)}/>
            <button type="button" onClick={() => actions.go(item.open)}>{itemTitle(item)}</button>
            <span>{itemEnd(item, facts)}</span>
          </div>)}
          {waiting && <Button small kind="outline" onClick={actions.retry}>Try again</Button>}
        </div> : <div className="ln-day-rows">
          {rows.rows.map(row => <button type="button" key={row.key} onClick={() => actions.go(row.href)}>
            <strong>{row.start}</strong><span>{row.title}</span><small>{row.end}</small>
          </button>)}
        </div>}
        </>}
        {(minute >= 1020 || night) && !facts.timer && <ClosePrompt {...props} night={night}/>}
      </>}
    </div>
  </LinePage>;
}

export default function Today() {
  const {facts,actions,blank,quick,firstDay,starting,ready,morning,entry} = useDayFacts();
  const go=useNavigate();
  const considered=useRef(false);
  const [params, setParams] = useSearchParams();
  const [open,setOpen] = useState(false);
  const used = useRef('');
  const {state} = useLocation();
  useEffect(() => {
    // The bar clears the previous page's text when the address changes.
    if (!state?.lineQuickFocus || params.has('quick')) return;
    const {lineQuickFocus: _, ...rest} = state;
    setParams(params,{replace:true,state:rest});
    if (!openBar('25 min')) setOpen(true);
  },[state,params,setParams]);
  useEffect(() => {
    const id = params.get('startBlock'), focus = params.get('focus') === 'open', showQuick = params.get('quick') === '1';
    if (!id && !focus && !showQuick) { used.current = ''; return; }
    if (id && (blank || facts.loading || facts.waiting)) return;
    if (used.current === params.toString()) return;
    used.current = params.toString();
    const next = new URLSearchParams(params);
    for (const key of ['startBlock','focus','quick']) next.delete(key);
    setParams(next,{replace:true,state:showQuick && !id && !focus ? {...state,lineQuickFocus:true} : state});
    if (id) {
      const block = dayThings(facts).things.find(item => item.kind === 'block' && item.id === id && item.state !== 'done');
      if (block) actions.start(block);
      else actions.retry();
    } else if (focus) actions.go('/focus');
  },[params,setParams,blank,facts,actions,state]);
  useEffect(()=>{
    if(considered.current||blank||starting||!ready||facts.loading||facts.waiting)return;
    considered.current=true;
    if(firstDay||entry||params.toString()||state?.lineQuickFocus||state?.lineBack||open||facts.offline||
      facts.unavailable||facts.failed||facts.closed||facts.rest||facts.timer||facts.reading||
      document.hidden||document.querySelector('.ln-bar[data-open],dialog[open]'))return;
    const pref=morningPref();
    if(morningDue(facts,pref,lastMorning()))void go('/?view=morning',{replace:true});
    else if(!pref.on&&shouldAsk(facts))void go('/?view=aim',{replace:true});
  },[go,blank,ready,firstDay,starting,entry,params,state,open,facts]);
  if (blank||starting) return null;
  if(firstDay)return <FirstDay facts={facts} actions={actions} money={morning.moneyOn}/>;
  return <>
    <TodayView facts={facts} actions={actions}/>
    {open && <Sheet title="Quick focus" open onClose={() => setOpen(false)}>
      <Button onClick={() => {setOpen(false); void quick();}}>Start focus</Button>
    </Sheet>}
  </>;
}
