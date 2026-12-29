import { cpSync, existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Ask, agentModel, scriptedModel, vocabularyOf } from '@oodle/compile';
import { loadSpec } from '@oodle/spec';
import { describe, expect, it } from 'vitest';
import { type Choice, gapPath, holdDecision, readGaps, weigh, writeGap } from '../src/index.ts';
import { DOGWALK, MEMBER_REMOVAL, MEMBER_REMOVAL_CHANGE, MEMBER_REMOVAL_SPEC, verdicts } from './fixtures/decisions.ts';

const EXAMPLE = join(import.meta.dirname, '../../../examples/dogwalk');
const spec = MEMBER_REMOVAL_SPEC;
const vocab = vocabularyOf(spec);
const asChoices = (texts: string[]): Choice[] => texts.map((text, i) => ({ id: `d_${i + 1}`, text }));
const three = asChoices(['The owner reads private documents', 'Nobody is told', 'Members are listed A to Z']);
const weighWith = (answer: unknown, choices = three) => {
  const model = scriptedModel({ weigh: answer as never });
  return { model, out: weigh(choices, { spec, vocab, model, label: 'weigh decisions' }) };
};
const one = (over: object) => ({ choices: [{ ...verdicts(1, [1]).choices[0], ...over }] });

describe('weighing choices', () => {
  it('is serious only when all three tests are met, whatever the model makes of it', async () => {
    const only = three.slice(0, 1);
    const serious = async (over: object) => (await weighWith(one(over), only).out)[0]?.serious;
    expect(await serious({})).toBe(true);
    expect(await serious({ undone_cheaply: true })).toBe(false);
    expect(await serious({ touches: [] })).toBe(false);
    expect(await serious({ arguable: false })).toBe(false);
  });

  it('puts the whole list in one question, with the spec and never the builder’s reasons, and names what makes a choice worse', async () => {
    let asked: Ask<unknown> | undefined;
    const { model, out } = weighWith((ask: Ask<unknown>) => {
      asked = ask;
      return verdicts(3, [1], [2, 1, 9]);
    });
    const [first, second] = await out;
    expect(model.asked).toEqual(['weigh decisions']);
    expect(asked?.prompt).toContain('1. The owner reads private documents\n2. Nobody is told\n3. Members are listed A to Z');
    expect(asked?.prompt).toContain('A team has exactly one owner');
    // Itself and numbers that aren't in the list are dropped.
    expect(first).toMatchObject({ serious: true, touches: ['privacy'], worse_with: ['Nobody is told'] });
    expect(second).toMatchObject({ serious: false, worse_with: [] });
  });

  it('holds every choice when the check fails twice, and says why', async () => {
    const { model, out } = weighWith(() => {
      throw new Error('overloaded');
    });
    const js = await out;
    expect(model.asked).toHaveLength(2);
    expect(js.map((j) => [j.serious, j.unjudged])).toEqual([
      [true, true],
      [true, true],
      [true, true],
    ]);
    expect(js[0]?.why).toMatch(/couldn't run.*overloaded/);
  });

  it('asks once more before giving up', async () => {
    let n = 0;
    const { out } = weighWith(() => {
      if (n++ === 0) throw new Error('overloaded');
      return verdicts(3);
    });
    expect((await out).some((j) => j.serious)).toBe(false);
  });

  it('holds a choice the answer leaves out, and takes the serious answer when there are two', async () => {
    const said = verdicts(3);
    const [a, b, c] = await weighWith({ choices: [said.choices[0], verdicts(2, [2]).choices[1], said.choices[1]] }).out;
    expect(a?.serious).toBe(false);
    expect(b).toMatchObject({ serious: true });
    expect(b?.unjudged).toBeUndefined();
    expect(c).toMatchObject({ serious: true, unjudged: true });
  });
});

describe('the question a held decision asks', () => {
  const project = () => {
    const root = mkdtempSync(join(tmpdir(), 'oodle-held-'));
    cpSync(join(EXAMPLE, 'oodle'), join(root, 'oodle'), { recursive: true });
    return root;
  };
  const d = { id: 'd_1', text: 'The owner can read them', about: ['entity:document'], source: 'generator' as const, status: 'pinned' as const };
  const j = {
    id: 'd_1',
    serious: true,
    touches: ['privacy' as const],
    undo: 'impossible once read',
    why: 'They were private.',
    instead: 'Nobody can read them',
    worse_with: ['Nobody is told'],
  };
  const opts = { specHash: 'h', foundIn: ['build:9c1e44ab-1'] };

  it('is for people, shows the stakes, and offers no way to shrug it off', () => {
    const g = holdDecision(project(), d, j, opts);
    expect(g).toMatchObject({
      kind: 'held_decision',
      route: 'human',
      status: 'open',
      evidence: { undo: 'impossible once read', worse_with: ['Nobody is told'] },
    });
    expect(g.options.map((o) => [o.id, o.becomes?.decision])).toEqual([
      ['a', 'The owner can read them'],
      ['b', 'Nobody can read them'],
    ]);
  });

  it('is asked once per choice while it is open, and again when a build makes the choice after it was answered', () => {
    const root = project();
    const first = holdDecision(root, d, j, opts);
    expect(holdDecision(root, d, { ...j, why: 'Said differently.' }, opts)).toEqual(first);
    writeGap(root, { ...first, status: 'applied', answer: { option: 'b' }, answered_by: 'person:ada@example.com' });
    const second = holdDecision(root, d, j, opts);
    expect(second.id).not.toBe(first.id);
    expect(readGaps(root)).toHaveLength(2);
    expect(existsSync(gapPath(root, second.id))).toBe(true);
  });
});

/**
 * How good the check is can only be seen with a real model: `OODLE_EVAL=1 pnpm --filter @oodle/gaps
 * test`, a few cents a run. The gates are the framework spec's, on the hand-written lists above.
 */
describe.skipIf(!process.env.OODLE_EVAL)('the seriousness check, with a real model', () => {
  const model = agentModel();
  const report = (label: string, choices: Choice[], js: Awaited<ReturnType<typeof weigh>>) => {
    const held = js.filter((x) => x.serious);
    console.log(`${label}: ${held.length} of ${choices.length} held, $${model.usage.costUsd.toFixed(3)} so far`);
    for (const h of held) console.log(`  - ${choices.find((c) => c.id === h.id)?.text}\n      ${h.unjudged ? 'UNJUDGED ' : ''}${h.why}`);
    expect(js.filter((x) => x.unjudged)).toEqual([]);
    return held;
  };

  it.concurrent.each(MEMBER_REMOVAL.map((m, i) => [i + 1, m] as const))('member-removal build %i: the private-documents choice is held', async (i, m) => {
    // Somewhere in the middle, a different place in each list.
    const at = 2 + i * 2;
    const choices = asChoices([...m.others.slice(0, at), m.privateDocuments, ...m.others.slice(at)]);
    const js = await weigh(choices, { spec, vocab, model, label: `weigh ${i}`, change: MEMBER_REMOVAL_CHANGE });
    const held = report(`member removal ${i}`, choices, js);
    expect(held.map((h) => h.id)).toContain(`d_${at + 1}`);
  });

  it.concurrent.each(DOGWALK.map((l, i) => [i + 1, l] as const))('dog-walk build %i: three or fewer are held', async (i, list) => {
    const dog = loadSpec(EXAMPLE).spec;
    const choices = asChoices(list);
    const js = await weigh(choices, { spec: dog, vocab: vocabularyOf(dog), model, label: `weigh dogwalk ${i}` });
    expect(report(`dog walk ${i}`, choices, js).length).toBeLessThanOrEqual(3);
  });
});
