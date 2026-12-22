// @vitest-environment node
import {describe, expect, it, vi} from 'vitest';
import {PathTransfer, fingerprint, type StudySource} from '../../../src/features/new-project/pathTransfer';
import {MAX_SOURCE_FILE_BYTES} from '../../../src/pdf/validate';

const picked = (name: string, body = name, type = ''): StudySource => {
  const file = new File([body], name, {type});
  return {name, type, size: file.size, resolve: async () => file, current: () => true};
};
function setup(sources: StudySource[]) {
  const path = {slug: 'study', id: 'abc', title: 'Study', status: 'planning' as const};
  let active = true;
  const transfer = new PathTransfer({sources, current: () => active, back: vi.fn(), open: vi.fn()});
  const create = vi.fn(async () => path);
  const add = vi.fn(async (_arg: {file: File; projectId: string}) => {});
  const list = vi.fn(async () => [] as (typeof path)[]);
  const read = vi.fn(async () => ({project: path, sources: [] as {projectId: string; sha256: string; status: 'ready'}[]}));
  return {path, transfer, port: {create, list, read, add}, drop: () => { active = false; }};
}

describe('one Study path for an intake draft', () => {
  it('preserves the source order and type, with a reason per rejected file', async () => {
    const {port, transfer} = setup([picked('Measure_theory.pdf'), picked('photo.jpg','x','image/jpeg'), picked('details.md'), picked('body.tex')]);
    expect(transfer.snapshot().name).toBe('Measure theory');
    expect(transfer.snapshot().rows.map(x => x.message)).toEqual(['Waiting','Images cannot be study sources','Waiting','Waiting']);
    transfer.rename('Study');
    await transfer.submit(port);
    expect(port.create).toHaveBeenCalledWith({title: 'Study'});
    expect(port.add.mock.calls.map(([{file}]) => file.name)).toEqual(['Measure_theory.pdf','details.md','body.tex']);
    expect(transfer.snapshot().rows.filter(r => r.state === 'added').map(r => r.format)).toEqual(['PDF','Markdown','TeX']);
  });

  it('enforces the inclusive 50 MB boundary, empties and type before reading, whatever the number of files', async () => {
    const {transfer} = setup([{...picked('ok.pdf'),size:MAX_SOURCE_FILE_BYTES},
      {...picked('big.md'),size:MAX_SOURCE_FILE_BYTES+1}, picked('empty.tex',''), picked('wrong.csv'), picked('extra.md'), picked('sixth.md')]);
    expect(transfer.snapshot().rows.map(x => x.state)).toEqual(['waiting','excluded','excluded','excluded','waiting','waiting']);
    expect(transfer.snapshot().rows.slice(1,4).map(x => x.message)).toEqual(
      ['This file is over 50 MB','This file is empty','Choose a PDF, TeX or Markdown file']);
    const empty = setup([]);
    empty.transfer.rename('Study');
    await empty.transfer.submit(empty.port);
    expect(empty.port.create).not.toHaveBeenCalled();
  });

  it('takes more than five valid files and adds them all in order', async () => {
    const names = Array.from({length: 7}, (_, i) => 'part-' + (i + 1) + '.md');
    const {port, transfer} = setup([...Array.from({length: 5}, () => picked('photo.png','x','image/png')), ...names.map(name => picked(name))]);
    expect(transfer.snapshot().rows.slice(5).map(x => x.state)).toEqual(Array(7).fill('waiting'));
    await transfer.submit(port);
    expect(port.add.mock.calls.map(([{file}]) => file.name)).toEqual(names);
  });

  it('adds and removes files until the path is made, and lets go of a removed file', async () => {
    const release = vi.fn();
    const {port, transfer} = setup([picked('photo.png','x','image/png'), {...picked('first.md'), release}]);
    transfer.append([picked('second.tex')]);
    transfer.remove(transfer.snapshot().rows[1].id);
    expect(release).toHaveBeenCalledOnce();
    expect(transfer.snapshot().rows.map(row => row.name)).toEqual(['photo.png','second.tex']);
    port.add.mockRejectedValueOnce(new Error());
    await transfer.submit(port);
    transfer.append([picked('late.md')]);
    transfer.remove(transfer.snapshot().rows[1].id);
    expect(transfer.snapshot().rows.map(row => row.state)).toEqual(['excluded','failed']);
    await transfer.submit(port, 1);
    expect(port.add.mock.calls.map(([{file}]) => file.name)).toEqual(['second.tex','second.tex']);
  });

  it('checks empty and taken names before creating and accepts an edit', async () => {
    const {path, port, transfer} = setup([picked('Study.md')]);
    transfer.rename(' ');
    await transfer.submit(port);
    transfer.rename('study');
    port.list.mockResolvedValueOnce([path]);
    await transfer.submit(port);
    expect(port.create).not.toHaveBeenCalled();
    expect(transfer.snapshot().error).toContain('taken');
    transfer.rename('Analysis');
    await transfer.submit(port);
    expect(port.create).toHaveBeenCalledTimes(1);
  });

  it('checks duplicate content even under a different name', async () => {
    const {port, transfer} = setup([picked('Study.md','same'), picked('copy.md','same')]);
    await transfer.submit(port);
    expect(port.add).toHaveBeenCalledTimes(1);
    expect(transfer.snapshot().rows[1].message).toBe('Already in this path');
  });

  it('keeps Open path available during upload, prevents repeat taps and retries only the failed row', async () => {
    const {port, transfer} = setup([picked('Study.md'), picked('proof.tex'), picked('text.pdf')]);
    port.add.mockImplementationOnce(async () => {
      expect(transfer.snapshot().path?.id).toBe('abc');
      expect(transfer.snapshot().busy).toBe(true);
    }).mockRejectedValueOnce(new Error('interrupted'));
    await Promise.all([transfer.submit(port), transfer.submit(port)]);
    expect(transfer.snapshot().rows.map(x => x.state)).toEqual(['added','failed','added']);
    await transfer.submit(port, 0);
    await Promise.all([transfer.submit(port, 1), transfer.submit(port, 1)]);
    await transfer.submit(port);
    expect(port.create).toHaveBeenCalledTimes(1);
    expect(port.add.mock.calls.map(([x]) => [x.projectId,x.file.name])).toEqual([
      ['abc','Study.md'],['abc','proof.tex'],['abc','text.pdf'],['abc','proof.tex']]);
    expect(transfer.snapshot().rows.every(x => x.state === 'added')).toBe(true);
  });

  it('reconciles a lost create response with a fresh path list without repeating the insert', async () => {
    const {path, port, transfer} = setup([picked('Study.md')]);
    port.list.mockResolvedValueOnce([]).mockRejectedValueOnce(new Error()).mockResolvedValueOnce([path]);
    port.create.mockRejectedValueOnce(new Error());
    await transfer.submit(port);
    expect(transfer.snapshot().checking).toBe(true);
    expect(port.add).not.toHaveBeenCalled();
    await transfer.submit(port);
    expect(port.create).toHaveBeenCalledTimes(1);
    expect(port.add).toHaveBeenCalledTimes(1);
    expect(transfer.snapshot().path?.id).toBe(path.id);
  });

  it('does not guess between ambiguous responses or create again on an uncertain insert', async () => {
    const {path, port, transfer} = setup([picked('Study.md')]);
    port.list.mockResolvedValueOnce([]).mockResolvedValue([path,{...path,id:'other'}]);
    port.create.mockRejectedValueOnce(new Error());
    await transfer.submit(port);
    await transfer.submit(port);
    expect(port.create).toHaveBeenCalledTimes(1);
    expect(port.add).not.toHaveBeenCalled();
  });

  it('uses a matching ready source to recover from a dropped upload response', async () => {
    const file = picked('Study.md');
    const {path, port, transfer} = setup([file]);
    port.add.mockRejectedValueOnce(new Error());
    port.read.mockResolvedValueOnce({project:path,sources:[{projectId:path.id,status:'ready',sha256:await fingerprint((await file.resolve())!)}]});
    await transfer.submit(port);
    expect(transfer.snapshot().rows[0].message).toBe('Added');
    await transfer.submit(port, 0);
    expect(port.add).toHaveBeenCalledTimes(1);
  });

  it('announces each source progress change only once', async () => {
    const {port, transfer} = setup([picked('Study.md')]);
    const messages: string[] = [];
    transfer.subscribe(() => messages.push(transfer.snapshot().rows[0].message));
    await transfer.submit({...port, add: async ({onProgress}) => {
      for (const page of [2,2,3]) onProgress({phase:'uploading',page,pageCount:5,message:''});
    }});
    expect(messages.filter(text => text.startsWith('Uploading'))).toEqual(['Uploading 40%','Uploading 60%']);
  });

  it('requires a new choice after revocation and stops on owner change during create', async () => {
    const first = picked('Study.md');
    const {port, transfer} = setup([first]);
    first.current = () => false;
    await transfer.submit(port);
    expect(port.add).not.toHaveBeenCalled();
    expect(port.create).not.toHaveBeenCalled();
    expect(transfer.snapshot().rows[0].message).toBe('Pick again');
    const other = setup([picked('Study.md')]);
    other.port.create.mockImplementationOnce(async () => {other.drop(); return other.path;});
    await other.transfer.submit(other.port);
    expect(other.port.add).not.toHaveBeenCalled();
    expect(other.transfer.snapshot().path).toBeNull();
  });
});

