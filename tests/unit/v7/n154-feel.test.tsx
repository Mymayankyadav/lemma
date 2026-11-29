import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {readFileSync} from 'node:fs';
import {afterEach, describe, expect, it, vi} from 'vitest';

// N154 · v7 UX audit r3: the Owner's decisions E17 and E22 (13 Nov 2026) built: the haptic vocabulary (AW6), the
import {HAPTIC_PATTERNS, haptic, hapticsEnabled, setHapticsEnabled} from '../../../src/ui/v7/haptics';
import {hapticsSetting} from '../../../src/ui/v7/useHapticsSetting';
import {REDUCE_EFFECTS_ATTR} from '../../../src/ui/v7/effects';

type Node = Record<string, unknown>;
type Key = {t: number; s: number[]};
function groups(node: unknown, found: Node[] = []): Node[] {
  if (Array.isArray(node)) node.forEach(child => groups(child, found));
  else if (node && typeof node === 'object') {
    const object = node as Node;
    if (object.ty === 'gr') found.push(object);
    Object.values(object).forEach(child => groups(child, found));
  }
  return found;
}
const named = (name: string, group: string) => groups(load(name)).find(node => node.nm === group)!;
const items = (group: Node) => group.it as Node[];
const trimOf = (group: Node) => (items(group).find(item => item.ty === 'tm')!.e as {k: Key[]}).k;
const transformOf = (group: Node) => items(group).find(item => item.ty === 'tr')! as Record<string, {a: number; k: Key[]}>;
const source = (path: string) => readFileSync(path, 'utf8');

afterEach(() => {setHapticsEnabled(true); vi.unstubAllGlobals(); vi.useRealTimers(); document.documentElement.removeAttribute(REDUCE_EFFECTS_ATTR);});

describe('AW6 · the haptic vocabulary follows Lemma\'s Haptics switch', () => {
  it('haptic() uses the switch unless told otherwise', () => {
    const vibrate = vi.fn(() => true);
    expect(hapticsEnabled()).toBe(true);
    expect(haptic('grade', undefined, {vibrate})).toBe(true);
    setHapticsEnabled(false);
    expect(haptic('grade', undefined, {vibrate})).toBe(false);
    expect(vibrate).toHaveBeenCalledTimes(1);
  });
  it('the switch is read from settings.ui (on by default)', () => {
    expect(hapticsSetting(undefined)).toBe(true);
    expect(hapticsSetting({})).toBe(true);
    expect(hapticsSetting({haptics: false})).toBe(false);
  });
  it('reveal is a soft tick and a pomodoro\'s end is rise, pause, rise', () => {
    expect(HAPTIC_PATTERNS.reveal).toBe(5);
    expect(HAPTIC_PATTERNS.pomodoro).toEqual([8, 120, 16]);
  });
  it('each meaning is wired where it happens', () => {
    const inbox = source('src/features/proposals/v7/InboxV7.tsx');
    expect(inbox).toContain('const haptics=useHapticsSetting();');
    expect(inbox).not.toContain('(settings.data as {haptics?:boolean}');
    const round = source('src/features/review-run/v7/ReviewRoundV7.tsx');
    expect(round).toContain("haptic(rating===1?'gradeAgain':'grade');");
    expect(round).toContain("const reveal=()=>{if(!revealed)haptic('reveal');setRevealed(true);};");
    expect(round).not.toMatch(/onClick=\{\(\)=>setRevealed\(true\)\}|if\(!revealed\)setRevealed\(true\)/);
    expect(source('src/features/tasks/v7/TasksV7.tsx')).toContain("haptic('check');save();");
    expect(source('src/features/home/v7/V7Today.tsx')).toContain("haptic('check');");
    expect(source('src/features/focus/v7/FocusV7.tsx')).toContain("haptic('pomodoro');void playPhaseChime(chime);");
    expect(source('src/features/calendar/v7/DayGrid.tsx')).not.toContain("haptic('snap',true)");
    expect(source('src/ui/v7/sheetDrag.ts')).toContain("haptic('sheetThreshold')");
    expect(source('src/app/v7/V7Shell.tsx')).toContain('useHapticsSetting();');
    expect(source('src/features/settings/v7/SettingsV7.tsx')).toContain("if(key==='haptics')setHapticsEnabled(value);");
  });
});
