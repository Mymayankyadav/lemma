import DOMPurify from 'dompurify';

/** An archived image may be opened as a standalone document from the browser's image menu. */
export function safeBookSvg(bytes: Uint8Array): string | null {
  const fragment = DOMPurify.sanitize(new TextDecoder().decode(bytes), {
    RETURN_DOM_FRAGMENT: true,
    USE_PROFILES: {svg: true, svgFilters: true},
    ADD_TAGS: ['use'],
    FORBID_TAGS: ['script', 'foreignObject', 'style', 'animate', 'animateTransform', 'animateMotion', 'set'],
    FORBID_ATTR: ['xml:base', 'style'],
  });
  const root = fragment.firstElementChild;
  if (root?.localName !== 'svg') return null;
  // A fragment can refer to a shape or gradient in the image. External
  // resources would issue requests when the image is opened independently.
  for (const element of [root, ...root.querySelectorAll('*')]) {
    for (const attribute of [...element.attributes]) {
      if ((attribute.localName === 'href' && !attribute.value.startsWith('#')) ||
        (/url\s*\(/i.test(attribute.value) && !/^url\(\s*#[\w:.-]+\s*\)$/i.test(attribute.value))) {
        element.removeAttributeNode(attribute);
      }
    }
  }
  return new XMLSerializer().serializeToString(root);
}
