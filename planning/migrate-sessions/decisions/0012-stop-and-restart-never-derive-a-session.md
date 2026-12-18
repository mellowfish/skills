# 0012 — Stop and restart never derive a session

## The call

- **`stop` and `restart` act only on the session a folder has**: the one the roster records, else a live session of its bare name that no roster entry claims and that tmux places in exactly that folder.
  A name merely derived for a folder never started is never acted on, since it may be another folder's session.
- **A folder with no session has nothing to stop**, and `stop` touches no roster line for it.
  **Restarting it is a first start**, and goes through `start`'s clash refusal.
- **`stop` forgets the folder it was given**, not whichever roster entry holds the session name.
- **No fallback past a failed lookup.**
  A name matching several folders is refused with the candidates, as 0006 says, on every verb.
  A folder moved or deleted since its session started is still found, because the lookup matches roster entries by folder and session name whether or not the folder is there; a live session the roster does not know is reached with `--all`.
- **Names stay accepted**, bare and `<root>:<name>`, for people typing by hand; the skill tells the agent to pass the path, or `list`'s `FOLDER`, and to put an ambiguity to the person.

## Why

The callers are almost always an agent holding the exact path, so guessing buys nothing, and the two guesses the port made both landed on the wrong session: `stop` caught an ambiguity refusal and fell back to a session name, and `stop` and `restart` of a never-started folder computed its would-be name and killed the other folder's session that held it.
Settled in the phases 1–6 review, findings 1 and 7.
