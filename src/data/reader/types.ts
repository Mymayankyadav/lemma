import type {Json} from '../live/database.types';

export type ReaderLayer = 'original' | 'explained' | 'crash';
export type ReaderGeneratedLayer = Exclude<ReaderLayer, 'original'>;
export type ReaderSectionKind =
  | 'part' | 'chapter' | 'section' | 'subsection' | 'theorem' | 'definition' | 'lemma'
  | 'proposition' | 'corollary' | 'proof' | 'example' | 'exercise' | 'remark' | 'figure' | 'equation' | 'other';
export type ReaderAuthor = 'claude' | 'owner';
export type ReaderMarkKind = 'highlight' | 'bookmark' | 'note';
export type ReaderColour = 'yellow' | 'pink' | 'green' | 'blue';
export type ReaderProgressStatus = 'unread' | 'reading' | 'skimmed' | 'done' | 'skipped';
export type ReaderPlanGoal = 'exam' | 'skim';
export type ReaderPlanBlockState = 'todo' | 'doing' | 'done' | 'skipped';
export type ReaderTurnState = 'waiting' | 'claimed' | 'answered' | 'cancelled';

type Quote = {exact: string; prefix: string; suffix: string; page?: number};
/** Offsets are zero-based Unicode character positions, with an exclusive end. */
export type ReaderQuoteAnchor = Quote & ({start?: never; end?: never} | {start: number; end: number});
export type ReaderRef = {kind: 'page'; page: number} | {kind: 'section'; section_id: string};
export type ReaderMinutes = Partial<Record<ReaderLayer, number>>;
export type ReaderFigureSpec = Record<string, Json | undefined>;

export interface ReaderBook {
  source_id: string;
  project_id: string;
  title: string;
  page_count: number | null;
  structure_version: number;
}

export interface ReaderSectionInput {
  id: string;
  parent_id?: string | null;
  ord: number;
  kind: ReaderSectionKind;
  label?: string | null;
  title: string;
  page_from?: number | null;
  page_to?: number | null;
  anchor?: string | null;
  body?: string;
  words?: number;
  minutes?: ReaderMinutes;
}
export type ReaderSection = Required<ReaderSectionInput> & {
  source_id: string;
  structure_version: number;
  active: boolean;
};

interface ReaderRecord {
  id: string;
  source_id: string;
  version: number;
}

export interface ReaderLayerRecord extends ReaderRecord {
  section_id: string;
  layer: ReaderGeneratedLayer;
  body: string;
  refs: ReaderRef[];
  author: ReaderAuthor;
  handoff_id: string | null;
  stale: boolean;
  /** A cleared record retains its version. Set at that version to write it again. */
  cleared: boolean;
}

export interface ReaderMark extends ReaderRecord {
  section_id: string;
  kind: ReaderMarkKind;
  layer: ReaderLayer;
  colour: ReaderColour | null;
  anchor: ReaderQuoteAnchor;
  note: string | null;
}

export interface ReaderPosition extends ReaderRecord {
  section_id: string;
  layer: ReaderLayer;
  anchor: ReaderQuoteAnchor | null;
}

export interface ReaderProgress extends ReaderRecord {
  section_id: string;
  layer: ReaderLayer;
  status: ReaderProgressStatus;
  seconds_read: number;
}

export interface ReaderFigure extends ReaderRecord {
  section_id: string;
  anchor: ReaderQuoteAnchor;
  spec: ReaderFigureSpec;
  caption: string;
  author: ReaderAuthor;
}

interface ReaderPrompt {
  id: string;
  prompt: string;
  explanation: string;
  anchor: ReaderQuoteAnchor;
}
export type ReaderQuestion = ReaderPrompt & (
  | {kind: 'mcq'; options: string[]; answer: string}
  | {kind: 'msq'; options: string[]; answer: string[]}
  | {kind: 'short'; options: string[]; answer: string}
);
type CheckScope =
  | {section_id: string; plan_id?: null; block_id?: null}
  | {section_id?: null; plan_id: string; block_id: string};
export type ReaderCheck = ReaderRecord & Required<CheckScope> & {questions: ReaderQuestion[]};

export interface ReaderCheckAnswer extends ReaderRecord {
  check_id: string;
  question_id: string;
  answer: string | string[];
}

