import {useEffect, type RefObject} from 'react';

export function useMathOverflow(ref: RefObject<HTMLElement | null>, html: string) {
  useEffect(() => {
    const root = ref.current;
    // A formula inside a label or control wraps with the control's other text.
    if (!root || !root.closest('[data-v7]') || root.closest('a[href],button,label,[role="button"],[role="option"],[role="radio"]')) return;
    const formulas = [...root.querySelectorAll<HTMLElement>('.katex-display, .katex:not(.katex-display .katex)')];
    if (!formulas.length) return;
    function measure() {
      for (const formula of formulas) {
        const overflow = getComputedStyle(formula).overflowX;
        if ((overflow === 'auto' || overflow === 'scroll') && formula.scrollWidth > formula.clientWidth + 1) {
          formula.tabIndex = 0;
          formula.dataset.mathScroll = '';
          formula.setAttribute('role', 'group');
          formula.setAttribute('aria-label', 'Scrollable maths');
        } else {
          formula.removeAttribute('tabindex');
          delete formula.dataset.mathScroll;
          formula.removeAttribute('role');
          formula.removeAttribute('aria-label');
        }
      }
    }
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    observer?.observe(root);
    formulas.forEach(formula => observer?.observe(formula));
    let active = true;
    void document.fonts?.ready.then(() => { if (active) measure(); });
    measure();
    return () => { active = false; observer?.disconnect(); };
  }, [ref, html]);
}
