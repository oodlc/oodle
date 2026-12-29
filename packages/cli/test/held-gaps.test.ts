import type { Ask } from '@oodle/compile';
import { readGaps } from '@oodle/gaps';
import { describe, expect, it } from 'vitest';
import { DOGWALK_A, DOGWALK_B, variant } from '../../sim/test/fixtures/variants.ts';
import { answerCommand, gapsCommand } from '../src/commands/loop.ts';
import type { Ctx } from '../src/context.ts';
import { decisions, heldGaps, PLAIN, PRIVATE, PRIVATE_REWORDED, SAFE, save, world } from './held-world.ts';

describe('oodle gaps', () => {
  it('holds a serious decision both builds agree on, and adopts the others they agree on', async () => {
    const w = world({ 1: [PLAIN, PRIVATE], 2: [PRIVATE_REWORDED, PLAIN] });
    expect(await gapsCommand(w.ctx, {})).toBe(1);
    expect(decisions(w)).toMatchObject({ [PLAIN]: 'pinned', [PRIVATE]: 'held' });
    expect(decisions(w)[PRIVATE_REWORDED]).toBeUndefined();
    expect(heldGaps(w)).toHaveLength(1);
    expect(heldGaps(w)[0]?.found_in).toHaveLength(2);
  });

  it('holds a serious decision only the second build made', async () => {
    const w = world({ 1: [PLAIN], 2: [PLAIN, PRIVATE] });
    expect(await gapsCommand(w.ctx, {})).toBe(1);
    expect(decisions(w)).toMatchObject({ [PRIVATE]: 'held' });
  });

  it('asks once, with both answers, when the builds chose opposite ways', async () => {
    const w = world({ 1: [SAFE], 2: [PRIVATE] });
    await gapsCommand(w.ctx, {});
    expect(heldGaps(w)).toHaveLength(1);
    expect(heldGaps(w)[0]?.options.map((o) => o.becomes?.decision)).toEqual([PRIVATE, SAFE]);
  });

  it('keeps the question on the next run', async () => {
    const w = world({ 1: [PRIVATE], 2: [PRIVATE] });
    await gapsCommand(w.ctx, {});
    const [g] = heldGaps(w);
    await gapsCommand(w.ctx, {});
    await gapsCommand(w.ctx, { a: DOGWALK_A, b: DOGWALK_A });
    expect(heldGaps(w)).toEqual([g]);
  });

  it('keeps serious differences from the local agent', async () => {
    const w = world({}, { explore: 200 });
    // The empty list says something else in B; here the check is told that this one is serious.
    const model = w.ctx.model();
    const ctx: Ctx = {
      ...w.ctx,
      model: () => ({
        ...model,
        json: (async (ask: Ask<unknown>) => {
          if (!ask.label.startsWith('weigh gaps')) return model.json(ask);
          const lines = ask.prompt.slice(ask.prompt.indexOf('## The choices to weigh')).split('\n').slice(2);
          return {
            choices: lines.map((l, i) => ({
              n: i + 1,
              undone_cheaply: !/No walks yet/.test(l),
              undo: '',
              touches: ['data'],
              arguable: true,
              instead: '',
              worse_with: [],
              why: 'w',
            })),
          };
        }) as never,
      }),
    };
    await gapsCommand(ctx, { a: DOGWALK_A, b: variant(DOGWALK_B) });
    const wording = readGaps(w.root).find((g) => g.kind === 'wording');
    expect(wording?.route).toBe('human');
    save(w);
    await expect(answerCommand(w.ctx, wording?.id, { option: 'a', reason: 'common' })).rejects.toThrow(/needs a person/);
  });
});
