/** A line describes proposed values only. Data adapters load at the time of the check or the change. */
/** Runs: changes nothing. One yes: a change with Undo. Own yes: asked for alone. Never: Lemma does not do it. */
export type ActionClass = 'runs' | 'one-yes' | 'own-yes' | 'never';
/** `tested`: a unit test runs the action, takes it back and finds the state from before. Everything else is `none`. */
export type UndoState = 'tested' | 'none';
/** Where the words go. `account`: the owner's own Lemma. `web`: another site. */
export type Leaves = 'nothing' | 'account' | 'web';
export type Area = 'open' | 'search' | 'notes' | 'tasks' | 'calendar' | 'timer' | 'study' | 'money' | 'goals' | 'lemma';

/** Names that the bar already holds in memory. The reader never loads them. */
export interface KnownPath {id: string; slug: string; title: string; subject?: string | null; subjectId?: string | null;
  steps?: readonly {code: string; title: string; id?: string; now?: boolean}[]}
export interface KnownTask {id: string; title: string; version: number; due?: string | null}
export interface KnownBlock {id: string; title: string; startsAt: string; endsAt: string; version: number}
export interface KnownGoal {id: string; title: string; /** The manual check-in of the goal, when it has one. */ alias?: string | null}
export interface KnownAccount {id: string; label: string; kind: string; mask?: string | null; version?: number; balanceMinor?:number}
export interface KnownCategory {id: string; label: string; kind?: 'income' | 'expense'}
export interface KnownBill {id: string; label: string; dueOn: string; amountMinor?: number; version: number}
export interface KnownSupply {id: string; label: string}
export interface KnownPerson {id: string; name: string}
export interface KnownNames {
  lastChange?:import('./undoLast').LastChange|null;
  money?: {enabled:boolean; locked:boolean; supplies?:boolean; usualAccount?:string; hidden?:boolean};
  timer?: {id:string; version:number; status:'running'|'paused'; title:string} | null;
  paths?: readonly KnownPath[]; tasks?: readonly KnownTask[]; blocks?: readonly KnownBlock[]; goals?: readonly KnownGoal[];
  places?: readonly PlaceValue[]; shops?: readonly string[];
  accounts?: readonly KnownAccount[]; categories?: readonly KnownCategory[]; bills?: readonly KnownBill[];
  supplies?: readonly KnownSupply[]; people?: readonly KnownPerson[];
}
export type LineSource = 'typed' | 'pasted' | 'said' | 'shared';
export interface ReadInput {
  page: string;
  known: KnownNames;
  clock: Date | string | number;
  zone: string;
  source: LineSource;
}
export interface Mark {field: string; start: number; end: number}
export interface Choice {
  field: string; label: string; value: unknown;
  /** A bare hour or a relative time is interpreted against the chosen item. */
  timing?: {date: string; time: string | null};
}
export type KnownKind = keyof KnownNames;

export interface PathValue {id: string; slug: string; title: string; subjectId: string | null; step: {code: string; title: string; id: string | null} | null}
export interface PlaceValue {to: string; title: string}
/** The values a line can hold, by the name of their slot. */
export interface SlotValues {
  amount: number;
  minutes: number;
  /** Civil day, YYYY-MM-DD, in the owner's zone. */
  date: string;
  /** Wall clock, HH:MM, in the owner's zone. */
  time: string;
  path: PathValue;
  task: KnownTask;
  block: KnownBlock;
  goal: KnownGoal;
  account: KnownAccount;
  bill: KnownBill;
  supply: KnownSupply;
  place: PlaceValue;
  quantity: string;
  priority: 'low' | 'high';
  mode: 'day' | 'night' | 'auto';
  size: number | 'bigger' | 'smaller';
  url: string;
}
export type SlotName = keyof SlotValues;
/** `past` and `future` pick the side for words such as Friday or kal. */
export type Tense = 'past' | 'future';

