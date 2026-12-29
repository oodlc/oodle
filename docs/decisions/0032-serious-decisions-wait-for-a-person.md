# 0032. Serious decisions wait for a person: weighed by another model call, held in the spec, blocking export

- **Status:** Proposed
- **Date:** 2026-12-29
- **Deciders:** Jean-Philippe LeBlanc (maintainer)

Changes parts of [0023](0023-gaps-from-two-builds.md) (point 8), [0024](0024-the-generator.md) (points 6 and 8), [0025](0025-answers-and-the-local-loop.md) (points 1 and 5) and [0026](0026-intents.md) (point 3).

## Context

Where the spec is silent the generator chooses, and its choice is pinned once the build passes. Nobody is asked, whatever the choice is. In a trial, five separate builds let an owner remove a team member, and all five let the owner read that member's private documents. Comparing builds can't find that: they agreed. `oodle gaps` would have adopted it for that very reason.

Reading the code showed more ways past a person:

- each gaps run removes open questions it didn't raise itself;
- a reused build reported success without mentioning decisions nobody had pinned;
- an intent review never looked at what its two builds decided;
- `oodle answer --auto` settles any decided-tier gap;
- a serious choice only one build made was dropped when no scenario showed it.

## Decision

1. **Three tests, all of them.** A choice is serious when it can't be cheaply undone after release, it affects someone's privacy, access, money or data, and a reasonable owner might have chosen differently.
2. **Another model call weighs the list, never the agent that built.** It sees the spec, what is already decided and the whole list of new choices, so choices that are only serious together show. It answers each test; the code combines them. It also names what another owner might have chosen, which becomes the second option.
3. **What can't be weighed is held.** The call is tried twice. If it fails, every choice in it is held, marked `unjudged`; if it skips one, that one is. The next run asks again, and lets go of what turns out not to be serious, saying so.
4. **A held decision is in the spec with status `held`**, with `touches`, `undo` and `worse_with`. It isn't something the spec says yet, so it isn't in the spec hash, isn't compiled into a check, and is listed in AGENTS.md as unsettled. Holding one doesn't make a paid-for build out of date.
5. **Its question is a gap of kind `held_decision`**, always for people. A gaps run that doesn't find it leaves it. "Either is fine" and "not a real difference" don't answer it, in the CLI or the inbox. A person keeps it, picks the alternative, or writes a decision, a domain rule or a constraint.
6. **It is asked once.** A build that makes the same choice in other words, or the opposite one, is matched to the open question by meaning, with one more small call. When that call fails, the question is asked twice rather than not at all.
7. **`oodle build` still builds and verifies**, then exits 3. **`oodle export` refuses** while anything in the spec is held; when the build does something people answered differently; and when nobody weighed what it decided. Verdicts, and what the build chose on each question, are kept in its manifest.
8. **The same step runs in `oodle build`, `oodle gaps` and `oodle intent review`.** Gaps holds a serious decision whether one build made it or both. A review raises it on the intent, which can't be approved until it is answered; it isn't written to the spec, because nothing about the intent is in the spec yet.
9. **Differences are weighed too.** When either answer to a gap would be serious, it goes to a person, and a later run doesn't send it back to the agent.
10. **A choice a person changed can't come back as a duplicate.** A decision keeps its id when its text changes, so the old text used to match it by id. Now it is a moved decision, and fails the build.

Nothing is dropped or downgraded to keep the number of questions low.

## Options considered

### A. Ask the building agent to mark its serious choices

- Good: no extra call.
- Bad: it would be judging itself, and the choice in the trial looked ordinary to all five builders.

### B. Keep held decisions only in `oodle/gaps/`

- Good: `decisions.yaml` holds only what is settled.
- Bad: the next build doesn't know the question is open, so it asks again in other words, and nothing in the spec shows what is waiting.

### C. Block only the builds that made the choice

- Good: an older, clean build could still be exported while a question waits.
- Bad: it relies on every build having listed the choice. Refusing all exports is simpler to trust, and answering takes a minute.

## Consequences

- **The inbox has to be deployed before a CLI with this change is used with it.** An older inbox refuses a gap kind it doesn't know, and that fails the whole sync.
- A build costs one or two more small model calls.
- `oodle gaps` without a working model sends every difference to a person, where it used to send most to the agent.
- Export refuses every build while a question waits, the last good one included.
- Decisions pinned before this change are taken as they are. Nobody weighs them.
- The check is as good as the list: a choice the builder doesn't write down isn't weighed. Finding those is the challenge step of the framework, and isn't here.
- An answer to an intent's question goes in the spec when it is applied, before the intent merges, as answers to an intent's other gaps already do.
- A choice can be asked about twice when it also shows up as a difference between builds.
- [VISION.md](../../VISION.md) still says every decision the generator makes is pinned. That sentence is now true of the ones that aren't serious. It is left as it is here, for the maintainer to reword.

## Revisit if

- Builds of the example hold more than three decisions. The first test on hand-written lists held 4 and 1 (`docs/open-questions.md`).
- People answer "keep it" nearly every time: the tests are too wide.
- A serious choice is found in an app that no question was asked about.
- Someone needs to export an older build while a question waits.
