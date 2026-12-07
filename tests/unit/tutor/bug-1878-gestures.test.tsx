import {act, useState} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {afterEach, beforeEach, expect, test, vi} from 'vitest';
import type {InkInferenceResult, InkSnapshot} from '../../../src/features/tutor/input/types';

const recognizer = vi.hoisted(() => ({
  submitted: [] as InkSnapshot[],
  onResult: undefined as undefined | ((result: InkInferenceResult) => void),
}));
vi.mock('../../../src/features/tutor/input/inkRecognizer', () => ({
  TUTOR_MODEL_ASSET_SET: 'test-assets',
  createInkRecognizer: (callbacks: {onResult: (result: InkInferenceResult) => void}) => {
    recognizer.onResult = callbacks.onResult;
    return {prepare() {}, submit: (snapshot: InkSnapshot) => recognizer.submitted.push(snapshot), cancel() {}, dispose() {}};
  },
}));

const {TutorComposer} = await import('../../../src/features/tutor/TutorComposer');
const {SETTLE_MS} = await import('../../../src/features/tutor/input/latentInk/latentInkPolicy');
const {setHapticsEnabled} = await import('../../../src/ui/v7/haptics');

let host: HTMLDivElement, root: Root;
beforeEach(() => {
  window.history.replaceState(null, '', '/');
  sessionStorage.setItem('lemma.demo', '1');
  localStorage.clear();
  recognizer.submitted = []; recognizer.onResult = undefined;
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true});
  for (const method of ['showModal', 'close'] as const) Object.defineProperty(HTMLDialogElement.prototype, method, {
    configurable: true, value(this: HTMLDialogElement) {this.open = method === 'showModal';},
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  setHapticsEnabled(false);
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount()); host.remove();
  sessionStorage.removeItem('lemma.demo');
  window.history.replaceState(null, '', '/');
  vi.useRealTimers(); vi.restoreAllMocks(); setHapticsEnabled(true);
});

function Harness() {
  const [value, setValue] = useState('');
  const [answerActions, setAnswerActions] = useState<HTMLDivElement | null>(null);
  return <>
    <dialog><div ref={setAnswerActions}/></dialog>
    <TutorComposer value={value} onChange={setValue} onSend={() => {}} onAsk={() => {}} canSend readOnly={false} pending={false}
      hasContext={false} onContext={() => {}} sessionActionsOpen={false} onCloseActions={() => {}} answerActions={answerActions}/>
  </>;
}
const field = () => host.querySelector('textarea')!;
const rows = () => host.querySelector<HTMLElement>('.kb .rows')!;
const key = (label: string) => [...rows().querySelectorAll('button')].find(node => node.getAttribute('aria-label') === label)!;
async function mount() {
  await act(async () => root.render(<Harness/>));
  await act(async () => field().focus());
  vi.spyOn(rows(), 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 100, 320, 180));
}
/** JSDOM does not route pointer capture: delivery targets below model the browser's actual events explicitly. */
function pointer(type: string, target: Element, x: number, y: number, id: number, kind: 'mouse' | 'touch' | 'pen', buttons: number,
  relatedTarget: EventTarget | null = null) {
  const event = new MouseEvent(type, {bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, buttons, relatedTarget});
  Object.defineProperties(event, {pointerId: {value: id}, isPrimary: {value: true}, pointerType: {value: kind}});
  target.dispatchEvent(event);
}
function click(target: Element, id: number) {
  const event = new MouseEvent('click', {bubbles: true, cancelable: true, detail: 1});
  Object.defineProperty(event, 'pointerId', {value: id});
  target.dispatchEvent(event);
}
function tapA() {
  const a = key('a');
  pointer('pointerdown', a, 140, 160, 8, 'touch', 1);
  pointer('pointerup', a, 140, 160, 8, 'touch', 0);
  click(a, 8);
}
async function readCompleteSymbol() {
  const snapshot = recognizer.submitted.at(-1)!;
  await act(async () => recognizer.onResult!({...snapshot, scoreKind: 'probability', rawScores: [
    {classId: 'forall', symbolId: 'forall', score: .9},
    {classId: 'exists', symbolId: 'exists', score: .1},
  ]}));
  await act(async () => {vi.advanceTimersByTime(SETTLE_MS);});
}

test.each([
  {name: 'outside release then buttonless hover', inside: false, hover: true, enabled: true, expected: 'a'},
  {name: 'inside release then hover', inside: true, hover: true, enabled: true, expected: 'qa'},
  {name: 'outside release without hover', inside: false, hover: false, enabled: true, expected: 'a'},
  {name: 'outside release and hover with tutorKeyInk off', inside: false, hover: true, enabled: false, expected: 'a'},
])('$name allows the next touch tap', async ({inside, hover, enabled, expected}) => {
  if (!enabled) window.history.replaceState(null, '', '/?flags=-tutorKeyInk');
  await mount();
  await act(async () => {
    const q = key('q');
    pointer('pointerdown', q, 101, 101, 1, 'mouse', 1);
    if (inside) {
      pointer('pointerup', q, 101, 101, 1, 'mouse', 0);
      click(q, 1);
    } else {
      // Only two screen pixels from the press: leaving the rows never crossed the 10 px drawing threshold.
      pointer('pointermove', q, 99, 101, 1, 'mouse', 1);
      pointer('pointerout', q, 99, 101, 1, 'mouse', 1, document.body);
      pointer('pointerup', document.body, 99, 101, 1, 'mouse', 0);
      click(document.body, 1);
    }
    if (hover) pointer('pointermove', rows(), 140, 140, 1, 'mouse', 0);
  });
  await act(async () => tapA());
  expect(field().value).toBe(expected);
  expect(recognizer.submitted).toHaveLength(0);
});

