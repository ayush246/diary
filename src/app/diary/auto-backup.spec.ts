import { outdated } from './auto-backup';

const file = (date: string, id = 'aaaa1111') => `diary-${date}-${id}.json`;

describe('automatic backups', () => {
  it('keeps the latest files and one for every month', () => {
    const days = (month: string, count: number) =>
      Array.from({ length: count }, (_, i) => file(`${month}-${String(i + 1).padStart(2, '0')}`));
    const names = [...days('2026-10', 3), ...days('2026-11', 4), ...days('2026-12', 16)];
    expect(outdated(names, 'aaaa1111').sort()).toEqual([
      file('2026-10-01'),
      file('2026-10-02'),
      file('2026-11-01'),
      file('2026-11-02'),
      file('2026-11-03'),
      file('2026-12-01'),
      file('2026-12-02'),
    ]);
  });

  it('never touches the files of another browser, or anything else', () => {
    const others = Array.from({ length: 28 }, (_, i) =>
      file(`2026-12-${String(i + 1).padStart(2, '0')}`, 'bbbb2222'),
    );
    const names = [...others, 'taxes.json', 'diary-backup-2026-12-01.json', 'diary-aaaa1111.json'];
    expect(outdated(names, 'aaaa1111')).toEqual([]);
  });
});
