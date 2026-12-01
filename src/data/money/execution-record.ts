import { minor } from './value';

export const executionStatuses = ['prepared', 'handed_off', 'awaiting_evidence', 'observed', 'partial', 'reconciled', 'mismatch', 'expired', 'cancelled'] as const;
export type ExecutionStatus = typeof executionStatuses[number];
export type ExecutionLookup = { executionId: string } | { decisionId: string } | { planId: string };
export interface ExecutionEvidence {
  id: string; on: string; kind: 'payment' | 'trade' | 'reported';
  label?: string; amountMinor?: number | null; units?: number | null;
  source: string; grade: 'confirmed' | 'alert' | 'reported' | 'derived';
}
export interface ExecutionRecord {
  id: string; version: number; decisionId?: string | null; planId?: string | null;
  channel: 'upi_intent' | 'kite_basket' | 'manual'; status: ExecutionStatus;
  createdAt: string; expiresAt?: string | null; handedOffAt?: string | null; observedAt?: string | null;
  reconciledAt?: string | null; reference?: string | null; amountMinor?: number | null; reportedOutcome?: string | null;
  title?: string; observations?: ExecutionEvidence[];
  mismatch?: { field: string; expected: number | null; observed: number | null } | null;
}

type Row = Record<string, unknown>;
const obj = (value: unknown): Row => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {};
const text = (value: unknown) => typeof value === 'string' ? value : null;
const exact = (value: unknown) => {
  try { return value == null ? null : minor(value); } catch { return null; }
};
export function normalizeExecutions(value: unknown): ExecutionRecord[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap(item => {
    const row = obj(item), mismatch = obj(row.mismatch);
    const status = executionStatuses.find(item => item === row.status);
    const channel = row.channel === 'upi_intent' || row.channel === 'kite_basket' || row.channel === 'manual' ? row.channel : null;
    const version = Number(row.version);
    if (!status || !channel || typeof row.id !== 'string' || !Number.isSafeInteger(version) || version < 1 || typeof row.createdAt !== 'string') return [];
    const observations = (Array.isArray(row.observations) ? row.observations : []).flatMap(item => {
      const observation = obj(item);
      const kind = observation.kind;
      const grade = observation.grade;
      if ((kind !== 'trade' && kind !== 'payment' && kind !== 'reported') ||
        (grade !== 'alert' && grade !== 'confirmed' && grade !== 'derived' && grade !== 'reported') ||
        typeof observation.id !== 'string' || typeof observation.on !== 'string' || typeof observation.source !== 'string') return [];
      const units = Number(observation.units);
      return [{ id: observation.id, on: observation.on, kind, source: observation.source, grade, label: text(observation.label) ?? undefined,
        amountMinor: exact(observation.amountMinor), units: observation.units != null && Number.isFinite(units) && units >= 0 ? units : null } satisfies ExecutionEvidence];
    });
    return [{
      id: row.id, version, channel, status, createdAt: row.createdAt, expiresAt: text(row.expiresAt),
      handedOffAt: text(row.handedOffAt ?? row.handoffAt), observedAt: text(row.observedAt), reconciledAt: text(row.reconciledAt),
      reference: text(row.reference), decisionId: text(row.decisionId), planId: text(row.planId), amountMinor: exact(row.amountMinor),
      reportedOutcome: text(row.reportedOutcome), title: text(row.title) ?? undefined, observations,
      mismatch: typeof mismatch.field === 'string' ? { field: mismatch.field, expected: exact(mismatch.expected), observed: exact(mismatch.observed) } : null,
    } satisfies ExecutionRecord];
  });
}
