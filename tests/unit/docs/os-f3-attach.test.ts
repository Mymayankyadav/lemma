import {readFileSync} from 'node:fs';
import {expect, it} from 'vitest';

it('documents when the OS-F3 relay consumes an attach code and grants History access', () => {
  const notes = readFileSync('docs/current/OS-F3.md', 'utf8');
  expect(notes).toMatch(/enqueuing the attach command consumes the code/i);
  expect(notes).toMatch(/releasing the signed completion binds the client and enables any approved History access/i);
  expect(notes).not.toMatch(/complete signed attachment before the code is consumed/i);
});
