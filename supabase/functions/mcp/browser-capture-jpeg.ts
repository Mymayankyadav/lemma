export const ownerCaptureBucket = 'owner-captures';
type Component = {horizontal:number;vertical:number;quantizer:number};
type HuffmanTable = Map<number,number>;
type Block = {dc:HuffmanTable;ac:HuffmanTable};

function invalidJpeg(): never {
  throw new Error('Invalid capture JPEG');
}

function word(bytes: Uint8Array, offset: number): number {
  return bytes[offset]*256+bytes[offset+1];
}

function readHuffmanTables(bytes: Uint8Array, start: number, end: number, tables: Map<number,HuffmanTable>) {
  while (start < end) {
    if (start+17 > end) invalidJpeg();
    const selector = bytes[start++];
    const kind = selector >> 4;
    if (kind > 1 || (selector & 15) > 3) invalidJpeg();
    const counts = start;
    start += 16;
    const table = new Map<number,number>();
    let code = 0;
    for (let length = 1; length <= 16; length++) {
      const count = bytes[counts+length-1];
      const prefix = 1 << length;
      // Canonical Huffman codes cannot overflow this length or use all ones.
      if (code+count >= prefix || start+count > end) invalidJpeg();
      for (let index = 0; index < count; index++) {
        const symbol = bytes[start++];
        const size = symbol & 15;
        if (kind === 0 ? symbol > 11 : size > 10 || (size === 0 && symbol !== 0 && symbol !== 0xf0)) invalidJpeg();
        table.set(prefix+code++,symbol);
      }
      code <<= 1;
    }
    if (!table.size || table.size > 256) invalidJpeg();
    tables.set(selector,table);
  }
}

function readComponents(bytes: Uint8Array, start: number, end: number, width: number, height: number) {
  const count = bytes[start+5];
  if (bytes[start] !== 8 || word(bytes,start+1) !== height || word(bytes,start+3) !== width ||
      (count !== 1 && count !== 3 && count !== 4) || end-start !== 6+3*count) invalidJpeg();
  const components = new Map<number,Component>();
  let blocks = 0;
  let maxHorizontal = 1;
  let maxVertical = 1;
  for (let offset = start+6; offset < end; offset += 3) {
    const id = bytes[offset];
    const horizontal = bytes[offset+1] >> 4;
    const vertical = bytes[offset+1] & 15;
    const quantizer = bytes[offset+2];
    if (components.has(id) || horizontal < 1 || horizontal > 4 || vertical < 1 || vertical > 4 || quantizer > 3) invalidJpeg();
    components.set(id,{horizontal,vertical,quantizer});
    blocks += horizontal*vertical;
    maxHorizontal = Math.max(maxHorizontal,horizontal);
    maxVertical = Math.max(maxVertical,vertical);
  }
  if (blocks > 10) invalidJpeg();
  for (const {horizontal,vertical} of components.values()) {
    if (maxHorizontal%horizontal !== 0 || maxVertical%vertical !== 0) invalidJpeg();
  }
  return {components,maxHorizontal,maxVertical};
}

/** Validate the entropy-coded blocks without allocating or transforming pixels. */
function readScan(bytes: Uint8Array, offset: number, blocks: readonly Block[], mcuCount: number, restartEvery: number) {
  let byte = 0;
  let remaining = 0;
  let restart = 0;

  function bit() {
    if (remaining === 0) {
      if (offset >= bytes.length) invalidJpeg();
      byte = bytes[offset++];
      if (byte === 0xff && bytes[offset++] !== 0) invalidJpeg();
      remaining = 8;
    }
    return (byte >> --remaining) & 1;
  }

  function symbol(table: HuffmanTable) {
    let code = 1;
    for (let length = 1; length <= 16; length++) {
      code = (code << 1) | bit();
      const decoded = table.get(code);
      if (decoded !== undefined) return decoded;
    }
    return invalidJpeg();
  }

  function padToByteBoundary() {
    const padding = (1 << remaining)-1;
    if ((byte & padding) !== padding) invalidJpeg();
    remaining = 0;
  }

  for (let unit = 0; unit < mcuCount; unit++) {
    if (restartEvery && unit && unit%restartEvery === 0) {
      padToByteBoundary();
      if (bytes[offset++] !== 0xff) invalidJpeg();
      while (bytes[offset] === 0xff) offset++;
      if (bytes[offset++] !== 0xd0+(restart++%8)) invalidJpeg();
    }
    for (const {dc,ac} of blocks) {
      for (let bits = symbol(dc); bits > 0; bits--) bit();
      for (let coefficient = 1; coefficient < 64;) {
        const runAndSize = symbol(ac);
        if (runAndSize === 0) break;
        coefficient += (runAndSize >> 4)+1;
        if (coefficient > 64) invalidJpeg();
        for (let bits = runAndSize & 15; bits > 0; bits--) bit();
      }
    }
  }
  padToByteBoundary();
  return offset;
}

