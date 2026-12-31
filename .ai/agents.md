# Agents: one source, three adapters

The repo is worked on with Claude Code, Codex and Cursor. What they are told
lives ONCE, in files no product owns; each product gets a thin adapter that only
points there.

| What | Source of truth | Claude Code | Codex | Cursor |
|---|---|---|---|---|
| Instructions | `AGENTS.md` | `CLAUDE.md` imports it | reads it | reads it |
| Philosophy + working rules | `.ai/philosophy.md`, `.ai/working-rules.md` | `CLAUDE.md` imports them | session-start hook | session-start hook |
| Skills | `.agents/skills/` | generated pointers in `.claude/skills/` | reads them, `$name` | reads them, `/name` |
| Hooks | `.agents/hooks/` | `.claude/settings.json` | `.codex/hooks.json` | `.cursor/hooks.json` |

## Rules

- **Never put a rule, a skill or hook logic into an adapter.** `CLAUDE.md`,
  `.claude/`, `.codex/` and `.cursor/` hold wiring. A rule written there reaches
  one agent and is missing, silently, for the other two.
- **A skill is edited in `.agents/skills/<name>/SKILL.md`**, never in
  `.claude/skills/`. The pointers there copy the frontmatter only, so a new,
  renamed or removed skill or a changed description needs `pnpm sync:agents`; a
  change to the text does not. `pnpm install` runs it too, and a hook reminds the
  agent that edits a skill. They are pointers and
  not symlinks because Windows checks symlinks out as text files. CI runs the
  script with `--check`.
