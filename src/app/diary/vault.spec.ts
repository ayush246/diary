import { Vault } from './vault';

const FAST = 1000;
const ENTRY = { date: '2026-12-26', text: 'Dear diary, हिन्दी 🙂' };

describe('Vault', () => {
  it('opens with the right passcode only', async () => {
    const { lock, vault } = await Vault.create('pear tree river', FAST);
    const name = await vault.nameOf(ENTRY.date);
    const record = await vault.seal(name, ENTRY);

    expect(await Vault.open(lock, 'pear tree rivet')).toBeNull();
    const reopened = (await Vault.open(lock, 'pear tree river'))!;
    expect(await reopened.nameOf(ENTRY.date)).toBe(name);
    expect(await reopened.unseal(name, record)).toEqual(ENTRY);
  });

  it('reveals neither the date, the text nor the exact length', async () => {
    const { vault } = await Vault.create('pear tree river', FAST);
    const name = await vault.nameOf(ENTRY.date);
    const short = await vault.seal(name, { ...ENTRY, text: 'a' });
    const longer = await vault.seal(name, ENTRY);
    expect(name).not.toContain('2026');
    expect(atob(longer.split('.')[1])).not.toContain('Dear');
    expect(longer.length).toBe(short.length);
    expect(await vault.seal(name, ENTRY)).not.toBe(longer);
  });

  it('rejects records that were altered or swapped', async () => {
    const { vault } = await Vault.create('pear tree river', FAST);
    const name = await vault.nameOf(ENTRY.date);
    const record = await vault.seal(name, ENTRY);
    const at = 40;
    const altered = record.slice(0, at) + (record[at] === 'A' ? 'B' : 'A') + record.slice(at + 1);
    await expect(vault.unseal(name, altered)).rejects.toBeDefined();
    await expect(vault.unseal(await vault.nameOf('2026-12-25'), record)).rejects.toBeDefined();
  });

  it('keeps entries readable when the passcode changes', async () => {
    const { lock, vault } = await Vault.create('old passcode', FAST);
    const name = await vault.nameOf(ENTRY.date);
    const record = await vault.seal(name, ENTRY);

    expect(await Vault.changePasscode(lock, 'wrong', 'new passcode', FAST)).toBeNull();
    const changed = (await Vault.changePasscode(lock, 'old passcode', 'new passcode', FAST))!;
    expect(await Vault.open(changed, 'old passcode')).toBeNull();
    const reopened = (await Vault.open(changed, 'new passcode'))!;
    expect(await reopened.unseal(name, record)).toEqual(ENTRY);
  });
});
