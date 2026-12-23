# Sync log

Template row: version | tag object | source commit | merge-base | fork main before | PR | CI run |
release asset + SHA-256 | outcome.

## v1.4.319 — merged via PR #18 (2026-12-23)

- Release: `v1.4.319`, published `2026-12-22T11:31:19Z`, `draft=false`, `prerelease=false`.
- Annotated tag `v1.4.319` dereferences to source commit
  `1039097d43420466f3316995617c5ae525066317` (`release: v1.4.319`).
- Fork `main` at start and before merge: `875d87163d48f636d32829d3df381b792d6e94c5`;
  common ancestor `dafc1aecf371077e0115cd1889263b9491440877`; the source commit was not an
  ancestor of fork main, so this is a real update.
- Scale: 19 upstream commits / 133 changed files, 15 both-modified files (mostly i18n
  catalogs, `package.json` version and one selector ratchet baseline). Only conflict was
  the `package.json` version bump, resolved to `1.4.319`.
- Merge commit: `80dd460eeea352f3c1e5b1955fd23d97ace060bb`, parents
  `875d87163d48f636d32829d3df381b792d6e94c5` and
  `1039097d43420466f3316995617c5ae525066317`. Both histories retained; hooks isolated
  for the merge commit (decision D8) with equivalent checks run manually.
- PR: [#18](https://github.com/wojzj57/orca/pull/18), branch
  `wojzj57/fork-upgrade-v1.4.319`, head `bcbc215d06323050dbd6c0b1b889ce501bc56243`.
- CI run `51251611125`: `PR checks passed`, typecheck, static analysis, code quality,
  localization, ratchets, cross-version wire compatibility, fork customization contract,
  package (windows) and all 32 test shards pass. Independent review dispatch
  `ctx_77e74351a0f9` (same `claude` model) concluded pass: 30 fork test files / 183 tests,
  three typechecks, 85-anchor contract, full localization suite.
- Known environmental exception: Cloud Verify `hono@4.13.24` low advisory
  (GHSA-fchq-xxfc-3c5m), not in the `PR checks passed` aggregate.
- Release assets and SHA-256: automatic prerelease run `51262605742` (all four jobs
  success) published [v1.4.319-a1](https://github.com/wojzj57/orca/releases/tag/v1.4.319-a1)
  on `2026-12-23T06:25:23Z` with `target_commitish` equal to the merge commit
  `1a39f47696ba558510e31701e94f7453e6378ae0`. Only asset `orca-windows-setup.exe`
  (206,762,499 bytes); GitHub asset digest and the Release body's Installer SHA-256 are both
  `4fe67d54fca27c6ba95ac34a1e71d68f4b6a57c24aeb72853d2df28867225487`. Unsigned Windows x64
  NSIS, public updates disabled, no automatic update feed; no promotion to stable and no
  public b release.

## v1.4.318 — merged via PR #12 (2026-12-22/23)

- Release: `v1.4.318`, published `2026-12-22T00:09:52Z`, `draft=false`, `prerelease=false`,
  `target_commitish=main`.
- Annotated tag object: `4862ec2883031693bb3a950117faf63506812e7f`, tagger date
  `2026-12-21T23:44:56Z`.
- Source commit: `a00f02cf34e7c0a87f1383e17332879d9230829b` (`release: v1.4.318`), parent
  `dafc1aecf371077e0115cd1889263b9491440877`.
- Common ancestor with fork `main`: `690124cba8658028af9ee94431ff9638e88a2970`
  (`Open staged automatic cleanup from the low-disk notice (#62372)`, 2026-12-10).
- Fork `main` at start and before merge (re-fetched both times):
  `959352d24188b66cc8c9731e3866ca507751812e`.
- Highest upstream release already an ancestor of fork `main`: `v1.4.214`
  (`7468e9cccb35a8494f76dc95a37627121113ee80`). `v1.4.318` is **not** an ancestor, so this is a
  real update.
- Scale: fork side 44 commits / 613 changed files; upstream side 4,806 commits / ~21k changed
  files; 216 files changed on both sides; 71 merge conflicts (238 hunks, mostly i18n and
  hosted-review/checks-panel).
- Decision D7 resolved as option A (full semantic port) after escalation in Orca item 39.
  Husky's `lint-staged` repeatedly rolled back the worktree; a deterministic re-merge with hooks
  isolated (`HUSKY=0`, `core.hooksPath=/dev/null`) kept both histories, and the equivalent checks
  were run manually (decision D8).
- Merge commit: `33e6b54b090d978deeda6c570a0b7589effaab02`, parents `959352d24188b66cc8c9731e3866ca507751812e` (fork main)
  and `a00f02cf34e7c0a87f1383e17332879d9230829b` (upstream release). 17 linear follow-up commits
  converged ~110 type errors and 17 upstream-contract wiring points (CNB/工蜂 checks,
  forge push-target verification, updater channel, review visibility, manualOrder preservation,
  localization plural forms, gh/updater mocks) to green.
- PR: [#12](https://github.com/wojzj57/orca/pull/12), branch
  `wojzj57/fork-upgrade-v1.4.318`, head `a55ca63ba980039b37697ec16c5570701b28bc89`.
  User-authorized one-round label `allow-runtime-launcher-protocol-bump` for the
  cross-version wire compatibility gate (D7 resolution); ordinary pushes only, no force push.
- CI run: `51199244092` — `PR checks passed`, `typecheck`, `static analysis`, `code quality`,
  `localization and generated files`, `ratchets`, `cross-version wire compatibility`,
  `fork customization contract` (run `51199249481`), `package (windows)` and all 32 test shards
  pass. Independent review: dispatch `ctx_efa9eaa40b6a`, same `claude` /
  `lightbox/hy4-eval.db46495ab794492b[1m]` model, conclusion pass (40 test files / 221 tests,
  three typechecks, 85-anchor contract).
- Known environmental exceptions: `Cloud Verify / build` fails on `pnpm audit` for upstream's
  `hono@4.13.24` low advisory (GHSA-fchq-xxfc-3c5m); macOS arm64 runner capacity cancels
  `runtime` / `round-trip` on some runs. Neither is in the `PR checks passed` aggregate.
- Independent deliverables: `AGENTS.md` Fork maintenance section, `docs/fork/**`,
  `tests/fork/**` (85-anchor contract + checker + README),
  `.github/workflows/fork-regression.yml`.
- Release assets and SHA-256: follow the existing automatic prerelease flow after the merge;
  verify the same source commit, Windows x64 installer and SHA-256 before closing this row.

## Earlier attempt (superseded)

The first attempt reached zero type errors on all three typechecks, then husky's `lint-staged`
corrupted index/worktree consistency. The workspace was restored clean at
`959352d24188b66cc8c9731e3866ca507751812e` and the deterministic re-merge described above was
performed. No history was rewritten.
