const appearanceAttributes = [
  'class', 'dir', 'lang', 'style', 'data-ipad', 'data-v7', 'data-v7-beta', 'data-v7-qed', 'data-v8', 'data-v12',
  'data-theme', 'data-colour-theme', 'data-appearance-mode', 'data-density', 'data-effects',
  'data-v7-reduce-effects', 'data-motion', 'data-v7-paper', 'data-v7-sky', 'data-v7-ground',
  'data-line', 'data-ln-scene', 'data-v8-muted', 'data-v8-ground',
];
const stylesheet = 'style,link[rel="stylesheet"]';

export function mirrorAttributes(source: Element, destination: Element, attributes: string[]) {
  const sync = () => {
    for (const name of attributes) {
      const value = source.getAttribute(name);
      if (value === null) destination.removeAttribute(name);
      else destination.setAttribute(name, value);
    }
  };
  sync();
  const observer = new MutationObserver(sync);
  observer.observe(source, {attributes: true, attributeFilter: attributes});
  return () => observer.disconnect();
}

export function preparePopOutDocument(source: Document, destination: Document, label: string) {
  destination.title = 'Lemma · ' + label;
  const base = destination.createElement('base');
  base.href = source.baseURI;
  destination.head.prepend(base);

  const stopAppearance = mirrorAttributes(source.documentElement, destination.documentElement, appearanceAttributes);
  const theme = source.documentElement.hasAttribute('data-line') && source.querySelector('[data-v8-theme]');
  const stopTheme = theme ? mirrorAttributes(theme,destination.body,['data-v8-theme']) : undefined;

  // Lazy routes and editors can load their styles after the window has opened.
  const copies = new Map<Element, Node>();
  const syncStyles = () => {
    const sheets = new Set(source.head.querySelectorAll(stylesheet));
    for (const [original, copy] of copies) {
      if (!sheets.has(original)) {
        copy.parentNode?.removeChild(copy);
        copies.delete(original);
      }
    }
    for (const original of sheets) {
      const copy = copies.get(original);
      if (!copy) {
        const node = destination.importNode(original, true);
        destination.head.append(node);
        copies.set(original, node);
      } else if (original.localName === 'style' && copy.textContent !== original.textContent) {
        copy.textContent = original.textContent;
      }
    }
  };

  syncStyles();
  const head = new MutationObserver(syncStyles);
  head.observe(source.head, {childList: true, subtree: true, characterData: true});
  return () => {stopTheme?.(); stopAppearance(); head.disconnect();};
}