- **Write skills for any agent.** Name the capability first ("ask the user, with
  your question tool if you have one"), a product's tool name only as an example.
- **Only `.agents/hooks/harness.mjs` knows the agents apart.** A hook calls
  `readEvent()` and answers with `addContext()` or `failToolCall()`. A fourth
  agent means a new adapter file, its tool names in `harness.mjs`, and its
  payloads in `hooks.test.mjs`.
- **Personal settings stay out of git** (`.claude/settings.local.json`, the
  agents' own memories). A fact all agents need goes into `.ai/`.

## Limits that fail silently

Every one of these looks like "nothing happened", so two of them are tests:

- **Hook context is capped at 10,000 characters.** Claude Code cuts it to a
  preview, Cursor drops the text completely. The philosophy and the working rules
  together sit close below that; `hooks.test.mjs` fails above it. Trim them
  before adding to them. The old Claude Code session-start hook had
  grown to 15 KB, so sessions received a 2 KB preview (measured 2026-12-31).
  `CLAUDE.md` imports are not hook output, which is why Claude Code uses those.
- **Codex stops at 32 KiB of `AGENTS.md`** (`project_doc_max_bytes`).
  `sync-agent-skills.mjs --check` fails above it.
- **Codex runs a hook only after it was trusted**: once per machine, and again
  whenever its entry in `.codex/hooks.json` changes. `pnpm setup:agents` does it
  (or `/hooks` in the CLI). `pnpm install` only prints a hint when it is missing
  and never trusts by itself: the repo is public, trust lands in the user's own
  Codex profile, and installing a stranger's branch must not grant it. Until then
  the hooks are skipped; `AGENTS.md` therefore also names the two documents to read.
- **Codex lists skills by name only** (since 0.176.0, without descriptions), so a
  skill's folder name has to say what it does.
- **Cursor also loads `.claude/`** while "Include Third-Party Plugins, Skills, and
  Other Configs" is on, which is its default. The Claude hooks stay silent when the
  payload carries `cursor_version`, so nothing is delivered twice. The skill
  pointers may still be listed next to the originals; both lead to the same file.
- **Cursor cloud agents have no session-start hook**; there too the line in
  `AGENTS.md` is what is left.
- **`additional_context` before a tool call is undocumented in Cursor.** The docs
  list it for `sessionStart` and `postToolUse` only; the code of the installed
  3.35.19 accepts it for `preToolUse` as well. If the gotcha notes stop
  arriving in Cursor, look here first.

Sources, read 2026-12-31:
[Codex hooks](https://learn.chatgpt.com/docs/hooks),
[Codex skills](https://learn.chatgpt.com/docs/build-skills),
[Codex AGENTS.md](https://learn.chatgpt.com/docs/agent-configuration/agents-md),
[Cursor hooks](https://cursor.com/docs/hooks),
[Cursor third-party hooks](https://cursor.com/docs/reference/third-party-hooks),
[Cursor skills](https://cursor.com/docs/skills),
[Claude Code memory](https://code.claude.com/docs/en/memory),
[Claude Code hooks](https://code.claude.com/docs/en/hooks).

## The hooks

The rules that have never been broken in this repo are the machine-checked ones
(the changeset gate, lint, the byte-identical rom output) — compliance simply
isn't left to judgement. The hooks move more of them there:

- `.agents/hooks/inject-agent-context.mjs` (session start, Codex and Cursor)
  prints `.ai/philosophy.md` and `.ai/working-rules.md`. `.ai/*` is read-on-demand
  and "on demand" means the agent decides — which is the exact failure. It reads
  both files at run time, so editing the docs is the only place to change a rule.
- `.agents/hooks/check-branch-upstream.mjs` (after a shell call) fails a
  `git push` from a branch with no upstream and hands the fix back to the agent,
  in the same turn; creating a branch (`switch -c`, `checkout -b`, …) only drops
  a reminder, because a branch that isn't on the remote yet CANNOT track — push
  first, then set tracking (the full rule lives in Repo mechanics below).
  Documented as non-negotiable, skipped twice in one day — so it is a check now,
  not a reminder.
- `.agents/hooks/inject-gotchas.mjs` (before a shell call or an edit) prints the measured fact
  that applies to the action ABOUT to run — the token-push recipe before a
  `git push`, the `SMOKE_PORT` collision before a smoke run, the schema ritual
  before an edit to `types.ts`. Same reasoning one step further out: `.ai/*` is
  retrieved by GREP, so a fact only ever helps when the agent already suspected
  it existed, and everything else in those files is invisible by default. It
  never blocks (context, not a gate) and each fact fires once per session.
  The table is `.agents/hooks/triggers.mjs`; the TEXT is not copied there — each
  entry names a doc + an anchor phrase and the bullet is extracted at run time,
  so `.ai/*` stays the single source.
  **Two rituals that keep it honest.** Adding a measured fact to the gotchas
  set (`gotchas-*.md`)
  means asking whether it ties to a recognisable action, and giving it a trigger
  if it does — a fact with no trigger is only found by someone who already
  guessed it was there. And after any doc rewrite, run
  `node .agents/hooks/inject-gotchas.mjs --audit`;
  `node .agents/hooks/hooks.test.mjs` covers the matching itself, in the payload shape of
  each agent (both run on a fresh clone with no install). **Both also run in CI** — the
  `validate` job in `validate-pull-request.yml`, before `pnpm install` — so a
  doc edit that unhooks a trigger fails the PR instead of going quiet. That
  belt-and-braces is earned: this ritual was written down, and an anchor still
  died for days (below).
  **The audit checks three ways an anchor dies, because only the first is
  visible.** STALE (the text moved, nothing extracts) is the obvious one.
  AMBIGUOUS is the phrase now matching twice, where `indexOf` hands back the
  wrong bullet confidently. TRUNCATED is the one that shipped: an anchor in
  prose under a `##` extracted the whole 8 KB section, `MAX_NOTE` cut it, and
  three triggers injected 1400 characters of real doc text that did not contain
  the fact they fired for — green to a check that stops at "the anchor
  resolves". The general lesson for any extract-at-runtime mechanism: assert on
  what the reader RECEIVES, never on whether something was produced.
  **MISFRAMED is the fourth, and no check catches it: the anchor resolves, is
  unique, is not truncated, and the note still opens on the wrong words.** An
  anchor in a PARAGRAPH that follows a bullet list is not heading-anchored — the
  walk-back stops at the last `- ` above it, so the extraction begins mid-argument
  on that final bullet and everything above it is gone. Measured 2026-08-25 on
  `freshness-never-hides` (#965): anchored on the rule sentence at its section's
  tail, it delivered the closing bullet plus the rule and dropped the measured
  evidence the fact exists to convey, `--audit` green throughout. **Anchor a
  section-shaped fact on its HEADING** — `fromHeading` then takes the section
  whole with the anchor at the front — **and keep that section under `MAX_NOTE`
  (1400 chars) so the tail survives the cut.** The audit sees truncation before
  the anchor, never framing after it, so a heading anchor is the only shape whose
  front is guaranteed. Read the note the hook actually prints once, by piping a
  fake payload into it (`--agent claude`); the audit is not a substitute.
  **And a doc CORRECTION breaks anchors exactly like a rewrite does** — the
  `ffi-surface` anchor was the verbatim `**FFI surface: 52 commands**`, so
  re-verifying that count to 54 (which the sentence itself asks for) killed the
  trigger silently. The lesson that generalises is not "remember to run the
  audit" — that was already the rule, and the correction walked straight past it,
  which is why the audit is a CI check now. It is **keep out of an anchor
  anything the doc expects to revise**: a count, a pinned dependency version
  (`cargo-pins`), or a LINE WRAP — an anchor spanning a newline pins where the
  sentence breaks today, so re-flowing the paragraph breaks it
  (`unreal-engine-registry`). Anchor one line, on the words, not the figures.
  **The table is deliberately not exhaustive, and says so in what it injects.**
  the `gotchas-*.md` files hold ~90 measured facts and only the action-tied ones have
  triggers, so silence from this hook means "no trigger matched", never "nothing
  is known". A partial table that reads as complete would be worse than none —
  it teaches the reader that no warning is evidence of safety.

What a hook CANNOT check is whether every point of a prompt was answered; that
stays judgement, and the opening todo list is the closest thing to a proof of it.
