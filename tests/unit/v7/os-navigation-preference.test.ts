import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {getOsNavigation, setOsNavigation} from '../../../src/app/v7/osNavPreference';
import {setSurfaceBeta} from '../../../src/app/surfaceBetaPreference';

const storageKey = 'lemma.os-navigation';
const flags = (names: string) => history.replaceState(null, '', '/?flags=' + names);

beforeEach(() => {
  localStorage.removeItem(storageKey);
  setSurfaceBeta(false);
});
afterEach(() => {
  vi.restoreAllMocks();
  setOsNavigation('B');
  localStorage.removeItem(storageKey);
  setSurfaceBeta(false);
  history.replaceState(null, '', '/');
});

describe('OS navigation device preference', () => {
  it.each([false, true])('defaults to B with osNav on and Beta testing set to %s', beta => {
    setSurfaceBeta(beta);
    flags('osNav');
    expect(getOsNavigation()).toBe('B');
    expect(localStorage.getItem(storageKey)).toBeNull();
  });

  it('keeps an explicit Option A across Beta toggles and route changes', () => {
    setSurfaceBeta(true);
    setOsNavigation('A');
    expect(getOsNavigation()).toBe('A');
    expect(localStorage.getItem(storageKey)).toBe('A');
    setSurfaceBeta(false);
    flags('osNav,-v8Look');
    expect(getOsNavigation()).toBe('A');
    setOsNavigation('B');
    expect(getOsNavigation()).toBe('B');
  });

  it('uses the classic layout while osNav is off and preserves the saved choice', () => {
    setSurfaceBeta(true);
    setOsNavigation('A');
    flags('v8Look,-osNav');
    expect(getOsNavigation()).toBeNull();
    expect(localStorage.getItem(storageKey)).toBe('A');
    flags('osNav');
    expect(getOsNavigation()).toBe('A');
  });

  it('retains a choice during the visit if storage cannot be written', () => {
    flags('osNav');
    vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {throw new Error('Storage unavailable');});
    setOsNavigation('A');
    expect(getOsNavigation()).toBe('A');
    expect(localStorage.getItem(storageKey)).toBeNull();
  });
});
