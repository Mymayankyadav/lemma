import {useCallback, useLayoutEffect, useRef, useState, type RefObject} from 'react';
import {isReflectedScroll} from './useReaderPaneSync';

/** Small direction changes should not make the reading controls flicker. */
export function nextChromeState(previous: {top: number; travel: number; collapsed: boolean}, top: number) {
  const nextTop = Math.max(0, top);
  const delta = nextTop - previous.top;
  const travel = Math.sign(delta) === Math.sign(previous.travel) ? previous.travel + delta : delta;
  const collapsed = nextTop < 24 || travel <= -12 ? false
    : nextTop > 80 && travel >= 48 ? true : previous.collapsed;
  return {top: nextTop, travel, collapsed};
}

export function useReaderChrome(
  scroller: RefObject<HTMLDivElement | null>, enabled: boolean, paused: boolean, secondary?: RefObject<HTMLElement | null>,
) {
  const [collapsed, setCollapsed] = useState(false);
  const current = useRef(false);
  const movements = useRef(new Map<HTMLElement, ReturnType<typeof nextChromeState>>());
  const reveal = useCallback(() => {
    current.current = false;
    for (const movement of movements.current.values()) {movement.travel = 0; movement.collapsed = false;}
    setCollapsed(false);
  }, []);
  useLayoutEffect(() => {
    const elements = [scroller.current, secondary?.current].filter((element): element is HTMLElement => !!element);
    if (!enabled || !elements.length) return;
    movements.current = new Map(elements.map(element => [element, {top: element.scrollTop, travel: 0, collapsed: current.current}]));
    const scroll = (event: Event) => {
      const element = event.currentTarget as HTMLElement;
      const previous = movements.current.get(element)!;
      if (paused || isReflectedScroll(event)) {
        movements.current.set(element, {...previous, top: element.scrollTop, travel: 0});
        return;
      }
      const movement = nextChromeState({...previous, collapsed: current.current}, element.scrollTop);
      movements.current.set(element, movement);
      current.current = movement.collapsed;
      setCollapsed(movement.collapsed);
    };
    const keyboard = (event: KeyboardEvent) => {
      if (event.key === 'Tab' && !paused) reveal();
    };
    for (const element of elements) element.addEventListener('scroll', scroll, {passive: true});
    elements[0].ownerDocument.addEventListener('keydown', keyboard);
    return () => {
      for (const element of elements) element.removeEventListener('scroll', scroll);
      elements[0].ownerDocument.removeEventListener('keydown', keyboard);
    };
  }, [enabled, paused, scroller, secondary, reveal]);
  return {collapsed: enabled && collapsed, reveal};
}
