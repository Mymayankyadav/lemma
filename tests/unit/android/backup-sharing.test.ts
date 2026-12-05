import {afterEach, expect, it, vi} from 'vitest';
import {setLemmaNativeForTests, type LemmaNativePlugin} from '../../../src/platform/bridge';
import {shareFile} from '../../../src/platform/files';
import {platformPort} from '../../../src/platform/port';

function chunkedHost(transfer: LemmaNativePlugin['shareFileChunk']) {
  const shareFileChunk = vi.fn(transfer);
  const shareEntireFile = vi.fn(async () => ({shared: true}));
  setLemmaNativeForTests({shareFile: shareEntireFile, shareFileChunk} as unknown as LemmaNativePlugin);
  vi.spyOn(platformPort, 'discover').mockReturnValue({kind: 'legacy-android', methods: ['shareFile', 'shareFileChunk']});
  return {shareEntireFile, shareFileChunk};
}

afterEach(() => {
  setLemmaNativeForTests(null);
  vi.restoreAllMocks();
});

it('sends large backups in bounded chunks and preserves split Unicode characters', async () => {
  const {shareFileChunk, shareEntireFile} = chunkedHost(async options =>
    options.operation === 'finish' ? {shared: true} : undefined);
  const prefix = '{"proof":"';
  const text = prefix + 'x'.repeat(256 * 1024 - prefix.length - 2) + '∫ 𝄞"}';
  const blob = new Blob([text], {type: 'application/json'});
  vi.spyOn(blob, 'text').mockRejectedValue(new Error('The entire backup is too large for one string'));

  expect(await shareFile(blob, 'backup.json')).toBe(true);
  expect(shareEntireFile).not.toHaveBeenCalled();
  const requests = shareFileChunk.mock.calls.map(([options]) => options);
  expect(requests.map(request => request.operation)).toEqual(['start', 'append', 'append', 'finish']);
  expect(new Set(requests.map(request => request.id)).size).toBe(1);
  expect(requests[0]).toMatchObject({name: 'backup.json', mime: 'application/json', bytes: blob.size});
  expect(requests.flatMap(request => request.operation === 'append' ? request.text : []).join('') === text).toBe(true);
});

it('cancels a partly written Android backup if the account changes', async () => {
  let current = true;
  const {shareFileChunk} = chunkedHost(async options => {
    if (options.operation === 'append') current = false;
    return undefined;
  });
  const blob = new Blob(['x'.repeat(256 * 1024 + 1)]);

  expect(await shareFile(blob, 'backup.json', undefined, () => current)).toBe(false);
  const requests = shareFileChunk.mock.calls.map(([options]) => options);
  expect(requests.map(request => request.operation)).toEqual(['start', 'append', 'cancel']);
  expect(requests[2].id).toBe(requests[0].id);
});
