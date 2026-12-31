# Project

A public collection of AI agent skills, plugins and small tools, shared openly and iterated on in the open.

## This repo is public

Everything committed here is world-readable, and so is every pushed branch.

- **Keep committed files free of personal and workplace detail**: no names, employers, internal hostnames, repo or project names, ticket keys, or paths from a developer's machine.
  Examples use placeholders (`example.com`, `acme`, `<your-repo>`).
  The copyright line in `LICENSE` is the one deliberate exception.
- **Generic means free of internal detail, not stripped of structure.**
  A skill may recommend a layout or practice that came from a private setup — an `.ai/` folder of context docs, a memory index, a review calibration file — as a pattern for others to adopt.
  What it leaves out is anything that identifies where the pattern came from.
- **Context about a developer or their workplace belongs in `.ai/local/`**, which is gitignored; see its README.
- **Before committing, read the staged diff for leaks**, including inside example output, test fixtures and copied snippets.

## Layout

- `bin/` — repo tooling, TypeScript run with `tsx`; `bin/lib/` holds what the checks share, and `bin/lint/` holds the repo's own ESLint rules.
- `lib/skill-safe/` — the originals of code that skills share, with their tests.
  A skill lists the files it uses in `skills/<skill-name>/shared.json`, and `npm run sync` copies them, with whatever they import, into its `scripts/shared/`.
- `skills/<skill-name>/SKILL.md` — every skill, flat, in the cross-agent `SKILL.md` format, so agents other than Claude Code can use a folder as is.
  The exception is a skill that relies on subagents or hooks its plugin ships, as `branch-review` does on the `review` plugin's; it works only through that plugin.
  A skill adapted from someone else's carries `CREDITS.md` (source link and its license notice) and `UPSTREAM.md` (how it differs, and the upstream commit it was compared against).
- `.claude-plugin/marketplace.json` — the Claude Code marketplace.
  Each plugin entry uses `"source": "./"`, `"strict": false` and a `skills` list of paths into `skills/`, so plugins share the flat folder instead of holding copies.

## Why the layout is a flat folder plus a marketplace

Claude Code is the main audience, but the skills should be portable beyond it, so the flat folder is canonical and the marketplace only points into it.
This was tested end to end on Claude Code 2.1.345 before it was adopted: a plugin loaded only the skills its entry listed, and a live session invoked one.
If that ever stops working, the fallback is the plain `skills/` folder alone, not plugins holding their own copies.

Things that follow from it:

- `claude plugin validate` does not read the `skills` paths (it reports them as `pathsNotRead`), so `npm run lint:marketplace` checks the entries against the files; `workflow.md`'s checks table says what it covers.
- Every installed plugin caches a copy of the whole repo; only its listed skills load.
  Claude Code deletes a replaced version once it has been orphaned for 14 days and no session is using it.
- **Never remove `overrides` from `package.json`, even once its entries are no longer needed; empty it instead.**
  Claude Code runs a dependency install in each cached copy whose root has a `package.json` and an npm lockfile, and has no setting to turn that off, but it skips a `package.json` that sets `overrides`.
  Without it, every plugin at every cached version carries 166 MB of dev tooling that no skill uses; with it, a copy is under 2 MB.
  The docs state the skip but not that an empty object counts; both an empty one and the current entries were tested on Claude Code 2.1.356.
  If an empty one stops working, `{ "typescript": "$typescript" }` also skipped the install and changes nothing for npm.
  The entries themselves lift `glob` and `minimatch` past security advisories that `textlint` and `remark-cli` still pin; drop them once `npm audit` is clean without them.
- **A plugin installs and enables as a whole**: Claude Code has no documented way to take some of its skills and not others.
  So a plugin's theme decides what a user gets together, and anyone wanting a single skill copies its folder into their own skills directory, which the flat layout keeps easy — unless the skill needs its plugin's subagents or hooks.
- Claude Code names a skill `<plugin>:<skill>`, so a plugin named after its only skill reads as `foo:foo`.
- **Plugins group skills by theme**, so the names read as `agent-docs:writing-for-agents`; a new skill joins the plugin whose theme it fits, or starts a new one.
  A single plugin holding every skill is a later call, not ruled out.

## See also

- [skill-design-calls.md](skill-design-calls.md) — Read before changing what a skill covers, or how its files are split.
- [human-docs.md](human-docs.md) — Read before writing or editing a README, `CREDITS.md`, `UPSTREAM.md`, `MAINTAINING.md` or other markdown meant for people browsing GitHub.