/** Accept complete 8-bit sequential JPEGs as produced by the phone encoder. */
export function completeCaptureJpeg(bytes: Uint8Array, width: number, height: number): boolean {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return false;
  const quantizers = new Set<number>();
  const tables = new Map<number,HuffmanTable>();
  const scanned = new Set<number>();
  let frame: ReturnType<typeof readComponents> | undefined;
  let restartEvery = 0;
  let offset = 2;
  try {
    while (offset < bytes.length) {
      if (bytes[offset++] !== 0xff) return false;
      while (bytes[offset] === 0xff) offset++;
      const marker = bytes[offset++];
      if (marker === 0xd9) return !!frame && scanned.size === frame.components.size && offset === bytes.length;
      const length = word(bytes,offset);
      const start = offset+2;
      const end = offset+length;
      if (!Number.isInteger(length) || length < 2 || end > bytes.length) return false;
      if (marker === 0xdb) {
        if (length < 67 || (end-start)%65 !== 0) return false;
        for (let table = start; table < end; table += 65) {
          if (bytes[table] > 3 || bytes.subarray(table+1,table+65).includes(0)) return false;
          quantizers.add(bytes[table]);
        }
      } else if (marker === 0xc4) {
        if (length < 20) return false;
        readHuffmanTables(bytes,start,end,tables);
      } else if (marker === 0xc0 || marker === 0xc1) {
        if (frame) return false;
        frame = readComponents(bytes,start,end,width,height);
      } else if (marker === 0xdd) {
        if (length !== 4) return false;
        restartEvery = word(bytes,start);
      } else if (marker === 0xda) {
        const count = bytes[start];
        if (!frame || count < 1 || count > 4 || end-start !== 4+2*count ||
            bytes[end-3] !== 0 || bytes[end-2] !== 63 || bytes[end-1] !== 0) return false;
        const {components,maxHorizontal,maxVertical} = frame;
        const blocks: Block[] = [];
        let horizontal = 1;
        let vertical = 1;
        for (let index = 0; index < count; index++) {
          const position = start+1+2*index;
          const id = bytes[position];
          const component = components.get(id);
          const selector = bytes[position+1];
          const dc = tables.get(selector >> 4);
          const ac = tables.get(0x10 | (selector & 15));
          if (!component || scanned.has(id) || !dc || !ac || !quantizers.has(component.quantizer)) return false;
          scanned.add(id);
          if (count === 1) {
            horizontal = component.horizontal;
            vertical = component.vertical;
          }
          const repeats = count === 1 ? 1 : component.horizontal*component.vertical;
          for (let index = 0; index < repeats; index++) blocks.push({dc,ac});
        }
        const units = Math.ceil(width*horizontal/(8*maxHorizontal))*Math.ceil(height*vertical/(8*maxVertical));
        offset = readScan(bytes,end,blocks,units,restartEvery);
        continue;
      } else if (marker < 0xe0 || marker > 0xef || marker === 0xe1) {
        // APP1 holds Exif/XMP; the phone encoder does not send it.
        return false;
      }
      offset = end;
    }
  } catch {
    return false;
  }
  return false;
}