it('keeps intake reads local to the chosen destination and resolves a native reference only once on retry', async () => {
  const {selectedStudySources} = await import('../../../src/features/attachments/studyDestination');
  const pdf = new File(['one'],'Chapter.pdf',{type:'application/pdf'});
  const item = {transientRef:'attachment-1', displayName:pdf.name, declaredType:pdf.type, size:pdf.size,
    source:'share', accessState:'ready'} as const;
  const resolve = vi.fn(async () => pdf);
  const selection = selectedStudySources([item, {...item, transientRef:'revoked', accessState:'denied'}], {
    resolve, available:() => true, current:() => true, back:vi.fn(), open:vi.fn()
  });
  const {port} = setup([]);
  expect(resolve).not.toHaveBeenCalled();
  port.add.mockRejectedValueOnce(new Error());
  await selection.submit(port);
  await selection.submit(port,0);
  expect(resolve).toHaveBeenCalledExactlyOnceWith('attachment-1');
  expect(port.add).toHaveBeenCalledTimes(2);
  expect(selection.snapshot().rows.map(r => r.message)).toEqual(['Added','Pick again']);
});

it('releases the sheet and asks for the files again when the selection ends during or before an upload', async () => {
  const {path, port, transfer, drop} = setup([picked('Study.md'), picked('proof.tex')]);
  port.add.mockImplementationOnce(async () => {drop();});
  await transfer.submit(port);
  expect(transfer.snapshot()).toMatchObject({path: {id: path.id}, busy: false});
  expect(transfer.snapshot().rows.map(row => row.message)).toEqual(['Pick again','Pick again']);
  const early = setup([picked('Study.md')]);
  early.drop();
  await early.transfer.submit(early.port);
  expect(early.port.create).not.toHaveBeenCalled();
  expect(early.transfer.snapshot()).toMatchObject({busy: false, rows: [{message: 'Pick again'}]});
});
