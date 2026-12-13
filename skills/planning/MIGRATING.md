# Migrating a flat planning file

Use `git mv` throughout, and commit the moves before rewriting anything, so git sees a rename and history follows the content.

1. `git mv planning/<name>.md planning/<ID>-<slug>/README.md` — the flat doc becomes the README, named per [`SKILL.md`](SKILL.md#naming).
2. `git mv` its siblings into place: code-review findings files go to `reviews/`.
   Commit the moves alone.
3. Harvest the README down to the lean shape:
   - Each standing decision a person made, and each dated contract or drift section, becomes `decisions/NNNN-<summary>.md`, numbered in the order they happened, replaced in the README by a "read when …" line.
     A choice an agent made while building goes to `LOG.md`, wherever the old doc filed it.
   - Fold every shipped phase: its body collapses to a stub with the pull request link, and any detail worth keeping moves to `LOG.md`.
   - Each phase still to come with a spec's worth to say moves to `phases/<name>.md`; a thinner one stays on its index line.
   - Open questions lose any labels, since this is a rewrite rather than an edit.
   - Time estimates go; merge dates and other history go to `LOG.md`.
   - What's left is the live plan.
4. Inbound links, such as a routing table, the tracker's links to the doc or a code comment, are low priority — close-out's repoint catches them when the folder is deleted.
5. Commit the harvest.

**Done when** the README matches [`PLAN-README.md`](PLAN-README.md): no shipped phase has a body, every decision is a file, and every phase with a spec's worth to say has its file in `phases/`.

Parent work has one more step — see [`PARENT-WORK.md`](PARENT-WORK.md#migrating-parent-work).
