# The plan README

The shape of `planning/<ID>-<slug>/README.md`, its phase files, and a manual verification checklist.
Sections are a starting point; drop any that would sit empty.

## Template

```markdown
# ABC-142: Survey authoring UI

- **Ticket:** [ABC-142](https://tracker.example.com/ABC-142)
- **Parent:** [ABC-100](https://tracker.example.com/ABC-100)
- **Repositories:** survey-service, survey-web
- **Status:** In flight

## Summary

What this work delivers and why, in a paragraph or two.

## What we know

- **Thing** — detail, with the file or endpoint it rests on.

## What we're waiting on

- **Blocker** — what we need, and which phases it gates.

## Phases

- [x] **Phase 1: Core schema** — shipped in [#12](https://example.com/acme/survey-service/pull/12).
- [ ] **Phase 2: Endpoints** — next; [spec](phases/endpoints.md).
- [ ] **Phase 3: Import job** — blocked on credentials; [spec](phases/import-job.md).

## Open questions

- Whether the import runs per provider or once across all of them.

## Decisions

- [0001 — Surveys stay canonical; drafts are per author](decisions/0001-surveys-canonical-drafts-per-author.md) — read when touching the surveys or drafts tables.
```

**The header lines are conditional.**
`Ticket` and `Parent` appear only when there is an ID to link, in the URL form the repo's context gives; without a tracker the title is the plain name (`# Survey authoring UI`).
`Repositories` appears only when the work spans more than one.

**Status** is a few words — `Planning`, `In flight`, `Blocked on <what>` — never a history.
Each shipped phase's line links where it landed — its pull request, or its commit where there was none, as a plain `#21` or short hash when no URL is known; anything longer than a line goes to `LOG.md`.

## Phase files

`phases/<name>.md`, for a phase with more to say than its index line:

```markdown
# Endpoints

**Goal:** one sentence.

## Deliverables

- [ ] Item
- [ ] Item

## Done when

What has to be true, checkably, for this phase to ship.

## Out of scope

What this phase deliberately leaves alone, and where it goes instead.

## Open questions

- A question this phase has to answer before or while it is built.
```

The file is deleted when the phase folds; its index line keeps the stub and the pull request link.

## Phases and sub-phases

Split a phase into parts labeled with the parent number and a lowercase letter: `2a`, `2b`, `2c`, with deliverables grouped under the same labels (`**2a deliverables — …:**`).

**Why:** a bare `Phase A` says nothing about what it belongs to, which goes wrong as soon as the plan references a sibling doc with phases of its own — the reader has to hold two sequences apart with nothing in the labels to tell them apart.

- Use `2a` even with only two parts; halves described in prose ("the reviewer half") leave nothing to reference.
- Letters, not decimals — `2.1` reads as a version number and invites the question of what happened to `2.2`.
- **A doc whose phases get referenced from elsewhere names them** — `### The shared contract`, not `### Phase B`.
  A name reads correctly as link text from the other doc, survives reordering, and can't collide with the parent plan's numbers.
- When such a doc's phases land inside one of this plan's phases, give each a sub-phase label here and say which is which ("its shared contract is 2a"); don't renumber the sibling.

## Manual verification

When a manual verification checklist is requested, it covers what a person does and sees: UI behavior, layout, copy, flows across screens and browsers, real delivery (an email or SMS code arriving), and waits of minutes at most.
State and wire behavior — cache keys, cookies, the network panel, `curl` probes, server logs, hours-long timeouts — belongs to the test suite; a promise only checkable that way needs a test, not a manual step.
