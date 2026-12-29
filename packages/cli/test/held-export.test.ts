import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gapPath, readGaps } from '@oodle/gaps';
import { loadSpec } from '@oodle/spec';
import { applyAnswer } from '@oodle/sync';
import { describe, expect, it } from 'vitest';
import { buildCommand, exportCommand, statusCommand } from '../src/commands/loop.ts';
import { ADA, decisions, heldGaps, latest, manifest, out, PRIVATE, world } from './held-world.ts';
import { git } from './helpers.ts';

describe('oodle export', () => {
  it('refuses while a decision is held, and lets the same build out once a person keeps it', async () => {
    const w = world({ 1: [PRIVATE] });
    await buildCommand(w.ctx, {});
    const id = latest(w);
    expect(() => exportCommand(w.ctx, id, out(w))).toThrow(
      expect.objectContaining({ code: 3, message: expect.stringMatching(/1 serious decision still held/) }),
    );
    // Naming the folder instead of the build is no way around it.
    expect(() => exportCommand(w.ctx, join(w.root, '.oodle/builds', id, 'app'), out(w))).toThrow(/still held/);
    expect(existsSync(out(w))).toBe(false);

    applyAnswer(w.root, heldGaps(w)[0]?.id as string, { option: 'a' }, ADA);
    expect(loadSpec(w.root).spec.decisions.at(-1)).toMatchObject({ text: PRIVATE, status: 'pinned', source: 'person', answered_by: ADA });
    expect(exportCommand(w.ctx, id, out(w))).toBe(0);
    expect(existsSync(join(out(w), 'wrangler.jsonc'))).toBe(true);
  });

  it('refuses the build when the person chose something else, and a build that brings the old choice back', async () => {
    const w = world({ 1: [PRIVATE] });
    await buildCommand(w.ctx, {});
    const id = latest(w);
    applyAnswer(w.root, heldGaps(w)[0]?.id as string, { option: 'b' }, ADA);
    expect(() => exportCommand(w.ctx, id, out(w))).toThrow(
      expect.objectContaining({ code: 1, message: expect.stringMatching(/the spec now says: "Walkers never see addresses"/) }),
    );

    // The decision kept its id when its text changed, so the old text could pass for a duplicate.
    expect(await buildCommand(w.ctx, {})).toBe(1);
    expect(readGaps(w.root).filter((g) => g.kind === 'decision_moved' && g.status === 'open')).toHaveLength(1);
  });

  it('refuses the build when the answer was a rule, and nothing stays held', async () => {
    const w = world({ 1: [PRIVATE] });
    await buildCommand(w.ctx, {});
    applyAnswer(w.root, heldGaps(w)[0]?.id as string, { text: 'Only the walker of an accepted walk sees the address', target: 'domain_rule' }, ADA);
    expect(Object.values(decisions(w))).not.toContain('held');
    expect(() => exportCommand(w.ctx, latest(w), out(w))).toThrow(/A person was asked about it, and the spec doesn't keep it/);
  });

  it('refuses a build whose decisions nobody checked', async () => {
    const w = world({ 1: [PRIVATE] });
    await buildCommand(w.ctx, {});
    // As an Oodle from before the check left it: no verdicts, nothing held.
    const id = latest(w);
    const path = join(w.root, '.oodle/builds', id, 'manifest.json');
    const { weighed: _weighed, ...old } = manifest(w, id);
    writeFileSync(path, JSON.stringify(old));
    git(w.root, 'checkout', '--', 'oodle');
    rmSync(join(w.root, 'oodle/gaps'), { recursive: true });
    expect(() => exportCommand(w.ctx, id, out(w))).toThrow(/1 decision nobody has checked/);
    // And building again, which reuses it, checks it now.
    expect(await buildCommand(w.ctx, {})).toBe(3);
    expect(w.builds).toBe(1);
  });

  it('asks again when the question’s file is lost', async () => {
    const w = world({ 1: [PRIVATE] });
    await buildCommand(w.ctx, {});
    rmSync(gapPath(w.root, heldGaps(w)[0]?.id as string));
    expect(statusCommand(w.ctx)).toBe(0);
    expect(heldGaps(w)).toHaveLength(1);
    expect(() => exportCommand(w.ctx, latest(w), out(w))).toThrow(/still held/);
  });
});
