import {act, type ReactNode} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {Bar, Button, Check, Field, KolamLine, PageHead, Pill, Places, Row, Rows, Steps, Switch, Tile} from '../../../src/ui/line';

(globalThis as {IS_REACT_ACT_ENVIRONMENT?: boolean}).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement, root: Root;
beforeEach(() => { host = document.createElement('div'); document.body.append(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });
const show = (node: ReactNode) => act(() => root.render(<MemoryRouter>{node}</MemoryRouter>));
const at = <T extends Element = HTMLElement>(selector: string) => host.querySelector<T>(selector)!;

describe('OS-L109 the bar and the places', () => {
  it('has the mark, one field and the paperclip, each with its own action', () => {
    const mark = vi.fn(), open = vi.fn(), attach = vi.fn();
    show(<Bar onMark={mark} onOpen={open} onAttach={attach}/>);
    expect([...host.querySelectorAll('button')].map(b => b.getAttribute('aria-label') ?? b.textContent)).toEqual(['Search', 'Write one line', 'Add a photo or file']);
    for (const button of host.querySelectorAll('button')) act(() => button.click());
    for (const action of [mark, open, attach]) expect(action).toHaveBeenCalledTimes(1);
    expect(at('.ln-bar').dataset.tone).toBe('default');
    show(<Bar tone="claude" onMark={mark} onOpen={open}/>);
    expect(at('.ln-bar').dataset.tone).toBe('claude');
  });

  it('marks one current place, in words too', () => {
    show(<Places current={1} places={[{to: '/', label: 'Today'}, {to: '/study', label: 'Tutor', count: 4}, {to: '/life', label: 'Life'}, {to: '/browser', label: 'Web'}]}/>);
    const links = [...host.querySelectorAll('nav[aria-label="Places"] a')];
    expect(links.map(link => link.textContent)).toEqual(['Today', 'Tutor', 'Life', 'Web']);
    expect(links.map(link => link.getAttribute('aria-current'))).toEqual([null, 'page', null, null]);
    expect(links[1].getAttribute('aria-label')).toBe('Tutor, 4 due');
    expect(host.querySelectorAll('.ln-place-ring')).toHaveLength(1);
  });
});

describe('OS-L109 the line as a drawing', () => {
  it('says the count in words and draws again only when it changes', () => {
    show(<KolamLine total={13} done={4}/>);
    expect(at('svg').getAttribute('role')).toBe('img');
    expect(at('svg').getAttribute('aria-label')).toBe('4 of 13 done');
    expect(host.querySelectorAll('circle')).toHaveLength(14);
    expect(at('path').getAttribute('class')).toBe('ln-thread');
    show(<KolamLine total={13} done={4}/>);
    expect(at('path').getAttribute('class')).toBe('ln-thread');
    show(<KolamLine total={13} done={5}/>);
    expect(at('path').getAttribute('class')).toBe('ln-thread ln-draw');
    expect(host.querySelectorAll('path')).toHaveLength(1);
  });

  it('stands for nothing and for everything', () => {
    show(<KolamLine total={0} done={0} label={false}/>);
    expect(host.querySelectorAll('path')).toHaveLength(0);
    expect(at('svg').getAttribute('aria-hidden')).toBe('true');
    show(<KolamLine total={3} done={9}/>);
    expect(at('svg').getAttribute('aria-label')).toBe('3 of 3 done');
    expect(host.querySelectorAll('.ln-here')).toHaveLength(0);
  });

  it('fits a long day into the same height', () => {
    show(<KolamLine total={40} done={12}/>);
    for (const circle of host.querySelectorAll('circle')) {
      expect(Number(circle.getAttribute('cy'))).toBeGreaterThanOrEqual(4);
      expect(Number(circle.getAttribute('cy'))).toBeLessThanOrEqual(232);
    }
  });
});

describe('OS-L109 the parts', () => {
  it('uses links to go somewhere and buttons to do something', () => {
    const press = vi.fn();
    show(<><Button to="/calendar">Calendar</Button><Button kind="outline" small onClick={press}>Later</Button><Pill pressed onClick={press}>Week</Pill>
      <Tile colour="sea" title="Pages" to="/life"/><Rows><Row title="Read only" end="10 min"/><Row icon="cal" title="A meeting" sub="an hour" to="/calendar"/><Row title="Do it" onClick={press}/></Rows></>);
    expect(at('a.ln-button').getAttribute('href')).toBe('/calendar');
    expect(at('button.ln-button-outline').className).toContain('ln-button-small');
    expect(at('.ln-pill').getAttribute('aria-pressed')).toBe('true');
    expect(at('.ln-tile').dataset.colour).toBe('sea');
    expect([...host.querySelectorAll('.ln-row')].map(row => row.tagName)).toEqual(['DIV', 'A', 'BUTTON']);
    act(() => host.querySelector<HTMLButtonElement>('button.ln-row')!.click());
    expect(press).toHaveBeenCalledTimes(1);
    expect(host.querySelector('[style]')).toBeNull();
  });

  it('names its switches and boxes and says their state', () => {
    const change = vi.fn();
    show(<><Switch checked label="Ask in the morning" onChange={change}/><Check checked={false} label="Reply" onChange={change}/><Check round half checked={false} label="Step 2" onChange={change}/></>);
    expect(at('[role="switch"]').getAttribute('aria-checked')).toBe('true');
    act(() => at('[role="switch"]').click());
    act(() => at('[role="checkbox"]').click());
    expect(change.mock.calls).toEqual([[false], [true]]);
    expect([...host.querySelectorAll('[role="checkbox"]')].map(box => box.getAttribute('aria-label'))).toEqual(['Reply', 'Step 2']);
  });

  it('gives a page one heading and a way back', () => {
    const back = vi.fn();
    show(<PageHead title="All of today" sub="13 things" onBack={back}/>);
    expect(at('h1').textContent).toBe('All of today');
    act(() => at('button[aria-label="Back"]').click());
    expect(back).toHaveBeenCalledTimes(1);
  });

  it('draws steps as the design does and says the state of each', () => {
    show(<Field colour="tint"><Steps label="Compactness" steps={[{title: 'Set up', sub: 'Done on Monday', state: 'done'}, {title: 'Separate', state: 'done'}, {title: 'Use it', state: 'now', to: '/study'}, {title: 'Conclude', state: 'next'}]}/></Field>);
    expect(at('path.ln-steps-thread').getAttribute('d')).toBe('M11.4 41.8C21.9 59.2 30.1 72.8 40.6 90.2M40.6 41.8C30.1 59.2 21.9 72.8 11.4 90.2M11.4 41.8A17 17 0 1 1 40.6 41.8M40.6 90.2A17 17 0 1 1 11.4 90.2');
    expect([...host.querySelectorAll('.ln-steps-way')].map(way => way.getAttribute('d'))).toEqual(['M26 120V144', 'M26 186V220']);
    expect([...host.querySelectorAll('li')].map(step => step.textContent)).toEqual(['Set upDone on Monday', 'SeparateDone', 'Use itNow', 'ConcludeNot yet']);
    expect(at('li[aria-current="step"]').textContent).toBe('Use itNow');
  });
});
