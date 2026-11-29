export async function readBoundedBytes(body: ReadableStream<Uint8Array> | null, limit: number): Promise<Uint8Array<ArrayBuffer>> {
  if (!body) throw new SyntaxError('Missing body')
  const reader = body.getReader()
  try {
    let size = 0
    const chunks: Uint8Array[] = []
    while (true) {
      const chunk = await reader.read()
      if (chunk.done) break
      size += chunk.value.length
      if (size > limit) { await reader.cancel(); throw new RangeError('Response too large') }
      chunks.push(chunk.value)
    }
    const bytes = new Uint8Array(size)
    let position = 0
    for (const chunk of chunks) { bytes.set(chunk,position); position+=chunk.length }
    return bytes
  } finally { reader.releaseLock() }
}

export async function readBoundedText(body: ReadableStream<Uint8Array> | null, limit: number) {
  return new TextDecoder('utf-8',{fatal:true}).decode(await readBoundedBytes(body,limit))
}
