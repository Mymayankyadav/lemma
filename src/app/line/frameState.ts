import type {BarProps} from '../../ui/line/Bar';
import type {BarAssistant} from '../../ui/line/Bar';
import {useLayoutEffect, useSyncExternalStore} from 'react';

/** What a page can ask of the frame around it. */
export type LineFrameRequest = {
  /** The quiet words in the bar on this page. */
  call?: BarProps['call'];
  live?: BarProps['live'];
  stop?: boolean;
  onHold?: BarProps['onHold'];
  placeholder?: string;
  subject?: string;
  /** Supplied only for a verified listening session. */
  assistant?: BarAssistant;
  web?: boolean;
  /** `night` draws the page and the frame on the night ground, whatever the theme. */
  scene?: 'night';
  /** Leave the bar or the places out (a page that fills the screen). */
  bar?: boolean; places?: boolean;
};

const none: LineFrameRequest = {};
let requests: LineFrameRequest[] = [], current = none;
const listeners = new Set<() => void>();
let sessionNumber: LineFrameRequest['live'];
export function useSessionNumber(value: LineFrameRequest['live']) {
  useLayoutEffect(() => {
    if (!value) return;
    sessionNumber = value;
    settle();
    return () => {
      if (sessionNumber === value) { sessionNumber = undefined; settle(); }
    };
  }, [value]);
}

function settle() {
  current = requests.at(-1) ?? none;
  if (sessionNumber && !current.live) current = {...current, live:sessionNumber};
  if (typeof document !== 'undefined') {
    if (current.scene) document.documentElement.dataset.lnScene = current.scene;
    else delete document.documentElement.dataset.lnScene;
    // The shell applies its own colour theme to body, so a night scene must override that scope too.
    if (document.body) {
      if (current.scene) document.body.dataset.lnScene = current.scene;
      else delete document.body.dataset.lnScene;
    }
  }
  for (const listener of listeners) listener();
}

/** Called by a page of the new look; the frame goes back to normal when the page leaves. */
export function useLineFrame({placeholder, scene, bar, places, subject, assistant, web}: LineFrameRequest) {
  const {call, live, stop, onHold} = arguments[0] as LineFrameRequest;
  useLayoutEffect(() => {
    const request = {placeholder, scene, bar, places, subject, assistant, web};
    requests = [...requests, request];
    settle();
    return () => { requests = requests.filter(item => item !== request); settle(); };
  }, [placeholder, scene, bar, places, subject, assistant, web]);
  useLayoutEffect(() => {
    if (!call && !live && !stop && !onHold) return;
    const request = {placeholder, scene, bar, places, subject, assistant, web, call, live, stop, onHold};
    requests = [...requests, request];
    settle();
    return () => { requests = requests.filter(item => item !== request); settle(); };
  }, [placeholder, scene, bar, places, subject, assistant, web, call, live, stop, onHold]);
}

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const useLineFrameRequest = () => useSyncExternalStore(subscribe, () => current, () => none);
