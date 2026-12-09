import type {MouseEvent as ReactMouseEvent} from 'react';
import {expect, test, vi} from 'vitest';
import {openBeside} from '../../../src/features/browser-hub/openBeside';

const href = 'https://journal.invalid/reading';

function activate(props: ReturnType<typeof openBeside>, input: MouseEventInit = {}) {
  const source = Object.assign(document.createElement('a'), {href: props.href, rel: props.rel, target: props.target});
  const event = new MouseEvent('click', {cancelable: true, ...input});
  source.addEventListener('click', click => props.onClick(click as unknown as ReactMouseEvent<HTMLAnchorElement>), {once: true});
  source.dispatchEvent(event);
  return {source, event};
}

test('without the shared handler, the original link opens as a safe new tab', () => {
  const {source, event} = activate(openBeside(href));
  expect(event.defaultPrevented).toBe(false);
  expect(source).toMatchObject({href, target: '_blank', rel: 'noopener noreferrer'});
});

test('an enabled shared handler accepts the original link and owns its activation', () => {
  const handler = vi.fn(() => true);
  const {source, event} = activate(openBeside(href, handler));
  expect(handler).toHaveBeenCalledExactlyOnceWith(new URL(href), source);
  expect(event.defaultPrevented).toBe(true);
});

test('a shared handler that declines leaves the original new-tab activation intact', () => {
  const handler = vi.fn(() => false);
  const {source, event} = activate(openBeside(href, handler));
  expect(handler).toHaveBeenCalledExactlyOnceWith(new URL(href), source);
  expect(event.defaultPrevented).toBe(false);
  expect(source.target).toBe('_blank');
});

test('preserves modifier clicks and same-origin links even with a shared handler', () => {
  const handler = vi.fn(() => true);
  for (const input of [{button: 1}, {altKey: true}, {ctrlKey: true}, {metaKey: true}, {shiftKey: true}]) {
    const {event} = activate(openBeside(href, handler), input);
    expect(event.defaultPrevented).toBe(false);
  }
  expect(activate(openBeside('/notes', handler)).event.defaultPrevented).toBe(false);
  expect(handler).not.toHaveBeenCalled();
});
