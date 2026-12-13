# Migrating a flat planning file

Use `git mv` throughout so history follows the content.

1. `git mv planning/<name>.md planning/<ID>-<slug>/README.md` — the flat doc becomes the README, named per [`SKILL.md`](SKILL.md#naming).
2. `git mv` its siblings into place: code-review findings files go to `reviews/`.
3. Harvest the README down to the lean shape:
   - Each standing decision a person made, and each dated contract or drift section, becomes `decisions/NNNN-<summary>.md`, numbered in the order they happened, replaced in the README by a "read when …" line.
   - Fold every shipped phase: its body collapses to a stub with the pull request link, and any detail worth keeping moves to `LOG.md`.
   - Each phase still to come with more than a line to say moves to `phases/<name>.md`.
   - What's left is the live plan.
4. Inbound links, such as a routing table or the tracker's links to the doc, are low priority — the folder is deleted when the work lands.
5. Commit.

**Done when** the README matches [`PLAN-README.md`](PLAN-README.md): no shipped phase has a body, every decision is a file, and every phase body lives in `phases/`.

Parent work has one more step — see [`PARENT-WORK.md`](PARENT-WORK.md#migrating-parent-work).
