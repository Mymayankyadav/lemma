import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {stripTypeScriptTypes} from 'node:module';

// The Edge entry point imports Deno packages and starts a server when loaded.
// Run its actual Storage helper against deterministic Storage API responses.
const source = await readFile(new URL('../../../supabase/functions/account-delete/index.ts', import.meta.url), 'utf8');
const start = source.indexOf('function safeName(');
const end = source.indexOf('Deno.serve(');
assert(start >= 0 && end > start);
const helper = stripTypeScriptTypes(source.slice(start, end) + '\nexport {purgeOwnerStorage};');
const {purgeOwnerStorage} = await import('data:text/javascript,' + encodeURIComponent(helper));

const owner = '12345678-1234-1234-1234-123456789abc';
const leaf = i => String(i).padStart(8, '0') + '.pdf';
const files = new Map([
  [owner, new Set(Array.from({length: 150000}, (_, i) => leaf(i)))],
  [owner + '/nested', new Set(['subleaf.pdf'])],
  [owner + '/nested/deep', new Set(['image.png'])],
  ['other-owner', new Set(['private.pdf'])],
]);
let removes = 0;
let lists = 0;
const folders = parent => Array.from(files)
  .filter(([key, names]) => names.size && key.startsWith(parent + '/'))
  .map(([key]) => key.slice(parent.length + 1).split('/')[0]);

const storage = {
  listBuckets: async () => ({data: [{id: 'sources'}], error: null}),
  from: () => ({
    async list(parent, {limit, offset}) {
      assert(parent === owner || parent.startsWith(owner + '/'));
      assert.equal(limit, 100);
      lists++;
      // Insertion order is name order. The virtual folders sort after all PDFs.
      const current = files.get(parent) ?? new Set();
      const rows = [];
      let position = 0;
      for (const name of current) {
        if (position++ < offset) continue;
        rows.push({id: name, name});
        if (rows.length === limit) break;
      }
      if (rows.length < limit) {
        for (const name of new Set(folders(parent))) {
          if (position++ < offset) continue;
          rows.push({id: null, name});
          if (rows.length === limit) break;
        }
      }
      return {data: rows, error: null};
    },
    async remove(paths) {
      assert(paths.length <= 100);
      for (const path of paths) {
        assert(path.startsWith(owner + '/'));
        const cut = path.lastIndexOf('/');
        assert(files.get(path.slice(0, cut))?.delete(path.slice(cut + 1)));
      }
      removes += paths.length;
      return {error: null};
    },
  }),
};

for (let attempt = 0; attempt < 4; attempt++) {
  const prior = removes;
  const priorLists = lists;
  try {
    await purgeOwnerStorage({storage}, owner);
    break;
  } catch (error) {
    assert.match(String(error), /bounded listing/);
    assert(removes > prior, 'an exhausted request must remove objects so the same retry advances');
  } finally {
    assert(lists - priorLists <= 1500, 'each cleanup respects the listing budget');
  }
}
assert.equal(removes, 150002);
assert.deepEqual([...files.get('other-owner')], ['private.pdf']);

// Some Storage implementations keep an empty folder entry, while virtual
// folders disappear once drained. Interleave both with files across pages.
const mixedFiles = new Set();
const persistentFolders = new Set();
for (let i = 0; i < 240; i++) {
  const prefix = String(i).padStart(3, '0');
  const folder = prefix + '-folder';
  mixedFiles.add(owner + '/' + folder + '/note.pdf');
  mixedFiles.add(owner + '/' + prefix + '-file.pdf');
  if (i % 2 === 0) persistentFolders.add(folder);
}
const mixedRows = parent => {
  const names = new Map();
  if (parent === owner) {
    for (const name of persistentFolders) names.set(name, null);
  }
  for (const path of mixedFiles) {
    if (!path.startsWith(parent + '/')) continue;
    const rest = path.slice(parent.length + 1);
    const boundary = rest.indexOf('/');
    if (boundary < 0) names.set(rest, rest);
    else names.set(rest.slice(0, boundary), null);
  }
  return [...names.keys()].sort().map(name => ({name, id: names.get(name)}));
};
let fault, initialCount;
const mixed = {
  listBuckets: async () => ({data: [{id: 'sources'}], error: null}),
  from: () => ({
    async list(parent, {limit, offset, sortBy}) {
      assert(parent === owner || parent.startsWith(owner + '/'));
      assert.deepEqual(sortBy, {column: 'name', order: 'asc'});
      if (fault === 'list' && mixedFiles.size < initialCount) return {data: null, error: 'temporary'};
      return {data: mixedRows(parent).slice(offset, offset + limit), error: null};
    },
    async remove(paths) {
      if (fault === 'remove' && mixedFiles.size < initialCount) return {data: null, error: 'temporary'};
      assert(paths.length <= 100);
      for (const path of paths) assert(mixedFiles.delete(path));
      return {error: null};
    },
  }),
};
for (const [failure, expected] of [['list', /Storage listing failed/], ['remove', /Storage cleanup failed/]]) {
  fault = failure;
  initialCount = mixedFiles.size;
  await assert.rejects(() => purgeOwnerStorage({storage: mixed}, owner), expected);
  assert(mixedFiles.size < initialCount, 'earlier successful deletions survive a later ' + failure + ' failure');
}
fault = undefined;
await purgeOwnerStorage({storage: mixed}, owner);
assert.equal(mixedFiles.size, 0);
assert.equal(mixedRows(owner).length, 120, 'only the persistent empty directories remain');
console.log('PASS bounded cleanup across nested owner folders, mixed pages and transient failures', {objectsRemoved: removes, listCalls: lists});
