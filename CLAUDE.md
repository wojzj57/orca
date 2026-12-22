# CLAUDE.md

This file gives Claude Code the fork-specific context for `wojzj57/orca`, a public fork of the
read-only upstream `stablyai/orca`. [`AGENTS.md`](./AGENTS.md) remains the canonical project
instructions; this file only adds fork maintenance pointers.

## Fork maintenance

Read [`docs/fork/README.md`](./docs/fork/README.md) before any upstream sync, Git remote change,
release/CI change, or edit to CNB/Gongfeng, fork updater or project Git identity code. The full
procedure is [`docs/fork/maintenance.md`](./docs/fork/maintenance.md); the protected capability
inventory with code anchors and acceptance criteria is
[`docs/fork/customizations.md`](./docs/fork/customizations.md); recorded rationale is in
[`docs/fork/decisions.md`](./docs/fork/decisions.md) and per-upgrade evidence in
[`docs/fork/sync-log.md`](./docs/fork/sync-log.md).

Key constraints:

- Lock a release by dereferencing its annotated tag to the source commit and verifying ancestry
  against fork `main`; a tag name or date is not evidence of integration.
- Merge the fixed source commit with a Merge Commit so both histories survive. Never write to
  upstream, force-push, rewrite history or push directly to `main`.
- Even when Git auto-merges, review every file both sides changed for duplicated features and
  semantic conflicts.
- Pause for explicit user direction when upstream changes a fork customization, introduces a major
  architecture or interaction change, data migration, credential/permission change or release
  policy change. Two failed approaches to one blocker means preserve the scene and report.
- Verification includes an independent review, `pnpm tc:node|tc:web|tc:cli`,
  `pnpm check:changed`, Windows x64 packaging, and `node tests/fork/check-fork-contract.mjs`.
  Tests and app launches use `ORCA_BACKGROUND_LAUNCH=1`.
- After merging, follow the existing automatic prerelease flow and verify the source commit,
  Windows x64 installer and SHA-256. Do not promote to stable or publish a public b release
  on your own initiative.
