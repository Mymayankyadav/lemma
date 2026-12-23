import {act, useState, type ReactNode} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {Bar, insertWords, Button, Check, Field, KolamLine, PageHead, Pill, Places, Row, Rows, Steps, Switch, Tile} from '../../../src/ui/line';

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
  });

  it('shows the connected app on the mark, and writes to it in the bubble', () => {
    const send = vi.fn();
    show(<Bar assistant="claude" onMark={() => {}}/>);
    expect(at('.ln-bar').dataset.lnApp).toBe('claude');
    expect(host.querySelector('[data-part="bar-disc"]')).not.toBeNull();
    expect(at('.ln-bar').dataset.bubble).toBeUndefined();
    show(<Bar assistant="chatgpt" asking onMark={() => {}} onAttach={() => {}} text="" onSubmit={send}/>);
    expect(at('.ln-bar').dataset.bubble).toBe('true');
    expect(at('textarea').getAttribute('placeholder')).toBe('Ask ChatGPT');
    expect(host.querySelector('[data-part="bar-send"]')).toBeNull();
    expect(at('[data-part="bar-clip"]').getAttribute('aria-label')).toBe('Add words, a picture or another page');
    show(<Bar assistant="other" asking onMark={() => {}} onAttach={() => {}} text="When is the deadline?" onSubmit={send}/>);
    act(() => at<HTMLButtonElement>('[data-part="bar-send"]').click());
    expect(send).toHaveBeenCalledWith('When is the deadline?');
  });

  it('has no bubble without an app, and never an app in Private', () => {
    show(<Bar asking onMark={() => {}}/>);
    expect(at('.ln-bar').dataset.bubble).toBeUndefined();
    expect(at('.ln-bar').dataset.lnApp).toBeUndefined();
    show(<Bar tone="private" assistant="claude" asking onMark={() => {}}/>);
    expect(at('.ln-bar').dataset.lnApp).toBeUndefined();
    expect(at('.ln-bar').dataset.bubble).toBeUndefined();
    expect(host.querySelector('[data-part="bar-disc"]')).toBeNull();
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

describe('OS-L109 the bar, closed and open', () => {
  const lines = (count: number) => Array.from({length: count}, (_, i) => `line ${i + 1}`).join('\n');
  const bar = () => at<HTMLDivElement>('.ln-bar'), area = () => at<HTMLTextAreaElement>('textarea');
  const names = () => [...bar().querySelectorAll('button, textarea')].map(item => item.getAttribute('aria-label') ?? item.textContent);
  const write = (text: string, extra: Partial<Parameters<typeof Bar>[0]> = {}) => show(<Bar text={text} onMark={() => {}} onAttach={() => {}} onSubmit={() => {}} {...extra}/>);
  const press = (selector: string) => {
    const down = new MouseEvent('mousedown', {bubbles: true, cancelable: true});
    act(() => { at(selector).dispatchEvent(down); });
    return down.defaultPrevented;
  };

  it('is one line when closed, and a tap on it starts writing', () => {
    write('');
    expect(bar().dataset.open).toBeUndefined();
    expect(names()).toEqual(['Search', 'Write one line', 'Add a photo or file']);
    act(() => bar().click());
    expect(document.activeElement).toBe(area());
    expect(bar().dataset.open).toBe('true');
  });

  it.each([['empty', '', ['Search', 'Write one line', 'Add a photo or file']],
    ['one line', 'diagonalization 25 min', ['Search', 'Write one line', 'Add a photo or file', 'Do it']],
    ['seven lines', lines(7), ['Search', 'Write one line', 'Add a photo or file', 'Do it']]])('is open while written in, %s: words first, then the row', (_name, text, order) => {
    write(text);
    act(() => area().focus());
    expect(bar().dataset.open).toBe('true');
    expect(area().value).toBe(text);
    expect(names()).toEqual(order);
  });

  it('closes when he leaves it, keeps its words and gives the button the paperclip\'s place', () => {
    write('move the seminar to 9');
    act(() => area().focus());
    act(() => area().blur());
    expect(bar().dataset.open).toBeUndefined();
    expect(bar().dataset.typed).toBe('true');
    expect(names()).toEqual(['Search', 'Write one line', 'Do it']);
  });

  it('keeps the focus in the field while a button of the bar is pressed, and closes after its button', () => {
    const send = vi.fn(), attach = vi.fn();
    write('25 min', {onSubmit: send, onAttach: attach});
    act(() => area().focus());
    for (const selector of ['.ln-bar-mark', '.ln-bar-clip', '.ln-bar-action']) expect(press(selector), selector).toBe(true);
    expect(press('textarea')).toBe(false);
    act(() => at<HTMLButtonElement>('.ln-bar-clip').click());
    expect(bar().dataset.open).toBe('true');
    act(() => at<HTMLButtonElement>('.ln-bar-action').click());
    expect(send).toHaveBeenCalledWith('25 min');
    expect(bar().dataset.open).toBeUndefined();
    expect(document.activeElement).not.toBe(area());
  });

  it('closes when the keyboard is put away', () => {
    const view = Object.assign(new EventTarget(), {height: 800});
    vi.stubGlobal('visualViewport', view);
    write('');
    act(() => area().focus());
    const resize = (height: number) => act(() => { view.height = height; view.dispatchEvent(new Event('resize')); });
    resize(480);
    expect(bar().dataset.open).toBe('true');
    resize(800);
    expect(bar().dataset.open).toBeUndefined();
    vi.unstubAllGlobals();
  });

  it.each(['disc', 'count', 'key'] as const)('has a place for the button of a page put aside (%s), only while open', size => {
    write('25 min', {aside: {size, button: <button type="button">Page</button>}});
    expect(host.querySelector('[data-part="bar-slot"]')).toBeNull();
    act(() => area().focus());
    const slot = at('[data-part="bar-slot"]');
    expect(slot.dataset.size).toBe(size);
    expect(slot.previousElementSibling?.getAttribute('data-part')).toBe('bar-field');
    expect(names()).toEqual(['Search', 'Write one line', 'Page', 'Add a photo or file', 'Do it']);
  });

  it('takes no room for the button of a page when there is none', () => {
    write('', {aside: undefined});
    act(() => area().focus());
    expect(host.querySelector('[data-part="bar-slot"]')).toBeNull();
    write('', {aside: {size: 'disc', button: null}});
    expect(host.querySelector('[data-part="bar-slot"]')).toBeNull();
  });

  it('gives way by what is measured: first the button becomes an arrow, then the paperclip goes', () => {
    const widths = (button: number, room: number) => {
      Object.defineProperty(HTMLElement.prototype, 'clientWidth', {configurable: true, get() { return room; }});
      Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {configurable: true, get(this: HTMLElement) {
        const tight = this.parentElement?.getAttribute('data-tight');
        if (this.matches('.ln-bar-slot')) return 91;
        if (this.matches('.ln-bar-action')) return tight ? 48 : button;
        if (this.matches('.ln-bar-end')) return tight === '2' ? 0 : 48;
        return 48;
      }});
    };
    const put = () => { write('25 min', {onSay: () => {}, aside: {size: 'key', button: <i/>}, action: {label: 'Do both'}}); act(() => area().focus()); };
    try {
      widths(40, 320); put();
      expect(bar().dataset.tight).toBeUndefined();
      widths(120, 320); write('25 min ', {onSay: () => {}, aside: {size: 'key', button: <i/>}, action: {label: 'Do both'}});
      expect(bar().dataset.tight).toBe('1');
      widths(120, 260); write('25 min', {onSay: () => {}, aside: {size: 'key', button: <i/>}, action: {label: 'Do both'}});
      expect(bar().dataset.tight).toBe('2');
      act(() => area().blur());
      expect(bar().dataset.tight).toBeUndefined();
    } finally {
      delete (HTMLElement.prototype as {clientWidth?: number}).clientWidth;
      delete (HTMLElement.prototype as {offsetWidth?: number}).offsetWidth;
    }
  });

  it('has no speech sign on a private page', () => {
    write('', {tone: 'private', onSay: () => {}});
    act(() => area().focus());
    expect(host.querySelector('[data-part="bar-say"]')).toBeNull();
  });

  it('has the speech sign only when something opens it, also beside typed words, and only while open', () => {
    const say = vi.fn();
    write('25 min');
    act(() => area().focus());
    expect(host.querySelector('[data-part="bar-say"]')).toBeNull();
    write('25 min', {onSay: say});
    act(() => at<HTMLButtonElement>('button[aria-label="Say it"]').click());
    expect(say).toHaveBeenCalledTimes(1);
    expect(names()).toEqual(['Search', 'Write one line', 'Say it', 'Add a photo or file', 'Do it']);
    act(() => area().blur());
    expect(host.querySelector('[data-part="bar-say"]')).toBeNull();
  });

  it('puts spoken words in at the cursor and replaces nothing', () => {
    let insert: (words: string) => void = () => {};
    const Held = () => {
      const [text, setText] = useState('move the seminar tomorrow');
      return <Bar text={text} onText={setText} onSay={put => { insert = put; }}/>;
    };
    show(<Held/>);
    act(() => area().focus());
    act(() => area().setSelectionRange(5, 16));
    act(() => at<HTMLButtonElement>('[data-part="bar-say"]').click());
    act(() => area().blur());
    act(() => insert(' to 9 '));
    expect(area().value).toBe('move the seminar to 9 tomorrow');
    expect(area().selectionStart).toBe(21);
    expect(document.activeElement).toBe(area());
    expect(insertWords('', 0, 'hello')).toEqual({text: 'hello', end: 5});
    expect(insertWords('one three', 4, 'two')).toEqual({text: 'one two three', end: 7});
    expect(insertWords('typed', 5, '  ')).toEqual({text: 'typed', end: 5});
  });

  it('opens as the bubble after a tap on the mark, with no marks in it', () => {
    const marks = [{start: 0, end: 4}];
    write('when is it?', {assistant: 'claude', marks});
    expect(host.querySelectorAll('mark')).toHaveLength(1);
    write('when is it?', {assistant: 'claude', asking: true, marks});
    expect(bar().dataset.bubble).toBe('true');
    expect(bar().dataset.open).toBe('true');
    expect(host.querySelectorAll('mark')).toHaveLength(0);
    expect(at('[data-part="bar-send"]').textContent).toBe('Send');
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
