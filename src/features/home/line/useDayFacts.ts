import {getApi} from '../../../data';
import {moneyText} from '../../money/format';
import {deviceBusyBlocks} from '../../../platform/calendar';
import {readCapacityOverrides} from '../../../data/adaptive/capacity-override';
import {recentSession,recentStorageKey,subscribeRecentSession} from '../../../ui/v7/recentScope';
import {planTaskPlacements} from '../../planner/model';
import {clearOldTaskDates,dismissOldTasks,oldTodayTasks,readDismissedOldTasks} from '../v7/oldTasks';
import {deferTask,moveWithRoom,notToday} from './threeThatMatter';
import {oldWords} from './restDay';
import {useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore} from 'react';
import {notifyManager, useQuery, useQueryClient} from '@tanstack/react-query';
import {useNavigate} from 'react-router';
import {done} from '../../../app/line/doneCard';
import {openBar} from '../../../app/line/barText';
import {useWaitingLines} from '../../search/line/LineSync';
import {waitingTicks} from './waitingTicks';
import {dayConflict,writeWaitingTick} from './dayWaiting';
import {focusClock, useActiveFocus, useNow} from '../../../app/v7/focus';
import {useMinWidth} from '../../../app/v7/useMinWidth';
import {authGeneration, authOwner, authSignedOut, onAccountChange} from '../../../data/authBoundary';
import {getDayPlanApi} from '../../../data/day-plans';
import {shiftDay} from '../../calendar/model';
import {looseEnds, nextDay} from '../../ritual/v7/closeModel';
import {beforePhoneBusy,minutesLeft} from './thingFacts';
import {localMinute} from '../v7/todayModel';
import {finishYesterday, sendThought} from './leftOver';
import {weekday} from './dayRows';
import {useHome, useProposals, useSettings} from '../../../data/hooks';
import {placesOf} from '../../../data/life/calendarDetails';
import {lifeTodayRows} from '../../../data/life/today';
import {getDemoProfile, getMode} from '../../../data/mode';
import {getMoneyApi} from '../../../data/money';
import {stockForecast} from '../../../data/money/stockUsage';
import {getThoughtApi} from '../../../data/parked-thoughts';
import {getStudyApi} from '../../../data/study';
import {getTaskApi} from '../../../data/tasks';
import type {TaskRecord} from '../../../data/tasks/contract';
import type {HomeSummary, Proposal} from '../../../data/types';
import {isFlagOn} from '../../../flags';
import {dayBounds} from '../../../lib/effort';
import {useDevicePrefValue} from '../../../platform/useDevicePref';
import {clock, dateOf} from '../../../ui/line/words';
import {useOnline, useSavedCopyAt} from '../../../ui/v7/savedCopy';
import {currentPeriod} from '../../insights/v7/progressModel';
import {useHideLifeOnToday} from '../../life/todayPreference';
import {useAmountsRevealed} from '../../money/amountReveal';
import {useMoneyLocked} from '../../money/appLock';
import {effortSummary} from '../../progress-v6/model';
import {useInboxDecisions} from '../../proposals/v7/useInboxDecisions';
import {useReviewEstimate} from '../../review/v6/estimate';
import {dueDay} from '../../tasks/v7/tasksModel';
import {readDayPlan} from '../readDayPlan';
import {practiceToday, targetRows} from '../v7/needsModel';
import {localDay, todayLayoutStatus} from '../v7/todayModel';
import {buildTodayNeedsYou} from '../v7/todayNeedsYouModel';
import {stopTodayDrive, todayActionScope} from '../v7/todayNeedsYouActions';
import {useTodayDay} from '../v7/useTodayDay';
import {makeTicks, startBlock, writeTick, type DayActions} from './actions';
import {dayThings, daysApart, type DayFacts, type DayItem, type Thing} from './dayThings';

import {readFinished} from './readFinished';

export function taskThing(task: TaskRecord, zone: string): DayItem {
  return {key:'task:' + task.id, id:task.id, kind:'task', title:task.title, version:task.version,
    due:dueDay(task, zone) ?? undefined, at:task.due.kind === 'instant' ? task.due.at : undefined,
    minutes:minutesLeft(task) ?? undefined, doneAt:task.completedAt ?? undefined, cancelled:task.status === 'cancelled'};
}

