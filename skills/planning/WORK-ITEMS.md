# Work items instead of phases

A plan whose work runs across several repos at once can lay it out as work items with explicit dependencies instead of numbered phases.
Each item gets a `####` section, grouped under a `###` heading per repo, and one row in a table with these columns, in any order:

| Column      | Holds                                                                                                                        |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Item        | a link to the item's section, `[users-lookup](#users-lookup)`                                                                |
| Repo        | the repo it lands in, or `—`                                                                                                 |
| Builds on   | items it needs merged before it can be built, as links; plain text, such as another ticket, names something outside the plan |
| Ships after | items that must be live before it may merge, in the same form                                                                |
| Status      | `todo`, `in flight` from the moment someone starts building it (a pull request is not required), or `done`, then any links   |
| Title       | optional; a short title the graph shows under the item's name, for items named by tracker ID                                 |

## Generated, never drawn

The dependency graph and the lists of what is ready are generated from the table.
Put these markers where each belongs:

```markdown
<!-- work-items:ready -->
<!-- /work-items:ready -->

<!-- work-items:graph -->
<!-- /work-items:graph -->
```

Then run the generator from the repo root, where `<skill-dir>` is this skill's folder:

```sh
node <skill-dir>/scripts/work-items.ts planning
```

It fills every marked block under `planning/`; `--check` rewrites nothing and exits 1 while a block is stale.
It needs Node 22.18 or later and nothing else.

**Done when** the generator has run after every change to a work-item table, so the table and its blocks never disagree in a commit.
A repo that wants this enforced can copy `scripts/work-items.ts` in and run it from its own format and check scripts.

The graph colors each item by its status, so updating a Status cell and rerunning is the whole update.
Something outside the plan is never treated as done, so an item waiting on another ticket stays out of the ready lists until its row stops naming it.
