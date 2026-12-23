import {webcrypto} from 'node:crypto';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {deviceLines, type WrittenLine} from '../../../src/data/line/lines';

type DeviceStore = NonNullable<Parameters<typeof deviceLines>[0]>;
type Sealed = NonNullable<Awaited<ReturnType<DeviceStore['get']>>>;
const DAY = 86_400_000;
function fixture() {
  let now = Date.UTC(2026,11,23), owner: string | null = 'one';
  const data = new Map<string,Sealed>();
  const store: DeviceStore = {
    async get(id) {return data.get(id);},
    async replace(id,row) {if (row) data.set(id,row); else data.delete(id);},
  };
  const book = () => deviceLines(store,() => owner,() => now);
  function line(index:number): WrittenLine {
    return {id:'line-'+index,text:'remember the next topic',page:'/',at:now+index,
      parts:[{action:'note',title:'Kept as a note',detail:'',actionNo:index,undone:false}]};
  }
  return {book,data,line,advance:(days:number) => {now += days*DAY;},switchTo:(id:string|null) => {owner = id;}};
}
beforeEach(() => vi.stubGlobal('crypto',webcrypto));
afterEach(() => vi.unstubAllGlobals());

describe('lines on this device', () => {
  it('keeps the newest 200 on restart and prunes expired data on read',async () => {
    const f = fixture(), book = f.book();
    await Promise.all(Array.from({length:201},(_,i) => book.record(f.line(i))));
    const fresh = await f.book().read();
    expect(fresh.length).toBe(200);
    expect(fresh[0].id).toBe('line-200');
    expect(fresh.at(-1)?.id).toBe('line-1');
    expect(f.data.get('one')?.key.extractable).toBe(false);
    expect(new TextDecoder().decode(f.data.get('one')?.data)).not.toContain(f.line(1).text);
    f.advance(31);
    expect(await book.read()).toHaveLength(0);
    expect(f.data.size).toBe(0);
  });
  it('preserves the owner boundary, clears on sign out and never resurrects a pending write',async () => {
    const f = fixture(), book = f.book();
    await book.record(f.line(1));
    f.switchTo('two');
    expect(await book.read()).toEqual([]);
    await book.record(f.line(2));
    const stale = book.record(f.line(3));
    f.switchTo(null);
    expect(await stale).toEqual([]);
    await book.clear('two');
    expect(f.data.has('two')).toBe(false);
    f.switchTo('one');
    expect((await book.read()).map(row => row.id)).toEqual(['line-1']);
  });
  it('stores one receipt per line and writes back the Undo for its step',async () => {
    const f = fixture(), book = f.book();
    await book.record(f.line(2));
    await book.record(f.line(2));
    await book.undone('line-2',0);
    const rows = await f.book().read();
    expect(rows).toHaveLength(1);
    expect(rows[0].parts[0]).toMatchObject({actionNo:2,undone:true});
  });
});
