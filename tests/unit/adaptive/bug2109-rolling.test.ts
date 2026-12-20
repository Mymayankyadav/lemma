// @vitest-environment node
import {describe,expect,it} from 'vitest';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {fingerprint as historical} from '../../fixtures/bug2109-210301/items.ts';
import {fingerprint as current} from '../../../supabase/functions/_shared/adaptive/items.ts';

describe('BUG2103 at 210301',()=>{
  const fingerprint=historical;
  it('runs the actual earlier client snapshot',()=>{
    const source=readFileSync(new URL('../../fixtures/bug2109-210301/items.ts',import.meta.url));
    expect(createHash('sha256').update(source).digest('hex')).toBe('809f3572d4afad15e5edf74cc3cb1e52df333f553bef2972c1290024e93b0a4c');
  });
  it('BUG2103 keeps all nested-endpoint interval boundaries distinct in strong identities',async()=>{
    const forms=['[f(0),g(1)]','(f(0),g(1))','[f(0),g(1))','(f(0),g(1)]'];
    const keys=await Promise.all(forms.map(form=>fingerprint('Is zero in '+form+'?')));
    expect(new Set(keys).size).toBe(4);
    for(const key of keys){
      expect(key).toMatch(/^v4-[a-f0-9]{36}$/);
      expect(key).not.toBe('v3-b5410b044cf68f36a1844953937b400f0ff2');
    }
    expect(await fingerprint(String.raw`Is zero in $\left[ f(0),\,g(1)\right]$?`)).toBe(keys[0]);
    expect(await fingerprint('Is zero in [max(0,1),min(2,3)]?')).not.toBe(await fingerprint('Is zero in (max(0,1),min(2,3)]?'));
    expect(await fingerprint('Use the vector [f(0),g(1)].')).toBe(await fingerprint('Use the vector (f(0),g(1)).'));
  });
  it('distinguishes two determinant prompts that collided under the previous hash',async()=>{
    const first=await fingerprint('Find the determinant of [[62804,2],[17,26180]]');
    const second=await fingerprint('Find the determinant of [[24180,2],[17,50724]]');
    expect(first).not.toBe(second);
    expect(first).toMatch(/^v4-[0-9a-f]{36}$/);
  });
});

describe('BUG2109 after 210901',()=>{
  const fingerprint=current;
  it('BUG2109 keeps all nested-endpoint interval boundaries distinct in strong identities',async()=>{
    const forms=['[f(0),g(1)]','(f(0),g(1))','[f(0),g(1))','(f(0),g(1)]'];
    const keys=await Promise.all(forms.map(form=>fingerprint('Is zero in '+form+'?')));
    expect(new Set(keys).size).toBe(4);
    for(const key of keys){
      expect(key).toMatch(/^v3-[a-f0-9]{36}$/);
    }
    // The final open interval canonically owns a v3 key that older, closed
    // history may already occupy. Storage safety is checked in the SQL suite.
    expect(keys[1]).toBe('v3-b5410b044cf68f36a1844953937b400f0ff2');
    expect(await fingerprint(String.raw`Is zero in $\left[ f(0),\,g(1)\right]$?`)).toBe(keys[0]);
    expect(await fingerprint('Is zero in [max(0,1),min(2,3)]?')).not.toBe(await fingerprint('Is zero in (max(0,1),min(2,3)]?'));
    expect(await fingerprint('Use the vector [f(0),g(1)].')).toBe(await fingerprint('Use the vector (f(0),g(1)).'));
  });
});
