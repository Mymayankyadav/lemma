// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { decryptMoneyBackup, encryptMoneyBackup } from '../../../src/data/money/backup';

describe('encrypted Money export', () => {
  it('round trips Unicode records without plaintext and uses fresh randomness', async () => {
    const record = JSON.stringify({ amountMinor: 1720000, label: 'बैंक', secretNote: 'private-account-record' });
    const first = await encryptMoneyBackup(record, 'a long private passphrase');
    const second = await encryptMoneyBackup(record, 'a long private passphrase');
    expect(first).not.toContain('private-account-record'); expect(first).not.toContain('1720000'); expect(first).not.toEqual(second);
    expect(await decryptMoneyBackup(first, 'a long private passphrase')).toBe(record);
    await expect(decryptMoneyBackup(first, 'a different long password')).rejects.toThrow();
    const altered = JSON.parse(first); altered.ciphertext = (altered.ciphertext[0] === 'A' ? 'B' : 'A') + altered.ciphertext.slice(1);
    await expect(decryptMoneyBackup(JSON.stringify(altered), 'a long private passphrase')).rejects.toThrow();
    await expect(decryptMoneyBackup(JSON.stringify({ ...JSON.parse(first), iterations: 1 }), 'a long private passphrase')).rejects.toThrow('Unsupported');
  });
  it('refuses a short export password', async () => {
    await expect(encryptMoneyBackup('{}', 'short')).rejects.toThrow('12');
  });
});
