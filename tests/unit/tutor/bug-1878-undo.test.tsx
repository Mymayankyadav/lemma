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
const {adaptiveThreshold, AUTO_INSERT_STORAGE_KEY, readAutoInsertRecord, SETTLE_MS, IDLE_COMMIT_MS} =
  await import('../../../src/features/tutor/input/latentInk/latentInkPolicy');
const {setHapticsEnabled} = await import('../../../src/ui/v7/haptics');

let host: HTMLDivElement, root: Root;
let openMenu: () => void;
beforeEach(() => {
  window.history.replaceState(null, '', '/');
  sessionStorage.setItem('lemma.demo', '1');
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true});
  for (const method of ['showModal', 'close'] as const) {
    Object.defineProperty(HTMLDialogElement.prototype, method, {configurable: true,
      value(this: HTMLDialogElement) {this.open = method === 'showModal';}});
  }
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  setHapticsEnabled(false);
  localStorage.clear();
  recognizer.submitted = []; recognizer.onResult = undefined;
  vi.useFakeTimers();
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
  const [actionsOpen, setActionsOpen] = useState(false);
  const [answerActions, setAnswerActions] = useState<HTMLDivElement | null>(null);
  openMenu = () => setActionsOpen(true);
  return <>
    <dialog open={actionsOpen}><div ref={setAnswerActions}/></dialog>
    <TutorComposer value={value} onChange={setValue} onSend={() => {}} onAsk={() => {}} canSend pending={false}
      hasContext={false} onContext={() => {}} sessionActionsOpen={actionsOpen}
      onCloseActions={() => setActionsOpen(false)} answerActions={answerActions}/>
  </>;
}
const field = () => host.querySelector('textarea')!;
const rows = () => host.querySelector<HTMLElement>('.kb .rows')!;
const button = (name: string, group: ParentNode = host) => [...group.querySelectorAll('button')]
  .find(node => (node.getAttribute('aria-label') ?? node.textContent) === name)!;
const drawn = () => host.querySelector('[aria-label="Drawn symbol"]');
const feedback = () => readAutoInsertRecord(localStorage);
const wait = (ms: number) => act(async () => {vi.advanceTimersByTime(ms);});

async function mount() {
  await act(async () => root.render(<Harness/>));
  await act(async () => {field().focus();});
  expect(rows()).toBeTruthy();
  vi.spyOn(rows(), 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 100, 350, 200));
}
function pointer(type: string, target: Element, x: number, y: number) {
  const event = new MouseEvent(type, {bubbles: true, cancelable: true, clientX: x, clientY: y,
    button: 0, buttons: type === 'pointerup' ? 0 : 1});
  Object.defineProperties(event, {pointerId: {value: 7}, isPrimary: {value: true}, pointerType: {value: 'touch'}});
  target.dispatchEvent(event);
}
function tapClick(target: Element) {
  const event = new MouseEvent('click', {bubbles: true, cancelable: true, detail: 1});
  Object.defineProperty(event, 'pointerId', {value: 7});
  target.dispatchEvent(event);
}
async function drawAndRead(confidence = .90) {
  await act(async () => {
    const start = button('g', rows());
    pointer('pointerdown', start, 110, 110);
    pointer('pointermove', start, 135, 135);
    pointer('pointermove', rows(), 160, 160);
    pointer('pointerup', rows(), 160, 160);
    tapClick(start);
  });
  const snapshot = recognizer.submitted.at(-1)!;
  expect(snapshot).toBeDefined();
  await act(async () => recognizer.onResult!({...snapshot, scoreKind: 'probability', rawScores: [
    {classId: 'forall', symbolId: 'forall', score: confidence},
    {classId: 'exists', symbolId: 'exists', score: (1 - confidence) * .6},
    {classId: 'not-exists', symbolId: 'not-exists', score: (1 - confidence) * .4},
  ]}));
}
async function automaticSymbol() {
  await drawAndRead();
  expect(drawn()?.getAttribute('data-ink')).toBe('held');
  await wait(SETTLE_MS);
  expect(field().value).toBe('∀');
  expect(feedback()).toEqual({inserted: 1, corrected: 0});
}
async function shortcut(key: string, modifiers: KeyboardEventInit = {ctrlKey: true}) {
  await act(async () => field().dispatchEvent(new KeyboardEvent('keydown', {
    bubbles: true, cancelable: true, key, ...modifiers,
  })));
}
async function undo(path: 'Ctrl+Z' | 'Cmd+Z' | 'menu') {
  if (path === 'menu') {
    await act(async () => openMenu());
    expect(button('Undo typing').disabled).toBe(false);
    await act(async () => button('Undo typing').click());
  } else await shortcut('z', path === 'Ctrl+Z' ? {ctrlKey: true} : {metaKey: true});
}
async function expectNextReadingHeld() {
  expect(adaptiveThreshold(feedback())).toBe(.95);
  await drawAndRead();
  await wait(SETTLE_MS);
  expect(field().value).toBe('');
  expect(drawn()?.getAttribute('data-ink')).toBe('held');
  expect(button('Insert ∀ (For all)').classList.contains('preferred')).toBe(false);
  await wait(IDLE_COMMIT_MS);
  expect(field().value).toBe('');
  expect(feedback()).toEqual({inserted: 1, corrected: 1});
  await act(async () => button('Insert ∀ (For all)').click());
  expect(field().value).toBe('∀');
  expect(feedback()).toEqual({inserted: 1, corrected: 1});
}

