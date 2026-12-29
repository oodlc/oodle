import { applyAnswer } from '@oodle/sync';
import { describe, expect, it } from 'vitest';
import { answerCommand, buildCommand } from '../src/commands/loop.ts';
import { decisions, heldGaps, PRIVATE, SAFE, save, world } from './held-world.ts';

describe('answering', () => {
  it('is only for people, whatever way an agent tries', async () => {
    const w = world({ 1: [PRIVATE] });
    await buildCommand(w.ctx, {});
    save(w);
    const id = heldGaps(w)[0]?.id as string;
    expect(await answerCommand(w.ctx, undefined, { auto: true })).toBe(3);
    await expect(answerCommand(w.ctx, id, { option: 'a', reason: 'fine' })).rejects.toThrow(/needs a person/);
    expect(() => applyAnswer(w.root, id, { option: 'a', reason: 'fine' }, 'agent:x@local')).toThrow(/serious decision for a person/);
    expect(heldGaps(w)).toHaveLength(1);
  });

  it('takes no shrug: "either is fine" and "not a real difference" are refused, from a person too', async () => {
    const w = world({ 1: [PRIVATE] }, { person: true });
    await buildCommand(w.ctx, {});
    save(w);
    const id = heldGaps(w)[0]?.id as string;
    await expect(answerCommand(w.ctx, id, { dontCare: true })).rejects.toThrow(/keep it, or say what it should be/);
    await expect(answerCommand(w.ctx, id, { dismiss: true })).rejects.toThrow(/keep it, or say what it should be/);
    expect(await answerCommand(w.ctx, id, { text: SAFE })).toBe(0);
    expect(decisions(w)).toMatchObject({ [SAFE]: 'rule' });
    expect(decisions(w)[PRIVATE]).toBeUndefined();
  });
});
