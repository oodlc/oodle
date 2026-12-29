import { join } from 'node:path';
import { readGaps } from '@oodle/gaps';
import { loadSpec } from '@oodle/spec';
import { describe, expect, it } from 'vitest';
import { buildCommand, gapsCommand } from '../src/commands/loop.ts';
import { decisions, heldGaps, latest, manifest, OTHER, PLAIN, PRIVATE, PRIVATE_REWORDED, SAFE, world } from './held-world.ts';

describe('oodle build', () => {
  it('builds and tests, holds the serious decision, pins the rest, and exits as needing a person', async () => {
    const w = world({ 1: [PLAIN, PRIVATE] });
    expect(await buildCommand(w.ctx, {})).toBe(3);
    expect(decisions(w)).toMatchObject({ [PLAIN]: 'pinned', [PRIVATE]: 'held' });
    expect(manifest(w, latest(w)).verified).toBe(true);
    const [g] = heldGaps(w);
    expect(g).toMatchObject({ route: 'human', evidence: { undo: 'impossible once seen', touches: ['privacy'] } });
    expect(loadSpec(w.root).spec.decisions.find((d) => d.text === PRIVATE)).toMatchObject({
      status: 'held',
      touches: ['privacy'],
      undo: 'impossible once seen',
      from_gap: g?.id,
    });
    expect(w.printed.join('\n')).toContain('This needs a person before it can be exported');
  });

  it('passes as before when nothing is serious', async () => {
    const w = world({ 1: [PLAIN, SAFE] });
    expect(await buildCommand(w.ctx, {})).toBe(0);
    expect(decisions(w)).toMatchObject({ [PLAIN]: 'pinned', [SAFE]: 'pinned' });
    expect(readGaps(w.root)).toEqual([]);
  });

  it('says the same when it is run again, without paying for another build or another check', async () => {
    const w = world({ 1: [PRIVATE] });
    expect(await buildCommand(w.ctx, {})).toBe(3);
    const weighed = w.asked.length;
    expect(await buildCommand(w.ctx, {})).toBe(3);
    expect(w.builds).toBe(1);
    expect(w.asked).toHaveLength(weighed);
    expect(heldGaps(w)).toHaveLength(1);
  });

  it('asks one question when the next build makes the same choice in other words', async () => {
    const w = world({ 1: [PRIVATE], 2: [PRIVATE_REWORDED] });
    await buildCommand(w.ctx, {});
    expect(await buildCommand(w.ctx, { seed: '2' })).toBe(3);
    expect(heldGaps(w)).toHaveLength(1);
    expect(manifest(w, latest(w)).weighed?.held).toEqual([{ id: expect.any(String), text: PRIVATE }]);
  });

  it('holds everything when the check cannot run, and lets go of what is not serious once it can', async () => {
    const w = world({ 1: [PLAIN, PRIVATE] });
    w.checkRuns = false;
    expect(await buildCommand(w.ctx, {})).toBe(3);
    expect(decisions(w)).toMatchObject({ [PLAIN]: 'held', [PRIVATE]: 'held' });
    expect(heldGaps(w).every((g) => g.unjudged)).toBe(true);

    w.checkRuns = true;
    expect(await buildCommand(w.ctx, {})).toBe(3);
    expect(w.builds).toBe(1);
    expect(decisions(w)).toMatchObject({ [PLAIN]: 'pinned', [PRIVATE]: 'held' });
    expect(heldGaps(w)).toMatchObject([{ evidence: { a: { summary: PRIVATE }, scenario_text: 'It shows strangers where people live.' } }]);
    expect(heldGaps(w)[0]?.unjudged).toBeUndefined();
    expect(loadSpec(w.root).spec.decisions.some((d) => d.unjudged)).toBe(false);
  });

  it('names what a reused build decided that nobody pinned', async () => {
    const w = world({ 1: [PLAIN], 2: [OTHER] });
    expect(await gapsCommand(w.ctx, { journeysOnly: true })).toBe(0);
    expect(decisions(w)[PLAIN]).toBeUndefined();
    w.printed.length = 0;
    expect(await buildCommand(w.ctx, {})).toBe(0);
    expect(w.builds).toBe(2);
    expect(w.printed.join('\n')).toContain(`This build made 1 decision that oodle/decisions.yaml doesn't have:\n  - ${PLAIN}`);
  });
});
