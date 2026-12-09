import type { OwnerCaptureV2 } from '../../src/contracts/index.ts'

const outlineByteLimit = 16 * 1024
const utf8 = new TextEncoder()

/** Check source-page and byte constraints after wire shape validation. */
export function validateOwnerCaptureSemantics(wire: unknown): boolean {
  const { kind, url, outline } = wire as OwnerCaptureV2
  return (url === '' ? kind === 'file' : URL.canParse(url)) &&
    (outline === undefined || utf8.encode(outline).length <= outlineByteLimit)
}
