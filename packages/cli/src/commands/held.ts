/**
 * What happens to the decisions a build made, once it passes (0032): each is weighed, serious ones
 * are held for a person, and only the rest can join the spec. `oodle build`, `oodle gaps` and
 * `oodle intent review` all go through `settle`, so none of them can pin a serious choice.
 *
 * A held decision is in two places: `oodle/decisions.yaml`, with status `held`, and the question a
 * person answers, in `oodle/gaps/`. For an intent under review it is only the question, because
 * nothing about the intent is in the spec yet.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Vocabulary } from '@oodle/compile';
import { type Choice, type Gap, holdDecision, isHeld, matchQuestions, readGaps, removeGap, weigh } from '@oodle/gaps';
import { type BuildResult, type Manifest, readProposals, type Sorted, saveManifest, sortProposals } from '@oodle/generator';
import { type Decision, decisionId, type Judgement, loadSpec, type Spec, specHash, writeDecisions } from '@oodle/spec';
import { noteSuperseded } from '@oodle/sync';
import type { BuildRef } from '../builds.ts';
import { CliError, type Ctx, EXIT } from '../context.ts';

/** One build whose decisions are to be settled. */
export interface Side {
  /** `build:<id>` or `dir:<path>`. */
  label: string;
  proposed: Sorted;
  /** Set for builds Oodle made: where the verdicts are kept, so they aren't asked for twice. */
  build?: BuildResult;
}

export const sideOf = (build: BuildResult): Side => ({ label: `build:${build.buildId}`, proposed: build.manifest.proposedDecisions, build });

/** An app folder given with --a or --b: what it says it decided, if it says. */
export async function sideOfDir(ctx: Ctx, dir: string, spec: Spec): Promise<Side> {
  const read = readProposals(dir);
  if (read.problem) throw new CliError(`${dir}: ${read.problem}`);
  return { label: `dir:${dir}`, proposed: await sortProposals(read.proposals, spec.decisions, { buildId: `dir:${dir}`, model: ctx.model() }) };
}

export interface SettleOptions {
  /** Where the spec the builds were made from is. Default: the project; an intent review has a scratch copy. */
  specRoot?: string;
  vocab: Vocabulary;
  intentId?: string;
  /** The intent's change, in words, for the check. */
  change?: string;
  /** Which decisions that aren't serious join the spec: the build's, those both builds made, or none. */
  adopt: 'all' | 'agreed' | 'none';
}

export interface Settled {
  /** Decisions that joined the spec. */
  added: string[];
  /** Decisions this run held. */
  held: string[];
  /** Neither serious nor added: made by a build, and in nobody's spec. */
  unpinned: string[];
}