test.each(['pointerup', 'pointercancel', 'lostpointercapture'])('%s outside the rows releases a pen before it draws', async terminal => {
  await mount();
  await act(async () => {
    const q = key('q');
    pointer('pointerdown', q, 101, 101, 7, 'pen', 1);
    pointer('pointerout', q, 99, 101, 7, 'pen', 1, document.body);
    pointer(terminal, document.body, 99, 101, 7, 'pen', 0);
  });
  await act(async () => tapA());
  expect(field().value).toBe('a');
  expect(recognizer.submitted).toHaveLength(0);
});

test.each(['pointercancel', 'lostpointercapture'])('%s outside the rows discards a cancelled first stroke', async terminal => {
  await mount();
  await act(async () => {
    pointer('pointerdown', key('q'), 101, 101, 7, 'pen', 1);
    pointer('pointermove', rows(), 140, 140, 7, 'pen', 1);
    pointer(terminal, document.body, 99, 101, 7, 'pen', 0);
  });
  await act(async () => tapA());
  expect(field().value).toBe('a');
  expect(recognizer.submitted).toHaveLength(0);
  expect(host.querySelector('[aria-label="Drawn symbol"]')).toBeNull();
});

test('a buttonless mouse move cannot turn an uncompleted press into a stroke', async () => {
  await mount();
  await act(async () => {
    pointer('pointerdown', key('q'), 101, 101, 1, 'mouse', 1);
    pointer('pointerout', key('q'), 99, 101, 1, 'mouse', 0, document.body);
    // Even if no terminal event was delivered, a hover is not contact with the keyboard.
    pointer('pointermove', rows(), 140, 140, 1, 'mouse', 0);
    pointer('pointerup', rows(), 140, 140, 1, 'mouse', 0);
  });
  await act(async () => tapA());
  expect(field().value).toBe('a');
  expect(recognizer.submitted).toHaveLength(0);
});

test.each(['mouse', 'pen'] as const)('buttonless %s hover never adds points to an existing stroke', async kind => {
  await mount();
  await act(async () => {
    pointer('pointerdown', key('q'), 101, 101, 7, kind, 1);
    pointer('pointermove', rows(), 140, 140, 7, kind, 1);
    pointer('pointermove', rows(), 200, 200, 7, kind, 0);
    pointer('pointerup', rows(), 200, 200, 7, kind, 0);
  });
  // The completed stroke retains its contact points and never includes the buttonless hover coordinates.
  expect(recognizer.submitted).toHaveLength(1);
  const points = recognizer.submitted.flatMap(snapshot => snapshot.strokes.flatMap(stroke => stroke.points));
  expect(points.length).toBeGreaterThan(0);
  expect(points.every(point => point.x <= 40 && point.y <= 40)).toBe(true);
});

test('transferring implicit capture from a key to the rows keeps the stroke active', async () => {
  await mount();
  let captured: number | undefined;
  Object.defineProperties(rows(), {
    setPointerCapture: {value: (id: number) => {captured = id;}, configurable: true},
    hasPointerCapture: {value: (id: number) => captured === id, configurable: true},
  });
  await act(async () => {
    const q = key('q');
    pointer('pointerdown', q, 101, 101, 7, 'touch', 1);
    pointer('pointermove', q, 140, 140, 7, 'touch', 1);
    // The old key loses its implicit capture as the rows gain capture for the stroke.
    pointer('lostpointercapture', q, 140, 140, 7, 'touch', 1);
    pointer('pointermove', rows(), 160, 160, 7, 'touch', 1);
    pointer('pointerup', rows(), 160, 160, 7, 'touch', 0);
  });
  expect(captured).toBe(7);
  expect(recognizer.submitted).toHaveLength(1);
  expect(recognizer.submitted[0].strokes[0].points.at(-1)).toMatchObject({x: 60, y: 60});
});

test('a captured release outside the rectangle completes once and preserves each refused contact', async () => {
  vi.useFakeTimers();
  await mount();
  const capture = vi.fn();
  Object.defineProperty(rows(), 'setPointerCapture', {value: capture, configurable: true});
  await act(async () => {
    pointer('pointerdown', key('q'), 101, 101, 7, 'pen', 1);
    pointer('pointermove', rows(), 140, 140, 7, 'pen', 1);
    pointer('pointerdown', key('p'), 400, 120, 8, 'touch', 1);
    pointer('pointerdown', key('o'), 380, 120, 9, 'touch', 1);
    // Pointer capture delivers the outside release to the rows, through both document and React capture listeners.
    pointer('pointerup', rows(), 99, 101, 7, 'pen', 0);
    pointer('lostpointercapture', rows(), 99, 101, 7, 'pen', 0);
    click(rows(), 7);
    pointer('pointerup', document.body, 500, 120, 9, 'touch', 0);
    pointer('lostpointercapture', key('o'), 500, 120, 9, 'touch', 0);
    click(key('o'), 9);
    pointer('pointerup', document.body, 500, 120, 8, 'touch', 0);
    pointer('lostpointercapture', key('p'), 500, 120, 8, 'touch', 0);
    click(key('p'), 8);
  });
  expect(capture).toHaveBeenCalledOnce();
  expect(capture).toHaveBeenCalledWith(7);
  expect(recognizer.submitted).toHaveLength(1);
  expect(recognizer.submitted[0].strokes).toHaveLength(1);
  expect(field().value).toBe('');
  await readCompleteSymbol();
  expect(field().value).toBe('∀');
  await act(async () => tapA());
  expect(field().value).toBe('∀a');
});
