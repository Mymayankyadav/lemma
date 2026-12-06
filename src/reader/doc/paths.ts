const IMAGE_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  avif: 'image/avif',
  pdf: 'application/pdf',
}

export function imageType(path: string): string | undefined {
  const extension = path.split('.').at(-1)?.toLowerCase() ?? ''
  return Object.hasOwn(IMAGE_TYPES, extension) ? IMAGE_TYPES[extension] : undefined
}

/** Resolve an archive member without allowing external or absolute paths. */
export function archivePath(path: string, relativeTo = ''): string | undefined {
  if (!path || /^[\/\\]|^[a-z][a-z0-9+.-]*:/i.test(path) || /[\\\u0000-\u001f\u007f]/.test(path)) return
  const parts = relativeTo.split('/').slice(0, -1)
  for (const part of path.split('/')) {
    if (!part || part === '.') continue
    if (part === '..') {
      if (!parts.length) return
      parts.pop()
    } else {
      parts.push(part)
    }
  }
  return parts.join('/') || undefined
}

export function safeLink(href: string): string | undefined {
  const url = href.trim()
  if (!url || /[\u0000-\u001f\u007f\\]/.test(url) || url.startsWith('//')) return
  if (/^[a-z][a-z0-9+.-]*:/i.test(url) && !/^(https?:|mailto:)/i.test(url)) return
  return url
}
