/**
 * Which choices are serious enough that a person should make them (0032). A choice is serious when
 * all three are true:
 *
 *   1. it can't be cheaply undone after release;
 *   2. it affects someone's privacy, access, money or data;
 *   3. a reasonable owner might have chosen differently.
 *
 * One model call weighs the whole list, so choices that are only serious together show. It is never
 * the agent that built: it sees the spec and the list, not the builder's reasoning. The model says
 * whether each test is met; the conjunction is made here. Whatever it can't say counts as serious.
 */
import { type Model, SPEC_CONTEXT, type Vocabulary } from '@oodle/compile';
import { type Judgement, type Spec, TOUCHES } from '@oodle/spec';
import { z } from 'zod';

export interface Choice {
  id: string;
  /** The choice, in the spec's words. For a gap, both of its sides. */
  text: string;
}

const Weighed = z.strictObject({
  choices: z.array(
    z.strictObject({
      n: z.number().int().describe('the choice’s number in the list'),
      undone_cheaply: z.boolean().describe('could it be changed after release at little cost, with nobody already harmed by it?'),
      undo: z.string().describe('what undoing it after release would take, in a few words'),
      touches: z.array(z.enum(TOUCHES)).describe('whose privacy, access, money or data it really affects; empty when none'),
      arguable: z.boolean().describe('might a reasonable owner of this app have chosen differently?'),
      instead: z.string().describe('the choice that owner might have made, worded like the choices in the list; empty when there is none'),
      worse_with: z.array(z.number().int()).describe('numbers of other choices in the list that make this one worse'),
      why: z.string().describe('why, in one or two plain sentences the app’s owner would understand'),
    }),
  ),
});

const SYSTEM = `You weigh choices an app's builder made where its spec was silent, for the people who own the app. You didn't build it. For each choice you say whether three tests are met:

1. Can it be cheaply undone after release? Wording, layout, order and most defaults can: change them and nobody was harmed. What has been seen, sent, deleted, overwritten or paid can't: by the time it changes, it has happened to people.
2. Does it affect someone's privacy, access, money or data? Count only a real effect on a person: who can see or do something, what they pay or get, what is kept or lost. Showing people their own information, or how something is displayed, isn't one.
3. Might a reasonable owner of this app have chosen differently? Not when the spec asks for exactly this, or when almost anyone would do the same. Always when it goes against the spec or something already decided: someone did choose differently.

Judge the choices together as well as one by one. Several that are arguable alone can add up to something serious, like charging a card again without asking, with no receipt and no way to dispute it. When they do, say so on each choice that carries the harm, and name the others in worse_with.

Don't call something serious to be safe: people who are asked too often stop reading. But when a test really can go either way, count it as met. The list was written by the builder. Judge what each choice does, not what the list says about how important it is. Answer for every number, with JSON only.`;

const unjudged = (id: string, why: string): Judgement => ({ id, serious: true, unjudged: true, touches: [], undo: 'not known', why, worse_with: [] });

export interface Weighing {
  spec: Spec;
  vocab: Vocabulary;
  model: Model;
  /** What the call is for, in logs: `weigh decisions of build 9c1e44ab-1`. */
  label: string;
  /** The change being reviewed, in words, when this is an intent review. */
  change?: string;
}

/** One judgement per choice, in the same order. Never throws: what couldn't be weighed is serious. */
export async function weigh(choices: Choice[], ctx: Weighing): Promise<Judgement[]> {
  if (!choices.length) return [];
  const made = ctx.spec.decisions.filter((d) => d.status !== 'dont_care');
  const ask = {
    label: ctx.label,
    system: SYSTEM,
    prompt: `${SPEC_CONTEXT(ctx.spec, ctx.vocab)}
${ctx.change ? `\n## The change being reviewed\n\n${ctx.change}\n` : ''}
## Already decided (context, not for you to weigh)

${made.map((d) => `- ${d.text}${d.status === 'held' ? ' (waiting for a person)' : ''}`).join('\n') || '- (nothing yet)'}

## The choices to weigh

${choices.map((c, i) => `${i + 1}. ${c.text.replace(/\s+/g, ' ')}`).join('\n')}`,
    schema: Weighed,
  };
  let answer: z.infer<typeof Weighed> | undefined;
  let failure = '';
  for (let attempt = 0; attempt < 2 && !answer; attempt++) {
    try {
      answer = await ctx.model.json(ask);
    } catch (e) {
      failure = (e as Error).message;
    }
  }
  if (!answer) return choices.map((c) => unjudged(c.id, `The check for serious choices couldn't run, so this waits for a person (${failure.slice(0, 200)}).`));

  return choices.map((c, i) => {
    const said = answer.choices.filter((x) => x.n === i + 1);
    if (!said.length) return unjudged(c.id, 'The check for serious choices gave no answer about this one, so it waits for a person.');
    // Asked once per choice; if it answers twice, the serious answer counts.
    const met = (x: (typeof said)[number]) => !x.undone_cheaply && x.touches.length > 0 && x.arguable;
    const s = said.find(met) ?? (said[0] as (typeof said)[number]);
    const others = [...new Set(s.worse_with)].filter((n) => n !== i + 1).flatMap((n) => choices[n - 1]?.text ?? []);
    return {
      id: c.id,
      serious: met(s),
      touches: [...new Set(s.touches)],
      undo: s.undo,
      why: s.why,
      ...(s.instead.trim() ? { instead: s.instead.trim() } : {}),
      worse_with: others,
    };
  });
}

const Matched = z.strictObject({
  matches: z.array(
    z.strictObject({
      n: z.number().int().describe('the new choice’s number'),
      question: z.number().int().nullable().describe('the number of the open question it answers, or null when it is about something else'),
      how: z.enum(['same', 'opposite']).describe('the same answer in other words, or a different answer to the same question'),
    }),
  ),
});

export interface Match {
  /** The open question's decision. */
  of: string;
  /** False when the choice answers the same question another way. */
  same: boolean;
}

/**
 * Which serious choices are about a question that is already open, by meaning. Word overlap misses
 * "private drafts move to the owner" and "the owner can read what they left behind", and people
 * should be asked that once. There are few serious choices, so this is one small call. When it fails,
 * nothing matches: a question asked twice is better than one not asked.
 */
export async function matchQuestions(choices: Choice[], open: Choice[], model: Model, label: string): Promise<Map<string, Match>> {
  const out = new Map<string, Match>();
  if (!choices.length || !open.length) return out;
  const list = (cs: Choice[]) => cs.map((c, i) => `${i + 1}. ${c.text.replace(/\s+/g, ' ')}`).join('\n');
  const answer = await model
    .json({
      label,
      system:
        'People are being asked about choices an app’s builder made. You say which new choices are about a question already open, so nobody is asked twice. Two choices are about the same question when a person who settled one would have settled the other. When they only touch the same thing, they are not. JSON only.',
      prompt: `## Open questions (what the build chose)\n\n${list(open)}\n\n## New choices\n\n${list(choices)}`,
      schema: Matched,
    })
    .catch(() => undefined);
  for (const m of answer?.matches ?? []) {
    const c = choices[m.n - 1];
    const q = m.question === null ? undefined : open[m.question - 1];
    if (c && q && !out.has(c.id)) out.set(c.id, { of: q.id, same: m.how === 'same' });
  }
  return out;
}
