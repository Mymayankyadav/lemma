/** V12 · the bar and the hub tab row run edge to edge of the content area, whatever the page column's width. CSS
 *  `100vw` counts a desktop scrollbar, so the layout viewport's width is kept in `--v12-vw` instead. */
export function watchViewportWidth(root: HTMLElement = document.documentElement): () => void {
  const set = () => root.style.setProperty('--v12-vw', `${root.clientWidth}px`);
  set();
  if (typeof ResizeObserver === 'undefined') {
    window.addEventListener('resize', set);
    return () => window.removeEventListener('resize', set);
  }
  const observer = new ResizeObserver(set);
  observer.observe(root);
  return () => observer.disconnect();
}

let watching = false;
/** Starts the watch once per page. */
export function ensureViewportWidth() {
  if (watching || typeof document === 'undefined') return;
  watching = true;
  watchViewportWidth();
}
