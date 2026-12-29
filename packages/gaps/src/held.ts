/**
 * The question a held decision asks: a serious choice a build made where the spec was silent, for
 * a person to agree to or change (0032). Unlike other gaps it isn't about a difference, so "either
 * is fine" and "not a real difference" don't answer it, and a later run that doesn't find it again
 * doesn't take it away. Only a person's answer does.
 */
import { type Decision, type Judgement, sha256 } from '@oodle/spec';
import type { Gap, Option } from './gap.ts';
import { readGaps, writeGap } from './store.ts';

export const isHeld = (g: Pick<Gap, 'kind'>) => g.kind === 'held_decision';

export interface HoldOptions {
  specHash: string;
  /** The builds that made the choice, as `build:<id>`. */
  foundIn: string[];
  /** What the other build did instead, when it made the opposite choice. */
  other?: string;
  intentId?: string;
}

/**
 * Raises the question for one held decision, or finds the one already open: a question people may be
 * reading isn't reworded. When it was answered before and a build makes the choice again anyway, it
 * is a new question.
 */
export function holdDecision(root: string, d: Decision, j: Judgement, opts: HoldOptions): Gap {
  const gaps = new Map(readGaps(root).map((g) => [g.id, g]));
  let id = '';
  for (let n = 0; ; n++) {
    id = `g_${sha256(`held\n${opts.intentId ?? ''}\n${d.id}${n ? `\n${n}` : ''}`).slice(0, 8)}`;
    const before = gaps.get(id);
    if (!before) break;
    // The one thing that rewrites an open question: it was held unjudged, and now there is a reason.
    if (before.status === 'open') {
      if (!before.unjudged || j.unjudged) return before;
      break;
    }
  }
  const instead = opts.other ?? j.instead;
  const options: Option[] = [{ id: 'a', label: 'Keep it', becomes: { decision: d.text } }];
  if (instead) options.push({ id: 'b', label: 'Do this instead', becomes: { decision: instead } });
  const gap: Gap = {
    id,
    status: 'open',
    kind: 'held_decision',
    tier: 'decided',
    tier_reason: j.unjudged ? j.why : `it is hard to undo, it affects ${list(j.touches)}, and another owner might choose differently`,
    route: 'human',
    spec_hash: opts.specHash,
    found_in: opts.foundIn,
    about: d.about,
    ...(opts.intentId ? { intent_id: opts.intentId } : {}),
    question: `The spec doesn't say, and the build chose: "${d.text}". Should it?`,
    evidence: {
      scenario: opts.foundIn[0]?.replace(':', '/') ?? 'build',
      scenario_text: j.why,
      a: { summary: d.text, sample: [] },
      b: { summary: instead ?? 'Nothing was suggested. Write what it should do instead.', sample: [] },
      ...(j.touches.length ? { touches: j.touches } : {}),
      undo: j.undo,
      ...(j.worse_with.length ? { worse_with: j.worse_with } : {}),
    },
    options,
    answer: null,
    answered_by: null,
    answered_at: null,
    applied_in: null,
    ...(j.unjudged ? { unjudged: true } : {}),
  };
  writeGap(root, gap);
  return gap;
}

const list = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