export async function settle(ctx: Ctx, sides: Side[], opts: SettleOptions): Promise<Settled> {
  const { spec } = loadSpec(opts.specRoot ?? ctx.root);
  const known = new Map(spec.decisions.map((d) => [d.id, d]));
  const openGaps = new Map(
    readGaps(ctx.root)
      .filter((g) => g.status === 'open')
      .map((g) => [g.id, g]),
  );
  // Held only because the check couldn't run. Ask about those again, with everything else.
  const waiting = spec.decisions.filter(
    (d) => d.status === 'held' && d.unjudged && (openGaps.get(d.from_gap ?? '')?.intent_id ?? undefined) === (opts.intentId ?? undefined),
  );
  const isFresh = (d: Decision) => !known.has(d.id);

  // 1. Weigh each build's list as a whole, once.
  const verdicts = await Promise.all(
    sides.map(async (s) => {
      const list = [...waiting, ...s.proposed.fresh.filter(isFresh)];
      const before = new Map((s.build?.manifest.weighed?.judged ?? []).filter((j) => !j.unjudged).map((j) => [j.id, j]));
      if (list.every((d) => before.has(d.id))) return before;
      const now = await weigh(
        list.map((d): Choice => ({ id: d.id, text: d.text })),
        { spec: without(spec, waiting), vocab: opts.vocab, model: ctx.model(), label: `weigh decisions of ${s.label}`, change: opts.change },
      );
      return new Map(now.map((j) => [j.id, before.get(j.id) ?? j]));
    }),
  );
  const serious = (side: number, id: string) => {
    const j = verdicts[side]?.get(id);
    // No verdict is no permission.
    return !j || j.serious;
  };
  const verdict = (side: number, id: string): Judgement =>
    verdicts[side]?.get(id) ?? {
      id,
      serious: true,
      unjudged: true,
      touches: [],
      undo: 'not known',
      why: 'Nothing said whether this is serious.',
      worse_with: [],
    };

  // 2. Which of the second build's decisions are the first's, in other words or the other way round.
  const [a, b] = sides;
  const same = new Map<string, string>();
  const opposite = new Map<string, string>();
  if (a && b && a.proposed.fresh.length && b.proposed.fresh.length) {
    const matched = await sortProposals(
      b.proposed.fresh.map((d) => ({ text: d.text, about: d.about })),
      a.proposed.fresh,
      { buildId: b.label, model: ctx.model() },
    );
    for (const d of matched.duplicates) same.set(decisionId(d.proposal.text), d.of);
    for (const m of matched.moved) opposite.set(decisionId(m.proposal.text), m.pinned.id);
  }

  // The cheap pass goes by words. A serious choice is matched by meaning too, against the questions
  // already open and then against the other build's, so nobody is asked the same thing twice.
  const seriousOf = (i: number) =>
    (sides[i]?.proposed.fresh ?? []).filter((d) => isFresh(d) && serious(i, d.id)).map((d): Choice => ({ id: d.id, text: d.text }));
  const open = spec.decisions.filter((d) => d.status === 'held').map((d): Choice => ({ id: d.id, text: d.text }));
  const answers = await Promise.all(sides.map((s, i) => matchQuestions(seriousOf(i), open, ctx.model(), `match questions of ${s.label}`)));
  if (a && b) {
    const left = (i: number, more: (id: string) => boolean = () => false) => seriousOf(i).filter((c) => !answers[i]?.has(c.id) && !more(c.id));
    const across = await matchQuestions(
      left(1, (id) => same.has(id) || opposite.has(id)),
      left(0),
      ctx.model(),
      'match questions of both builds',
    );
    for (const [id, m] of across) (m.same ? same : opposite).set(id, m.of);
  }

  // 3. What to hold: one question per choice, whichever build made it, and even if only one did.
  const hold = new Map<string, { d: Decision; j: Judgement; foundIn: string[]; other?: string }>();
  /** What each build chose on a question, by the question's decision. */
  const chose: Map<string, string>[] = sides.map(() => new Map());
  /** The first build's decisions that are serious in the second's words, under a question already open. */
  const spokenFor = new Set<string>();
  const textOf = (id: string) => known.get(id)?.text ?? hold.get(id)?.d.text ?? '';
  for (const [i, s] of sides.entries()) {
    for (const d of s.proposed.fresh.filter(isFresh)) {
      const already = answers[i]?.get(d.id);
      if (already) {
        chose[i]?.set(already.of, already.same ? textOf(already.of) : d.text);
        const twin = i === 1 ? same.get(d.id) : undefined;
        if (twin) {
          spokenFor.add(twin);
          chose[0]?.set(already.of, already.same ? textOf(already.of) : d.text);
        }
        continue;
      }
      if (!serious(i, d.id)) continue;
      const at = (i === 1 ? a?.proposed.fresh.find((x) => x.id === same.get(d.id)) : undefined) ?? d;
      // The first build's words for it may already answer an open question.
      const first = i === 1 ? answers[0]?.get(at.id) : undefined;
      if (first) {
        chose[1]?.set(first.of, first.same ? textOf(first.of) : at.text);
        continue;
      }
      const h = hold.get(at.id);
      if (!h) hold.set(at.id, { d: at, j: verdict(i, d.id), foundIn: [s.label] });
      else {
        if (!h.foundIn.includes(s.label)) h.foundIn.push(s.label);
        if (h.j.unjudged) h.j = verdict(i, d.id);
      }
    }
  }
  for (const [bId, aId] of opposite) {
    const one = a?.proposed.fresh.find((x) => x.id === aId);
    const other = b?.proposed.fresh.find((x) => x.id === bId);
    if (!one || !other) continue;
    const h = hold.get(aId);
    if (h) {
      // One question, with both answers on it.
      h.other = other.text;
      hold.delete(bId);
      chose[1]?.set(aId, other.text);
    } else if (hold.has(bId)) {
      (hold.get(bId) as { other?: string }).other = one.text;
      chose[0]?.set(bId, one.text);
    }
  }

  // 4. Ask.
  const hash = specHash(spec);
  const asked = new Map<string, Gap>();
  for (const [id, h] of hold) asked.set(id, holdDecision(ctx.root, h.d, h.j, { specHash: hash, foundIn: h.foundIn, other: h.other, intentId: opts.intentId }));

  // 5. What was held unjudged and has a verdict now.
  const resolved = new Map<string, Judgement>();
  for (const d of waiting) {
    const js = sides.map((_, i) => verdict(i, d.id)).filter((j) => !j.unjudged);
    const worst = js.find((j) => j.serious) ?? (js.length === sides.length ? js[0] : undefined);
    if (!worst) continue;
    resolved.set(d.id, worst);
    if (worst.serious) holdDecision(ctx.root, d, worst, { specHash: hash, foundIn: openGaps.get(d.from_gap ?? '')?.found_in ?? [], intentId: opts.intentId });
    else if (d.from_gap) {
      removeGap(ctx.root, d.from_gap);
      noteSuperseded(ctx.root, [d.from_gap]);
      ctx.print(`  No longer held, the check could run this time: "${d.text}"`);
    }
  }

  // 6. Write the spec, once.
  const clear = (i: number) => (sides[i]?.proposed.fresh ?? []).filter((d) => isFresh(d) && !hold.has(d.id) && !answers[i]?.has(d.id) && !spokenFor.has(d.id));
  const agreed = new Set(same.values());
  const add = opts.adopt === 'all' ? clear(0) : opts.adopt === 'agreed' ? clear(0).filter((d) => agreed.has(d.id)) : [];
  const project = loadSpec(ctx.root);
  const next = project.spec.decisions.map((d) => {
    const j = opts.intentId ? undefined : resolved.get(d.id);
    return !j ? d : j.serious ? asHeld(d, j, d.from_gap) : asPinned(d);
  });
  const there = new Set(next.map((d) => d.id));
  const newlyHeld = [...hold.entries()].filter(([id]) => !there.has(id));
  if (!opts.intentId) next.push(...newlyHeld.map(([id, h]) => asHeld(h.d, h.j, asked.get(id)?.id)));
  const added = add.filter((d) => !there.has(d.id));
  next.push(...added);
  if (added.length || resolved.size || newlyHeld.length) writeDecisions(project, next);

  // 7. Remember, per build, the verdicts and what it chose on each open question.
  for (const [i, s] of sides.entries()) {
    if (!s.build) continue;
    const held = new Map((s.build.manifest.weighed?.held ?? []).map((h) => [h.id, h.text]));
    for (const d of s.proposed.duplicates) if (known.get(d.of)?.status === 'held') held.set(d.of, known.get(d.of)?.text as string);
    for (const o of s.proposed.opposed ?? []) held.set(o.of, o.proposal.text);
    for (const d of s.proposed.fresh) {
      if (known.get(d.id)?.status === 'held') held.set(d.id, d.text);
      const at = i === 1 ? (same.get(d.id) ?? d.id) : d.id;
      if (hold.has(at)) held.set(at, hold.get(at)?.d.text as string);
    }
    for (const [id, text] of chose[i] ?? []) held.set(id, text);
    const before = (s.build.manifest.weighed?.judged ?? []).filter((j) => !verdicts[i]?.has(j.id));
    s.build.manifest.weighed = { judged: [...before, ...(verdicts[i]?.values() ?? [])], held: [...held].map(([id, text]) => ({ id, text })) };
    saveManifest(s.build);
  }

  return {
    added: added.map((d) => d.text),
    held: [...hold.values()].map((h) => h.d.text),
    unpinned: opts.adopt === 'none' ? clear(0).map((d) => d.text) : [],
  };
}

