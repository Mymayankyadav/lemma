import type {ReactNode} from 'react';
import {Activity, AlarmClock, CalendarClock, CalendarPlus, Check, CircleDot, Clock3, FileText, Globe, ListPlus, Mail, Package} from 'lucide-react';
import {mailRuleKind} from '../../data/life/feed';
import {lifeActionDraft, type LifeActionDraft} from '../../data/life/prefill';
import {formatDateTime, formatShortDate, formatTimeLeft} from '../../lib/format';
import {chatLink} from '../../lib/chat';
import {LifeActionRow} from './LifeActionRow';
import type {LifeActions, LifeActionTarget} from './LifeActions';
import {LifeStatus} from './LifeStates';
import {LifeWorkspaceLink} from './links';
import {TodayDeliverySwitch} from './TodayDeliverySwitch';

const typeStatus = {
  deadline: {icon: AlarmClock, label: 'Deadline', tone: 'attention'},
  seminar: {icon: CalendarClock, label: 'Seminar', tone: 'neutral'},
  delivery: {icon: Package, label: 'Delivery', tone: 'positive'},
  order: {icon: Package, label: 'Order', tone: 'neutral'},
  mail: {icon: Mail, label: 'Mail', tone: 'neutral'},
  web: {icon: Globe, label: 'Web', tone: 'neutral'},
  note: {icon: FileText, label: 'Note', tone: 'neutral'},
  notification: {icon: Activity, label: 'Notification', tone: 'neutral'},
} as const;

export function LifeItemRow({item, zone, offline, actions, onOpen, compact = false, aiPreview}: {
  item: LifeActionTarget;
  zone: string;
  offline: boolean;
  actions: LifeActions;
  onOpen: () => void;
  compact?: boolean;
  aiPreview?: ReactNode;
}) {
  const kind = item.kind === 'mail' ? item.row.mail_kind ?? item.row.activity?.kind ?? 'mail' : item.row.kind;
  const {icon: Icon, label, tone} = typeStatus[kind];
  const title = item.kind === 'mail' ? item.row.subject : item.row.title;
  const kindStatus = <LifeStatus icon={Icon} tone={tone}>{label}</LifeStatus>;
  const byline = item.kind === 'mail'
    ? [item.row.sender || item.row.source?.label, dateLabel(item.row.received_at, zone)].filter(Boolean).join(' · ')
    : [item.row.source?.label, item.row.summary].filter(Boolean).join(' · ');
  const mail = item.kind === 'mail' ? item.row : null;
  const tag = mail && mailRuleKind(mail);
  const compactContent = compact && mail ? <>
    <span className="life-mail-byline">
      <span className="life-mail-sender">{mail.unread && <span className="life-mail-unread" role="img" aria-label="Unread"/>}
        {mail.sender || mail.source?.label || 'Unknown sender'}</span>
      <time dateTime={mail.received_at}>{dateLabel(mail.received_at, zone)}</time>
    </span>
    <span className="life-mail-subject"><span>{title}</span>
      {aiPreview===undefined && tag && <span className="life-mail-tag" data-origin="rule">{typeStatus[tag].label}</span>}
    </span>
    {mail.snippet && <span className="life-mail-summary">{mail.snippet}</span>}
    {aiPreview}
  </> : undefined;
  return <LifeActionRow compact={compactContent} title={title} disabled={offline} onOpen={onOpen} leading={<Icon size={18}/>}
    subtitle={<span className="life-v8-row-meta">
      {byline && <span>{byline}</span>}
      {item.kind === 'mail' && item.row.unread ? <span className="life-v8-mail-statuses">
        {kindStatus}<LifeStatus icon={CircleDot} tone="attention">Unread</LifeStatus>
      </span> : kindStatus}
      {aiPreview}
    </span>}
    onDone={() => actions.perform(item, {type: 'done'})}
    onDismiss={() => actions.perform(item, {type: 'dismiss'})}
    onSnooze={() => actions.choose(item, 'snooze')}
    onTask={() => actions.choose(item, 'task')}
    onCalendar={() => actions.choose(item, 'calendar')}/>;
}

function dateLabel(instant: string, zone: string) {
  return Number.isFinite(Date.parse(instant)) ? formatDateTime(instant, {zone}) : '';
}

function dueLabel(draft: LifeActionDraft, zone: string) {
  if (draft.exactAt) return formatTimeLeft({kind: 'instant', at: draft.exactAt}, {zone});
  return draft.date ? formatTimeLeft({kind: 'date', date: draft.date}, {zone}) : 'Deadline';
}

function timeLabel(time: string) {
  const [hours, minutes] = time.split(':').map(Number);
  return `${hours % 12 || 12}:${String(minutes).padStart(2, '0')} ${hours >= 12 ? 'pm' : 'am'}`;
}

