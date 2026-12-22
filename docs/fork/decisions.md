# Decision log

## D1 — Upstream is read-only; fork main is the only target

Upstream `stablyai/orca` is never written to. Syncs land on `wojzj57/orca:main` through a Merge
Commit PR so both histories are preserved. Rationale: the fork's value is its long-lived
customization set, and history continuity is what makes future syncs resolvable.

## D2 — Version identity is the source commit, not the tag name

A release is locked by dereferencing its annotated tag to the actual commit and verifying ancestry
against fork `main`. Rationale: tag names and dates are not evidence of integration, and this fork
has previously merged upstream `main` without a release tag.

## D3 — Fork-only modules stay as separate modules

CNB/Gongfeng support, the fork updater, the a/b release pipeline and project Git identity live in
their own files rather than being inlined into upstream code. Rationale: a separate module survives
a `theirs`-side merge cleanly and is easy to inventory. When upstream refactors the _shared_
contract that a fork-only module imports, adapt the fork module to the new contract; do not revert
the upstream contract.

## D4 — i18n catalogs merge by key union

Fork locale keys and upstream locale keys are unioned via a three-way JSON merge; upstream wins on
keys both sides changed, and fork-only keys are retained. Rationale: dropping a fork key silently
deletes translated copy, while keeping the fork value for a changed upstream key leaves stale
wording.

## D5 — Fork CI scoping uses `github.repository` guards

Platform-specific upstream jobs (Linux packaging, Ubuntu native smoke, Mobile verify) are gated on
`github.repository == 'stablyai/orca'` instead of deleted. Rationale: annotations survive upstream
workflow edits better than removals, and the checks remain available if the fork later broadens its
build targets.

## D6 — Release publication is opt-in

`ORCA_FORK_RELEASE_ENABLED` plus the `fork-windows-release` environment gate real publication;
a-series builds ship inert update feeds. Rationale: no automatic path may publish an unsigned
installer or turn a prerelease into a public b release.

## D7 — Escalate architectural conflicts

When upstream refactors a subsystem that fork-only modules were written against, the sync pauses
for explicit user direction rather than silently degrading a customization. Rationale: the
authorization for this fork explicitly reserves major architecture, interaction, data-migration,
credential and release-policy changes for user decision.

## Open decision (2026-12-22)

Upstream v1.4.318 refactored checks-panel, settings navigation, app-store selectors, PR
generation, task-page refresh and worktree IPC; the fork has 107 renderer-only modules and 216
both-modified files in those areas. Options A (full semantic port), B (staged merge with UI
degradation) and C (defer this version) are awaiting user choice. No merge, commit or PR was made
while this is open. See [sync-log.md](./sync-log.md).
