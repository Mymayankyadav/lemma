import {describe, expect, it} from 'vitest';
import {hubLoadState} from '../../../src/app/v12/hubLoadState';

describe('hub layout state (R5)', () => {
  const ready = {data: [], isError: false};
  const pending = {data: undefined, isError: false};
  const error = {data: undefined, isError: true};
  it('waits for the last layout input even if another returned an empty list', () => {
    expect(hubLoadState([ready, pending, ready])).toBe('loading');
    expect(hubLoadState([ready, ready, ready])).toBe('ready');
  });
  it('never leaves a failed cold read under a loading skeleton', () => {
    expect(hubLoadState([ready, error, pending])).toBe('error');
  });
  it('keeps the settled layout on a background refresh failure', () => {
    expect(hubLoadState([ready, {data: [], isError: true}])).toBe('ready');
  });
});
