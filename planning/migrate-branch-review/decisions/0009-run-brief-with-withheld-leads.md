# A run brief, with its leads withheld from the reviewers

A review takes what the person knows through one file, passed to `prepare` with `--brief`: points already settled, a counterpart pull request at a stated ref, where to look, and suspected defects, theirs or ones another agent's pass turned up.
Everything but its `## Leads` section goes to the context agent, which turns it into settled decisions, cross-repo requests and area steers, so the reviewers see it only in the shapes they already read.
The leads go only to the merge stage, after every reviewer has run; the merger matches each against the findings, and files one the reviewers missed when the code bears it out and it passes the same tests as any finding.
A calibration from another ref is its own flag, `--calibration-ref`, since only the script can read a file at a ref.

Chosen because a working-repo run carried a brief with a counterpart PR, an unmerged calibration, a point needing no comment and three suspected defects, and the pipeline had no way to take any of them: the session patched a run file and an agent's spawn prompt by hand, filed the point that needed no comment, and missed one of the three defects, which then had nowhere to go but burn-down by hand.
Handing the leads to the reviewers would have caught it, but would also have aimed every reviewer at the leads, so a review could no longer tell the person anything the leads hadn't already said, nor check another agent's pass independently.
