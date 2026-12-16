import type {Database, Json} from './live/database.types';

type Row = Database['public']['Views']['approval_inbox']['Row'];
type Preview<F extends Row['family'], K extends string = string> = {
  family: F;
  kind: K;
  id: string;
};
/** New kinds live in an additive sidecar (request ids start with ai:) so the old kind CHECKs stay closed. */
export type AiRequestKind = 'spending' | 'clarify' | 'tag' | 'watch';
export type ApprovalRequestId = `${'study' | 'money' | 'life' | 'ai' | 'access' | 'browser' | 'drive_request'}:${string}`;
/** Where an applied request came from: the owner, a rule (policy:<id>) or the AI on the owner's word. */
export type ApprovalDecidedBy = 'owner' | 'ai_on_request' | `policy:${string}`;
type AiPreview<F extends 'study' | 'money' | 'life'> = F extends F ? Preview<F, AiRequestKind> & {payload: Json; answer: Json | null} : never;
/** Owner-scoped ledger facts and the proposed category labels, resolved by approval_inbox. */
export type MoneyCategoryTransaction = {
  entry_no: number | null;
  merchant: string;
  value_on: string | null;
  amount_minor: number | null;
  currency: string | null;
  categories: {label: string | null; amount_minor: number | null}[];
};
export type ApprovalInboxPreview =
  | AiPreview<'study' | 'money' | 'life'>
  | (Preview<'study'> & {project_id: string; payload: Json})
  | (Preview<'money'> & {patch: Json; effects: string[]; citations: Json; version: number; transactions?: MoneyCategoryTransaction[]})
  | (Preview<'life'> & {payload: Json})
  | (Preview<'access'> & {scope: string; client_label: string; requested_seconds: number})
  | (Preview<'drive_request', 'drive_request'> & {
      task: string; revision: number; digest: string; action: 'open_phone';
    })
  | (Preview<'browser', 'site_access'> & {
      site_request_id: string; origin: string; access_level: string;
      reason: string | null; on_phone: boolean;
    });

export type ApprovalInboxRow = {
  [F in Row['family']]: Omit<Row, 'family' | 'request_id' | 'preview'> & {
    family: F;
    request_id: F extends 'drive_request' ? `drive_request:${string}:${number}` : `${F | 'ai'}:${string}`;
    preview: Extract<ApprovalInboxPreview, {family: F}>;
    captureSource?: {createdAt:string;files:{mime:string}[]};
    currentCard?: {front:string;back:string;type:string};
  };
}[Row['family']];
