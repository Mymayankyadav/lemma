import {formatClock} from '../../../app/v7/focus';
import {Button, Field, IconButton, KolamLine} from '../../../ui/line';
import {clock, dateOf, initial, length, number} from '../../../ui/line/words';
import {weekday} from './dayRows';
import type {Thing} from './dayThings';
import {leftWords} from './leftOver';
import {conflictWords, timerProgress, tomorrowWords} from './night';
import type {TodayProps} from './Today';

export function OpenThoughts({facts,actions}: TodayProps) {
  const thoughts = facts.openThoughts ?? [];
  const more = thoughts.length - 3;
  return <section className="ln-day-thoughts" aria-label="Open thoughts">
    {thoughts.slice(0,3).map(item => <article key={item.key}>
      <strong>{item.title}</strong>
      <div><span>{item.second}</span>
        <Button small kind="quiet" onClick={() => actions.thought?.(item,true)}>Tomorrow</Button>
        <Button small kind="outline" onClick={() => actions.thought?.(item,false)}>Drop</Button>
      </div>
    </article>)}
    {more > 0 && <Button kind="quiet" to="/today/close">{initial(number(more,{in:'sentence'}))} more</Button>}
  </section>;
}

export function ClosePrompt({facts,actions,night}: TodayProps & {night:boolean}) {
  return <div className="ln-day-close">
    <span>{tomorrowWords(facts)}</span>
    <Button kind={night ? 'gold' : 'outline'} onClick={() => actions.go('/today/close')}>Close the day</Button>
  </div>;
}

export function ClosedDay({facts,actions}: TodayProps) {
  return <>
    <section className="ln-day-tomorrow">
      <h2>Tomorrow</h2>
      <div className="ln-day-rows">{facts.tomorrow?.slice(0,3).map(item =>
        <button type="button" key={item.key} onClick={() => actions.go(item.href ?? '/calendar?view=day&date=' + dateOf(item.at!,facts.zone))}>
          <strong>{item.at ? clock(item.at,facts) : ''}</strong><span>{item.title}</span>
          <small>{item.minutes ? length(item.minutes) : ''}</small>
        </button>)}</div>
    </section>
    <button type="button" className="ln-day-reopen" onClick={actions.reopen}>Open the day again</button>
  </>;
}

export function Yesterday({facts,actions}: TodayProps) {
  const date = new Date(dateOf(facts.now,facts.zone));
  date.setUTCDate(date.getUTCDate()-1);
  const words = leftWords(facts.missed ?? [], weekday(date.toISOString().slice(0,10)));
  if (!words) return null;
  return <Field colour="tint" className="ln-day-yesterday">
    <strong>{words.title}</strong><span>{words.sub}</span>
    <div><Button small onClick={() => actions.yesterday?.(true)}>Bring them along</Button>
      <Button small kind="outline" onClick={() => actions.yesterday?.(false)}>Let them go</Button></div>
  </Field>;
}

export function Timer({facts,actions,item}: TodayProps & {item:Thing}) {
  const timer = facts.timer!;
  const meter = timerProgress(timer);
  return <Field colour="brick" className="ln-day-timer" label={timer.paused ? 'Focus is paused' : 'Focus is running'}>
    <header><strong>{item.title}</strong>{item.step && <span>Step {item.step} of {item.steps}</span>}</header>
    <div><time data-paused={timer.paused || undefined}>{formatClock(timer.seconds)}</time>
      <IconButton label={timer.paused ? 'Go on' : 'Pause'} icon={timer.paused ? 'play' : 'pause'} onClick={actions.toggle}/>
      <IconButton label="Back to focus" icon="expand" onClick={() => actions.go('/focus')}/>
    </div>
    {meter && <KolamLine shape="row" rows={1} total={meter.total} done={meter.done} unit={350/meter.total} stroke={2} dot={1.7}
      width={356} height={20} label={meter.done + ' of ' + meter.total + (meter.total === timer.minutes ? ' minutes' : ' intervals')}/>}
  </Field>;
}

export function WaitingField({facts,actions}: TodayProps) {
  const {question,reading,conflict} = facts;
  const changes = conflict && conflictWords(conflict, facts.items.find(item=>item.key === conflict.key)?.title ?? 'event', facts);
  if (changes) return <section className="ln-day-conflict">
    <strong>{changes.title}</strong><span>{changes.sub}</span>
    <div><Button small onClick={() => actions.resolve?.(true)}>{changes.here}</Button>
      <Button small kind="outline" onClick={() => actions.resolve?.(false)}>{changes.there}</Button></div>
  </section>;
  if (question) {
    const more = question.count - 1;
    const answer = () => actions.go(question.href ?? '/proposals');
    return <Field colour="hibiscus" className="ln-day-band">
      <button type="button" onClick={answer}><strong>{question.title}</strong>
        <span>{question.reason + (more > 0 ? ' ' + (more === 1 ? 'One' : more) + ' more can wait.' : '')}</span>
      </button>
      <Button small onClick={answer}>Answer</Button>
    </Field>;
  }
  if (!reading || facts.pageAside) return null;
  return <Field colour="marigold" className="ln-day-band">
    <button type="button" onClick={() => actions.go(reading.href ?? '/life/workflows')}>
      <strong>{reading.name + ' ' + (reading.work ?? 'is reading for you')}</strong>
      <span>{Array.from(reading.progress).slice(0,40).join('')}</span>
    </button>
    <Button small onClick={actions.stop}>Stop</Button>
  </Field>;
}
