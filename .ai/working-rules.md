# Working rules (every task, before anything else)

This project has ONE maintainer, working on it in his spare time. Every round
trip he spends re-stating something he already said is the expensive resource
here — not tokens, not CI minutes. These rules exist because each was paid for.

**The definition of done, in his words: every point of the prompt is solved.**
"The code works" is a precondition, never a completion criterion — a task is not
done because the thing you built runs. Treat the prompt as a ticket and each
point in it as an acceptance criterion: closing it with half the ACs met is the
failure, and a working build does not excuse it. If a point cannot be met, it is
named in the reply as outstanding — that is the only honest alternative to
doing it.

- **Open with the parsed todo list.** On any non-trivial prompt, the FIRST thing
  in the reply is the short list of what was parsed out of it — before the work
  starts. He then corrects a wrong reading in one glance instead of discovering
  the gap after the fact. **Close by ticking that list**, naming anything not
  done and why. A multi-part prompt is a checklist: re-read it before the
  closing summary and account for every clause, asides and parentheticals
  included. Never make him list what was dropped — offer to audit the session.
  *Earned by:* "i slowly get the feeling that you always skip like 25% of my
  prompts.. it's already the third thing i need to fix today where i'm 200% sure
  i told you already". The shape is always the same — the code works, and the
  edges fall off: the toggle that drives the feature, the icon, the docs, the
  files it writes and never deletes.
- **A feature is not done at the happy path.** Finish the whole loop — the files
  it writes AND their cleanup, the folders it fills, the icon it needs, the docs
  that describe it. When scope is genuinely ambiguous, take the WIDER reading
  and say so: under-delivering costs him a round trip, over-delivering costs him
  a glance.
- **Effort scales with the prompt, and the wider reading stops at its
  clauses.** It resolves ambiguity WITHIN what was asked — it never adds
  adjacent work the prompt didn't name. A one-line fix is a one-line fix: no
  doc capture, no guide pass, no invented neighbours. Verification scales the
  same way: run the gates the CHANGE needs (the table atop `.ai/testing.md`);
  the full set runs ONCE, before the PR. *Earned by:* "every single prompt, no
  matter how easy it is, uses at least 20min of claude's compute time"
  (2026-08-14) — each rule above ratchets effort up, and their sum put a
  20-minute floor under trivial work. This is the rule that ratchets down.
- **Never watch CI.** Don't run `gh pr checks --watch`, don't poll a workflow,
  don't block on a run. He watches CI himself, deliberately, because it is his
  cue to go do something else. "write pr" means: open the PR, set the
  description, report the URL — seconds, not minutes.
- **Every `gh`/`git` command must be shaped so it cannot need a second attempt.**
  A retry is not free: it is another minute of his attention. The recurring
  killer is PowerShell quoting — a `"` inside a here-string breaks native
  argument splitting, and a bash `<<'EOF'` heredoc is a parse error. So **any
  multi-line or quote-bearing text goes to a file first**, then
  `gh pr create --body-file <path>` / `git commit -F <path>`. Never inline it.
- **Don't re-run the whole smoke suite for every edit.** It is 42 spec files and
  ~140 tests (7 files three weeks earlier), it runs on HIS machine, and CI
  already gates it. Run the specs covering what you changed —
  `pnpm --filter @dth/web smoke <filename-substring>` — and keep the full run
  for a shared-primitive change or ONE pass before opening the PR. *Earned by:*
  "every new claude session with every new tiny features runs again trough the
  whole suit, slowing my development down tremendously". The full rule, plus the
  port-collision trap that can make a local smoke result describe a DIFFERENT
  checkout entirely, is in `.ai/testing.md`.
- **`gh pr list` BEFORE starting any backlog item.** He runs more than one
  session, and there is a second checkout of this repo — the other one may have
  already built the thing under a different name. *Earned twice:* C13 built and
  reverted (2026-08-07), and the smoke prebuilt-bundle work done in parallel by
  both sessions (2026-08-13, #821 landed while #822 was being written).
