import {useEffect, type RefObject} from 'react';

export function useMathOverflow(ref: RefObject<HTMLElement | null>, html: string) {
  useEffect(() => {
    const root = ref.current;
    // A formula inside a label or control wraps with the control's other text.
    if (!root || !root.closest('[data-v7]') || root.closest('a[href],button,label,[role="button"],[role="option"],[role="radio"]')) return;
    const formulas = [...root.querySelectorAll<HTMLElement>('.katex-display, .katex:not(.katex-display .katex)')];
    if (!formulas.length) return;
    function measure() {
      const v8 = root!.ownerDocument.documentElement.hasAttribute('data-v8-screen');
      for (const formula of formulas) {
        const {overflowX, overflowY} = getComputedStyle(formula);
        const scrollsX = (overflowX === 'auto' || overflowX === 'scroll') && formula.scrollWidth - formula.clientWidth > (v8 ? 1 : 0);
        // Inline subscripts sometimes overflow a line box vertically when overflow-x also makes overflow-y automatic.
        const scrollsY = (!v8 || formula.matches('.katex-display')) &&
          (overflowY === 'auto' || overflowY === 'scroll') && formula.scrollHeight > formula.clientHeight;
        if (scrollsX || scrollsY) {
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
