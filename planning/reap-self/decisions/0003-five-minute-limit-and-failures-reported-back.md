# The wait gives up after five minutes, and a failure comes back to the session

The limit is a fixed five minutes, in one named constant and with no setting; the person may tune it down after using it.
At the limit nothing is killed.
Where it can be done, the session itself says when a reap did not happen, whether it timed out, was cancelled or was refused at the last check.
Reporting back must never hold up the reap.

**Why:** the person works mostly in the desktop app and will have seen the session say it is about to go, so a reap that quietly does not happen would leave them believing it had.