const without = (spec: Spec, ds: Decision[]): Spec => ({ ...spec, decisions: spec.decisions.filter((d) => !ds.some((x) => x.id === d.id)) });

const asHeld = (d: Decision, j: Judgement, gap: string | undefined): Decision => ({
  id: d.id,
  text: d.text,
  about: d.about,
  source: 'generator',
  status: 'held',
  ...(d.created_by_build ? { created_by_build: d.created_by_build } : {}),
  ...(gap ? { from_gap: gap } : {}),
  touches: j.touches,
  undo: j.undo,
  worse_with: j.worse_with,
  ...(j.unjudged ? { unjudged: true } : {}),
});

const asPinned = (d: Decision): Decision => ({
  id: d.id,
  text: d.text,
  about: d.about,
  source: 'generator',
  status: 'pinned',
  ...(d.created_by_build ? { created_by_build: d.created_by_build } : {}),
});

/** The held decisions of an intent under review: they are only questions, so they are read back from those. */
export function heldForIntent(ctx: Ctx, intentId: string): Decision[] {
  return readGaps(ctx.root).flatMap((g) => {
    const text = g.options.find((o) => o.id === 'a')?.becomes?.decision;
    if (!isHeld(g) || g.status !== 'open' || g.intent_id !== intentId || !text) return [];
    return [
      {
        id: decisionId(text),
        text,
        about: g.about,
        source: 'generator' as const,
        status: 'held' as const,
        from_gap: g.id,
        ...(g.unjudged ? { unjudged: true } : {}),
      },
    ];
  });
}

