# Oodle

OODLC is a system of linked outcomes, from a company's mission down to its code. The part that links outcomes across a company is a design, and none of it is built yet. Oodle is the tool for one product: people own the spec and agents own the code.

People manage the spec: what the app is for, who uses it, what it holds, what they go through and what must never happen. Code is generated from it and checked against it, and serious choices the spec left open wait for a person. Merge the intent, not the code.

[VISION.md](VISION.md) is the model. This page is how to use what exists: the first slice, on one stack (Hono on Cloudflare Workers with D1). It is early. [0019](docs/decisions/0019-reset-the-spec-is-the-product.md) says why Oodle was reset; the previous Oodle (v0, outcomes guarding code people write) is at tag [`v0.19.0`](https://github.com/oodlc/oodle/tree/v0.19.0).

## The loop

```
oodle init --example     # a spec to start from: the dog-walking app in VISION.md
oodle compile            # journeys, constraints and decisions, into what the simulation runs
oodle build              # Claude Code generates the app; Oodle verifies it and holds serious decisions
oodle gaps               # builds twice, diffs what users see, asks about each difference
oodle answer --auto      # the local agent settles the small questions, and says why
oodle sync               # people answer the rest, and approve changes, in an inbox you run
```

Everything but the inbox works offline with no account. `oodle build`, and anything a model words or judges, uses Claude Code's credentials (an API key or `claude` logged in).

## The spec

Six kinds of entry, in `oodle/`: one file (`oodle/spec.yaml`) or one file per section (`intent.yaml`, `personas.yaml`, `domain.yaml`, `journeys/*.yaml`, `constraints.yaml`, `decisions.yaml`). [examples/dogwalk](examples/dogwalk) is the second.

| Entry | Tier | Written by |
| --- | --- | --- |
| Intent, personas, domain, journeys, constraints | Declared | People. Nothing else changes them. |
| Decisions | Decided | The generator, where the spec is silent. Serious ones are held until a person answers. People can override any of them. |

Next to them, Oodle keeps:

- `oodle/compiled/`: what the simulation runs, derived from the spec and committed, so anyone can read it. `oodle compile --check` shows each journey line next to the steps it became.
- `oodle/gaps/`: one question per difference two builds showed, with the evidence and what each answer writes, and one per decision held for a person.
- `oodle/intents/`: changes to the app, agreed before any code exists.
- `oodle/oodle.config.yaml`: routing, the inbox, the exploration cap, the base ref for intents.

## Build and verify

`oodle build` writes `AGENTS.md` from the spec and runs Claude Code in `.oodle/builds/<id>/app/`. The agent can't write the spec, can't reach the network, and can run only install, typecheck and the checks. After it runs, Oodle checks that the spec is untouched and that the code takes time, ids, randomness, mail and outbound requests only from `@oodle/runtime`. Then it verifies the build:

- **every journey**, step by step, against what the screen shows;
- **every constraint** checked on every build;
- **every pinned decision**;
- **the exploration plan**: lists with 0, 1, 7 and 60 items, every persona trying every action, every pair of state changes, both sides of every time rule, and odd inputs.

A failure names the journey, the step and its line of prose. New decisions join `decisions.yaml` only when the build passes, and the serious ones join it as held. A build that would change a pinned decision asks a person instead.

Builds run in a sealed simulation (Miniflare, D1 in memory, no network), so the same build always answers the same way.

## Serious decisions

Once a build passes, a separate model call weighs the decisions it made. The agent that built the app never judges its own. A decision is serious when all three of these are true:

- it can't be cheaply undone after release;
- it affects someone's privacy, access, money or data;
- a reasonable owner might have chosen differently.

A serious decision is written to `decisions.yaml` as held, and its question goes in `oodle/gaps/`:

```yaml
- text: A 60-minute walk costs $35
  source: generator
  status: held             # the others are pinned
  touches: [money]
  undo: pay back owners, or make up what walkers lost
```

While one is held:

- **`oodle build`** still builds and verifies. A build that passes exits with code 3 and says where to answer.
- **`oodle export <build> <dir>`**, which copies an app out of `.oodle/builds/`, refuses every build.
- **The next build** doesn't have to keep it. It isn't a requirement yet.

A person keeps the decision, picks the alternative, or writes what the app should do instead. "Either is fine" and "not a real difference" don't answer it. If the answer changes what a build did, `oodle export` refuses that build too: run `oodle build` again.

When the check can't run, everything it would have weighed is held. Run the command again and Oodle lets go of what turns out not to be serious.

The check is new and hardly tested, and it only weighs what the builder wrote down. [0032](docs/decisions/0032-serious-decisions-wait-for-a-person.md) says why it works this way, and [docs/open-questions.md](docs/open-questions.md) has the first results.

## Gaps

`oodle gaps` builds the app twice, independently, runs both through the same scenarios and diffs what a user would see. Each difference becomes a question in `oodle/gaps/`:

```yaml
kind: sort_order
tier: decided            # any answer is a decision the spec left open
route: agent             # so the local agent may settle it
question: Which order should owners see their walks in?
evidence:
  scenario_text: "Ada: book walks ×7; Ada looks at walks"
  a: { summary: Soonest first, sample: [...] }
  b: { summary: Newest booked first, sample: [...] }
options:
  - { id: a, label: Soonest first, becomes: { decision: "Walks are listed by starts_at, soonest first" } }
  - { id: b, label: Newest booked first, becomes: { decision: "Walks are listed newest booked first" } }
  - { id: dont_care, label: Either is fine }
```

Permission and rule questions are declared-tier and go to people. So does any question where one build breaks the spec, any change to a pinned decision, and any difference where an answer would be a serious choice.

When no gaps are left, the builds agree. Agreeing isn't approval, though: a serious decision is held whether one build made it or both. The other decisions both builds made join the spec.

## Answers

- `oodle answer <gap> --option a`: at a terminal, as you (`person:<git email>`). Held decisions can be answered here too.
- `oodle answer --auto`: the local agent settles every question routed to agents, and says why. Held decisions are never routed to it.
- In the inbox: people answer in a browser, and `oodle sync` applies the answers.

Every answer that lands is a commit, `oodle: apply g_… (<who>)`. Without a terminal, anything that needs a person exits with code 3 and says where to answer it.

## Intents

```
oodle intent new cancel-fee           # what should change, why, what stays true, what it rules out
oodle intent review i_cancel_fee      # builds the change twice and asks about what it leaves open
oodle intent approve i_cancel_fee     # people only; in the inbox or at a terminal
oodle intent merge i_cancel_fee       # writes its changes into the spec, in one commit
oodle build                           # checked against what the intent said
```

A review also raises every serious choice either build made, as a question on the intent, even when both builds made the same one. An intent can't be approved while any of its questions is open.

An approval is for the intent as it was. Edit the intent and the approval no longer counts. Builds read intents from the base ref (`main`), so a branch can't approve itself by adding one.

## The inbox

[apps/inbox](apps/inbox) is one Cloudflare Worker with D1 and a small web app, behind Cloudflare Access. People answer questions, settle held decisions and review intents there. It has no code view. You run it yourself: [its README](apps/inbox/README.md) says how. Without one, people answer at a terminal. `oodle login <url> --project <id>` stores a project token in the OS keychain; `oodle sync` pushes gaps and intents, pulls answers and reviews, and applies them. A project token can push and pull, but never answers for a person.

If you already run an inbox, deploy its new version before you sync with this Oodle. An older inbox refuses held decisions, and the whole sync fails.

## Develop

```
pnpm install
pnpm -r build
pnpm test
pnpm lint
```

Node 22+, pnpm. [docs/implementation-guide.md](docs/implementation-guide.md) is the build plan, [docs/decisions/](docs/decisions/README.md) records why things are the way they are, [docs/cli.md](docs/cli.md) lists every command, and [docs/open-questions.md](docs/open-questions.md) logs what building it teaches.

## License

Apache-2.0
