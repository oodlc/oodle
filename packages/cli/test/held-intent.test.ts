import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readIntents } from '@oodle/spec';
import { applyAnswer } from '@oodle/sync';
import { describe, expect, it } from 'vitest';
import { variant } from '../../sim/test/fixtures/variants.ts';
import { intentApprove, intentMerge, intentReview } from '../src/commands/intents.ts';
import { buildCommand } from '../src/commands/loop.ts';
import { ADA, decisions, heldGaps, latest, manifest, PLAIN, PRIVATE, PRIVATE_REWORDED, save, type World, world } from './held-world.ts';

const INTENT = `id: i_notes
title: Let owners leave a note for the walker
status: draft
why: Walkers ask where the keys are.
changes:
  - op: add_rule
    entity: walk
    rule: An owner can leave a note on a walk
rules_out: []
approvals: []
`;

describe('oodle intent review', () => {
  const withIntent = (w: World) => {
    mkdirSync(join(w.root, 'oodle/intents'), { recursive: true });
    writeFileSync(join(w.root, 'oodle/intents/2026-12-notes.yaml'), INTENT);
    save(w);
  };

  it('raises the serious decision both review builds agree on, and the intent waits for the answer', async () => {
    const w = world({ 1: [PRIVATE, PLAIN], 2: [PRIVATE_REWORDED] }, { person: true });
    withIntent(w);
    expect(await intentReview(w.ctx, 'i_notes', {})).toBe(0);
    expect(heldGaps(w)).toMatchObject([{ intent_id: 'i_notes', evidence: { a: { summary: PRIVATE } } }]);
    // The intent isn't merged, so nothing about it is in the spec, and today's app isn't held up.
    expect(decisions(w)[PRIVATE]).toBeUndefined();
    expect(() => intentApprove(w.ctx, 'i_notes', {})).toThrow(/1 open question/);

    // Reviewing again asks nothing new.
    const [g] = heldGaps(w);
    await intentReview(w.ctx, 'i_notes', {});
    expect(heldGaps(w)).toEqual([g]);

    applyAnswer(w.root, g?.id as string, { option: 'b' }, ADA);
    expect(intentApprove(w.ctx, 'i_notes', {})).toBe(0);
    expect(intentMerge(w.ctx, 'i_notes')).toBe(0);
    expect(decisions(w)).toMatchObject({ 'Walkers never see addresses': 'pinned' });
    expect(readIntents(w.root)[0]?.intent.status).toBe('merged');
  });

  it('reads what two given app folders say they decided', async () => {
    const w = world({}, { person: true });
    withIntent(w);
    const app = variant([]);
    mkdirSync(join(app, 'oodle'), { recursive: true });
    writeFileSync(join(app, 'oodle/decisions.proposed.yaml'), `- text: ${PRIVATE}\n`);
    await intentReview(w.ctx, 'i_notes', { a: app, b: app });
    expect(heldGaps(w)).toHaveLength(1);
  });

  it('verifies a review build before the merged spec reuses it, and settles what it decided', async () => {
    const w = world({ 1: [PLAIN], 2: [PLAIN] }, { person: true });
    withIntent(w);
    await intentReview(w.ctx, 'i_notes', {});
    intentApprove(w.ctx, 'i_notes', {});
    intentMerge(w.ctx, 'i_notes');
    expect(await buildCommand(w.ctx, {})).toBe(0);
    expect(w.builds).toBe(2);
    expect(manifest(w, latest(w)).verified).toBe(true);
    expect(decisions(w)).toMatchObject({ [PLAIN]: 'pinned' });
  });
});
