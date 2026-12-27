import { chooseModel, PREFERRED_MODEL, promptFor, tidyReply } from './companion';
import { REPLY_MARK } from './hand';
import { layOut, revise } from './layout';

describe('writing back', () => {
  it('only ever uses a model that runs on this computer', () => {
    const cloud = [
      { name: 'big:120b-cloud' },
      { name: 'big:cloud' },
      { name: 'other', remote_host: 'https://ollama.com' },
      { name: 'another', remote_model: 'x' },
    ];
    expect(chooseModel(cloud)).toBeUndefined();
    expect(chooseModel([{ name: 'nomic-embed-text' }])).toBeUndefined();
    expect(chooseModel([...cloud, { name: 'small:1b' }])).toBe('small:1b');
    expect(chooseModel([{ name: 'small:1b' }, { name: PREFERRED_MODEL }])).toBe(PREFERRED_MODEL);
  });

  it('shows drawings only to a model that can see', () => {
    const see = { name: 'eyes', capabilities: ['completion', 'vision'] };
    const blind = { name: 'blind', capabilities: ['completion'] };
    expect(chooseModel([blind, see], true)).toBe('eyes');
    expect(chooseModel([blind], true)).toBeUndefined();
    expect(chooseModel([{ ...see, name: 'eyes:cloud' }], true)).toBeUndefined();
    const day = { date: '2026-12-01', text: '' };
    expect(promptFor([day], day.date, true)).toContain('put the attached pictures');
    expect(promptFor([day], day.date, true)).not.toContain('still empty');
  });

  it('reads the open day and at most five days before it', () => {
    const days = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => ({
      date: `2026-12-0${n}`,
      text: n === 5 ? ' ' : `entry ${n}`,
    }));
    const prompt = promptFor(days, '2026-12-08');
    expect(prompt.match(/entry \d/g)).toEqual([2, 3, 4, 6, 7, 8].map((n) => `entry ${n}`));
    expect(promptFor([{ date: '2026-12-01', text: '' }], '2026-12-01')).toContain('still empty');
  });

  it('tells its own lines from the writer’s', () => {
    const text = `Hello\n${REPLY_MARK}Hi there.\nMore`;
    const prompt = promptFor([{ date: '2026-12-01', text }], '2026-12-01');
    expect(prompt).toContain('Hello\n[you, the diary, wrote back] Hi there.\nMore');
  });

  it('turns an answer into one plain line', () => {
    expect(tidyReply('<think>hm</think>\n"**Good** morning.\n\nHow are you?"')).toBe(
      'Good morning. How are you?',
    );
    expect(tidyReply('One. Two. And thr')).toBe('One. Two.');
    expect(tidyReply(`Yes. ${'word '.repeat(200)}`)).toBe('Yes.');
    expect(tidyReply('no full stop')).toBe('no full stop');
  });

  it('marks the whole line as the diary’s, across wrapping, and nothing after it', () => {
    const reply = REPLY_MARK + 'some words '.repeat(12).trim();
    const layout = layOut('2026-12-01', `Mine\n${reply}\nMine again`);
    const written = layout.glyphs.filter((glyph) => glyph.reply).map(({ cluster }) => cluster);
    expect(written.join('')).toBe(`${reply}\n`);
    expect(layout.byKey.get(5)!.width).toBe(0);
  });

  it('repaints a line that changes hands', () => {
    const before = layOut('2026-12-01', `${REPLY_MARK}words`);
    const after = layOut('2026-12-01', 'words');
    expect(revise(before, after, new Set()).disturbed).toBe(true);
  });
});
