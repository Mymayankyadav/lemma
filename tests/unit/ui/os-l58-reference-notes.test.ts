import {readFileSync} from 'node:fs';
import {describe, expect, it} from 'vitest';

const inventory = readFileSync('docs/current/OS-L58.md', 'utf8');

describe('BUG2106 OS-L58 reference inventory', () => {
  it.each(['path-sessions-empty', 'welcome-create-path', 'room-welcome-create-path'])
  ('identifies %s as an audit capture without a matching v8 reference', name => {
    const row = inventory.split('\n').find(line => line.startsWith('|') && line.includes('`' + name + '`'));
    expect(row, 'the screen must remain in the inventory').toBeDefined();
    const reference = row!.split('|').at(-2)!;
    expect(reference).toMatch(/audit captures?/);
    expect(reference).toMatch(/no dedicated v8 references?/);
  });

  it('uses the website design specification for the synced Browser hub', () => {
    const row = inventory.split('\n').find(line => line.startsWith('| More, Notebook, Browser'))!;
    expect(row).toContain('03-browser-chrome-parity.md');
    expect(row).toContain('§11');
  });
});
