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

## D7 resolution (2026-12-22) — option A, full semantic port

Upstream v1.4.318 refactored checks-panel, settings navigation, app-store selectors, PR
generation, task-page refresh and worktree IPC; the fork has 107 renderer-only modules and 216
both-modified files in those areas. The user chose **A**: port every fork customization onto the
new upstream contracts. Options B (UI degradation) and C (defer) were explicitly rejected. No
customization may be downgraded or removed to make a merge easier; see
[sync-log.md](./sync-log.md) for the verification evidence.

The same decision authorized the `allow-runtime-launcher-protocol-bump` label on PR #12 as a
one-round exception for the upstream launcher-swap/protocol-bump combination. It does not change
release policy for other PRs: reusing the label requires an explicit decision each time.

## D8 — Isolate destructive commit hooks, never skip verification

Husky's `lint-staged` rolled back the worktree during the deterministic merge, breaking index
and worktree consistency. Isolate hooks with `HUSKY=0` and `core.hooksPath=/dev/null` for the
merge/commit only, then run the equivalent format, lint, typecheck and ratchet checks manually.
Never pass `--no-verify`. Rationale: hooks may be bypassed as a mechanism only when every gate
they enforce is still verified; record the exception in the sync log.

## D9 — Register retained localization keys, never delete fork copy

Upstream v1.4.323's `verify-localization-extraction` treats any catalog key with no literal in
`src` as an orphan. Its 93 orphans after the sync are 90 fork-only keys (upstream removed or
rewrote their call sites) and 3 upstream-only keys whose behavior the fork's
`showHostedReviewReceipt` covers with equivalent fork copy, so none is a lost customization.
D4 forbids deleting the fork copy; the verifier already counts key literals anywhere under `src`
as naming evidence. `src/renderer/src/i18n/fork-retained-localization-keys.ts` therefore lists
each retained key with its reason, changing no verifier source, CI gate, catalog or release
policy. Rationale: an explicit per-key pin fails loudly if a key is later dropped, while a
directory-wide or global exception would hide real losses. User decision (item 53, 2026-12-27):
"登记例外清单", with independent review of the exception scope and the three upstream keys.

The same registration mechanism applies to v1.4.324's `check-unused-export-ratchet` findings:
44 fork-retained exports with no reader on either fork main or the merged tree (the D9 key
list itself, CNB/Gongfeng/updater contract types and helpers, and fork UI anchors) are
registered per row in `config/unused-export-baseline.txt` with individual reasons in the
upgrade evidence report; four stale old-path bots duplicates lost to upstream folder moves
are deleted instead. No verifier source, `NOT_GUARDED` list, CI gate or release policy
changes, and no existing registered key or capability is removed or relaxed.

## D10 — Upstream-introduced ratchet counts a whole release as one PR

Upstream v1.4.324 adds `config/scripts/static-analysis/ratchets/runtime-lifecycle/check-runtime-shortcut-name-ratchet.mjs`,
which counts `*_API` shortcut names against the PR diff base. The v1.4.324 sync merges 2,031
upstream first-parent commits / 16,969 changed files from source commit `d785a30f…`, while
`resolveComparisonBase` returns the pre-upgrade fork `main` (`5e5c64cf…` locally, the PR merge
ref's first parent in CI). That base has none of the upstream API lists, so all 551 names — from
27 `*_API` lists at the locked source commit, including the fork-wired
`resolveManagedForgeReviewBase` — are reported as new by this PR. This is not a fork shortcut
addition: with the source commit as the comparison base only that one name remains, and it is
the required option-A wiring of the fork's forge review base onto upstream's runtime part.

User decision (item 55, 2026-12-28, e3983): option **A 登记环境例外**. Register the distorted
local conclusion as this round's environment exception; do not change the ratchet, verifier, CI
diff base or release policy, add no exemption label, and bypass no required gate. Delivery is
judged by the CI `PR checks passed` aggregate: if the ratchets job is red there, the sync fails
and waits for a new decision. Options B (change the gate) and C (pause) were not chosen.

## D10 follow-up (2026-12-28) — minimal gate fix, option B

The A registration above was disproved by real CI: PR #28's `preflight_ratchets` job failed with
`The number of runtime shortcut names grew by 551`, so `PR checks passed` was red and the sync
could not be delivered. With the user's "choose the most suitable option" direction (item 55,
e4059), option B was selected: a minimal comparison-base correction confined to
`check-runtime-shortcut-name-ratchet.mjs`. `upstreamReleaseSource(root)` scans HEAD's first-parent
chain for a merge whose second parent is an upstream release commit (`release: vX.Y.Z`) and uses
that locked source commit as the comparison base; every other change keeps `resolveComparisonBase`.
The gate is neither disabled nor globally exempted: injecting a fake `*_API` name still fails it
with `The number of runtime shortcut names grew by 1`, and no other verifier, CI workflow, diff-base
helper or release policy changed.

The one shortcut the fork genuinely needed (`resolveManagedForgeReviewBase`) is now called as
`runtime.parts.workspaces.resolveManagedForgeReviewBase` in the RPC method and desktop IPC handler,
exactly as the ratchet's own guidance recommends, so no new API name is added. Companion fixes for
the same CI run: `.oxlintrc.json` adopts upstream's 500-line cap (the fork's 330/430 split no
longer fits upstream files), `oxfmt` on 8 files, `#shared` import aliases on changed files, one
casting suppression moved onto its cast line, and six `Rows.tsx` Button restyles replaced with
`quiet-fill` variant / size classes. All are compatibility/test fixes; no fork customization or
upstream contract is downgraded.

## D11 — Local install/UI acceptance exception for v1.4.324

The Orcab offline-recovery capability merged from fork main (PR #30/#31) adds a pre-install
protection to the NSIS installer. Silent install (`/S /D=`) on this machine exits 2 because the
recovery preflight refuses: (1) the user's real HKCU registry contains both the official and Orcab
install registrations (`Install operation conflicts with the registered owner`), and (2) even under
a fresh temporary Windows user with an empty HKCU, `runningImagesUnder` scans machine-wide
`Win32_Process` and finds 14 running Orca processes from the user's current client
(`Orca or a background process is active or unreadable`). Two diagnostic approaches produced no
result; the user's registry, running client and data were left untouched, and the temporary user,
scheduled tasks and test artifacts were removed. This is the "two failed approaches to one
blocker" case: preserve the scene and report.

User decision (item 55, 2026-12-29, e4256): option 1, register this as an environment exception
and continue the delivery chain, based on (a) the packaged Windows x64 installer's SHA-256
`9d5313d6e972536d99c3867e4ae58821d56c87c3ab53318f9d0168703b467e7b` (291,245,668 bytes, unsigned),
(b) `verify-windows-installer-archive` OK on 5,896 NSIS payload files, (c) the v1.4.323 round's
real silent-install / hidden-launch / Chinese-UI acceptance PASS, and (d) this round's independent
review 7/7 PASS and all local gates. The local install/UI acceptance is NOT recorded as passed;
the exception is scoped to this machine state only, does not extend to CI required checks, and
changes no ratchet, verifier, CI workflow, release policy or exemption label.
