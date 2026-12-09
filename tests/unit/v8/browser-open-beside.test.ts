import type {MouseEvent as ReactMouseEvent} from 'react';
import {afterEach, beforeEach, expect, test, vi} from 'vitest';
import {publishAuth} from '../../../src/data/authBoundary';
import {openBeside} from '../../../src/features/browser-hub/openBeside';

const href = 'https://journal.invalid/reading';
let previousUrl: string;

function setPopOut(enabled: boolean) {
  window.history.replaceState(null, '', '?demo=0&flags=' + (enabled ? 'popOut' : '-popOut'));
}

beforeEach(() => {
  previousUrl = window.location.href;
  setPopOut(false);
});

afterEach(() => {
  window.history.replaceState(null, '', previousUrl);
  publishAuth(null);
  vi.restoreAllMocks();
});

function activate(props: ReturnType<typeof openBeside>, input: MouseEventInit = {}) {
  const shell = document.createElement('div');
  const ancestor = vi.fn();
  const source = shell.appendChild(Object.assign(document.createElement('a'), {href: props.href, rel: props.rel, target: props.target}));
  const event = new MouseEvent('click', {bubbles: true, cancelable: true, ...input});
  shell.addEventListener('click', ancestor);
  source.addEventListener('click', click => props.onClick(click as unknown as ReactMouseEvent<HTMLAnchorElement>), {once: true});
  source.dispatchEvent(event);
  return {source, event, ancestor};
}

test('with popOut off, the original link opens as a safe new tab', () => {
  const open = vi.spyOn(window, 'open').mockReturnValue(null);
  const {source, event} = activate(openBeside(href));
  expect(open).not.toHaveBeenCalled();
  expect(event.defaultPrevented).toBe(false);
  expect(source).toMatchObject({href, target: '_blank', rel: 'noopener noreferrer'});
});

test('with popOut on, the shared handler opens a window and carries the original link policy', () => {
  setPopOut(true);
  const frame = document.body.appendChild(document.createElement('iframe'));
  try {
    const popup = frame.contentWindow!;
    const navigate = vi.fn();
    popup.document.addEventListener('click', click => {
      click.preventDefault();
      const anchor = click.target as HTMLAnchorElement;
      navigate(anchor.href, anchor.rel);
    });
    const open = vi.spyOn(window, 'open').mockReturnValue(popup);
    const {event, ancestor} = activate(openBeside(href));
    expect(open).toHaveBeenCalledExactlyOnceWith('about:blank', '_blank', 'popup');
    expect(navigate).toHaveBeenCalledExactlyOnceWith(href, 'noopener noreferrer');
    expect(event.defaultPrevented).toBe(true);
    expect(ancestor).not.toHaveBeenCalled();
  } finally {
    frame.remove();
  }
});

test('a blocked popup leaves the new-tab activation intact without a second shell attempt', () => {
  setPopOut(true);
  const open = vi.spyOn(window, 'open').mockReturnValue(null);
  const {source, event, ancestor} = activate(openBeside(href));
  expect(open).toHaveBeenCalledExactlyOnceWith('about:blank', '_blank', 'popup');
  expect(event.defaultPrevented).toBe(false);
  expect(source).toMatchObject({href, target: '_blank', rel: 'noopener noreferrer'});
  expect(ancestor).not.toHaveBeenCalled();
});

test('preserves modifier clicks and same-origin links even with a shared handler', () => {
  setPopOut(true);
  const open = vi.spyOn(window, 'open').mockReturnValue(null);
  for (const input of [{button: 1}, {altKey: true}, {ctrlKey: true}, {metaKey: true}, {shiftKey: true}]) {
    const {event} = activate(openBeside(href), input);
    expect(event.defaultPrevented).toBe(false);
  }
  expect(activate(openBeside('/notes')).event.defaultPrevented).toBe(false);
  expect(open).not.toHaveBeenCalled();
});

test('suppresses a stale link when the mounted account changes', () => {
  setPopOut(true);
  publishAuth({id: 'browser-account-one'});
  const link = openBeside(href);
  publishAuth({id: 'browser-account-two'});
  const open = vi.spyOn(window, 'open').mockReturnValue(null);
  expect(activate(link).event.defaultPrevented).toBe(true);
  expect(open).not.toHaveBeenCalled();
});