export interface ReadContext {page: string; now: Date; zone: string; /** The owner's civil day and wall clock. */ today: string; clock: string; known: KnownNames}
/** What the reader hands to an action: at most one value for each slot, and the words nothing else used. */
export interface Found {
  beforeTime?: boolean;
  values: Partial<SlotValues>;
  /** The part of the line that is left as a title, a note or a query, in the owner's own spelling. */
  text: string;
  /** Slots whose word came from the owner. The others hold a default. */
  said: ReadonlySet<SlotName>;
  /** The cue that led here, lower case, or '' when only values did. */
  cue: string;
}
export interface Cue {
  /** Lower-case words. `^` in front: only at the start. `$` at the end: only at the end. */
  words: string;
  /** How strongly the words point here, 0 to 1. */
  weight: number;
  /** The words stay in the title: "call home", "submit the form". */
  keep?: true;
  /** The cue already decides a value: "dark mode". */
  gives?: Partial<SlotValues>;
}
export type SlotUse = 'needs' | 'takes';
export interface Reads<V extends object> {
  cues: readonly Cue[];
  /** How sure the values alone make it, with no cue. Leave out when a cue is required. */
  bare?: number;
  /** Values that must be in the line for the reading to count, when there is no cue. */
  bareNeeds?: readonly SlotName[];
  slots: Partial<Record<SlotName, SlotUse>>;
  tense?: Tense;
  /** What happens to the words that nothing used. `none`: such words count against this reading. */
  text?: 'needs' | 'takes' | 'none';
  /** One typed value object, or null when the values do not fit. `assumed` names the fields that are a default. */
  make: (found: Found, context: ReadContext) => {values: Partial<V>; assumed?: readonly (keyof V & string)[]; surer?: number} | null;
}
export interface Need<V extends object> {field: keyof V & string; slot: SlotName | 'text'; ask: string}

export type Yes = 'none' | 'one' | 'own';
/** The same navigation and refresh calls the search commands already use. */
export interface ActionContext {
  getLocation: () => string;
  navigate: (to: string, options?: {replace?: boolean; state?: Record<string, unknown>}) => void;
  invalidate?: (keys: readonly string[]) => void;
  zone: string;
  now?: () => Date;
  /** Opens a web address. The bar passes its own way to open pages. */
  showAnswer?: (question:import('./questions').Question)=>void;
  openAddress?: (url: string) => Promise<void> | void;
  /** Money is locked or switched off: no Money action may read or write. */
  moneyLocked?: boolean;
  moneyHidden?: boolean;
  online?: boolean;
  /** A destructive request needs its own explicit button, and deletion also needs the named confirmation. */
  confirmed?: boolean;
  deleteConfirmed?: boolean;
  current?: () => boolean;
  operationId?: string;
  /** Replay uses the original event time and study association, never a new running timer. */
  waited?: {at:number;studyEntryId?:string|null};
  queue?: (part: import('./index').Part, id:string) => Promise<Done>;
  private?: boolean;
  text?: string;
}
export type RunContext = ActionContext & {operationId: string; assertCurrent: () => void};
export type Check = {ok: true; /** Something to know first, for example a clash. */ note?: string} | {ok: false; why: Stop; says: string};
export type Stop = 'missing' | 'changed' | 'gone' | 'busy' | 'locked' | 'offline' | 'private' | 'not-allowed';
export interface Done {
  message: string;
  detail?: string;
  actionNo?: number | null;
  undo: (() => Promise<void>) | null;
  /** A combined change must refuse stale restores before undoing any part. */
  preflight?: () => Promise<void>;
  /** A timed Money receipt becomes an Open link at this absolute deadline. */
  undoUntil?: number;
  open?: () => void;
  /** Rows for a search. */
  found?: readonly unknown[];
}

export interface Parsed<V extends object> {
  values: Partial<V>;
  sure?: number;
  marks?: Mark[];
  choices?: Choice[];
  assumed?: string[];
  asks?: string[];
}
export interface ActionSpec<V extends object> {
  parse?: (line:string, c:ReadContext) => Parsed<V> | null;
  /** Plain name for a list of what the bar understands. */
  name: string;
  area: Area;
  /** Lines that lead here, as examples. */
  says: readonly string[];
  class: Exclude<ActionClass, 'never'>;
  undo: UndoState;
  leaves: Leaves;
  offline: 'works' | 'waits' | 'needs';
  /** Which names it must know before it can read a line in full. */
  knows: readonly KnownKind[];
  reads: Reads<V>;
  needs: readonly Need<V>[];
  /** The button. It names the result. */
  button: (values: V) => string;
  /** One line of what will be there afterwards. */
  tells: (values: V, context: Pick<ReadContext, 'today'>) => string;
  /** The one thing it changes. Two steps that change the same thing have no shared Undo. */
  touches: (values: V) => string | null;
  /** Reads the current state. It never writes. */
  check: (values: V, context: RunContext) => Promise<Check>;
  run: (values: V, context: RunContext) => Promise<Done>;
}
export function defineAction<V extends object>(spec: ActionSpec<V>): ActionSpec<V> {return spec;}

type ParsedSpec<V extends object> = Omit<ActionSpec<V>, 'reads'|'needs'|'knows'> &
  Pick<Partial<ActionSpec<V>>, 'needs'|'knows'> & Required<Pick<ActionSpec<V>, 'parse'>>;
export function parsedAction<V extends object>(spec: ParsedSpec<V>): ActionSpec<V> {
  return {knows:[],needs:[],reads:{cues:[],slots:{},make:() => null}, ...spec};
}
