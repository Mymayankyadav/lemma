import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'

export async function decodePdfPng(encoded: string) {
  const png = Buffer.from(encoded, 'base64')
  assert.deepEqual(Array.from(png.subarray(0, 8)), [137, 80, 78, 71, 13, 10, 26, 10])
  const width = png.readUInt32BE(16), height = png.readUInt32BE(20)
  const chunks: Buffer[] = []
  for (let i = 8; i < png.length;) {
    const length = png.readUInt32BE(i)
    if (png.subarray(i + 4, i + 8).toString() === 'IDAT') chunks.push(png.subarray(i + 8, i + 8 + length))
    i += length + 12
  }
  const zlib = new Blob([Buffer.concat(chunks)]).stream().pipeThrough(new DecompressionStream('deflate'))
  const scanlines = new Uint8Array(await new Response(zlib).arrayBuffer())
  assert.equal(scanlines.length, height * (1 + width * 4))
  return { width, height, pixel(x: number, y: number) {
    const begin = y * (1 + width * 4)
    assert.equal(scanlines[begin], 1)
    const pixel = [0, 0, 0, 0]
    for (let i = 0; i <= x; i++) for (let n = 0; n < 4; n++) pixel[n] = (pixel[n] + scanlines[begin + 1 + i * 4 + n]) & 255
    return pixel
  } }
}
