const encoder = new TextEncoder();
const frameDomain = encoder.encode('lemma.a5.local\0');

function uuidBytes(id: string) {
  const hex = id.replaceAll('-','');
  return Uint8Array.from({length:16},(_,index) => Number.parseInt(hex.slice(index*2,index*2+2),16));
}

export function deviceStatementFrame(domain: string, owner: string, device: string, request: string, session: string | null,
  digest: Uint8Array<ArrayBuffer>) {
  const parts = [encoder.encode(domain),uuidBytes(owner),uuidBytes(device),uuidBytes(request),Uint8Array.of(session ? 1 : 0),
    ...(session ? [uuidBytes(session)] : []),digest];
  const length = parts.reduce((total,part) => total+part.length,0);
  const frame = new Uint8Array(frameDomain.length+6+length);
  frame.set(frameDomain);
  frame.set([1,1],frameDomain.length);
  new DataView(frame.buffer).setUint32(frameDomain.length+2,length);
  let offset = frameDomain.length+6;
  for (const part of parts) {
    frame.set(part,offset);
    offset += part.length;
  }
  return frame;
}

export function postgresBytes(bytes: Uint8Array): string {
  return '\\x' + Array.from(bytes,byte => byte.toString(16).padStart(2,'0')).join('');
}

// Input must already have passed JSON parsing. Check exact signed bytes so
// different JSON parsers cannot disagree about a duplicate member's value.
export function hasUniqueJsonMembers(json: string, nested: boolean): boolean {
  const objects: (Set<string> | null)[] = [];
  for (let index = 0; index < json.length; index++) {
    const token = json[index];
    if (token === '{') objects.push(nested || objects.length === 0 ? new Set() : null);
    else if (token === '[') objects.push(null);
    else if (token === '}' || token === ']') objects.pop();
    else if (token === '"') {
      let end = index+1;
      while (json[end] !== '"') end += json[end] === '\\' ? 2 : 1;
      const names = objects.at(-1);
      if (names) {
        let next = end+1;
        while (/\s/.test(json[next] ?? '')) next++;
        if (json[next] === ':') {
          const name: string = JSON.parse(json.slice(index,end+1));
          if (names.has(name)) return false;
          names.add(name);
        }
      }
      index = end;
    }
  }
  return true;
}
