/**
 * The inbox, end to end, with nothing mocked: the real Worker under `wrangler dev` with local D1,
 * the real `oodle sync`, and a person answering through the UI API (as the web app does, with the
 * dev identity header standing in for Cloudflare Access).
 *
 * Needs the inbox's web build (apps/inbox/dist/web), which `pnpm -r build` makes.
 */
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { holdDecision, readGaps } from '@oodle/gaps';
import { loadSpec, readIntents } from '@oodle/spec';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootstrapSql } from '../../../apps/inbox/src/shared/seed.ts';
import { verdicts } from '../../gaps/test/fixtures/decisions.ts';
import { DOGWALK_A, DOGWALK_B, variant } from '../../sim/test/fixtures/variants.ts';
import { git, oodle, project } from './helpers.ts';

const INBOX = join(import.meta.dirname, '../../../apps/inbox');
const WRANGLER = join(INBOX, 'node_modules/.bin/wrangler');
const ready = existsSync(join(INBOX, 'dist/web/app/index.html')) && existsSync(WRANGLER);
const ENV = { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1', NO_COLOR: '1' };

const freePort = () =>
  new Promise<number>((res) => {
    const s = createServer().listen(0, '127.0.0.1', () => {
      const port = (s.address() as { port: number }).port;
      s.close(() => res(port));
    });
  });

let server: ChildProcess | undefined;
let url = '';
let token = '';

beforeAll(async () => {
  if (!ready) return;
  const persist = mkdtempSync(join(tmpdir(), 'oodle-inbox-'));
  const wrangler = (...args: string[]) => execFileSync(WRANGLER, args, { cwd: INBOX, env: ENV, stdio: 'pipe' });
  wrangler('d1', 'migrations', 'apply', 'oodle-inbox', '--local', '--persist-to', persist);
  const seed = await bootstrapSql({ project: 'dogwalk', name: 'Dog walks', owner: 'ada@example.com' });
  token = seed.token;
  const sql = join(persist, 'seed.sql');
  writeFileSync(sql, seed.statements.join('\n'));
  wrangler('d1', 'execute', 'oodle-inbox', '--local', '--persist-to', persist, '--file', sql);

  const port = await freePort();
  url = `http://127.0.0.1:${port}`;
  server = spawn(
    WRANGLER,
    [
      'dev',
      '--ip',
      '127.0.0.1',
      '--port',
      String(port),
      '--persist-to',
      persist,
      '--var',
      'DEV_AUTH:1',
      '--var',
      'DEV_EMAIL:ada@example.com',
      '--show-interactive-dev-session=false',
    ],
    { cwd: INBOX, env: ENV },
  );
  await new Promise<void>((resolve, reject) => {
    let out = '';
    const timer = setTimeout(() => reject(new Error(`wrangler dev didn't start:\n${out}`)), 60_000);
    const look = (b: Buffer) => {
      out += b.toString();
      if (/Ready on/.test(out)) {
        clearTimeout(timer);
        resolve();
      }
    };
    server?.stdout?.on('data', look);
    server?.stderr?.on('data', look);
  });
}, 120_000);

afterAll(() => {
  server?.kill();
});

const ui = (path: string, init: RequestInit = {}, as = 'ada@example.com') =>
  fetch(`${url}/api/ui/projects/dogwalk${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', 'X-Oodle-Dev-Email': as, ...(init.headers ?? {}) },
  });

describe.skipIf(!ready)('the inbox, end to end', () => {
  it('a person answers in the inbox; oodle sync applies it, commits it and reports it applied; a token cannot answer', async () => {
    const root = project();
    writeFileSync(join(root, 'oodle/oodle.config.yaml'), `remote:\n  url: ${url}\n  project: dogwalk\n`);
    git(root, 'add', '.');
    git(root, 'commit', '-q', '-m', 'remote');
    process.env.OODLE_TOKEN = token;
    // Questions come from the templates, so the test doesn't depend on a model's wording. Only the
    // check for serious choices has answers: nothing here is.
    process.env.OODLE_SCRIPTED_MODEL = join(root, '.oodle-no-answers.json');
    writeFileSync(process.env.OODLE_SCRIPTED_MODEL, JSON.stringify({ weigh: verdicts(5) }));
    try {
      // Gaps from the two hand-written builds; the permission one is for people.
      await oodle(root, 'gaps', '--a', DOGWALK_A, '--b', variant(DOGWALK_B));
      const permission = readGaps(root).find((g) => g.kind === 'permission');
      expect(permission?.route).toBe('human');

      const pushed = await oodle(root, 'sync');
      expect(pushed.code).toBe(0);
      expect(pushed.out.pushed.gaps).toBe(3);

      // The person's inbox shows it.
      const list = (await (await ui('/gaps?status=open&route=human')).json()) as { gaps: { id: string; version: number }[] };
      expect(list.gaps.map((g) => g.id)).toEqual([permission?.id]);

      // A project token can push and pull, never answer for a person.
      const asToken = await fetch(`${url}/api/ui/projects/dogwalk/gaps/${permission?.id}/answer`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({ option: 'a', version: list.gaps[0]?.version }),
      });
      expect(asToken.status).toBe(403);

      const answered = await ui(`/gaps/${permission?.id}/answer`, { method: 'POST', body: JSON.stringify({ option: 'a', version: list.gaps[0]?.version }) });
      expect(answered.ok).toBe(true);

      // The next sync applies it to the spec, in a commit that says who.
      const pulled = await oodle(root, 'sync');
      expect(pulled.out.applied).toHaveLength(1);
      expect(git(root, 'log', '--format=%s').split('\n').slice(0, 2)).toEqual([
        `oodle: record where ${permission?.id} was applied`,
        `oodle: apply ${permission?.id} (person:ada@example.com)`,
      ]);
      expect(loadSpec(root).spec.personas.owner?.cannot).toEqual(['cancel walks that belong to another owner']);
      const sha = readGaps(root).find((g) => g.id === permission?.id)?.applied_in;

      // And the one after tells the inbox it was applied.
      expect((await oodle(root, 'sync')).out.pushed.applied).toBe(1);
      const detail = (await (await ui(`/gaps/${permission?.id}`)).json()) as { gap: { status: string; answer: { applied_sha: string } } };
      expect(detail.gap.answer.applied_sha).toBe(sha);

      // A held decision goes up too, can't be shrugged off, and is settled by a person's answer.
      const held = holdDecision(
        root,
        { id: 'd_0000aaaa', text: 'Walkers see every address', about: ['entity:walk'], source: 'generator', status: 'held' },
        { id: 'd_0000aaaa', serious: true, touches: ['privacy'], undo: 'impossible once seen', why: 'It shows where people live.', worse_with: [] },
        { specHash: 'h', foundIn: ['build:x'] },
      );
      git(root, 'add', '.');
      git(root, 'commit', '-q', '-m', 'held');
      expect((await oodle(root, 'sync')).code).toBe(0);
      const asked = (await (await ui(`/gaps/${held.id}`)).json()) as { gap: { kind: string; version: number } };
      expect(asked.gap.kind).toBe('held_decision');
      const answer = (body: object) => ui(`/gaps/${held.id}/answer`, { method: 'POST', body: JSON.stringify({ ...body, version: asked.gap.version }) });
      expect((await answer({ dismiss: true })).status).toBe(400);
      expect((await answer({ text: 'Walkers see an address after accepting', target: 'decision' })).status).toBe(201);
      expect((await oodle(root, 'sync')).out.applied).toHaveLength(1);
      expect(loadSpec(root).spec.decisions.at(-1)).toMatchObject({ text: 'Walkers see an address after accepting', status: 'rule', from_gap: held.id });
      await oodle(root, 'sync');

      // An intent goes up for review; a person approves it in the inbox; sync records the approval on it.
      mkdirSync(join(root, 'oodle/intents'), { recursive: true });
      writeFileSync(
        join(root, 'oodle/intents/2026-11-cancel-fee.yaml'),
        'id: i_cancel_fee\ntitle: Charge half price for late cancellations\nstatus: in_review\nwhy: Walkers lose income on late cancellations.\nchanges:\n  - op: add_rule\n    entity: walk\n    rule: After the free window, an owner who cancels pays 50%\nrules_out: [new_dependencies]\n',
      );
      git(root, 'add', '.');
      git(root, 'commit', '-q', '-m', 'intent');
      expect((await oodle(root, 'sync')).out.pushed.intents).toBe(1);
      const intents = (await (await ui('/intents?status=in_review')).json()) as { intents: { id: string; content_hash: string }[] };
      expect(intents.intents.map((i) => i.id)).toEqual(['i_cancel_fee']);
      const review = await ui('/intents/i_cancel_fee/review', {
        method: 'POST',
        body: JSON.stringify({ decision: 'approve', note: 'Fair to walkers', content_hash: intents.intents[0]?.content_hash }),
      });
      expect(review.ok).toBe(true);
      expect((await oodle(root, 'sync')).out.pulled.approvals).toBe(1);
      const intent = readIntents(root)[0]?.intent;
      expect(intent).toMatchObject({
        status: 'approved',
        approvals: [{ by: 'person:ada@example.com', via: 'inbox', decision: 'approve', note: 'Fair to walkers' }],
      });
      expect(git(root, 'log', '--format=%s', '-1')).toBe('oodle: approval of i_cancel_fee from the inbox (person:ada@example.com)');
      expect((await oodle(root, 'intent', 'merge', 'i_cancel_fee')).code).toBe(0);
      expect(loadSpec(root).spec.domain.walk?.rules.at(-1)).toBe('After the free window, an owner who cancels pays 50%');
    } finally {
      delete process.env.OODLE_TOKEN;
      delete process.env.OODLE_SCRIPTED_MODEL;
    }
  }, 180_000);
});
