import { MAX_SOURCE_FILE_BYTES } from '../../pdf/validate'
import { archivePath } from './paths'

export const MAX_EXPANDED_BYTES = 4 * MAX_SOURCE_FILE_BYTES
const MAX_ENTRIES = 10_000
const decoder = new TextDecoder()
type Archive = Map<string, Uint8Array>
type Warn = (message: string) => void

export const decode = (bytes: Uint8Array) => decoder.decode(bytes)

export function decodeSource(bytes: Uint8Array, warn: Warn, name: string, utf16 = false) {
  const encoding =
    utf16 && bytes[0] === 0xff && bytes[1] === 0xfe
      ? 'utf-16le'
      : utf16 && bytes[0] === 0xfe && bytes[1] === 0xff
        ? 'utf-16be'
        : 'utf-8'
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(bytes)
  } catch {
    warn('Invalid ' + encoding.toUpperCase() + ' in reader input: ' + name.slice(0, 120))
    return new TextDecoder(encoding).decode(bytes)
  }
}

async function decompress(bytes: Uint8Array<ArrayBuffer>, format: 'deflate-raw' | 'gzip', limit: number) {
  let inputOffset = 0
  const input = new ReadableStream<Uint8Array<ArrayBuffer>>({
    pull(controller) {
      if (inputOffset >= bytes.byteLength) {
        controller.close()
        return
      }
      const end = Math.min(inputOffset + 64 * 1024, bytes.byteLength)
      controller.enqueue(bytes.subarray(inputOffset, end))
      inputOffset = end
    },
  })
  const reader = input.pipeThrough(new DecompressionStream(format)).getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > limit) throw new Error('Archive expansion limit exceeded or invalid declared size.')
      chunks.push(value)
    }
  } finally {
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
  const out = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.byteLength
  }
  return out
}

const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let i = 0; i < 8; i++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0)
  return value
})

function crc32(bytes: Uint8Array) {
  let crc = 0xffffffff
  for (const byte of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 0xff]
  return (crc ^ 0xffffffff) >>> 0
}

export async function unzip(bytes: Uint8Array<ArrayBuffer>, warn: Warn): Promise<Archive> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const u16 = (at: number) => view.getUint16(at, true)
  const u32 = (at: number) => view.getUint32(at, true)
  let end = view.byteLength - 22
  const earliestEnd = Math.max(0, end - 65_535)
  while (end >= earliestEnd && (u32(end) !== 0x06054b50 || end + 22 + u16(end + 20) !== view.byteLength)) end--
  if (end < earliestEnd) throw new Error('ZIP directory is missing or truncated.')
  const count = u16(end + 10)
  const directory = u32(end + 16)
  const directoryEnd = directory + u32(end + 12)
  if (count > MAX_ENTRIES || u16(end + 4) || u16(end + 6) || u16(end + 8) !== count || directoryEnd > end) {
    throw new Error('ZIP directory exceeds limits or uses an unsupported layout.')
  }

  const files: Archive = new Map()
  let offset = directory
  let expanded = 0
  for (let i = 0; i < count; i++) {
    if (offset + 46 > directoryEnd || u32(offset) !== 0x02014b50) {
      warn('ZIP directory entry is truncated.')
      break
    }
    const flags = u16(offset + 8),
      method = u16(offset + 10)
    const checksum = u32(offset + 16),
      packed = u32(offset + 20),
      size = u32(offset + 24)
    const nameEnd = offset + 46 + u16(offset + 28)
    const next = nameEnd + u16(offset + 30) + u16(offset + 32)
    const local = u32(offset + 42)
    if (next > directoryEnd) {
      warn('ZIP directory entry is truncated.')
      break
    }
    const name = decode(bytes.subarray(offset + 46, nameEnd))
    offset = next
    if (name.endsWith('/')) continue
    const path = archivePath(name)
    if (!path || files.has(path)) {
      warn(`Skipped unsafe or duplicate ZIP member: ${name.slice(0, 120)}`)
      continue
    }
    if (flags & 1 || (method !== 0 && method !== 8)) {
      warn(`Unsupported ZIP member: ${path.slice(0, 120)}`)
      continue
    }
    if (expanded + size > MAX_EXPANDED_BYTES) {
      warn('Archive expansion limit exceeded.')
      break
    }
    if (local + 30 > directory || u32(local) !== 0x04034b50) {
      warn(`Invalid ZIP member header: ${path.slice(0, 120)}`)
      continue
    }
    const start = local + 30 + u16(local + 26) + u16(local + 28)
    if (start + packed > directory || (method === 0 && packed !== size)) {
      warn(`Invalid ZIP member size: ${path.slice(0, 120)}`)
      continue
    }
    // Account for failed entries as well, so repeated damaged members cannot exhaust the budget.
    expanded += size
    try {
      const member = bytes.subarray(start, start + packed)
      const data = method === 0 ? member : await decompress(member, 'deflate-raw', size)
      if (data.byteLength !== size || crc32(data) !== checksum) throw new Error('Checksum mismatch.')
      files.set(path, data)
    } catch {
      warn(`Could not decompress or verify ZIP member: ${path.slice(0, 120)}`)
    }
  }
  return files
}

const TAR_BLOCK = 512
const tarText = (bytes: Uint8Array) => decode(bytes).split('\0', 1)[0]
const octal = (bytes: Uint8Array) => {
  const text = tarText(bytes).trim()
  return /^[0-7]+$/.test(text) ? Number.parseInt(text, 8) : NaN
}

export async function untarGzip(bytes: Uint8Array<ArrayBuffer>, warn: Warn): Promise<Archive> {
  const tar = await decompress(bytes, 'gzip', MAX_EXPANDED_BYTES)
  const files: Archive = new Map()
  let offset = 0
  for (let entry = 0; offset < tar.length; entry++) {
    if (entry >= MAX_ENTRIES) {
      warn('TAR entry limit reached.')
      break
    }
    const header = tar.subarray(offset, offset + TAR_BLOCK)
    if (header.length !== TAR_BLOCK) {
      warn('TAR header is truncated.')
      break
    }
    if (header.every((byte) => byte === 0)) return files
    const checksum = header.reduce((sum, byte, i) => sum + (i >= 148 && i < 156 ? 32 : byte), 0)
    if (octal(header.subarray(148, 156)) !== checksum || !tarText(header.subarray(257, 263)).startsWith('ustar')) {
      warn('Invalid ustar header or checksum.')
      break
    }
    const size = octal(header.subarray(124, 136))
    const start = offset + TAR_BLOCK
    const next = start + Math.ceil(size / TAR_BLOCK) * TAR_BLOCK
    if (!Number.isSafeInteger(size) || next > tar.length) {
      warn('TAR member is truncated or has an invalid size.')
      break
    }
    offset = next
    const type = header[156]
    if (type === 53) continue // Directory.
    const name = tarText(header.subarray(0, 100))
    const prefix = tarText(header.subarray(345, 500))
    const path = archivePath(prefix ? `${prefix}/${name}` : name)
    if (!path || files.has(path) || (type !== 0 && type !== 48)) {
      warn(`Skipped unsupported, unsafe or duplicate TAR member: ${name.slice(0, 120)}`)
      continue
    }
    files.set(path, tar.subarray(start, start + size))
  }
  if (offset === tar.length) warn('TAR end marker is missing.')
  return files
}
