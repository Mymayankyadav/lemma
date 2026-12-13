import type {Database, Json} from './live/database.types';

type Row = Database['public']['Views']['approval_inbox']['Row'];
type Preview<F extends Row['family'], K extends string = string> = {
  family: F;
  kind: K;
  id: string;
};
export type ApprovalInboxPreview =
  | (Preview<'study'> & {project_id: string; payload: Json})
  | (Preview<'money'> & {patch: Json; effects: string[]; citations: Json; version: number})
  | (Preview<'life'> & {payload: Json})
  | (Preview<'access'> & {scope: string; client_label: string; requested_seconds: number})
  | (Preview<'browser', 'site_access'> & {
      site_request_id: string; origin: string; access_level: string;
      reason: string | null; on_phone: boolean;
    });

export type ApprovalInboxRow = {
  [F in Row['family']]: Omit<Row, 'family' | 'request_id' | 'preview'> & {
    family: F;
    request_id: `${F}:${string}`;
    preview: Extract<ApprovalInboxPreview, {family: F}>;
  };
}[Row['family']];
