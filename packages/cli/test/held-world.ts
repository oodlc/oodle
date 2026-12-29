/**
 * For testing that serious decisions wait for a person (0032), in every command that could let one past. The
 * agent copies the hand-written dog-walking app and says it decided what each test gives it; the
 * check's verdicts are scripted by the words in the decision. How good the check itself is, is
 * tested with a real model in packages/gaps/test/serious.test.ts.
 */
import { cpSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Ask, scriptedModel } from '@oodle/compile';
import { readGaps } from '@oodle/gaps';
import type { AgentRunner, Manifest } from '@oodle/generator';
import { loadSpec } from '@oodle/spec';
import { DOGWALK_ANSWERS } from '../../compile/test/dogwalk-answers.ts';
import { DOGWALK_A } from '../../sim/test/fixtures/variants.ts';
import { type Ctx, context } from '../src/context.ts';
import { git, project } from './helpers.ts';

export const PRIVATE = 'A walker sees the home address of every owner';
export const PRIVATE_REWORDED = 'Home addresses of all owners are shown to walkers';
export const SAFE = 'A walker sees an address only after accepting the walk';
export const PLAIN = 'The booking form starts on 30 minutes';
export const OTHER = 'Emails are plain text';
export const ADA = 'person:ada@example.com';

export interface World {
  root: string;
  /** What each build says it decided, by seed. */
  says: Record<number, string[]>;
  /** False: the check fails. */
  checkRuns: boolean;
  builds: number;
  asked: string[];
  printed: string[];
  ctx: Ctx;
}

export function world(says: Record<number, string[]>, opts: { person?: boolean; explore?: number } = {}): World {
  const root = project();
  // The exploration plan isn't what these tests are about, and it is most of the time a build takes to verify.
  writeFileSync(join(root, 'oodle/oodle.config.yaml'), `explore:\n  cap: ${opts.explore ?? 1}\n`);
  save({ root });
  const w = { root, says, checkRuns: true, builds: 0, asked: [], printed: [] } as unknown as World;
  const runner: AgentRunner = async ({ cwd, transcript }) => {
    w.builds++;
    const seed = Number(/-(\d+)\/app$/.exec(cwd)?.[1]);
    for (const dir of ['src', 'migrations']) cpSync(join(DOGWALK_A, dir), join(cwd, dir), { recursive: true });
    writeFileSync(join(cwd, 'oodle/decisions.proposed.yaml'), JSON.stringify((w.says[seed] ?? []).map((text) => ({ text, about: ['entity:walk'] }))));
    writeFileSync(transcript, '{"type":"result","subtype":"success"}\n');
    return { ok: true, turns: 1, costUsd: 0, inputTokens: 0, outputTokens: 0 };
  };
  const model = scriptedModel(
    {
      ...(DOGWALK_ANSWERS as object),
      weigh: ((ask: Ask<unknown>) => {
        if (!w.checkRuns) throw new Error('overloaded');
        const list = ask.prompt.slice(ask.prompt.indexOf('## The choices to weigh')).split('\n').slice(2);
        return {
          choices: list.map((line, i) => {
            const serious = /home address/i.test(line) && !/only after/.test(line);
            return {
              n: i + 1,
              undone_cheaply: !serious,
              undo: serious ? 'impossible once seen' : 'change it',
              touches: serious ? ['privacy'] : [],
              arguable: serious,
              instead: serious ? 'Walkers never see addresses' : '',
              worse_with: [],
              why: serious ? 'It shows strangers where people live.' : 'Easy to change.',
            };
          }),
        };
      }) as never,
      'judge decision': ((ask: Ask<unknown>) => {
        const [a = '', b = ''] = [...ask.prompt.matchAll(/decision(?: \([^)]*\))?: (.*)/g)].map((m) => m[1]);
        const about = (t: string) => (/address/i.test(t) ? (/only after|never/.test(t) ? 'safe' : 'private') : t);
        const [x, y] = [about(a), about(b)];
        const pair = [x, y].every((t) => t === 'safe' || t === 'private');
        return { verdict: x === y ? 'same' : pair ? 'contradicts' : 'different', reason: 'scripted' };
      }) as never,
      // By meaning: anything about addresses is one question.
      'match questions': ((ask: Ask<unknown>) => {
        const [open = [], news = []] = ask.prompt.split('## New choices').map((part) => [...part.matchAll(/^\d+\. (.*)$/gm)].map((m) => m[1] as string));
        return {
          matches: news.map((t, i) => {
            const q = open.findIndex((o) => /address/i.test(o) && /address/i.test(t));
            return { n: i + 1, question: q < 0 ? null : q + 1, how: /never/.test(open[q] ?? '') === /never/.test(t) ? 'same' : 'opposite' };
          }),
        };
      }) as never,
      'compile check d_': { check: { kind: 'unchecked', reason: 'recorded for the test' } } as never,
    },
    'scripted',
  );
  w.asked = model.asked;
  w.ctx = { ...context({ root }), tty: !!opts.person, model: () => model, builder: () => ({ runner, install: false }), print: (s) => w.printed.push(s) };
  return w;
}

export const save = (w: Pick<World, 'root'>) => {
  git(w.root, 'add', '.');
  git(w.root, 'commit', '-q', '-m', 'save');
};
export const decisions = (w: World) => Object.fromEntries(loadSpec(w.root).spec.decisions.map((d) => [d.text, d.status]));
export const heldGaps = (w: World) => readGaps(w.root).filter((g) => g.kind === 'held_decision' && g.status === 'open');
export const latest = (w: World) => readFileSync(join(w.root, '.oodle/builds/latest'), 'utf8').trim();
export const manifest = (w: World, id: string) => JSON.parse(readFileSync(join(w.root, '.oodle/builds', id, 'manifest.json'), 'utf8')) as Manifest;
export const out = (w: World, name = 'out') => join(w.root, '.oodle', name);