/**
 * The questions the spec's held decisions wait on. A held decision always has one: if its file was
 * lost, it is asked again, because nothing else would ever let the decision go.
 */
export function heldQuestions(ctx: Ctx): Gap[] {
  const { spec } = loadSpec(ctx.root);
  const held = spec.decisions.filter((d) => d.status === 'held');
  if (!held.length) return [];
  const open = new Map(
    readGaps(ctx.root)
      .filter((g) => g.status === 'open')
      .map((g) => [g.id, g]),
  );
  const lost: { d: Decision; gap: Gap }[] = [];
  const out = held.map((d) => {
    const g = open.get(d.from_gap ?? '');
    if (g) return g;
    const j: Judgement = {
      id: d.id,
      serious: true,
      touches: d.touches ?? [],
      undo: d.undo ?? 'not known',
      why: 'This was held for a person, and its question went missing, so it is asked again.',
      worse_with: d.worse_with ?? [],
      ...(d.unjudged ? { unjudged: true } : {}),
    };
    const gap = holdDecision(ctx.root, d, j, { specHash: specHash(spec), foundIn: d.created_by_build ? [`build:${d.created_by_build}`] : [] });
    lost.push({ d, gap });
    return gap;
  });
  if (lost.length) {
    const loaded = loadSpec(ctx.root);
    writeDecisions(
      loaded,
      loaded.spec.decisions.map((d) => {
        const again = lost.find((l) => l.d.id === d.id);
        return again ? { ...d, from_gap: again.gap.id } : d;
      }),
    );
  }
  return out;
}

/** Prints the questions, and says where they are answered. */
export function printHeld(ctx: Ctx, gaps: Gap[]) {
  if (!gaps.length) return;
  ctx.print(`${count(gaps.length, 'serious decision')} held for a person:`);
  for (const g of gaps) ctx.print(`  ? ${g.id}: ${g.evidence.a.summary}\n      ${g.evidence.scenario_text ?? ''}`);
  if (gaps.some((g) => g.unjudged)) ctx.print('  Some are held only because the check could not run. Run the command again to ask it again.');
}

export const whereToAnswer = (ctx: Ctx) =>
  ctx.config.remote ? `in the inbox, after \`oodle sync\`: ${ctx.config.remote.url}` : 'with `oodle answer <id>`, in a terminal, once oodle/ is committed';

const count = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`;

/**
 * Refuses to let a build out while a serious decision is open, or when it isn't what people went on
 * to decide. An export is the only way a build leaves Oodle, so this is where "blocks release" holds.
 */
export function assertReleasable(ctx: Ctx, b: BuildRef) {
  const waiting = heldQuestions(ctx);
  if (waiting.length) {
    throw new CliError(
      `This needs a person: ${count(waiting.length, 'serious decision')} still held (${waiting.map((g) => g.id).join(', ')}). Answer ${waiting.length === 1 ? 'it' : 'them'} ${whereToAnswer(ctx)}.`,
      EXIT.needsPerson,
      { needs_person: waiting.map((g) => ({ id: g.id, question: g.question })), inbox: ctx.config.remote?.url ?? null },
    );
  }
  const path = join(dirname(b.dir), 'manifest.json');
  // Not a build Oodle made: nothing says what it decided.
  if (!existsSync(path)) return;
  const m = JSON.parse(readFileSync(path, 'utf8')) as Manifest;
  if (!m.buildId || !m.proposedDecisions) return;
  const { spec } = loadSpec(ctx.root);
  const known = new Map(spec.decisions.map((d) => [d.id, d]));
  const name = b.id ?? b.dir;
  const again = 'Build again with `oodle build`.';
  const weighed = new Set(m.weighed?.judged.map((j) => j.id));
  const unseen = m.proposedDecisions.fresh.filter((d) => !weighed.has(d.id) && !known.has(d.id));
  if (unseen.length)
    throw new CliError(`${name} made ${count(unseen.length, 'decision')} nobody has checked, like "${unseen[0]?.text}". ${again}`, EXIT.failed);
  for (const h of m.weighed?.held ?? []) {
    const now = known.get(h.id);
    if (now?.status === 'dont_care') continue;
    if (!now || decisionId(now.text) !== decisionId(h.text))
      throw new CliError(
        `${name} does this: "${h.text}". A person was asked about it${now ? `, and the spec now says: "${now.text}"` : ", and the spec doesn't keep it"}. ${again}`,
        EXIT.failed,
      );
  }
}
