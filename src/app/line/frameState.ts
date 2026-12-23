import type {BarAssistant} from '../../ui/line/Bar';
import {useLayoutEffect, useSyncExternalStore} from 'react';

/** What a page can ask of the frame around it. */
export type LineFrameRequest = {
  /** The quiet words in the bar on this page. */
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
function settle() {
  current = requests.at(-1) ?? none;
  if (typeof document !== 'undefined') {
    if (current.scene) document.documentElement.dataset.lnScene = current.scene;
    else delete document.documentElement.dataset.lnScene;
  }
  for (const listener of listeners) listener();
}

/** Called by a page of the new look; the frame goes back to normal when the page leaves. */
export function useLineFrame({placeholder, scene, bar, places, subject, assistant, web}: LineFrameRequest) {
  useLayoutEffect(() => {
    const request = {placeholder, scene, bar, places, subject, assistant, web};
    requests = [...requests, request];
    settle();
    return () => { requests = requests.filter(item => item !== request); settle(); };
  }, [placeholder, scene, bar, places, subject, assistant, web]);
}

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const useLineFrameRequest = () => useSyncExternalStore(subscribe, () => current, () => none);