export interface ReaderPlanBlock {
  id: string;
  title: string;
  section_ids: string[];
  minutes: number;
  state: ReaderPlanBlockState;
  check_id?: string | null;
  read_sections?: {section_id: string; layer: ReaderLayer}[];
}
export interface ReaderPlan extends ReaderRecord {
  goal: ReaderPlanGoal;
  ends_at: string;
  minutes: number;
  blocks: ReaderPlanBlock[];
  exam_id: string | null;
}

export interface ReaderTurn extends ReaderRecord {
  section_id: string;
  layer: ReaderLayer;
  anchor: ReaderQuoteAnchor;
  question: string;
  state: ReaderTurnState;
  answer: string | null;
  answer_refs: ReaderRef[];
  figure_id: string | null;
  check_id: string | null;
}

interface BookTarget {source_id: string}
interface IdTarget {id: string}
interface LayerTarget<L extends ReaderLayer = ReaderLayer> {section_id: string; layer: L}
type Command<Resource, Operation, Target, Patch = never, Version = number> = {
  operationId: string;
  resource: Resource;
  operation: Operation;
  target: BookTarget & Target;
  expectedVersion: Version;
} & ([Patch] extends [never] ? {patch?: never} : {patch: Patch});

type NewMark = Pick<ReaderMark, 'section_id' | 'kind' | 'layer' | 'anchor'> &
  Partial<Pick<ReaderMark, 'colour' | 'note'>>;
type NewFigure = Pick<ReaderFigure, 'section_id' | 'anchor' | 'spec'> & Partial<Pick<ReaderFigure, 'caption'>>;
type NewPlan = Pick<ReaderPlan, 'goal' | 'ends_at' | 'minutes' | 'blocks'> & Partial<Pick<ReaderPlan, 'exam_id'>>;
type NewTurn = Pick<ReaderTurn, 'section_id' | 'layer' | 'anchor' | 'question'>;
type NewCheck = CheckScope & {questions: ReaderQuestion[]};

export type ReaderCommand =
  | Command<'reader_sections', 'replace', object, {sections: ReaderSectionInput[]}>
  | Command<'reader_layers', 'set', LayerTarget<ReaderGeneratedLayer>, {body: string; refs: ReaderRef[]; structure_version: number}>
  | Command<'reader_layers', 'clear', LayerTarget<ReaderGeneratedLayer>>
  | Command<'reader_marks', 'create', Partial<IdTarget>, NewMark, 0>
  | Command<'reader_marks', 'update', IdTarget, Partial<NewMark>>
  | Command<'reader_marks', 'delete', IdTarget>
  | Command<'reader_positions', 'set', object, Pick<ReaderPosition, 'section_id' | 'layer'> & Partial<Pick<ReaderPosition, 'anchor'>>>
  | Command<'reader_progress', 'set', LayerTarget, Pick<ReaderProgress, 'status'> & Partial<Pick<ReaderProgress, 'seconds_read'>>>
  | Command<'reader_figures', 'create', Partial<IdTarget>, NewFigure, 0>
  | Command<'reader_figures', 'update', IdTarget, Partial<NewFigure>>
  | Command<'reader_figures', 'delete', IdTarget>
  | Command<'reader_checks', 'create', Partial<IdTarget>, NewCheck, 0>
  | Command<'reader_check_answers', 'answer', Pick<ReaderCheckAnswer, 'check_id' | 'question_id'>, Pick<ReaderCheckAnswer, 'answer'>>
  | Command<'reader_plans', 'create', Partial<IdTarget>, NewPlan, 0>
  | Command<'reader_plans', 'update', IdTarget, Partial<NewPlan>>
  | Command<'reader_plans', 'delete', IdTarget>
  | Command<'reader_turns', 'ask', Partial<IdTarget>, NewTurn, 0>
  | Command<'reader_turns', 'cancel', IdTarget>;

export type ReaderResource = ReaderCommand['resource'];
export type ReaderReceipt = {operationId: string} & (
  | {status: 'ok'; actionNo: number; changed: {id: string; version: number; resource?: ReaderResource}[]}
  | {status: 'conflict'; actionNo: null; changed: [];
      conflict: {reason?: string; expectedVersion?: number; currentVersion?: number; structureVersion?: number}}
);
export interface ReaderUndoReceipt {undone: number; as: number; changes: number}

export interface ReaderPageRequest {offset?: number; limit?: number}
export interface ReaderPage<T> {rows: T[]; nextOffset: number | null}
