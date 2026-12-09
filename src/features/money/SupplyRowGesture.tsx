import { useCallback, useEffect, useRef, type ReactNode } from 'react';
import { fromEdge } from '../../ui/v7/edges';

type Gesture = { pointerId: number; x: number; y: number; timer: number; held: boolean };

export function SupplyRowGesture({ children, onHold, onBought, onFinished, allowButtons = false }: {
  children: ReactNode; onHold: () => void; onBought: () => void; onFinished: () => void; allowButtons?: boolean;
}) {
  const gesture = useRef<Gesture | null>(null);
  const suppressClick = useRef(0);
  const clear = useCallback(() => {
    if (gesture.current) window.clearTimeout(gesture.current.timer);
    gesture.current = null;
  }, []);
  useEffect(() => {
    const onVisibility = () => { if (document.visibilityState !== 'visible') clear(); };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('blur', clear);
    return () => {
      clear();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('blur', clear);
    };
  }, [clear]);

  return <div className="money-row-wrap" style={{ touchAction: 'pan-y' }}
    onPointerDown={event => {
      if (!event.isPrimary || fromEdge(event.clientX)) return;
      const button = event.target instanceof Element ? event.target.closest('button') : null;
      if (allowButtons ? event.button !== 0 || button?.hasAttribute('aria-haspopup') : event.pointerType === 'mouse' || button) return;
      clear();
      suppressClick.current = 0;
      const next = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, timer: 0, held: false };
      next.timer = window.setTimeout(() => {
        next.held = true;
        suppressClick.current = Date.now() + 600;
        onHold();
      }, 500);
      gesture.current = next;
    }}
    onPointerMove={event => {
      const active = gesture.current;
      if (active?.pointerId !== event.pointerId) return;
      const dx = event.clientX - active.x, dy = event.clientY - active.y;
      if (Math.hypot(dx, dy) > 10) window.clearTimeout(active.timer);
      if (allowButtons && Math.abs(dx) > Math.max(10, Math.abs(dy) * 1.5)) event.currentTarget.setPointerCapture?.(event.pointerId);
    }}
    onPointerUp={event => {
      const active = gesture.current;
      if (active?.pointerId !== event.pointerId) return;
      clear();
      if (active.held) { suppressClick.current = Date.now() + 600; return; }
      const dx = event.clientX - active.x, dy = event.clientY - active.y;
      if (Math.abs(dx) < 60 || Math.abs(dx) <= 1.5 * Math.abs(dy)) return;
      suppressClick.current = Date.now() + 600;
      if (dx > 0) onBought(); else onFinished();
    }}
    onPointerCancel={clear}
    onContextMenu={event => { if (gesture.current) event.preventDefault(); }}
    onClickCapture={event => {
      if (event.detail && Date.now() <= suppressClick.current) {
        event.preventDefault();
        event.stopPropagation();
        suppressClick.current = 0;
      }
    }}>{children}</div>;
}