test.each(['Ctrl+Z', 'Cmd+Z', 'menu'] as const)('%s corrects the current automatic symbol before its feedback is forgotten', async path => {
  await mount();
  await automaticSymbol();
  await undo(path);
  expect(field().value).toBe('');
  expect(feedback()).toEqual({inserted: 1, corrected: 1});
  await expectNextReadingHeld();
});

test('pressing the Delete key still counts a correction and holds the next 0.90 reading', async () => {
  await mount();
  await automaticSymbol();
  await act(async () => {
    const remove = button('Delete', rows());
    pointer('pointerdown', remove, 400, 220);
    pointer('pointerup', remove, 400, 220);
    tapClick(remove);
  });
  expect(field().value).toBe('');
  expect(feedback()).toEqual({inserted: 1, corrected: 1});
  await expectNextReadingHeld();
});

test.each([
  ['Ctrl+Shift+Z', 'z', {ctrlKey: true, shiftKey: true}],
  ['Cmd+Shift+Z', 'z', {metaKey: true, shiftKey: true}],
  ['Ctrl+Y', 'y', {ctrlKey: true}],
] as const)('%s does not count a correction or count the same insertion twice', async (_label, key, modifiers) => {
  await mount();
  await automaticSymbol();
  // There is nothing to redo yet. The current automatic insertion remains undoable.
  await shortcut(key, modifiers);
  expect(field().value).toBe('∀');
  expect(feedback()).toEqual({inserted: 1, corrected: 0});
  await undo('Ctrl+Z');
  expect(field().value).toBe('');
  expect(feedback()).toEqual({inserted: 1, corrected: 1});
  await shortcut(key, modifiers);
  expect(field().value).toBe('∀');
  expect(feedback()).toEqual({inserted: 1, corrected: 1});
  await undo('Ctrl+Z');
  expect(field().value).toBe('');
  expect(feedback()).toEqual({inserted: 1, corrected: 1});
});

test('Undo after another edit does not correct an insertion already accepted by moving on', async () => {
  await mount();
  await automaticSymbol();
  await act(async () => button('a', rows()).click());
  expect(field().value).toBe('∀a');
  await undo('Ctrl+Z');
  expect(field().value).toBe('∀');
  expect(feedback()).toEqual({inserted: 1, corrected: 0});
  await undo('Ctrl+Z');
  expect(field().value).toBe('');
  expect(feedback()).toEqual({inserted: 1, corrected: 0});
});

test('Undo after Keep removes the symbol without counting a correction', async () => {
  await mount();
  await automaticSymbol();
  await act(async () => button('Keep ∀ (For all)').click());
  expect(drawn()).toBeNull();
  await undo('menu');
  expect(field().value).toBe('');
  expect(feedback()).toEqual({inserted: 1, corrected: 0});
});

test('Undo after Replace preserves history steps and does not count a second correction', async () => {
  await mount();
  await automaticSymbol();
  await act(async () => button('Replace with ∃ (There exists)').click());
  expect(field().value).toBe('∃');
  expect(feedback()).toEqual({inserted: 1, corrected: 1});
  await undo('Ctrl+Z');
  expect(field().value).toBe('∀');
  expect(feedback()).toEqual({inserted: 1, corrected: 1});
  await undo('Ctrl+Z');
  expect(field().value).toBe('');
  expect(feedback()).toEqual({inserted: 1, corrected: 1});
});

test('Undo of an explicitly chosen reading does not create automatic-insertion feedback', async () => {
  await mount();
  await drawAndRead(.60);
  await wait(SETTLE_MS);
  expect(field().value).toBe('');
  await act(async () => button('Insert ∀ (For all)').click());
  expect(field().value).toBe('∀');
  await undo('Ctrl+Z');
  expect(field().value).toBe('');
  expect(localStorage.getItem(AUTO_INSERT_STORAGE_KEY)).toBeNull();
});