export function LifeItemDetail({item, zone, offline, actions}: {
  item: LifeActionTarget;
  zone: string;
  offline: boolean;
  actions: LifeActions;
}) {
  const draft = lifeActionDraft(item.row, zone);
  const activity = item.kind === 'mail' ? item.row.activity : item.row;
  const kind = item.kind === 'mail' ? item.row.mail_kind ?? activity?.kind ?? 'mail' : item.row.kind;
  const status = typeStatus[kind];
  const delivery = kind === 'delivery' || kind === 'order';
  const topic = kind === 'seminar' ? 'Seminar block' : delivery ? 'Delivery details' : kind === 'deadline' ? 'Follow-up task' : '';
  const source = item.row.source?.label;
  const mail = item.kind === 'mail' ? item.row : null;
  const byline = [draft.date ? formatShortDate(draft.date, {zone}) : mail ? dateLabel(mail.received_at, zone) : null,
    draft.time && timeLabel(draft.time), mail?.sender || source].filter(Boolean).join(' · ');
  const primary = kind === 'seminar' ? 'calendar' : 'task';
  const linkText = delivery ? 'Track order' : kind === 'seminar' ? 'Reading list' : 'Open source link';
  return <div className="life-v8-detail">
    <div className="life-v8-detail-card">
      <LifeStatus icon={status.icon} tone={status.tone}>
        {kind === 'deadline' ? dueLabel(draft, zone) : delivery && /^on the way\b/i.test(activity?.summary ?? '') ? 'On the way' : status.label}
      </LifeStatus>
      {byline && <p className="life-v8-detail-byline">{byline}</p>}
      <p className="life-data-copy">{(item.kind === 'mail' ? item.row.snippet : item.row.summary) ||
        (item.kind === 'mail' ? 'No snippet is available for this message.' : 'No additional details.')}</p>
    </div>
    {topic && <section className="life-v8-detail-section">
      <h3>{topic}</h3>
      <div className="life-v8-detail-card">
        <dl className="life-v8-values">
          {delivery ? <>
            {source && <div><dt>Source</dt><dd>{source}</dd></div>}
            {draft.date && <div><dt>Expected date</dt><dd>{formatShortDate(draft.date, {zone})}</dd></div>}
            {draft.place && <div><dt>Destination</dt><dd>{draft.place}</dd></div>}
          </> : <>
            <div><dt>Title</dt><dd>{draft.title}</dd></div>
            {draft.date && <div><dt>{kind === 'deadline' ? 'Due date' : 'Starts'}</dt>
              <dd>{formatShortDate(draft.date, {zone})}{draft.time && ' · ' + timeLabel(draft.time)}</dd></div>}
            {draft.place && <div><dt>{kind === 'seminar' ? 'Location' : 'Place'}</dt><dd>{draft.place}</dd></div>}
          </>}
        </dl>
        {delivery ? draft.link && <LifeWorkspaceLink url={draft.link} className="life-v8-detail-link">{linkText}</LifeWorkspaceLink> :
          <button type="button" className="v8-control v8-action-button v8-primary" disabled={offline}
            onClick={() => actions.choose(item, primary)}>
            {primary === 'calendar' ? <><CalendarPlus size={18} aria-hidden="true"/>Add to calendar</>
              : <><ListPlus size={18} aria-hidden="true"/>Add as task</>}
          </button>}
        {delivery && <TodayDeliverySwitch key={`${item.kind}:${item.row.id}`} row={{kind: item.kind, id: item.row.id}} offline={offline}/>}
      </div>
    </section>}
    {draft.link && !delivery && <LifeWorkspaceLink url={draft.link} className="life-v8-detail-link">{linkText}</LifeWorkspaceLink>}
    {!topic && <div className="life-v8-detail-actions">
      <button type="button" className="v8-control v8-action-button" disabled={offline} onClick={() => actions.choose(item, 'task')}>
        <ListPlus size={18} aria-hidden="true"/>Add as task
      </button>
      <button type="button" className="v8-control v8-action-button" disabled={offline} onClick={() => actions.choose(item, 'calendar')}>
        <CalendarPlus size={18} aria-hidden="true"/>Add to calendar
      </button>
    </div>}
    <div className={`life-v8-detail-actions${mail && kind === 'deadline' ? ' life-v8-detail-footer' : ''}`}>
      <button type="button" className="v8-control v8-action-button" disabled={offline} onClick={() => actions.perform(item, {type: 'done'})}>
        <Check size={18} aria-hidden="true"/>Done
      </button>
      <button type="button" className="v8-control v8-action-button" disabled={offline} onClick={() => actions.choose(item, 'snooze')}>
        <Clock3 size={18} aria-hidden="true"/>Snooze
      </button>
      {mail && <a className="v8-control v8-action-button" target="_blank" rel="noopener noreferrer"
        href={chatLink('claude', 'Help me decide how to follow up on a message. Ask me to share the relevant details.')}>Ask Claude</a>}
    </div>
  </div>;
}
