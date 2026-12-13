# Parent work

Parent work is anything split into children that are each planned and built on their own: an epic in a tracker, or a multi-part effort with no tracker at all.
Its folder takes the ordinary shape minus `reviews/` — review happens on each child, in the repo that implements it.
When the children land in several repos, the parent's folder lives in the cross-repo home, per the table in [`SKILL.md`](SKILL.md#where-it-lives).

## The README is a routing table

Its size tracks the number of children, not the amount of work done.
For each child:

- **Not started** — status, and a link to its nested pre-planning folder if it has one.
- **Started** (not only once done) — status, a sentence or two of what the work is, its pull request list, and where its planning folder now lives.

Child detail never sits in the parent README; it goes in the child's own folder.
With a tracker, each entry leads with the child's ID; without one, with its slug.

## Pre-planning a child

While the parent is still being shaped, a child's pre-considered detail lives at `planning/<parent>/<child>/README.md`, in the same shape as any plan.
This keeps the parent README thin from the start.

## Starting a child: hoist

When a child goes into flight, move `planning/<parent>/<child>/` into the implementing repo's `planning/` as that child's starting folder, and remove it from the parent.
Within one repo that is a `git mv`; across repos it is a copy plus a delete, each committed in its own repo.
Then flip the child's entry in the parent README to the started state.

## Migrating parent work

The real work in migrating a flat parent doc is thinning it into the routing table: child detail that accumulated inline moves to a nested `<child>/README.md` if that child hasn't started, or collapses to the brief summary and pull request list if it has.
