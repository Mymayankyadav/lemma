const signature = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10)
const encoder = new TextEncoder()
const crcTable = Uint32Array.from({ length: 256 }, (_, index) => {
  let crc = index
  for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1
  return crc >>> 0
})

function chunk(name: string, payload: Uint8Array): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(payload.length + 12),
    view = new DataView(bytes.buffer)
  view.setUint32(0, payload.length)
  bytes.set(encoder.encode(name), 4)
  bytes.set(payload, 8)
  let crc = 0xffffffff
  for (let i = 4; i < bytes.length - 4; i++) crc = crcTable[(crc ^ bytes[i]) & 255] ^ (crc >>> 8)
  view.setUint32(bytes.length - 4, (crc ^ 0xffffffff) >>> 0)
  return bytes
}

export async function pdfPng({ width, height, data }: { width: number; height: number; data: Uint8ClampedArray }) {
  const header = new Uint8Array(13),
    view = new DataView(header.buffer)
  view.setUint32(0, width)
  view.setUint32(4, height)
  header[8] = 8
  header[9] = 6 // RGBA
  const stride = width * 4
  let y = 0
  const scanlines = new ReadableStream<Uint8Array<ArrayBuffer>>({
    pull(controller) {
      if (y === height) {
        controller.close()
        return
      }
      const source = data.subarray(y * stride, (y + 1) * stride),
        row = new Uint8Array(stride + 1)
      row[0] = 1 // PNG Sub filter, using the previous pixel's same channel.
      row.set(source.subarray(0, 4), 1)
      for (let i = 4; i < source.length; i++) row[i + 1] = source[i] - source[i - 4]
      y++
      controller.enqueue(row)
    },
  })
  const pixels = new Uint8Array(
    await new Response(scanlines.pipeThrough(new CompressionStream('deflate'))).arrayBuffer(),
  )
  return new Uint8Array(
    await new Blob([
      signature,
      chunk('IHDR', header),
      chunk('IDAT', pixels),
      chunk('IEND', new Uint8Array()),
    ]).arrayBuffer(),
  )
}