function sessionOf(item: Proposal) {
  return item.projectSlug + '/' + (item.sessionNumber ?? item.id);
}

async function readSupplies(day: string): Promise<DayItem[]> {
  const snapshot = await getMoneyApi().snapshot();
  return snapshot.supplies.flatMap(item => {
    if (item.archived) return [];
    const quantity = item.estimatedQuantity === '' ? null : Number(item.estimatedQuantity);
    const {daysToEmpty} = stockForecast(item, day, quantity, null);
    return daysToEmpty !== null && daysToEmpty <= 2 ?
      [{key:'supply:' + item.id, kind:'supply', id:item.id, title:item.label, left:daysToEmpty}] : [];
  });
}

function useWaiting(pending: boolean) {
  const [phase,set] = useState<'blank' | 'loading' | 'waiting'>('blank');
  useEffect(() => {
    if (!pending) return;
    set('blank');
    const loading = setTimeout(() => set('loading'), 300);
    const waiting = setTimeout(() => set('waiting'), 5000);
    return () => { clearTimeout(loading); clearTimeout(waiting); };
  }, [pending]);
  return pending ? phase : undefined;
}

function useSavedHome(enabled: boolean) {
  const client = useQueryClient();
  const subscribe = useCallback((refresh: () => void) => enabled ?
    client.getQueryCache().subscribe(notifyManager.batchCalls(event => {
      if (event.query.queryKey.length === 1 && event.query.queryKey[0] === 'home') refresh();
    })) : () => {}, [client,enabled]);
  const read = useCallback(() => enabled ? client.getQueryState<HomeSummary>(['home']) : undefined, [client,enabled]);
  return useSyncExternalStore(subscribe,read,read);
}

