import {useCallback, useLayoutEffect, useRef, useState, type RefObject} from 'react';

/** Small direction changes should not make the reading controls flicker. */
export function nextChromeState(previous: {top: number; travel: number; collapsed: boolean}, top: number) {
  const nextTop = Math.max(0, top);
  const delta = nextTop - previous.top;
  const travel = Math.sign(delta) === Math.sign(previous.travel) ? previous.travel + delta : delta;
  const collapsed = nextTop < 24 || travel <= -12 ? false
    : nextTop > 80 && travel >= 48 ? true : previous.collapsed;
  return {top: nextTop, travel, collapsed};
}

export function useReaderChrome(scroller: RefObject<HTMLDivElement | null>, enabled: boolean, paused: boolean) {
  const [collapsed, setCollapsed] = useState(false);
  const movement = useRef({top: 0, travel: 0, collapsed: false});
  const reveal = useCallback(() => {
    movement.current.travel = 0;
    movement.current.collapsed = false;
    setCollapsed(false);
  }, []);
  useLayoutEffect(() => {
    const element = scroller.current;
    if (!enabled || !element) return;
    movement.current.top = element.scrollTop;
    movement.current.travel = 0;
    const scroll = () => {
      if (paused) {
        movement.current = {...movement.current, top: element.scrollTop, travel: 0};
        return;
      }
      movement.current = nextChromeState(movement.current, element.scrollTop);
      setCollapsed(movement.current.collapsed);
    };
    const keyboard = (event: KeyboardEvent) => {
      if (event.key === 'Tab' && !paused) reveal();
    };
    element.addEventListener('scroll', scroll, {passive: true});
    element.ownerDocument.addEventListener('keydown', keyboard);
    return () => {
      element.removeEventListener('scroll', scroll);
      element.ownerDocument.removeEventListener('keydown', keyboard);
    };
  }, [enabled, paused, scroller, reveal]);
  return {collapsed: enabled && collapsed, reveal};
}
