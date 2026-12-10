import DOMPurify from 'dompurify'
import { EPUB_MARKUP_CHARS, MATHML_NAMESPACE as MATHML, XHTML_NAMESPACE as XHTML } from './epub-markup'
import type { EpubMarkup, EpubNode, ReadEpubMarkup } from './epub-markup'

const MAX_DOM_DEPTH = 90
const MAX_DOM_NODES = 4_096
const XMLNS = 'http://www.w3.org/2000/xmlns/'

/** The HTML parser only assigns the MathML namespace to unprefixed math tags. */
function normalizeXhtml(source: string) {
  if (!/<[\w.-]+:[\w.-]+\b/.test(source) || /<!ENTITY/i.test(source)) return source
  const xml = new DOMParser().parseFromString(source, 'application/xhtml+xml')
  if (xml.getElementsByTagName('parsererror').length) return source

  for (const element of Array.from(xml.getElementsByTagName('*'))) {
    for (const attribute of Array.from(element.attributes)) {
      if (
        attribute.namespaceURI === XMLNS &&
        attribute.prefix === 'xmlns' &&
        (attribute.value === XHTML || attribute.value === MATHML)
      ) {
        element.removeAttributeNode(attribute)
      }
    }
    if (!element.prefix || (element.namespaceURI !== XHTML && element.namespaceURI !== MATHML)) continue
    const normalized = xml.createElementNS(element.namespaceURI, element.localName)
    for (const attribute of element.attributes) {
      normalized.setAttributeNS(attribute.namespaceURI, attribute.name, attribute.value)
    }
    while (element.firstChild) normalized.appendChild(element.firstChild)
    element.replaceWith(normalized)
  }
  return new XMLSerializer().serializeToString(xml.documentElement)
}

/** Browser workers have no DOM. Only inert parsing and sanitization run here. */
export const readEpubMarkup: ReadEpubMarkup = async (kind, source, marker) => {
  if (source.length > EPUB_MARKUP_CHARS) return { truncated: true }
  let element: Element | null
  let sourceIds: WeakMap<Node, string> | undefined
  if (kind === 'xml') {
    if (/<!DOCTYPE|<!ENTITY/i.test(source)) return { truncated: false }
    const xml = new DOMParser().parseFromString(source, 'application/xml')
    if (xml.getElementsByTagName('parsererror').length) return { truncated: false }
    element = xml.documentElement
  } else {
    const safe = DOMPurify.sanitize(normalizeXhtml(source), {
      WHOLE_DOCUMENT: true,
      RETURN_DOM: true,
      USE_PROFILES: { html: true, mathMl: true },
      ADD_ATTR: ['epub:type', 'xml:id'],
      ADD_FORBID_CONTENTS: ['annotation', 'annotation-xml'],
      FORBID_TAGS: [
        'base',
        'form',
        'iframe',
        'input',
        'link',
        'meta',
        'object',
        'script',
        'style',
        'template',
        'textarea',
        'video',
        'audio',
      ],
      FORBID_ATTR: ['style', 'srcset', 'ping'],
    })
    // Keep stripped IDs as anchor data on surviving nodes. The sanitized attributes stay intact.
    for (const removed of DOMPurify.removed) {
      if ('attribute' in removed && removed.attribute?.name === 'id') {
        const id = removed.attribute.value.trim()
        if (id) (sourceIds ??= new WeakMap()).set(removed.from, id)
      }
    }
    element = safe.nodeType === 1 ? (safe as Element).querySelector('body') : null
  }
  const result: EpubMarkup = { truncated: false }
  if (!element) return result

  let nodes = 0
  function snapshot(node: Element, depth: number): EpubNode {
    const tag = node.localName.toLowerCase()
    const attrs: Record<string, string> = Object.create(null)
    for (const attr of node.attributes) attrs[attr.name] = attr.value
    const sliceId = attrs[marker]
    delete attrs[marker]
    const entry: EpubNode = { tag, attrs, children: [] }
    const sourceId = sourceIds?.get(node)
    if (sourceId) entry.sourceId = sourceId
    if (sliceId) entry.sliceId = sliceId
    if (kind === 'html' && node.namespaceURI === MATHML) entry.mathNamespace = true
    if (depth >= MAX_DOM_DEPTH || nodes >= MAX_DOM_NODES) {
      if (node.childNodes.length) result.truncated = true
      return entry
    }
    for (const child of node.childNodes) {
      if (nodes >= MAX_DOM_NODES) {
        result.truncated = true
        break
      }
      nodes++
      if (child.nodeType === 1) entry.children.push(snapshot(child as Element, depth + 1))
      else if (child.nodeType === 3 || child.nodeType === 4) entry.children.push(child.nodeValue ?? '')
    }
    return entry
  }

  result.root = snapshot(element, 0)
  return result
}