export function useDayFacts() {
  const generation = useSyncExternalStore(onAccountChange, authGeneration, authGeneration);
  const mode = getMode(), demo = mode === 'demo', profile = demo ? getDemoProfile() : authOwner();
  const primary = useHome(), settings = useSettings(), online = useOnline(), canLoad = online || demo;
  const go = useNavigate(), client = useQueryClient();
  const workspaceMode = isFlagOn('life') && !demo && primary.data?.todayWorkspace !== null;
  const saved = useSavedHome(workspaceMode && primary.isError && !primary.data && !authSignedOut() && !!authOwner());
  const home = saved?.data ? {...primary,data:saved.data,dataUpdatedAt:saved.dataUpdatedAt} : primary;
  const compact = workspaceMode && !saved?.data;
  const workspace = compact ? home.data?.todayWorkspace : null;
  const focus = useActiveFocus(compact), entry = focus.loading && compact ? workspace?.active : focus.entry;
  const now = useNow(entry ? 1000 : 30000);
  const zone = workspace?.zone ?? settings.data?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const day = workspace?.day ?? localDay(zone, new Date(now));
  const minute = localMinute(new Date(now),zone);
  const previousDay = shiftDay(day,-1), tomorrow = nextDay(day);
  const key = ['home','line-day',mode,profile,generation,day,zone];
  const dayQuery = useTodayDay(day,zone,canLoad && !compact);
  const data = compact ? workspace : dayQuery.data;
  const failed = compact ? home.isError : dayQuery.isError;
  const warm = !!home.data && !!data && home.dataUpdatedAt > 0 && home.dataUpdatedAt < performance.timeOrigin;
  const status = todayLayoutStatus({hasHome:!!home.data,hasDay:!!data,
    settingsPending:canLoad && !warm && !settings.data && settings.isPending,
    focusPending:canLoad && !warm && !compact && focus.loading,
    unavailable:!canLoad || failed || home.isError || settings.isError});
  const phase = useWaiting(status === 'loading');
  const savedAt = useSavedCopyAt(compact ? [home,settings] : [home,settings,dayQuery]);
  const ready = canLoad && status === 'ready';
  const due = home.data?.due ?? 0;
  const estimate = useReviewEstimate(due,ready);
  const hideLife = useHideLifeOnToday(), amountsRevealed = useAmountsRevealed();
  const locked = useMoneyLocked(), moneyEnabled = isFlagOn('money');
  const money = moneyEnabled ? home.data?.money : undefined;
  const update = useDevicePrefValue<number|null>('updateAvailable',null);
  const tablet = useMinWidth(900);
  const options = {enabled: ready, retry:false};
  const completed = useQuery({...options, queryKey:[...key,'completed'],queryFn:() => readFinished(day,zone)});
  const blocks = data?.blocks ?? [];
  const ids = blocks.map(b => b.id);
  const places = useQuery({...options,queryKey:[...key,'places',ids], queryFn:() => placesOf(ids)});
  const plan = useQuery({...options,queryKey:[...key,'plan'],queryFn:() => readDayPlan(day)});
  const capacity = useQuery({...options,queryKey:[...key,'capacity'],queryFn:()=>readCapacityOverrides(day,day)});
  const phoneBusy=useQuery({...options,queryKey:[...key,'busy'],gcTime:0,meta:{persist:false},queryFn:()=>{
    const range=dayBounds(day,zone);
    return deviceBusyBlocks(range.start,range.end,zone);
  }});
  const supplyEnabled = ready && online && moneyEnabled && !locked && !money?.hidden;
  const supplies = useQuery({...options,enabled:supplyEnabled, queryKey:[...key,'supplies'],queryFn:() => readSupplies(day)});
  const week = useQuery({...options, enabled:ready && tablet, queryKey:[...key,'week'],queryFn:async () => {
    const date = new Date(now), period = currentPeriod('7',date,zone);
    const entries = await getStudyApi().listStudyEntries(period.span);
    const summary = effortSummary(entries,period,zone,date.toISOString());
    const secondary = summary.parts[1]?.id;
    if (!secondary) return summary;
    const daily = summary.daily.map(row => {
      const span = dayBounds(row.day,zone);
      const split = effortSummary(entries,{...period,span,days:[row.day]},zone,date.toISOString());
      return {...row,secondary:split.parts.find(p=>p.id === secondary)?.minutes};
    });
    return {...summary,daily};
  }});
  const thoughts = useQuery({...options,queryKey:[...key,'thoughts'],queryFn:() =>
    getThoughtApi().listThoughts({status:['open','converted','dismissed'],limit:50})});
  const previous = useQuery({...options, enabled:ready && minute < 720,queryKey:[...key,'yesterday'],queryFn:async() => {
    const [plan,blocks] = await Promise.all([readDayPlan(previousDay),
      getStudyApi().listCalendarBlocks(dayBounds(previousDay,zone))]);
    return {plan,blocks};
  }});
  const following = useQuery({...options,enabled:ready && (minute >= 1020 || minute < 240 || !!data?.closed),
    queryKey:[...key,'tomorrow'], queryFn:() => getStudyApi().listCalendarBlocks(dayBounds(tomorrow,zone))});
  const proposals = useProposals();
  const decisions = useInboxDecisions({onUndo:()=>{},onSettled:()=>{void proposals.refetch();}},done);
  const pending = (proposals.data ?? []).filter(item => !decisions.held.has(item.id));
  const cards = pending.filter(item => item.kind === 'card').sort((a,b) => b.createdAt.localeCompare(a.createdAt));
  const session = cards[0] && sessionOf(cards[0]);
  const pile = cards.filter(item => sessionOf(item) === session);

  const tasks = [...(data?.tasks ?? []), ...(completed.data ?? [])];
  const projects = home.data?.projects ?? [];
  const items: DayItem[] = blocks.map(block => {
    const saved = data?.entries.find(e => e.calendarBlockId === block.id && e.status === 'saved');
    const project = projects.find(p => p.id === block.projectId);
    return {key:'block:' + block.id, kind:'block', id:block.id, title:block.title,
      subject:project?.subject.name, at:block.startsAt, until:block.endsAt, study:block.kind === 'study',
      version:block.version, tutor:!!block.sessionId, cancelled:block.status === 'cancelled',
      place:places.data?.[block.id]?.place || undefined,
      minutes:Math.round((Date.parse(block.endsAt) - Date.parse(block.startsAt))/60000),
      doneAt:saved?.savedAt ?? (block.status === 'done' ? block.endsAt : undefined)};
  });
  const scope=useSyncExternalStore(subscribeRecentSession,recentSession,recentSession);
  const oldKey=recentStorageKey('lemma.today.dismissed-old-tasks',scope);
  const deferKey=recentStorageKey('lemma.today.not-today',scope);
  const [,refreshDevice]=useState(0);
  const oldTasks=oldTodayTasks(tasks,day,zone,readDismissedOldTasks(localStorage,oldKey));
  const deferred=notToday(localStorage,deferKey,day);
  const [held,hold]=useState<DayFacts['held']>();
  items.push(...tasks.filter(task=>!deferred.has(task.id)).map(task=>{
    const project=projects.find(p=>p.id===task.projectId||p.subject.id===task.subjectId);
    return {...taskThing(task,zone),subject:project?.subject.name};
  }));
  if (data?.answered || due) items.push({kind:'cards', key:'review', title:'Review ' + (due || data?.answered) +
    ((due || data?.answered) === 1 ? ' card' : ' cards'), minutes:estimate ?? undefined, saved:!due});
  const practice = practiceToday(data?.topics ?? [],day,zone);
  for (const topic of data?.topics ?? []) {
    const at = topic.lastPracticedAt;
    const finished = !!at && dateOf(at, zone) === day;
    if (topic.archivedAt || !(finished || practice.due.includes(topic))) continue;
    items.push({kind:'practice', key:'practice:' + topic.id, id:topic.id, title:'Practise ' + topic.title,
      minutes:15, doneAt:finished ? at : undefined});
  }
  for (const cp of workspace?.checkpointSources?.checkpoints ?? []) {
    if (!cp.needs_revisit || cp.proposed) continue;
    const project = projects.find(p => p.id === cp.project_id);
    items.push({kind:'checkpoint',key:'checkpoint:' + cp.id,title:'Look at ' + cp.title + ' again',
      href:project && '/p/' + encodeURIComponent(project.slug) + '?checkpoint=' + encodeURIComponent(cp.code)});
  }
  const exams = (home.data?.exam?.sittings ?? []).filter(s => s.starts_at && s.status !== 'cancelled' && s.status !== 'finished')
    .sort((a,b) => a.starts_at!.localeCompare(b.starts_at!));
  for (const exam of exams) {
    const at = exam.starts_at!;
    items.push({kind:'exam', key:'exam:' + exam.id, title:exam.title, at,
      until:new Date(Date.parse(at) + (exam.duration_minutes ?? 0) * 60000).toISOString(),
      href:'/p/' + encodeURIComponent(exam.slug) + '?exam=' + encodeURIComponent(exam.id)});
  }
  const nextExam = exams.find(exam => dateOf(exam.starts_at!,zone) >= day);
  const needs = home.data ? buildTodayNeedsYou(home.data,{now,zone,day,hideLife,moneyEnabled,moneyLocked:locked,
    amountsRevealed,readerEnabled:isFlagOn('reader')}) : [];
  for (const row of needs) {
    if (row.kind === 'bill') items.push({kind:'bill',key:row.key,id:row.item.id,version:row.item.version,
      title:row.title,due:row.item.dueOn,amount:row.item.amountMinor===null||locked||money?.hidden||
        (money?.blurAmounts&&!amountsRevealed)?undefined:moneyText(Math.abs(row.item.amountMinor))});
    if (row.kind === 'mail') items.push({kind:'mail',key:row.key,id:row.item.id,title:row.title,
      due:row.item.scheduleDate ?? dateOf(row.item.at,zone)});
  }
  if (!hideLife) for (const row of lifeTodayRows(home.data?.life)) {
    if (row.kind !== 'delivery') continue;
    items.push({kind:'parcel',key:'parcel:' + row.id,id:row.id,title:row.title,second:row.detail,
      due:row.schedule_date ?? (row.at ? dateOf(row.at,zone) : day), arrived:/arrived|delivered|ready/i.test(row.detail)});
  }
  if (supplyEnabled) items.push(...(supplies.data ?? []));
  const openThoughts: DayItem[] = [];
  for (const thought of thoughts.data?.items ?? []) {
    const item: DayItem = {kind:'thought',key:'thought:' + thought.id,id:thought.id,title:thought.text,
      at:thought.createdAt, version:thought.version, doneAt:thought.resolvedAt ?? undefined,
      second:thought.studyEntryId ? 'Parked during focus' : 'Written at ' + clock(thought.createdAt,{zone})};
    items.push(item);
    if (thought.status === 'open' && daysApart(dateOf(thought.createdAt,zone),day) < 7) openThoughts.push(item);
  }
  if (plan.data?.status === 'committed' || plan.data?.status === 'closed') items.push({
    kind:'plan',key:'plan',title:'Plan the day',doneAt:plan.data.createdAt});
  const clockValue = entry && focusClock(entry,now);
  const timed = clockValue?.mode === 'remaining' && clockValue.seconds <= 0 ? undefined : clockValue;
  const activeKey = entry?.calendarBlockId ? 'block:' + entry.calendarBlockId : 'focus';
  if (timed && entry && !items.some(item => item.key === activeKey)) items.push({kind:'block', key:activeKey, title:entry.intent,
    study:true, tick:false, href:'/focus'});
  const [stopped,stop] = useState<string>();
  const [stopError,stopFailed] = useState<string>();
  const [changes,patch] = useState<Record<string,{complete:boolean;item:DayItem;time:number}>>({});
  const [last,setLast] = useState<DayFacts['justDone']>();
  const identity = JSON.stringify(key);
  useEffect(() => { hold(undefined);patch({}); setLast(undefined); stop(undefined); stopFailed(undefined); }, [identity]);
  for (const {item,complete,time} of Object.values(changes)) {
    const index = items.findIndex(i => i.key === item.key);
    if (index < 0 && !complete) continue;
    if (index >= 0 && (items[index].version??0)>(item.version??0)) continue;
    const next = {...item,doneAt:complete ? new Date(time).toISOString() : undefined};
    if (index < 0) items.push(next);
    else items[index] = next;
  }
  const upcoming = items.filter(item=>item.kind === 'task' && item.due && item.due > day && !item.doneAt)
    .sort((a,b) => a.due!.localeCompare(b.due!))[0];
  const future = tasks.find(task=>task.id === upcoming?.id);
  const old = previous.data;
  const ends = minute < 720 && old && (old.plan || old.blocks.length) && old.plan?.status !== 'closed' ?
    looseEnds({date:previousDay,zone,blocks:old.blocks,tasks,thoughts:(thoughts.data?.items ?? []).filter(
      thought=>thought.status === 'open' && dateOf(thought.createdAt,zone) === previousDay)}) : [];
  const missed: DayItem[] = ends.map(end=>({kind:end.kind, id:end.id,key:end.kind + ':' + end.id,title:end.title}));
  const tomorrowItems: DayItem[] = (following.data ?? []).filter(block => block.status === 'planned')
    .sort((a,b)=>a.startsAt.localeCompare(b.startsAt)).map(block=>({
      kind:'block', key:'block:' + block.id, title:block.title, at:block.startsAt, until:block.endsAt,
      minutes:Math.round((Date.parse(block.endsAt) - Date.parse(block.startsAt))/60000),
      href:'/calendar?view=day&date=' + tomorrow + '&block=' + encodeURIComponent(block.id),
    }));
  const chosenTask = tasks.find(task=>task.id === plan.data?.tomorrowFirstTaskId);
  if (chosenTask) tomorrowItems.push({...taskThing(chosenTask,zone),href:'/?view=thing&kind=task&id=' + encodeURIComponent(chosenTask.id)});
  const currentPlan = minute < 240 && old?.plan?.status === 'closed' && !data?.closed ? old.plan : plan.data;
  const closedAt = currentPlan?.closedAt;
  const afterClose = closedAt && tasks.some(task => task.createdAt > closedAt && dueDay(task,zone) === day);
  const question = needs.find(row => row.kind === 'approval');
  const drive = needs.find(row => row.kind === 'drive');
  const upcomingExams=exams.filter(exam=>{
    const days=daysApart(day,dateOf(exam.starts_at!,zone));
    return days>=0&&days<=3;
  });
  const rests=currentPlan?.ritual.restDay===true;
  const reviewDecks=useQuery({...options,queryKey:[...key,'exam-review'],enabled:ready&&rests&&due>0&&upcomingExams.length>0,
    queryFn:()=>getApi().getDeckTree()});
  const examCards=reviewDecks.data?.filter(deck=>upcomingExams.some(exam=>deck.key==='project:'+exam.slug))
    .reduce((sum,deck)=>sum+deck.due,0)??0;
  const examMinutes=useReviewEstimate(examCards,ready&&rests&&examCards>0);
  const examProject=projects.find(project=>project.slug===nextExam?.slug);
  const windowLeft=useMemo(()=>{
    if(!data || minute>=1200 || minute<240)return;
    return planTaskPlacements({from:day,through:day,timeZone:zone,planning:settings.data?.planning,
      blocks:[...data.blocks,...(phoneBusy.data??[])],tasks:[],now:new Date(now).toISOString()}).days[0]?.remainingMinutes??undefined;
  },[data,day,zone,settings.data?.planning,phoneBusy.data,now,minute]);
  const nextCode=nextExam?.nextStudy?.code;
  const firstStep=nextExam?.nextStudy?.label ?? home.data?.resume?.checkpointTitle ?? examProject?.current?.title;
  const bedtime=settings.data?.planning?.bedtime;
  const queued=useWaitingLines();
  const projected=waitingTicks(queued.owner,items,queued.rows);
  const conflict=online?dayConflict(queued.owner,queued.rows,tasks,now):undefined;
  const facts: DayFacts = {items:projected.items,conflict:conflict?.conflict,zone,now,missed,yesterdayOpen:!!missed.length,tomorrow:tomorrowItems,clock24h:settings.data?.clock24h,openThoughts,
    closed:!afterClose && !!(data?.closed || currentPlan?.status === 'closed'),logged:data?.logged,update:update !== null,hidden:money?.hidden, moneyLocked:locked,
    blurAmounts:money?.blurAmounts && !amountsRevealed, justDone:last,
    loading:phase === 'loading', unavailable:status === 'error' && !home.data && !data,
    waiting:phase === 'waiting' ? (data ? 'tasks' : 'calendar') : undefined,
    failed:failed && !data ? 'calendar' : home.isError && !home.data ? 'cards' : undefined,
    offline:!online && savedAt ? {savedAt:new Date(savedAt).toISOString(),waiting:projected.count} : undefined,
    cards:session ? {name:cards[0].origin === 'claude' ? 'Claude' : cards[0].origin === 'chatgpt' ? 'ChatGPT' : 'An assistant',
      count:pile.length, day:dateOf(cards[0].createdAt,zone),session} : undefined,
    due:upcoming && {title:upcoming.title,date:upcoming.due!,left:future?.parts?.filter(p => !p.done).length,
      total:future?.parts?.length, href:'/?view=thing&kind=task&id=' + encodeURIComponent(upcoming.id!)},
    timer:timed && entry ? {key:activeKey,seconds:timed.seconds,end:timed.endsAt ?? undefined,
      minutes:timed.mode === 'remaining' ? entry.config?.focus_minutes ?? 25 : undefined,paused:entry.status === 'paused'} : undefined,
    exam:nextExam && {subject:nextExam.title.replace(/ exam$/i,''),date:dateOf(nextExam.starts_at!,zone),at:nextExam.starts_at!},
    week:week.data?.daily, subjects:week.data?.parts.map(p => ({minutes:p.minutes,
      name:projects.find(project => project.subject.id === p.id)?.subject.name ?? 'Other'})),
    held,old:oldTasks.length,windowLeft,free:beforePhoneBusy(phoneBusy.data,now),rest:rests,examCards,examMinutes:examMinutes??undefined,
    capacity:capacity.data?.[day] ?? (currentPlan?.capacityMinutes||undefined),
    firstStep,intention:currentPlan?.intention,examStep:nextCode&&items.find(item=>item.title===firstStep)?.key,
    behind:examProject?.stageProgress?.reduce((n,step)=>n+step.overdue,0)??0,
    bedtime:typeof bedtime==='string'?bedtime:undefined,
    targets:targetRows({focus:data?.logged ?? 0,focusGoal:settings.data?.planning?.daily_minimum_minutes ?? 20,
      answered:data?.answered ?? 0,reviewsDue:due,practiceDone:practice.done,practiceDue:practice.due.length}),
    question:question && {title:question.title,reason:question.detail ?? '',count:needs.filter(r => r.kind === 'approval').length + pending.length,
      href:'/proposals?view=approval-rules'},
    reading:drive && stopped !== drive.item.id ? {name:settings.data?.connectorLastClient === 'chatgpt' ? 'ChatGPT' : 'Claude',progress:stopError === drive.item.id ? 'It didn’t stop. Try again.' : drive.title} : undefined,
  };

  const retry = () => {
    void client.invalidateQueries({queryKey:['home']});
    if (settings.isError) void settings.refetch();
    focus.refresh();
  };
  const records = {tasks,blocks,bills:home.data?.life?.needsYou?.bills ?? []};
  const latest = useRef({facts,records,retry,online,queued});
  latest.current = {facts,records,retry,online,queued};
  const ticks = useMemo(() => makeTicks({open:go,read:()=>dayThings(latest.current.facts),
    refresh:()=>{if(latest.current.online)latest.current.retry();},
    write:item=>latest.current.online?writeTick(item,latest.current.records):writeWaitingTick(item,latest.current.queued.owner),
    hold:(item,index)=>{
      const next={item,index};
      hold(next);
      return ()=>hold(prior=>prior===next?undefined:prior);
    },
    set:(item,complete)=>{
      if(!latest.current.online)return;
      patch(existing=>({...existing,[item.key]:{item,complete,time:Date.now()}}));
      setLast(complete ? {title:item.step ? 'Step ' + item.step : item.title,at:Date.now()} : undefined);
    },
  }), [go]);
  const busy = useRef(false);
  async function start(item: Thing) {
    if (busy.current) return;
    const block = item.kind === 'block' && blocks.find(value=>value.id === item.id);
    if (!block || block.kind !== 'study') return go(item.open);
    const current = todayActionScope();
    busy.current = true;
    try {
      const next = await startBlock(day,zone,block);
      if (current()) { focus.remember(next); void go('/focus'); }
    } catch { if (current()) { done({title:'This changed on another device.',fault:true}); retry(); } }
    finally { busy.current = false; }
  }
  async function mutate(write:()=>Promise<(() => Promise<void>)|void>, title:string) {
    if (busy.current) return;
    const current = todayActionScope();
    busy.current = true;
    const failure = () => { if (current()) {retry();done({title:'This changed on another device.',fault:true});} };
    try {
      const undo = await write();
      if (current()) {
        retry();
        done({title,onUndo:undo ? () => { if (current()) void undo().then(retry,failure); } : undefined});
      }
    } catch { failure(); }
    finally { busy.current=false; }
  }
  async function move(items:readonly Thing[],tomorrowOnly=false){
    if(busy.current)return;
    const current=todayActionScope();
    const failure=()=>{if(current()){retry();done({title:'This changed on another device.',fault:true});}};
    busy.current=true;
    try {
      const saved=await moveWithRoom(items,records,day,zone,undefined,tomorrowOnly);
      if(!current())return;
      retry();
      done({title:saved.moved+' moved to '+(saved.date===tomorrow?'tomorrow':weekday(saved.date)),
        detail:tomorrowOnly?undefined:weekday(day)+' keeps three things',
        onUndo:()=>{if(current())void saved.undo().then(retry,failure);}});
    } catch {failure();} finally {busy.current=false;}
  }
  const actions: DayActions = {go:href=>{
      if(href==='/?view=lines&filter=offline'&&!online&&openBar())return;
      void go(href);
    }, retry, start, tick:ticks.tick,
    resolve:here=>{
      if(!conflict||busy.current||scope!==recentSession())return;
      busy.current=true;
      void conflict.choose(here).then(()=>{
        if(scope===recentSession()){retry();void client.invalidateQueries({queryKey:['tasks']});}
      },()=>{
        if(scope===recentSession()){retry();done({title:'This changed on another device.',fault:true});}
      }).finally(()=>{busy.current=false;});
    },
    move:items=>{void move(items);},
    defer:(item,toTomorrow)=>{
      if(toTomorrow){void move([item],true);return;}
      if(!item.id||!deferKey||scope!==recentSession())return;
      try{
        const undo=deferTask(localStorage,deferKey,day,item.id);
        refreshDevice(v=>v+1);
        done({title:'Not today',detail:'It comes back tomorrow',onUndo:()=>{
          if(scope===recentSession()){undo();refreshDevice(v=>v+1);}
        }});
      } catch {done({title:'This device couldn’t save that.',fault:true});}
    },
    old:action=>{
      if(scope!==recentSession()||!oldKey)return;
      const dismiss=(rows:readonly TaskRecord[])=>{
        if(scope!==recentSession())return;
        dismissOldTasks(localStorage,oldKey,rows);
        refreshDevice(v=>v+1);
      };
      if(action==='clear'){
        const current=todayActionScope();
        void mutate(async()=>{
          const result=await clearOldTaskDates(getTaskApi(),oldTasks,current);
          if(!result.cleared.length)throw Error('No date changed.');
          dismiss(result.cleared.map(r=>r.task));
          return async()=>{if(await result.undo()!==result.cleared.length)throw Error('A date changed.');};
        },oldWords(oldTasks.length)!.receipt);
      } else {
        dismiss(oldTasks);
        if(action==='look')void go('/tasks?view=late');
      }
    },
    keep:()=>{ if (online || demo) decisions.decide(pile,'approve'); },
    thought:(item,tomorrow)=>void mutate(()=>sendThought(item,tomorrow,now,zone),tomorrow ? 'Goes to tomorrow' : 'Dropped'),
    reopen:()=>{ if (currentPlan) void mutate(async()=>{await getDayPlanApi().reopenPlan(currentPlan.id,currentPlan.version);},
      weekday(currentPlan.planDate) + ' is open again'); },
    yesterday:bring=>{ if (old) void mutate(()=>finishYesterday({date:previousDay,plan:old.plan,ends,zone,blocks,now},bring),
      bring ? 'Brought to today' : 'Let go'); },
    stop:()=>{
      if (!drive) return;
      const current = todayActionScope();
      stop(drive.item.id);
      void stopTodayDrive(drive.item).then(()=>{if(current()) retry();},()=> {
        if (!current()) return;
        stop(undefined);stopFailed(drive.item.id);
      });
    },
    toggle:async()=>{
      if (!entry || busy.current) return;
      busy.current = true;
      try {
        if(focus.local){
          const {toggleLocal}=await import('../../../actions/localTimer');
          await toggleLocal(entry);
          return;
        }
        const study = getStudyApi(), fresh = await study.activeStudyEntry();
        if (!fresh || fresh.id !== entry.id) throw Error('Session changed');
        const changed = fresh.status === 'paused' ? await study.resumeStudyEntry(fresh.id,fresh.version) :
          await study.pauseStudyEntry(fresh.id,fresh.version);
        focus.remember(changed.record);
      } catch { done({title:'This changed on another device.',fault:true}); retry(); }
      finally { busy.current = false; }
    },
  };
  async function quick() {
    if (busy.current) return;
    busy.current = true;
    const current = todayActionScope();
    try {
      const study = getStudyApi();
      if (await study.activeStudyEntry()) { void go('/focus'); return; }
      const next = await study.startStudyEntry({source:'timer',intent:'Focused study'});
      if (current()) { focus.remember(next.record); void go('/focus'); }
    } catch { if (current()) done({title:'The timer didn’t start. Try again.',fault:true}); }
    finally { busy.current = false; }
  }
  const bill=records.bills.find(row=>row.id===items.find(item=>item.kind==='bill')?.id);
  const showAmounts=moneyEnabled&&!locked&&!facts.hidden&&!facts.blurAmounts;
  const morning={due,moneyOn:moneyEnabled,billMinor:showAmounts?bill?.amountMinor:undefined,
    safe:showAmounts&&money?.safeToSpend&&!['missing','stale'].includes(money.safeToSpend.grade)?
      money.safeToSpend.value??undefined:undefined,
    firstHref:examProject&&firstStep?'/p/'+encodeURIComponent(examProject.slug):undefined};
  const possibleFirst=ready&&!home.data?.projects.length&&!blocks.length&&!tasks.length&&!due&&!data?.answered&&
    !entry&&!facts.closed&&!facts.rest&&!facts.cards&&!facts.question&&!facts.reading;
  const started=useQuery({...options,enabled:possibleFirst,queryKey:[...key,'has-work'],queryFn:async()=>{
    const [cards,anyTask]=await Promise.all([getApi().searchCardsPage({query:''}),
      getTaskApi().listTasks({status:['backlog','in_progress','completed','cancelled'],limit:1})]);
    return !!cards.rows.length||anyTask.total>0;
  }});
  return {facts,actions,blank:phase === 'blank',records,plan:plan.data,entry,quick,morning,
    firstDay:possibleFirst&&started.data===false,starting:possibleFirst&&started.isPending,
    ready:ready&&plan.isSuccess&&!entry&&!home.data?.resume?.sessionNumber};

}
