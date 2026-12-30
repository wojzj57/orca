# Sync log

Template row: version | tag object | source commit | merge-base | fork main before | PR | CI run |
release asset + SHA-256 | outcome.

## v1.4.328 — merged via PR #40 (2026-12-31)

- Release: `v1.4.328`, id `504016331`, published `2026-12-30T14:57:26Z`,
  `draft=false`, `prerelease=false`, `orca-windows-setup.exe` present. Annotated tag
  object `fc8549a79b31e7700a08676bbb39bf47b5bdee08` dereferences to source commit
  `4f816346f01766765b7f5898dac160e3fed0160a` (`release: v1.4.328`), parent
  `0f42c87c36bb1fe2a98933eb8898e430a0b2a71c`.
- Fork `main` at start: `fe42692bfd46bafac392f5690afa2705f95045ef`; compare diverged
  (ahead 1785 / behind 287), merge-base `79229aa712aa90d10a229679f2868f7a7120b663`;
  compare `main...34283ef6` = behind (ahead 0 / behind 221), so v1.4.327 was already included.
- Scale vs merge base: upstream side 1785 commits / 8581 changed files, fork side 287 commits /
  1519 changed files, 861 both-modified paths; 186 merge conflicts (154 content, 30 add/add,
  2 modify/delete). Merge commit `8192f59f7e1ac8eacf8b3f50d0c801de13e16471` keeps both
  histories with hooks isolated per D8; follow-up ordinary commits adapt fork customizations.
- Independent review: dispatch `ctx_f952d73fa180`, `claude` +
  `lightbox/hy4-eval.db46495ab794492b[1m]`/max, 7/7 PASS on final HEAD; report
  `D:/tmp/orca-upgrade-328/review-report.md`. Two blockers found and fixed during review:
  the fork verified-installer auto-download entrance lost on upstream's rewritten
  `UpdateDownloads`, and the fork daily check cadence shortened by upstream's new six-hour
  interval. Non-blocking note N1: 1,483 upstream-deleted fork-only locale keys dropped by D4's
  key union (132 in en.json); consistent with accepting upstream deletion of dead copy.
- Author-side gates: `pnpm tc:node` (26,337), `tc:web` (21,509), `tc:cli` (7,145)
  zero errors; `pnpm check:ratchets`, `verify:rpc-params-catalog`, full localization
  suite, `node tests/fork/check-fork-contract.mjs` (8 capabilities / 85 anchors), format and
  oxlint on changed code, fork regression 26 files / 194 tests, `pnpm build:desktop` and
  Windows x64 `electron-builder --dir` packaging with prepared MSVC x64 environment.
- Local Windows x64 NSIS installer built (202,934,405 bytes, SHA-256
  `77d4c7b7f7f54dde50ec7beb2c1bb7a5d63e262c889c84b0ac23d6f5bae821a1`); its fork
  recovery-payload static verification requires the assembled recovery executable produced by
  the CI packaging script, so this local installer is evidence only, not a release artifact.
- D9 registered 3 new retained keys; 5 ratchet baselines pruned shrink-only; two fork-only
  worker closure budgets widened for upstream's larger v1.4.328 closures.
- D11 continuation: isolated real silent-install / hidden-launch / Chinese-UI acceptance was not
  run this round; registered environment exception, not passed.
