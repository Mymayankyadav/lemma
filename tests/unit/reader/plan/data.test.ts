import {afterEach, it, vi} from 'vitest';
import * as planData from '../../../../src/features/reader/plan/planData';
import {registerPlanDataCases, type PlanDataFixture} from './data-fixture';

const holder = vi.hoisted(() => ({current: null as PlanDataFixture | null}));
vi.mock('../../../../src/data/authBoundary', () => ({
  authGeneration: () => 1,
  authOwner: () => holder.current?.ownerId ?? null,
  authSignedOut: () => !holder.current,
  onAccountChange: () => () => {},
}));
vi.mock('../../../../src/data/deviceSession', () => ({
  readDeviceSession: () => holder.current ? {ownerId: holder.current.ownerId, sessionId: holder.current.sessionId} : null,
}));
vi.mock('../../../../src/data/exam/queries', () => ({getExamApi: () => holder.current?.exam}));
vi.mock('../../../../src/data/reader', () => ({
  reader: new Proxy({}, {get: (_target, property) => holder.current && Reflect.get(holder.current.reader, property)}),
}));
vi.mock('../../../../src/features/reader/shared/liveReader', () => ({
  liveReader: new Proxy({}, {get: (_target, property) => holder.current && Reflect.get(holder.current.liveReader, property)}),
}));

afterEach(() => {
  holder.current = null;
  vi.unstubAllGlobals();
});

registerPlanDataCases(it, planData, (fixture, storage, shared = storage) => {
  holder.current = fixture;
  vi.stubGlobal('sessionStorage', storage);
  vi.stubGlobal('localStorage', shared);
}, async () => {
  vi.resetModules();
  return import('../../../../src/features/reader/plan/planData');
});
