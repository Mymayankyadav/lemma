// The open bar by itself, for bar.spec.ts: no page of the app writes in the bar yet.
import {flushSync} from 'react-dom';
import {createRoot} from 'react-dom/client';
import '../../../src/app/line/frame.css';
import '../../../src/styles/line-tokens.css';
import {Bar, type BarProps} from '../../../src/ui/line';

const host = document.body.appendChild(document.createElement('div'));
const root = createRoot(host);
type State = Omit<BarProps, 'aside' | 'onSay'> & {aside?: 'disc' | 'count' | 'key'; say?: boolean; night?: boolean};

(window as unknown as {bar: (state: State) => void}).bar = ({aside, say = true, night, ...props}) => {
  host.dataset.v8Theme = night ? 'warm-graphite' : 'warm-paper';
  flushSync(() => root.render(null));
  flushSync(() => root.render(<Bar {...props} onAttach={() => {}} onSay={say ? () => {} : undefined}
    aside={aside && {size: aside, button: <button type="button" aria-label="Open the page" style={{inlineSize: '100%', blockSize: '100%', border: 0, borderRadius: 24}}/>}}/>));
  flushSync(() => host.querySelector('textarea')?.focus());
};
type Display = Pick<BarProps, 'assistant' | 'placeholder' | 'text' | 'tone'> & {night?: boolean; live?: boolean; card?: boolean};
(window as unknown as {showBarState: (state: Display) => void}).showBarState = ({night, live, card, ...props}) => {
  host.dataset.v8Theme = night ? 'warm-graphite' : 'warm-paper';
  const record = (key: string) => { host.dataset.event = key; };
  flushSync(() => root.render(null));
  flushSync(() => root.render(<Bar {...props} ownPage onMark={() => record('tap')} onHold={() => record('hold')}
    onAttach={() => record('attach')} onOpen={() => record('open')}
    result={card ? {title: 'A task, done', detail: '5 of 13 today'} : undefined} onUndo={() => record('undo')}
    live={live ? {tone: 'brick', text: '16:42', spoken: 'Open the timer', more: 2, onOpen: () => record('timer')} : undefined}/>));
};
