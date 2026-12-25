import {act} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {Button, Coming, Empty, Field, Icon, KolamLine, NotOpened} from '../../../src/ui/line';

(globalThis as {IS_REACT_ACT_ENVIRONMENT?: boolean}).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement, root: Root;
beforeEach(() => { host = document.createElement('div'); document.body.append(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); vi.useRealTimers(); });

describe('shared page states', () => {
  it('shows an action for an empty page and lets the reader retry a failed one', () => {
    const action = vi.fn();
    act(() => root.render(<Empty title="No goals yet" text="Start with one." action={<Button onClick={action}>New goal</Button>}/>));
    expect(host.querySelector('h2')?.textContent).toBe('No goals yet');
    expect(host.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    act(() => host.querySelector('button')!.click());
    act(() => root.render(<NotOpened title="The month did not open" text="Your plans are still there." onRetry={action}/>));
    expect(host.querySelector('button')!.textContent).toBe('Try again');
    act(() => host.querySelector('button')!.click());
    expect(action).toHaveBeenCalledTimes(2);
  });

  it('reserves a dot per expected row only when a read lasts 300 milliseconds', () => {
    vi.useFakeTimers();
    act(() => root.render(<Coming rows={5} height={74}/>));
    act(() => vi.advanceTimersByTime(299));
    expect(host.childElementCount).toBe(0);
    act(() => vi.advanceTimersByTime(1));
    expect(host.querySelector('svg')?.getAttribute('aria-label')).toBe('More is coming');
    expect([...host.querySelectorAll('circle')].map(dot => dot.getAttribute('cy'))).toEqual(['33', '107', '181', '255', '329']);
    expect(host.querySelector('svg')?.getAttribute('height')).toBe('336');
  });

  it('draws clockwise progress at the active dot and keeps closing distinct from the normal day', () => {
    act(() => root.render(<Field colour="plum"><KolamLine total={13} done={4} part={.16} unit={40}/></Field>));
    const arc = host.querySelector('.ln-timer-ring')!;
    expect(arc.getAttribute('stroke-dasharray')).toBe('0.16 1');
    expect(arc.getAttribute('stroke-width')).toBe('3.99');
    expect(arc.getAttribute('transform')).toContain('rotate(-90 ');
    act(() => root.render(<KolamLine total={13} done={13} part={1} ground="closing"/>));
    expect(host.querySelector('.ln-timer-ring')).toBeNull();
    expect(host.querySelector('svg')?.dataset.ground).toBe('closing');
  });

  it('keeps the three new signs decorative', () => {
    act(() => root.render(<><Icon name="laptop"/><Icon name="cloud"/><Icon name="prompt"/></>));
    expect(host.querySelectorAll('svg[aria-hidden="true"] path')).toHaveLength(3);
  });
});