- PR [#40](https://github.com/wojzj57/orca/pull/40) head `dfe14def248e6903ef4944542aa1143105a7399f` merged as Merge Commit
  `5f051de5042094ed6d8d3a741c6e2e52a7903651` at `2026-12-30T21:24:53Z`; CI run
  `52833571579` (attempt 2: `PR checks passed` SUCCESS, all 32 test shards, package (windows),
  package tests (windows), static analysis, code quality, typecheck, ratchets, localization and
  generated files, cross-version wire compatibility, fork customization contract). macOS runner
  capacity and round-trip failures were outside the `PR checks passed` aggregate; one ratchets
  job failed on a git promisor-fetch infra error and passed on rerun.
- [v1.4.328-a1](https://github.com/wojzj57/orca/releases/tag/v1.4.328-a1), id `504552221`,
  published `2026-12-30T21:41:34Z`, `target_commitish` = the merge commit
  `5f051de5042094ed6d8d3a741c6e2e52a7903651` (same source commit; lightweight tag points to it),
  run `52843034654` (4/4 jobs success: plan, Windows x64 NSIS build, installer/provenance
  verification, a-series publication). Only asset `orca-windows-setup.exe`, 284,851,220 bytes.
  SHA-256 `8eb04da31216bbf1218710bedde8237f9de032fc4a19312f0b17b0684845f2f6` identical in the
  GitHub asset digest, the Release body's Installer SHA-256 and the downloaded installer's
  computed hash; unsigned, `Public updates: disabled`, inert feed; no stable promotion, no public
  b release.

## v1.4.327 — merged via PR #38 (2026-12-30)

- Release: `v1.4.327`, published `2026-12-29T18:19:52Z`, id `502742445`, `draft=false`,
  `prerelease=false`, `orca-windows-setup.exe` present. Annotated tag object
  `e6162d848d42e1e087b00a9bff3cc107a63469cf` dereferences to source commit
  `34283ef696c52425cdcc9b72a966585890ca8aef` (`release: v1.4.327`), parent
  `184e3aeec0bcb5084c634596e120b4505e6ddce6`.
- Fork `main` at start and before merge: `5f5415457b79eca272b16927fb422d2c6397a6f3`;
  compare diverged (ahead 208 / behind 943), merge-base
  `a7b547a580f64bdd5b6274ba390917a2da1057ca`. Source commit not an ancestor of fork main, so a
  real update. Upstream's compare `27524a42...34283ef` also diverged (ahead 943 / behind 2,
  same merge-base): the locked v1.4.327 line excludes `d3529f7f130` (revert of the abrupt-size
  renderer animation) and `27524a42` (`release: v1.4.326`) from the v1.4.326 line. A Merge
  Commit keeps both histories: `34283ef`, `5f541545` and `27524a42` are all ancestors of the
  merge result, and the locked source commit's tree is the merged baseline. Scale relative to
  the merge-base: upstream side 943 commits / 5308 changed files (+130,502/-52,143), fork side
  991 changed files (+84,500/-11,610), 285 both-modified paths, 54 content conflicts.
- User decision (item 72, e4917): "采用上游新门禁" for the D10 ratchet and "接受上游删除" for
  the sidebar onboarding entry. D10: upstream `ae51f2422d1` rewrote
  `check-runtime-shortcut-name-ratchet.mjs` into a TypeScript `*CommandSurface` syntax +
  `config/runtime-shortcut-name-baseline.txt` count ratchet (`runCountRatchet`); the fork's
  historical minimal `comparisonBase` fix retires with the upstream implementation. The gate is
  neither disabled nor globally exempted: fork capabilities are registered per row (55 git
  surface, 1 `RuntimeRepositoryCommitIdentitySurface`), no CI diff base, verifier source or
  exemption label changed. Interaction: upstream `9466b6db9db` removed the onboarding checklist
  from the main sidebar; the 3 `SetupGuideSidebarEntry` files and their `SidebarNav` call site
  are deleted, `SetupGuideModal`, `setupGuideSidebarDismissed` and their store/contract fields
  stay on upstream's contracts. No fork-only revival and no new design decision.
- D7 option A full semantic port: 54 conflicts resolved keeping fork customizations on upstream
  contracts (D4 key union on 11 catalogs / 339,149 leaf keys; `runtime.parts.window/window`
  and `parts.host.requireStore` for window titles, AGY and markdown disk host;
  `runtime.parts.orchestration.startupWorkerAuthority` in the v14320 replay fixture;
  quick-submit preparation keeps `prepareReviewLinkedWorkspaceSource` alongside upstream's
  `setupScript`/`handoff`; hosted-review creation keeps `lookupHostedReviewForCreation` on
  upstream's `BaseRefSearchResult`; `runtime.parts.*` typed RPC replies; fork updater UI;
  CNB/Gongfeng checks panel; `RelativeTimeLabel` for the fork-only TaskRow). Duplicated
  upstream features (`getFeatureWallAssetBaseUrl`, `resolveForgeReviewBase` stale wiring,
  duplicate imports and destructures) were removed, not re-added.
- Merge commit: `443b30505923f93f3db8e2ad9f01db951a426f36`, parents
  `5f5415457b79eca272b16927fb422d2c6397a6f3` (fork main) and
  `34283ef696c52425cdcc9b72a966585890ca8aef` (upstream release), hooks isolated per D8.
  Follow-up ordinary commits: `f0a6d277c28` (contract adaptations, D9 registrations and
  upstream-baseline rows) and `cadab8a6361` (record improved react-compiler bailout baseline).
- Independent review: dispatch `ctx_27ddc5f301d4`, `claude` +
  `lightbox/hy4-eval.db46495ab794492b[1m]`/max, reviewer-only, 7/7 PASS on both histories,
  customization inventory (8 capabilities / 85 anchors), D4/D9 (254 registered keys, 28 new),
  D10 upstream gate, per-row baselines/oxlint/RPC catalog, clean staging and no dead-code
  revival, and all local gates. Report kept outside the public repo at
  `D:/tmp/orca-upgrade-327/review-report.md`.
- Author-side gates: `pnpm tc:node` (25,957), `tc:web` (21,221), `tc:cli` (7,041) zero errors;
  `pnpm check:ratchets`; localization suite (9 verifiers, `verify:localization-extraction`
  0 named nowhere in source); `pnpm verify:rpc-params-catalog`;
  `node tests/fork/check-fork-contract.mjs` (8 capabilities / 85 anchors); three-way i18n audit
  of 11 catalogs / 339,149 leaf keys with zero lost fork/upstream keys and zero changed fork-only
  values (one shared-changed key `tr.json:tray.activityWaiting` keeps upstream's new wording
  with the required `{{appName}}` interpolation); fork regression 66 files / 385 passed,
  1 skipped; release workflow invariants and offline simulator happy path pass;
  `check:runtime-launcher-protocol-ratchet --base origin/main` (protocol 75 -> 75) pass.
- `pnpm check:changed --base=origin/main`: 66/70 checks pass. The 4 failures are the registered
  Windows `core.autocrlf=true` format exception (LF blobs pass `oxfmt --check`; CI checks out
  LF), the `react-compiler-compat-ratchet` improved baseline row (fixed in `cadab8a6361`), and
  two local-scale failures from 5,168 changed files: `changed-code quality` `spawnSync
  ENAMETOOLONG` and `unit tests (related)` hitting the 30-minute step timeout with mobile
  Vitest missing. Equivalent gates were run separately and passed (oxlint on changed code,
  66-file fork regression, related unit tests in the fork suite); no gate was bypassed.
- Windows x64 NSIS local packaging: 283,713,531 bytes, SHA-256
  `80e8afbf4f306c756b76003f9181c26f3204ccf7ad9ac4de5166c99addc90b5b`, unsigned, inert feed,
  `verify-windows-installer-archive` OK on 5,898 NSIS payload files.
- PR [#38](https://github.com/wojzj57/orca/pull/38) head
  `773fdc5cef9f58e013ff7ac6a90ac2d2cfe9890b` merged as Merge Commit
  `0e0e1785e19025b9eddcfe3143b9058db9d0b002` at `2026-12-30T06:22:43Z` (parents
  `5f5415457b", `773fdc5cef9`); CI run `52688537609` (`PR checks passed`SUCCESS, 76 pass / 11 skipping, all 32 test shards, package (windows), package tests (windows),
  ratchets, static analysis, code quality and typecheck). Incremental ordinary-push fixes:`f0a6d277c28`, `cadab8a6361`, `cae63031ee2`, `e961d404362`,
  `1efb6fe1846`, `108f694fc86`, `93ccbd0d090`, `7e2f8f8ac7b`,
  `773fdc5cef9`. The PR description gained the required Problem/Performance sections;
  format, cast-gate and fork-only narrow-runtime fixture findings were fixed by ordinary pushes
  and re-checked. macOS runner cancellations and one changed-e2e UI timeout were rerun, no
  required check was bypassed or exempted.
- [v1.4.327-a1](https://github.com/wojzj57/orca/releases/tag/v1.4.327-a1), id
  `503531661`, published `2026-12-30T06:43:17Z`,
  `target_commitish=0e0e1785e19025b9eddcfe3143b9058db9d0b002` (the same merge commit),
  run `52694126417` (4/4 jobs success: plan, Windows x64 NSIS build, installer/provenance
  verification, a-series publication). Only asset `orca-windows-setup.exe`, 283,709,221
  bytes. SHA-256 `269f3de9191caad4ecad4856b2515731f208c483258069aa77bec0f568e2f726` identical
  in the GitHub asset digest, Release body's Installer SHA-256 and the downloaded installer's
  computed hash; `verify-windows-installer-archive` OK on 5,898 NSIS payload files.
  Unsigned, `Public updates: disabled`, inert feed; no stable promotion, no public b release.

- Registered environment exception (D11 continuation): local isolated real silent-install /
  hidden-launch / Chinese-UI acceptance could not run on this machine. `/S /D=` EXIT=2 in two
  approaches (plain isolated directory; isolated `USERPROFILE`/`APPDATA`/`LOCALAPPDATA`/`TEMP`)
  because Orcab recovery's install preflight rejects the machine's real registration state and
  machine-wide scan of 11 running Orca processes from the user's current client. User registry,
  running client and data untouched; attempts confined to `D:/tmp/orca-upgrade-327/`. This
  acceptance is NOT passed. Substitute evidence: installer SHA-256 above (283,713,531 bytes,
  unsigned, inert feed), 5,898 NSIS payload files verified, v1.4.323 round real install/UI PASS,
  this round's independent review 7/7 PASS and all local gates. Scoped to this machine state;
  no ratchet/verifier/CI/release-policy change or exemption label, no CI-gate bypass.

## v1.4.326 — merged via PR #35 (2026-12-29)

- Release: `v1.4.326`, published `2026-12-28T21:09:31Z`, id `501433451`, `draft=false`,
  `prerelease=false`, `orca-windows-setup.exe` present. Annotated tag object
  `b6f7007f4593eeb4324d9a1892c6e2f1779ff743` dereferences to source commit
  `27524a42ce82a97ec55cf1ea27f0c7c4179a1dd2` (`release: v1.4.326`), parent
  `d3529f7f130048941d683f54d25d9ed2bce019ca`. That parent is the upstream revert of
  `fix(ui): eliminate abrupt size changes across renderer (#89180)` (mitigates STA-38733,
  Minified React error #301 infinite re-render crash spike in v1.4.325), whose parent is the
  merge-base `a7b547a580f64bdd5b6274ba390917a2da1057ca`.
- Fork `main` at start and before merge: `d07b6316b21ee196058ad2ec57475abdaed93496`;
  compare diverged (ahead 2 / behind 199); source commit not an ancestor of fork main, so a real
  update. Scale relative to the locked source commit: 2 upstream commits / 197 changed files
  (+4,233/-6,470), all `M`: 195 under `src/renderer/src/`, plus `package.json` and
  `config/react-compiler-bailout-baseline.txt`. Fork side 799 changed files since the
  merge-base; 8 both-modified paths, 7 content conflicts. No upstream added/deleted/renamed
  files, no git/credential/data-migration or release-policy change.
- D7 option A full semantic port (existing authorization, items 53/55): the upstream revert
  removed `Collapse`-based animation from 197 renderer files. The 8 overlap conflicts were
  resolved keeping fork customizations on the reverted upstream contracts: CNB/Gongfeng checks
  panel (`GongfengChecksList`, `gongfengChecksRead`, `isCnbReview`/`isGongfengReview`,
  `showInlineDetails={false}`, `renderRowDetail`/`getProviderRowKey`), fork b-series release
  links (`isForkBVersion`/`getForkReleaseUrl`/`updateReleaseNotesUrl`), `manualRelease`/
  `forkRelease`/`openForkRelease`, `motion-reduce` markers and the `eslint/max-lines` exception.
  The `ui/collapse.tsx` primitive survives upstream and remains referenced; no dangling import.
  `react-compiler-bailout-baseline.txt` auto-merged as the union of fork's 3 rows and upstream's
  `IssueTable.tsx` row (525 rows). No customization downgrade or duplicate feature.
- Merge commit: `79a0e7fc5dc6cf71e482c2d3bdf6d48d0d9ee936`, parents
  `d07b6316b21ee196058ad2ec57475abdaed93496` (fork main) and
  `27524a42ce82a97ec55cf1ea27f0c7c4179a1dd2` (upstream release), hooks isolated per D8.
  Follow-up commit `5e73ddc4c32` fixed 3 new design-system findings introduced by upstream's
  reverted lines: `QuickOpen.tsx` (`<CommandList>` + inner `<div className="p-2">`),
  `NewWorkspaceComposerNameSection.tsx` (`text-status-warning-text` token), and one oxfmt blank
  line in `UpdateDownloadCardContent.tsx`. Final PR head
  `5e73ddc4c329fd6521d25d396c6a263f0352f799`. [PR #35](https://github.com/wojzj57/orca/pull/35)
  merged as Merge Commit `75f03fed451d067c23373030bcc308b4717ebdb0` (parents
  `d07b6316b21`, `5e73ddc4c32`) at `2026-12-29T01:38:13Z`; the source commit is an ancestor of
  the resulting main.
- Independent review: dispatch `ctx_e20be6c0f248` then re-review `ctx_5f890fe0bf3d`, both
  `claude` + `lightbox/hy4-eval.db46495ab794492b[1m]`, reviewer-only. First pass PASS on all six
  customization domains but FAIL on `check:changed` (2/68: CRLF format exception and 3 new
  design-system findings); after the ordinary-push fix, the re-review PASS with 67/68 checks
  and the LF-copy `oxfmt --check` equivalence proof. Report kept outside the public repo at
  `D:/tmp/orca-upgrade-326/review-report.md`.
- Author-side gates: `pnpm tc:node` (25,787), `tc:web` (20,949), `tc:cli` (6,960) zero errors;
  `pnpm check:ratchets`; localization suite (9 verifiers, `verify:localization-extraction`
  0 named nowhere in source); `pnpm verify:rpc-params-catalog`;
  `node tests/fork/check-fork-contract.mjs` (8 capabilities / 85 anchors); three-way i18n audit
  of 35 catalogs / 438,353 leaf keys with zero lost fork/upstream keys and zero changed fork-only
  values; fork regression 66 files / 384 passed (1 skipped); related unit tests 6 files /
  34 passed; release simulator happy path and workflow-contract checks pass.
  `pnpm check:changed --base=origin/main` 67/68 checks pass; the only failure is the registered
  Windows `core.autocrlf=true` format exception (3 CRLF-checked-out files, LF blobs pass the
  same `oxfmt --check`), and CI checks out LF. D9 registry, D10 ratchet and D11 docs unchanged.
- CI run `52425100194` on final head: `PR checks passed` SUCCESS, 54 pass / 3 skipping,
  including typecheck, static analysis, code quality, localization and generated files,
  ratchets, cross-version wire compatibility, fork customization contract (`52425100112`),
  package (windows), package tests (windows) and all 32 test shards. No failing required check,
  no exemption label, no protection bypass.
- Windows x64 NSIS local packaging: 292,082,511 bytes, SHA-256
  `91d4032ded8c6cdc6a35e31a76a55c046f8fdbeffa3a6eebe947ba1d01dc1d58`, unsigned, inert feed,
  `verify-windows-installer-archive` OK on 5,938 NSIS payload files.
- Registered environment exception (D11 continuation): local isolated real silent-install /
  hidden-launch / Chinese-UI acceptance could not run on this machine. `/S /D=` EXIT=2 because
  Orcab recovery's install preflight rejects the user's real HKCU dual official/Orcab
  registration and machine-wide scan of running Orca processes; two approaches (plain isolated
  directory; isolated `USERPROFILE`/`APPDATA`/`LOCALAPPDATA`/`TEMP`) produced no result, user
  registry/client/data untouched. This acceptance is NOT passed. Substitute evidence: installer
  SHA-256 above (292,082,511 bytes, unsigned, inert feed), 5,938 NSIS payload files verified,
  v1.4.323 round real install/UI PASS, independent review + re-review PASS and all local gates.
  Scoped to this machine state; no ratchet/verifier/CI/release-policy change or exemption label,
  no CI-gate bypass.
- [v1.4.326-a1](https://github.com/wojzj57/orca/releases/tag/v1.4.326-a1), id
  `501740002`, published `2026-12-29T02:00:10Z`,
  `target_commitish=75f03fed451d067c23373030bcc308b4717ebdb0`, run `52426658973`
  (4/4 jobs success: plan, Windows x64 NSIS build, installer/provenance verification,
  a-series publication). Only asset `orca-windows-setup.exe`, 292,082,110 bytes. SHA-256
  `ce15950947f7054f87766b67dad021eb93400dfd310c9672cd661b26c0718db2` identical in the GitHub
  asset digest, Release body's Installer SHA-256 and the downloaded installer's computed hash.
  Unsigned, `Public updates: disabled`, inert feed; no stable promotion, no public b release.

## v1.4.325 — merged via PR #33 (2026-12-29)

- Release: `v1.4.325`, published `2026-12-28T14:46:36Z`, id `500910146`, `draft=false`,
  `prerelease=false`, `orca-windows-setup.exe` present. Annotated tag object
  `962397c2f252ece06f712f3812df784ba06e5cd4` dereferences to source commit
  `baae60bf2c9fa34f072c8b6b7c4863ec8859c8cb` (`release: v1.4.325`), parent
  `a7b547a580f64bdd5b6274ba390917a2da1057ca`.
- Fork `main` at start and before merge: `ca3b8d80cd8f9238f06173b1bac38400893e4126`;
  common ancestor `3876b1899dce0eb37fd8f51a0e902d4be64b07fd`; compare diverged
  (ahead 1803 / behind 191), source commit not an ancestor of fork main. Scale: 1,803
  upstream first-parent commits / 14,175 changed files (+305,783/-89,246), fork side 850
  changed files (+466,566/-392,156), 206 both-modified paths, 68 conflicts (63 content,
  4 add/add, 1 modify/delete). Upstream v1.4.324 source `d785a30f…` and v1.4.325 source
  `baae60bf…` are release-branch siblings (12 commits 324-only / 1,803 commits 325-only).
- Three domain workers (src/main, renderer/shared, mobile/config) plus an independent reviewer
  and re-reviewer, all `claude` + `lightbox/hy4-eval.db46495ab794492b[1m]`; D7 option A full
  semantic port, no customization downgrade. Upstream internalized two fork features
  (launch-prompt attachments, ListFilter icon) without duplicate implementations.
- Merge commit: `7f2ec8c01ec8f77a74c32ea7813db3d884ece193`, parents
  `ca3b8d80cd8f9238f06173b1bac38400893e4126` (fork main) and
  `baae60bf2c9fa34f072c8b6b7c4863ec8859c8cb` (upstream release), hooks isolated per D8.
  Follow-up commits on the branch: `0f185121b86` (CNB/Gongfeng, composer and localization
  adaptations), `84f054f84d0` (CI path lists, worker budget, react-compiler baseline),
  `25ee9a508da` (changed-code quality and format findings). Final PR head
  `25ee9a508daa05f5c6d800e9537ae01b7e15d4b3`. [PR #33](https://github.com/wojzj57/orca/pull/33)
  merged as Merge Commit `a394dda50e0b5a714702528a472d9b587ceaac78` (parents
  `ca3b8d80cd8`, `25ee9a508da`), `2026-12-28T23:46:48Z`; the source commit is an ancestor
  of the resulting main.
- Resolutions: D4 three-way i18n key union on 11 locales, `en-runtime-required.json`,
  2 mobile locales and `protected-copy-keys.json`; independent audit of 357,698 leaf keys
  found zero lost fork-only keys, zero lost upstream keys, zero upstream-priority violations
  and zero changed fork-only values. D9 registered 76 additional retained keys (existing
  150 untouched, per-row reasons), 4 ratchet baselines prune-only, D10 ratchet untouched.
  D3 adaptations: `onStdout` observer restored on upstream's `ProcessSpec`/`runProcess`
  after upstream 95aa6dbad25 removed it, `process-spec-worker-launch.ts` stdout discard
  gate kept, Gongfeng RPC uses `runtime.parts.catalog.showManagedWorktree`, start-page
  `NewWorkspaceComposerBody.tsx` and `workspace-identity-state.ts` keep
  `initialForgeReviewStartPoint`, R075 renamed worker-view-results path added to
  `pr-package-test-paths.mjs` and `computer-e2e.yml`, `usage-scan-worker-entry` budget
  minimally raised to 5.05 MiB (measured 5,245,301 bytes vs old 5,242,880 cap).
- Author-side gates: `pnpm tc:node` (25,787), `tc:web` (20,949), `tc:cli` (6,960) zero
  errors; localization suite (9 verifiers, `verify:localization-extraction` 0 named
  nowhere in source), `pnpm verify:rpc-params-catalog`, `pnpm check:ratchets`,
  `node tests/fork/check-fork-contract.mjs` (8 capabilities / 85 anchors), fork regression
  102 files / 540 passed (1 skipped), Windows x64 NSIS packaging 292,114,524 bytes
  (SHA-256 `2b8cc4f85eec5cf62d7b9cdd1e2766be46e6447bfaa756d00827ce1082fc9265`, unsigned,
  inert feed, 5,938 NSIS payload files verified). Windows environment exception: local
  `pnpm check:changed` hits ENAMETOOLONG / CRLF format / 30-minute timeouts with ~14,188
  changed paths; equivalent gates ran individually and CI runs the full aggregate.
- Independent review: first pass PASS on all six customization domains but FAIL on the
  `check:changed` aggregate (6/68 checks: format, CI jobs of moved files, oxlint,
  react-compiler-compat-ratchet, changed-code quality, unit tests (related)); the
  R075 CI path-list gap and three changed-code quality findings were fixed by ordinary
  pushes, then the re-review PASS (`claude` + `lightbox/hy4-eval.db46495ab794492b[1m]`).
  CI run `52403499490` attempt 2: `PR checks passed` SUCCESS, all required checks success,
  `PR checks passed` aggregate `162113207181`; fork customization contract
  `52403499490`, Windows package/native smoke and 32 test shards pass; transient macOS
  arm64 smoke and round-trip checkout failures were retried, with no required-check bypass.
- Registered environment exception (D11 continuation): local isolated real silent-install /
  hidden-launch / Chinese-UI acceptance could not run on this machine. `/S /D=` EXIT=2
  because Orcab recovery's install preflight rejects the user's real HKCU dual
  official/Orcab registration and machine-wide scan of 14 running Orca processes; two
  approaches (plain isolated directory, isolated USERPROFILE/APPDATA/LOCALAPPDATA/TEMP)
  produced no result, user registry/client/data untouched. This acceptance is NOT passed.
  Substitute evidence: installer SHA-256 `2b8cc4f8…9265` (292,114,524 bytes, unsigned,
  inert feed), 5,938 NSIS payload files verified, v1.4.323 round real install/UI PASS,
  independent review 7/7 PASS and all local gates. Scoped to this machine state; no
  ratchet/verifier/CI/release-policy change or exemption label, no CI-gate bypass.
- [v1.4.325-a1](https://github.com/wojzj57/orca/releases/tag/v1.4.325-a1), id
  `501648521`, published `2026-12-29T00:10:45Z`,
  `target_commitish=a394dda50e0b5a714702528a472d9b587ceaac78`, run `52411197321`
  (4/4 jobs success: plan, Windows x64 NSIS build, installer/provenance verification,
  a-series publication). Asset `orca-windows-setup.exe`, id `961681083`, 292,096,950 bytes,
  `digest=sha256:74b395ed…20e`. SHA-256
  `74b395ed2464df3b25e57b4f6af937e29c4c35888d639bdff1831315cbf2207e` identical in the
  GitHub asset digest, Release body and locally computed downloaded installer. Unsigned,
  `Public updates: disabled`, inert feed; no stable promotion, no public b release.

## v1.4.324 — merged via PR #28 (2026-12-28)

- Release: `v1.4.324`, published `2026-12-27T09:30:20Z`, id `499350429`, `draft=false`,
  `prerelease=false`, `orca-windows-setup.exe` present. Annotated tag object
  `8ec04f11634c128cf75baf4f7eef884c40efa00e` dereferences to source commit
  `d785a30f152398afcc3be6f59f7c3c41b3a38d4c` (`release: v1.4.324`), parent
  `7e50ba410a29615a3453a16e00019d5ec22813f2`.
- Fork `main` at start and before merge: `5e5c64cff9ce2363ef83aa13ebabf31b804cdf56`;
  common ancestor `af87d6a083644e377a76bbe3c072ab43e92fdb06`; compare diverged
  (ahead 2031 / behind 153), source commit not an ancestor of fork main. Scale: 2,031
  upstream first-parent commits / 16,969 changed files (+579,396/-286,006), fork side 667
  changed files (+49,996/-3,168), 231 both-modified files, 119 conflicts (94 content,
  19 modify/delete, 6 add/add). Large architecture refactor: updater collaborators/checks/install,
  composer groups, checks-panel groups, bots folder moves, create/local stages, RPC callers.
- User decision: item 55 (2026-12-28, e3983) authorized option A — register the
  upstream-introduced `check-runtime-shortcut-name-ratchet` distorted result as an environment
  exception (D10), no verifier/CI/release-policy change, delivery judged by `PR checks passed`.
  Twelve domain/adaptation workers, four compatibility workers and two ratchet workers plus an
  independent reviewer and re-reviewer, all `claude` + `lightbox/hy4-eval.db46495ab794492b[1m]`;
  D7 option A full semantic port, no customization downgrade.
- Merge commit: `c63d6efaed4c447603d9b873724319e693c6f136`, parents
  `5e5c64cff9ce2363ef83aa13ebabf31b804cdf56` (fork main) and
  `d785a30f152398afcc3be6f59f7c3c41b3a38d4c` (upstream release), hooks isolated per D8.
  Latest fork main `c81286570ee` merged twice (f111ad4c5c68, bc84e7da261); final PR head
  `fc217c27b0e`. [PR #28](https://github.com/wojzj57/orca/pull/28) merged as Merge Commit
  `b757056345c80f4937f44bc37a7fe206d67e3ec0` (parents `c81286570ee`, `fc217c27b0e`),
  `2026-12-28T17:52:35Z`; the source commit is an ancestor of the resulting main.
- Resolutions: D4 three-way i18n key union on 9 conflicted locales and `en-runtime-required.json`,
  plus the 3 auto-merged locales `zh`/`ko`/`tr` found by independent review (56 fork-only + 4
  upstream keys each restored). Independent audit of all 11 locales: zero lost fork-only keys,
  zero lost upstream keys, zero upstream-priority violations, zero changed fork-only values.
  D9 registered 56 additional retained keys (existing 93 untouched) and 44 per-row
  `check-unused-export-ratchet` exceptions; no verifier source, CI gate, catalog or release
  policy changed. RPC `callers` declarations for 28 fork methods, `RpcResultByMethod` reply,
  `worktree-push-target-forge-review.ts` split and `useAppStoreFields`/`useAppStoreKey` narrowing
  adapt fork customizations to upstream contracts without adding suppressions.
- Author-side gates: `pnpm tc:node` (25,308), `tc:web` (20,522), `tc:cli` (6,803) zero errors;
  `pnpm verify:localization-extraction` 0 named-nowhere-in-source and five other localization
  gates exit 0; `pnpm verify:rpc-params-catalog`, `node tests/fork/check-fork-contract.mjs`
  (8 capabilities / 85 anchors), fork regression 71 files / 349 passed (1 skipped). Windows
  environment exception: local `pnpm check:changed` hits ENAMETOOLONG / CRLF format / 30-minute
  timeouts with 16,988 changed paths; equivalent gates ran individually and CI runs the aggregate.
- Option B follow-up (user direction e4059, item 55): CI run `52220728075` failed `preflight_ratchets` with `grew by 551` and made `PR checks passed` red, so the A registration was disproved; a minimal comparison-base correction in `check-runtime-shortcut-name-ratchet.mjs` now uses the locked source commit for release-sync merges (D10 follow-up). Gate effectiveness verified with an injected fake API name (fails `grew by 1`, restored to 0). Companion CI fixes: upstream 500-line cap, oxfmt on 8 files, #shared aliases, one casting suppression moved, six Rows.tsx Button restyles to `quiet-fill` variant/size classes; latest fork main `912e065a` merged (f111ad4c5c68). No verifier/CI workflow/release-policy change, no exemption label.

- Registered environment exception (D11, user e4256 item 55): local isolated silent-install / hidden-launch / Chinese-UI acceptance could not run on this machine because Orcab recovery pre-install protection rejects the dual HKCU official/Orcab registrations and then the machine-wide scan of 14 running user Orca processes under an isolated temporary user (EXIT=2); two diagnostic approaches produced no result, user registry/client/data untouched, temporary user/tasks removed. NOT recorded as passed. Substitute evidence: installer SHA-256 `9d5313d6e97…e7b` (291,245,668 bytes), 5,896 NSIS payload files verified, v1.4.323 round real install/UI PASS, independent review 7/7 PASS and all local gates. Scoped to this machine state; no CI-gate bypass, no ratchet/verifier/CI/release-policy change or exemption label.

- Registered environment exception (D10): `check-runtime-shortcut-name-ratchet.mjs` fails
  locally with `The number of runtime shortcut names grew by 551`; `resolveComparisonBase` uses
  the pre-upgrade fork main, so the 551 names from 27 `*_API` lists at `d785a30f…` (including
  fork-wired `resolveManagedForgeReviewBase`) are all upstream content. Equivalent check with
  source commit as base leaves only that one required fork wiring name. No gate/ratchet/verifier,
  CI diff base or release policy changed; CI `PR checks passed` is the acceptance authority.

- CI run `52347850358` on final head `fc217c27b0e`: `PR checks passed` SUCCESS,
  ratchets / static analysis / code quality / typecheck / localization / fork customization
  contract / package (windows) and all 32 test shards pass; only 3 macOS runner-capacity
  cancellations (runtime macos-latest, smoke arm64/x64) outside the aggregate. Real CI failures
  were fixed by ordinary pushes: release-merge detection from full merge ancestry, oxfmt, Orcab
  data-layout test path, casting wrapper, runtime.parts test fixtures.
- Automatic prerelease: run `52351939612` (4/4 jobs success) published
  [v1.4.324-a1](https://github.com/wojzj57/orca/releases/tag/v1.4.324-a1), id `501274652`,
  `2026-12-28T18:12:24Z`, `target_commitish=b757056345c80f4937f44bc37a7fe206d67e3ec0`
  (the same merge commit). Only asset `orca-windows-setup.exe`, 291,411,118 bytes.
  GitHub asset digest, the Release body's Installer SHA-256 and the downloaded installer's
  computed SHA-256 are all
  `46962406564ab7e0e1c2e07bb83562eb5b0d12636896830f26f2d1c1d08f4e3b`. Unsigned,
  `Public updates: disabled`, inert feed; no stable promotion and no public b release.

## v1.4.323 — merged via PR #26 (2026-12-27)

- Release: `v1.4.323`, published `2026-12-25T17:04:15Z`, `draft=false`,
  `prerelease=false`, Release id `497509843`, Windows x64 `orca-windows-setup.exe`.
  Annotated tag object `971d5545d192cb725f7a73cc4be0cdbd8d7cd74f` dereferences to source
  commit `d0ea8932dcc60124d16507afa9c7b3b31a541d27` (`release: v1.4.323`), parent
  `f934c7b69140e5ab7c48c23a43caa372de145f46`.
- Fork `main` at start and before merge: `0a1e44344984b279b8866ec2b20fac04d2b07303`;
  common ancestor `e3ca42d2654997dbd169a66050ae298637de5d90`; compare diverged
  (ahead 1173 / behind 135), source commit not an ancestor of fork main. Scale: 1,173
  upstream commits / 20,678 changed files, fork side 655 changed files, 205 both-modified
  files, 68 conflicts (57 content, 10 modify/delete, 1 add/add). Upstream v1.4.323 is a
  large architecture refactor (checks-panel stage split, composer-state, task page,
  search keyword tuples, RPC catalog, Muse events, create/local/* worktree stages).
- User decision: item 53 (2026-12-27, e3830) authorized option A with multiple workers and
  a longer cycle; D7 option A full semantic port, no contract downgrade. Four domain workers
  (checks-panel composition/state, refresh/action hooks, composer-state, task page/settings/
  repository-cnb/folder-checks/store) plus an independent reviewer and re-reviewer, all
  `claude` + `lightbox/hy4-eval.db46495ab794492b[1m]`. The 1,328-line Fork worktree-remote
  customization (forge remote ownership, receipt guard, `--no-tags` fetch, CNB/Gongfeng
  push-target validation) was ported onto upstream's `create/local/*` stage contracts;
  `--item 53` was refused by Orca for worker sessions (not a bot chat), so item linkage was
  kept by the coordinator.
- Merge commit: `85865d298dc0d1fffd5376ca5410d124818a3b98`, parents
  `0a1e44344984b279b8866ec2b20fac04d2b07303` and
  `d0ea8932dcc60124d16507afa9c7b3b31a541d27`. Both histories retained; hooks isolated
  for the merge commit (D8) with equivalent checks run manually. Follow-up adaptations:
  `b15c1f7b5de` (full semantic port), `392ca17a527` (ratchet baselines),
  `90999cfe362` (localization/lint/workflow invariants), `6103f461e37` (D9 retained-key
  registration), `4eb551a3711` (static analysis/code quality), `3232bf78108` (format),
  `9313fc74b79` (changed-code quality). Ordinary pushes only.
- Resolutions: D4 three-way i18n key union — independent audit of 331,373 leaf keys found
  zero lost fork-only keys, zero retained upstream-deleted keys and zero conflict-precedence
  violations; 7 conflicted locales and `en-runtime-required.json` synced.
  D9 registered 93 retained translation keys (90 fork-only, 3 upstream keys covered by the
  Fork's verbatim-equivalent `showHostedReviewReceipt` copy) in
  `src/renderer/src/i18n/fork-retained-localization-keys.ts` with per-key rationale, using
  the verifier's own key-literal mechanism; no verifier source, CI gate, catalog or release
  policy changed, no key deleted. No customization removed or downgraded; no feature
  duplication (upstream GitHub PR reviews remain disjoint from fork CNB/Gongfeng bindings).
- PR: [#26](https://github.com/wojzj57/orca/pull/26), branch
  `wojzj57/fork-upgrade-v1.4.323`, head `9313fc74b79d438c5fa0fb617674100d40e3f017`.
- Independent review: first pass FAIL on `verify:localization-extraction` (93 orphan keys),
  resolved by the user-authorized D9 registration; re-review PASS. Both reports kept
  outside the public repo. Reviewers verified both histories, 8 capabilities / 85 anchors,
  205 both-modified paths, D4/D8/D9 resolutions, no D7 escalation, no data migration,
  credential/permission or release-policy change.
- Author-side gates: `pnpm tc:node` (23,872), `pnpm tc:web` (20,068), `pnpm tc:cli`
  (6,660), `pnpm check:ratchets`, localization verification suite (including
  `verify:localization-extraction` with 0 named-nowhere-in-source), generated-file gates,
  `node tests/fork/check-fork-contract.mjs` (8 capabilities / 85 anchors), fork regression
  65 files / 317 tests (+1 skipped), Windows x64 NSIS packaging (208,705,922 bytes,
  SHA-256 `d429171a9d8f8f6e12ad907b83aa875708919b6c0515343ce97683d5ea09790b`),
  packaged CLI smoke and offline release gates. Windows environment exception: local
  `pnpm check:changed` cannot pass 21,502 changed path arguments (ENAMETOOLONG / 30-minute
  timeout); `format` fails on CRLF checkouts (`core.autocrlf=true`, git blobs are LF).
  Equivalent gates were run individually and CI runs the full aggregate.
- Isolated UI acceptance: silent install (`/S /D=C:\orca-v323-ui`) of the local NSIS
  into a scratch directory, hidden launch with `ORCA_BACKGROUND_LAUNCH=1`, isolated
  `ORCA_E2E_USER_DATA_DIR`/home/AppData, Playwright CDP renderer at 1440x900, Chinese
  onboarding (`lang=zh`) with chat/terminal surfaces; screenshot, ui-state.json and
  launch.log kept as evidence outside the public repo.
- CI run `52115622351` (PR Checks on final head `9313fc74b79`): `PR checks passed`,
  typecheck, static analysis, code quality, localization and generated files (including
  `Verify localization extraction`), ratchets, cross-version wire compatibility,
  package (windows), package tests (windows), e2e / changed e2e specs and all test shards
  pass; `fork customization contract` run `52115622393`, Windows typecheck parity
  `52108635319`, Required sections pass. Real failures fixed by ordinary pushes:
  Problem/Performance PR sections, shared `isFileMissing`, duplicate describe title,
  `oxfmt` formatting, `errorMessage`, class-chain annotation. Environmental exceptions:
  two macOS smoke jobs cancelled by runner capacity (`Bun AOT macOS runtime`
  `52115622311`) and one transient `package tests (windows)` EBUSY unlink of `claude.exe`
  fixed by a failed-job rerun; none is in the `PR checks passed` aggregate.
- Merged as Merge Commit `d7eb556ec83aff39128807de2e071ff6654fb33a`
  (`Merge pull request #26`), parents `0a1e44344984b279b8866ec2b20fac04d2b07303` and
  `9313fc74b79d438c5fa0fb617674100d40e3f017`; source commit
  `d0ea8932dcc60124d16507afa9c7b3b31a541d27` is an ancestor of the resulting `main`.
- Automatic prerelease run `52119057058` (all four jobs success) published
  [v1.4.323-a1](https://github.com/wojzj57/orca/releases/tag/v1.4.323-a1) on
  `2026-12-27T14:19:27Z` with `target_commitish` equal to the merge commit
  `d7eb556ec83aff39128807de2e071ff6654fb33a`. Only asset `orca-windows-setup.exe`
  (208,684,922 bytes, asset id 952632269); GitHub asset digest, the Release body's
  Installer SHA-256 and the downloaded installer's computed SHA-256 are all
  `ee1678ff9a2eebe86b6eb3ba4b5af383fef6f7535514e7ffa56f477a2e1d4824`. Unsigned Windows
  x64 NSIS, public updates disabled, no automatic update feed; no promotion to stable
  and no public b release.

## v1.4.322 — merged via PR #24 (2026-12-25)

- Release: `v1.4.322`, published `2026-12-24T15:06:49Z`, `draft=false`,
  `prerelease=false`, Release id `496229059`, Windows x64 `orca-windows-setup.exe`
  digest `sha256:3dd5730b7ff805ef843936bdc295ee6bbc9e5a4b2f7e92a917434c9aa7123326`.
- Annotated tag object `911a8842fce5a9fa23db10dd8d63741bfe704d5a`, tagger date
  `2026-12-24T14:35:14Z`, dereferences to source commit
  `c5ec58c36a9a914e56abd73b93273a5717efbe80` (`release: v1.4.322`), parent
  `c229899e0acefb1d3ec1b94236a91a8cc725e96d`.
- Fork `main` at start and before merge: `a9eaf9332c03bbdd6dbd147ea159a6ac3d625e25`;
  common ancestor `6c93cf17db317b10d62aa231676ebae7b4557ed4`; source commit not an
  ancestor of fork main (real update). Scale: 1,047 upstream commits / 5,123 changed
  files (1,085 A, 4,009 M, 28 D, 1 R), fork side 669 changed files, 123 both-modified
  files, 21 conflicts.
- Merge commit: `99db9398c61ad2e735e5483dfaea8498a0c35948`, parents
  `a9eaf9332c03bbdd6dbd147ea159a6ac3d625e25` and
  `c5ec58c36a9a914e56abd73b93273a5717efbe80`. Both histories retained; hooks isolated
  for the merge commit (decision D8) with equivalent checks run manually. Follow-up
  adaptations on the branch: `e20db0933da` (upstream task-folder/setup contracts),
  `ed1027a890b` (blocking-helper baseline to 5,249), `b37552f8703` (recursive three-way
  i18n key union), `ae28a3d2767` (planner version derived from `package.json`),
  `69dc0cbe0af` (`package.json` key order for the CI format gate).
- Resolutions: recursive three-way i18n key union per decision D4 — independent audit of
  426,414 leaf keys found zero lost fork-only keys, zero retained upstream-deleted keys
  and zero conflict-precedence violations; `sameHostedReviewRemoteUrl` kept CNB/Gongfeng
  remote-identity semantics on upstream's new cleanup contract; fork metadata receipts
  and setup guards ported onto upstream's task-folder contracts; `package.json` version
  `1.4.322` keeps the fork's `TableOfContents.tsx` lint override. No customization
  removed or downgraded; no feature duplication (upstream GitHub PR reviews are
  disjoint from fork CNB/Gongfeng bindings).
- User decision: item 51 accepted upstream `feat(windows): let users choose the install
  folder (#79922)` — `nsis.oneClick=false` plus `config/nsis/orca-install-directory.nsh`,
  manual installs show a folder page while updates stay unattended. Fork's inert update
  feed and a/b release policy are unchanged.
- PR: [#24](https://github.com/wojzj57/orca/pull/24), branch
  `wojzj57/fork-upgrade-v1.4.322`, head `69dc0cbe0af3d83cfe7ad15d0935d5ff9fc4495d`.
- Independent review: dispatch `ctx_a6a7eadc3247` (same `claude` /
  `lightbox/hy4-eval.db46495ab794492b[1m]` model, isolated worktree, read-only),
  verdict PASS: both histories, 8 capabilities / 85 anchors, 123 both-modified paths,
  21 conflicts, D3/D4/D5 resolutions, 426,414-key i18n audit, no other D7 escalation.
  Full report kept outside the public repo.
- Author-side gates: `pnpm tc:node` (26,384), `pnpm tc:web` (21,561), `pnpm tc:cli`
  (6,721), `pnpm check:ratchets`, root/JS-plugin/code-quality lint, full localization
  suite, generated-file gates, `node tests/fork/check-fork-contract.mjs` (8
  capabilities / 85 anchors), fork regression 22 files / 158 tests, Windows x64 NSIS
  packaging (207,204,831 bytes, SHA-256
  `3acec6172f778a99d34014fc637b5dc7c017054c3527ed0269517165af8dbd04`), packaged CLI
  smoke and offline release gates. Windows environment exception: local
  `pnpm check:changed` passes 55 of 58 checks; `format` fails on CRLF checkouts
  (`core.autocrlf=true`, git blobs are LF), `changed-code quality` and
  `unit tests (related)` hit `ENAMETOOLONG` / the 30-minute timeout with 5,097 changed
  paths. Equivalent gates were run individually and CI runs the full aggregate.
- Isolated UI acceptance: silent install (`/S /D=<scratch>`) of the local NSIS,
  hidden launch with `ORCA_BACKGROUND_LAUNCH=1`, isolated HOME/APPDATA/user-data,
  CDP renderer at 1440x900, Chinese onboarding, sidebar workspace cards and chat
  surfaces; two screenshots kept as evidence outside the public repo.
- CI run `51730952491` (PR Checks on final head `69dc0cbe0af`): `PR checks passed`,
  typecheck, static analysis, code quality, localization and generated files, ratchets,
  cross-version wire compatibility, package (windows), package tests (windows),
  `e2e / changed e2e specs` and all 32 test shards pass; `fork customization contract`
  run `51730952430`, Windows typecheck parity `51730952975`, Required sections pass.
  First head `ae28a3d2767` had one real failure (`static analysis` on `package.json`
  key order), fixed by ordinary push `69dc0cbe0af` and re-verified. Known
  environmental exceptions: four macOS/round-trip jobs cancelled by runner capacity
  (`runtime (macos-latest)`, `ZCode credentials (macos-15)`, `smoke (arm64, macos-15)`,
  `round-trip`); none is in the `PR checks passed` aggregate.
- Merged as Merge Commit `228d35b1cd7f0e50b9e830192b51da8d468c6adf`
  (`Merge pull request #24`), parents `a9eaf9332c03bbdd6dbd147ea159a6ac3d625e25` and
  `69dc0cbe0af3d83cfe7ad15d0935d5ff9fc4495d`; source commit
  `c5ec58c36a9a914e56abd73b93273a5717efbe80` is an ancestor of the resulting `main`.
- Automatic prerelease run `51733911340` (all four jobs success) published
  [v1.4.322-a1](https://github.com/wojzj57/orca/releases/tag/v1.4.322-a1) on
  `2026-12-25T06:03:19Z` with `target_commitish` equal to the merge commit
  `228d35b1cd7f0e50b9e830192b51da8d468c6adf`. Only asset `orca-windows-setup.exe`
  (207,219,723 bytes); GitHub asset digest, the Release body's Installer SHA-256 and
  the downloaded installer's computed SHA-256 are all
  `9a79bef748d0d5db83e4964120de873ac5814aaa57f6fea6275756177ee4f388`. Unsigned Windows
  x64 NSIS, public updates disabled, no automatic update feed; no promotion to stable
  and no public b release.

## v1.4.321 — merged via PR #22 (2026-12-23)

- Release: `v1.4.321`, published `2026-12-23T11:59:45Z`, `draft=false`,
  `prerelease=false`, Release id `494475148`, Windows x64 `orca-windows-setup.exe`
  digest `sha256:a11bfd06f77a1b5daf74f568dcb7d0720bdf4c5914be3eb7d851af2eb84733b9`.
- Annotated tag object `b089d42b4c9d304c275ac8aad0e9aeeb91b24f15`, tagger date
  `2026-12-23T11:27:46Z`, dereferences to source commit
  `c1a350d99a4b432f682ab13b661423512e06d585` (`release: v1.4.321`), parent
  `cfdd6faf96d68fae34406d4a387fca4f5e6a1f6e`.
- Fork `main` at start and before merge: `caecf253dd8f428b57e7db20344e3a94c8ab1edf`;
  common ancestor `f7761c5c8bdda95edea73b979b2835828cf67fd6`; compare diverged
  (ahead 6 / behind 102), source commit not an ancestor of fork main. Scale:
  102 upstream commits / 68 changed files (9 A, 57 M, 2 D), fork side 615 changed files
  (281 A, 333 M, 1 D), 15 both-modified files, one conflict (`package.json` version).
- Merge commit: `05ee921968deb79bf06c66933b829966acf13a44`, parents
  `caecf253dd8f428b57e7db20344e3a94c8ab1edf` and
  `c1a350d99a4b432f682ab13b661423512e06d585`. Both histories retained; hooks isolated
  for the merge commit (decision D8) with equivalent checks run manually. Follow-up
  adaptation `de9c6dbef2e` (fork prerelease planner expectations for 1.4.321).
- Resolutions: i18n key union per decision D4 — key-by-key audit of
  `en-runtime-required.json` and 11 locales found zero lost fork-only keys, zero
  retained upstream-deleted keys and zero lost fork-modified values;
  `teammate-method-classes.json` and generated RPC params catalog retain both sides'
  additions; `package.json` version set to `1.4.321` keeping the fork's
  `TableOfContents.tsx` lint override. No customization removed or downgraded; no
  architecture, interaction, data-migration, credential/permission or release-policy
  change requiring user approval.
- PR: [#22](https://github.com/wojzj57/orca/pull/22), branch
  `wojzj57/fork-upgrade-v1.4.321`, head `de9c6dbef2eedf84c12b2646def5caf6e5f80fd1`.
- Independent review: dispatch `ctx_0eb0ebbb78dc` (same `claude` /
  `lightbox/hy4-eval.db46495ab794492b[1m]` model, read-only), verdict PASS: both
  histories, 8 capabilities / 85 anchors, 327,942-key three-way i18n audit with zero
  D4 violations, no D7 escalation needed.
- Author-side gates: `pnpm tc:node` (25,798), `pnpm tc:web` (21,177), `pnpm tc:cli`
  (6,600), `pnpm check:ratchets`, root/JS-plugin lint, full localization suite,
  generated-file gates, `node tests/fork/check-fork-contract.mjs` (8 capabilities,
  85 anchors, reverse-injection proof), fork regression 24 files / 166 tests,
  Windows x64 NSIS packaging (205,323,046 bytes, SHA-256
  `a4554692180ec479e45a00f4824d7480653c7265052b8c449cc77e19be85e6d1`), packaged CLI
  smoke, release config/workflow/artifact/publish offline gates. Windows environment
  exception: `pnpm check:changed` passes 57 of 58 checks; its `format` step fails on
  12 files because `core.autocrlf=true` checks them out as CRLF (git blobs are LF and
  LF copies pass the same `oxfmt --check`), and CI checks out LF.
- Isolated UI acceptance: silent install of the local NSIS into a scratch directory,
  launched with `ORCA_BACKGROUND_LAUNCH=1`, hidden CDP renderer and fully isolated
  `ORCA_E2E_USER_DATA_DIR`/home/AppData; `app.getVersion()` = `1.4.321-a1`, Chinese
  localization, sidebar workspace cards and chat surfaces verified with screenshots;
  component fixtures for the changed bot panel/sidebar in both themes.
- CI run `51374630022` (PR Checks on final head `de9c6dbef2e`): `PR checks passed`,
  typecheck, static analysis, code quality, localization and generated files, ratchets,
  cross-version wire compatibility, package (windows), package tests (windows) and all
  32 test shards pass; `fork customization contract` run `51374629435`,
  Windows typecheck parity `51374629440`, PR description Required sections
  `51374629652` pass. No failing check.
- Merged as Merge Commit `19469ebb4cde4dd4699d622b25c3da4a4a5d0533`
  (`Merge pull request #22`), parents `caecf253dd8f428b57e7db20344e3a94c8ab1edf` and
  `de9c6dbef2eedf84c12b2646def5caf6e5f80fd1`.
- Automatic prerelease run `51378955042` (all four jobs success) published
  [v1.4.321-a1](https://github.com/wojzj57/orca/releases/tag/v1.4.321-a1) on
  `2026-12-23T16:36:28Z` with `target_commitish` equal to the merge commit
  `19469ebb4cde4dd4699d622b25c3da4a4a5d0533`. Only asset `orca-windows-setup.exe`
  (206,356,733 bytes); GitHub asset digest, the Release body's Installer SHA-256 and
  the downloaded installer's computed SHA-256 are all
  `d637f101cfc21f40b8c8eb4989be4480acc2e1fe85c707519638d11caad46d80`. Unsigned Windows
  x64 NSIS, public updates disabled, no automatic update feed; no promotion to stable
  and no public b release.

## v1.4.320 — merged via PR #20 (2026-12-23)

- Release: `v1.4.320`, published `2026-12-23T03:52:33Z`, `draft=false`,
  `prerelease=false`, Release id `493948098`, Windows x64 installer present.
- Annotated tag object `83b34d571523d2dd384464a2bb52776b680580fa`, tagger date
  `2026-12-23T03:52:51Z`, dereferences to source commit
  `c8fecc7869c364120d9b0c0b45bdf128e4a5a538` (`release: v1.4.320`), parent
  `f7761c5c8bdda95edea73b979b2835828cf67fd6`.
- Fork `main` at start and before merge: `d1d8c387358259bdb7d6a6a535b42f6d765f7a69`;
  common ancestor `07d5250b8d6876de61dbc4e79e0c78a7e6598e7a`; the source commit was not an
  ancestor of fork main (compare diverged), so this is a real update. Scale: 618 upstream
  commits / 3514 changed files, 93 fork commits / 652 changed files, 84 files changed on both
  sides (80 M/M, 3 A/A, 1 D/D), 20 conflicted files.
- Merge commit: `118e0b0d73ece64e17369bf72ab531fb04783fb7`, parents
  `d1d8c387358259bdb7d6a6a535b42f6d765f7a69` and
  `c8fecc7869c364120d9b0c0b45bdf128e4a5a538`. Both histories retained; hooks isolated
  for the merge commit (decision D8) with equivalent checks run manually. Follow-up
  adaptations on the branch: `b4f2ce712a0` (worktree base resolution port),
  `aca82137c19` (localization catalogs and fork release test), `71e1d773357`
  (journal SQL reader worker closure budget for upstream code growth).
- Resolutions: i18n key union per decision D4; six protected anchors changed upstream
  (`config/electron-builder.config.cjs`, generated RPC params catalog, both git-identity
  preload anchors, `computer-e2e.yml`, `pr.yml`) auto-merged with fork markers intact;
  three A/A collisions were identical blobs or upstream's evolution of a fork-added helper
  (no feature duplication); fork `cnb`/`gongfeng` mobile cases and `linkedGongfengMR`
  wiring ported onto upstream's newer flow. No customization was removed or downgraded;
  no architecture, interaction, data-migration, credential/permission or release-policy
  change requiring user approval.
- PR: [#20](https://github.com/wojzj57/orca/pull/20), branch
  `wojzj57/fork-upgrade-v1.4.320`, head `71e1d773357c49538761575c0cbf610dcf2ab299`.
- Independent review: dispatch `ctx_b1bcd36ef8a5` (same `claude` /
  `lightbox/hy4-eval.db46495ab794492b[1m]` model, isolated worktree, reviewer-only),
  verdict PASS: both histories, 85 anchors, 84 both-modified paths, D4 i18n union,
  A/A collisions, fork wiring; three typechecks, six localization gates, ratchets,
  22 fork regression files / 159 tests and 9 Gongfeng/workspace-creation files / 25 tests.
- Author-side gates before PR: `pnpm tc:node` (25,793 files), `pnpm tc:web` (21,176),
  `pnpm tc:cli` (6,599), `pnpm check:ratchets`, root/JS-plugin/type-aware lint,
  full localization suite, `node tests/fork/check-fork-contract.mjs` (8 capabilities,
  85 anchors), fork regression 22 files / 159 tests, Windows x64
  `electron-builder --dir` packaging with prepared MSVC environment, packaged CLI smoke
  and Windows PTY native capability smoke. Windows environment exception: local
  `pnpm check:changed` cannot pass ~3495 changed path arguments (ENAMETOOLONG) and
  hit a 30-minute timeout; every equivalent gate was run individually and CI runs the
  full aggregate.
- CI run `51305833187` (PR Checks on final head `ef82d30b4c9`): `PR checks passed`,
  typecheck, static analysis, code quality, localization and generated files, ratchets,
  cross-version wire compatibility, fork customization contract, package (windows),
  package tests (windows) and all 32 test shards pass. One merge-resolution failure on
  the first run (hardcoded 96 backend catalog channels vs 97 on the fork) was fixed by
  ordinary push `ef82d30b4c9` (dynamic assertion, local 3 tests pass) and re-verified.
  Known environmental exceptions: Cloud Verify `hono@4.13.24` low advisory
  (GHSA-fchq-xxfc-3c5m) fails `build` and both `Container security` checks; macOS arm64
  runner capacity cancels ZCode credentials, runtime and smoke jobs; none is in the
  `PR checks passed` aggregate, and the E2E advisory is explicitly excluded from it.
- Release assets and SHA-256: automatic prerelease run `51310001352` (all four jobs
  success) published [v1.4.320-a1](https://github.com/wojzj57/orca/releases/tag/v1.4.320-a1)
  on `2026-12-23T10:54:07Z` with `target_commitish` equal to the merge commit
  `8349b5c8a6f59898da19a6664036fbfc34300f8d`. Only asset `orca-windows-setup.exe`
  (206,362,673 bytes); GitHub asset digest, the Release body’s Installer SHA-256 and
  the downloaded installer’s computed SHA-256 are all
  `3eae7e1f857b39cb90403fc624c9eb20e92bddd95bc35ad28eac84a04489213d`. Unsigned Windows
  x64 NSIS, public updates disabled, no automatic update feed; no promotion to stable
  and no public b release.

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
