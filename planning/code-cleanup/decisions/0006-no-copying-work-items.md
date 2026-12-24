# The work-items script is not offered for copying

`WORK-ITEMS.md` no longer suggests copying `work-items.ts` into another repo, and nothing replaces the suggestion.
So `planning` gets the same `result.ts` as the other skills, and its script no longer has to be a single file.

**Why:** copying the script around is not how the author uses it, and no reason for the offer was ever recorded.
The skill already has the agent run the generator from the skill's own folder after every table change.

A command on PATH was considered and isn't needed for that.
A repo wanting the check in CI has no documented way to set one up; `--check` stays, so one can be written if somebody asks.
