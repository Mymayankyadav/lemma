import {webcrypto} from 'node:crypto';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {deviceLines} from '../../../src/data/line/lines';
import {deviceDrafts,type Draft} from '../../../src/actions/drafts';
import {registerBar,openBar} from '../../../src/app/line/barText';

type Store = NonNullable<Parameters<typeof deviceLines>[0]>;
type Value = NonNullable<Awaited<ReturnType<Store['get']>>>;
function fixture() {
  const store = new Map<string,Value>();
  const storage:Store = {
    async get(id) {return store.get(id);},
    async replace(id,value) {if (value) store.set(id,value);else store.delete(id);},
  };
  let owner:string|null='one',now=Date.UTC(2026,11,23);
  const book = () => deviceLines(storage,()=>owner,()=>now,'drafts:');
  const line = (i:number):Draft => ({id:String(i),page:'/tasks',source:'typed',text:'review proof '+i,at:now+i,files:['file-'+i]});
  return {store,book,open:()=>deviceDrafts(book()),line,setOwner:(id:string|null)=>{owner=id;},age:()=>{now+=31*86400000;}};
}
beforeEach(() => vi.stubGlobal('crypto',webcrypto));
afterEach(() => vi.unstubAllGlobals());

it('restores at most twenty encrypted unfinished lines and their file references, then ages them out', async () => {
  const f=fixture(),drafts=f.open();
  for (let i=0;i<21;i++) await drafts.save(f.line(i));
  const list=await f.open().list();
  expect(list).toHaveLength(20);
  expect(list[0]).toMatchObject(f.line(20));
  expect(list.at(-1)).toMatchObject(f.line(1));
  expect(new TextDecoder().decode(f.store.get('drafts:one')?.data)).not.toContain('review proof');
  f.age();
  expect(await drafts.list()).toEqual([]);
  expect(f.store.size).toBe(0);
});

it('excludes Private and locked Money, updates in place and cannot cross an account change',async () => {
  const f=fixture(),drafts=f.open();
  await drafts.save(f.line(0),true);
  await drafts.save({...f.line(1),money:true});
  await drafts.save(f.line(2));
  await drafts.save({...f.line(2),text:'changed'});
  expect((await drafts.list()).map(row => row.text)).toEqual(['changed']);
  expect(await drafts.list(false)).toHaveLength(2);
  await drafts.save({...f.line(2),text:'',files:[]});
  expect(await drafts.list()).toEqual([]);
  f.setOwner('two');
  expect(await drafts.list(false)).toEqual([]);
  f.setOwner(null);
  await f.book().clear('one');
  expect(f.store.size).toBe(0);
});

it('hands shortcut queries to an existing field only while the page has one',() => {
  const open = vi.fn();
  expect(openBar('before')).toBe(false);
  const unregister = registerBar(open);
  expect(openBar('given text',true)).toBe(true);
  expect(open).toHaveBeenCalledWith('given text',true);
  unregister();
  expect(openBar('after')).toBe(false);
});
