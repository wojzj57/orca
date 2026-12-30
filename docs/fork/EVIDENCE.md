# v1.4.328 sync evidence

Companion to [sync-log.md](./sync-log.md) for the 2026-12-31 desktop stable sync; v1.4.327 evidence follows below.

## Locked release and source

- Release v1.4.328, id 504016331, published 2026-12-30T14:57:26Z, draft=false, prerelease=false.
- Annotated tag fc8549a79b31e7700a08676bbb39bf47b5bdee08 -> source commit 4f816346f01766765b7f5898dac160e3fed0160a; parent 0f42c87c36bb1fe2a98933eb8898e430a0b2a71c.
- Fork main before fe42692bfd46bafac392f5690afa2705f95045ef; merge base 79229aa712aa90d10a229679f2868f7a7120b663; diverged (ahead 1785 / behind 287). 861 both-modified paths, 186 conflicts. Independently reviewed by claude + lightbox/hy4-eval.db46495ab794492b[1m]/max (7/7 PASS).

## Merge, PR, CI, release

- Merge commit 8192f59f7e1ac8eacf8b3f50d0c801de13e16471 (parents fork main and locked source); follow-up ordinary commits through dfe14def248.
- PR #40 head dfe14def248e6903ef4944542aa1143105a7399f merged as Merge Commit 5f051de5042094ed6d8d3a741c6e2e52a7903651 at 2026-12-30T21:24:53Z; CI run 52833571579 (PR checks passed SUCCESS on attempt 2).
- v1.4.328-a1, id 504552221, published 2026-12-30T21:41:34Z, target_commitish = the merge commit, run 52843034654 (4/4 jobs). Only asset orca-windows-setup.exe, 284,851,220 bytes, unsigned, inert feed. SHA-256 8eb04da31216bbf1218710bedde8237f9de032fc4a19312f0b17b0684845f2f6 identical in the asset digest, Release body and downloaded installer.

## Gates

| Gate                                            | Result                                                                                                          |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| node tests/fork/check-fork-contract.mjs         | 8 capabilities, 85 anchors                                                                                      |
| pnpm tc:node / tc:web / tc:cli                  | 26,336 / 21,509 / 7,157 files, zero errors                                                                      |
| pnpm check:ratchets, verify:rpc-params-catalog  | pass (shrink-only baselines)                                                                                    |
| localization suite (9 verifiers)                | pass, 0 named nowhere in source                                                                                 |
| fork regression suites                          | 26 files / 194 tests; 24 files / 198 tests; 27 bot-item files / 142 tests                                       |
| independent review                              | 7/7 PASS (claude + lightbox/hy4-eval.db46495ab794492b[1m]/max); report D:/tmp/orca-upgrade-328/review-report.md |
| pnpm build:desktop, Windows x64 --dir packaging | pass with prepared MSVC x64 environment                                                                         |
| isolated install/launch/UI                      | D11 continuation environment exception, NOT passed                                                              |

## v1.4.327 sync evidence

Companion to [sync-log.md](./sync-log.md) for the 2026-12-30 desktop stable sync. Evidence
files (review report, check outputs, install-attempt logs, packaging logs) are kept outside the
public repo; this file records only verifiable identifiers and outcomes.

## Locked release and source

- Release `v1.4.327`, id `502742445`, `draft=false`, `prerelease=false`,
  `published_at=2026-12-29T18:19:52Z`, `orca-windows-setup.exe` present.
- Annotated tag `e6162d848d42e1e087b00a9bff3cc107a63469cf` → source commit
  `34283ef696c52425cdcc9b72a966585890ca8aef`; parent `184e3aeec0bcb5084c634596e120b4505e6ddce6`.
- Fork main before merge `5f5415457b79eca272b16927fb422d2c6397a6f3`; merge base
  `a7b547a580f64bdd5b6274ba390917a2da1057ca`; upstream side 943 commits / 5308 changed files,
  fork side 991 changed files, 285 both-modified paths, 54 conflicts. Independently reviewed
  by `claude` + `lightbox/hy4-eval.db46495ab794492b[1m]`/max (7/7 PASS).
- Upstream history divergence: the v1.4.326 line's `d3529f7f130` (revert of #89180) and
  `27524a42` are excluded from the locked line; Merge Commit keeps both histories and all
  three commits are ancestors of the result.

## Merge and PR

- Merge commit `443b30505923f93f3db8e2ad9f01db951a426f36`, parents
  `5f5415457b79eca272b16927fb422d2c6397a6f3` (fork main) and
  `34283ef696c52425cdcc9b72a966585890ca8aef` (upstream release); hooks isolated per D8.
  Follow-ups `f0a6d277c28` (contract adaptations, D9 registrations, upstream baseline rows)
  and `cadab8a6361` (react-compiler baseline prune), followed by ordinary-push CI fixes
  `e961d404362`, `1efb6fe1846`, `108f694fc86`, `93ccbd0d090`, `7e2f8f8ac7b` and
  `773fdc5cef9`. [PR #38](https://github.com/wojzj57/orca/pull/38) head
  `773fdc5cef9f58e013ff7ac6a90ac2d2cfe9890b` merged as Merge Commit
  `0e0e1785e19025b9eddcfe3143b9058db9d0b002` at `2026-12-30T06:22:43Z`; CI run
  `52688537609` (`PR checks passed` SUCCESS, 76 pass / 11 skipping, all 32 test shards,
  package windows, ratchets, static analysis, code quality, typecheck).

## Decisions (item 72, e4917)

- D10: adopt upstream's rewritten `check-runtime-shortcut-name-ratchet.mjs` (ae51f2422d1,
  TypeScript `*CommandSurface` syntax + `config/runtime-shortcut-name-baseline.txt` count
  ratchet); the fork's minimal comparisonBase fix retires, the gate stays open with only two
  per-row fork capability registrations and no exemption label.
- Interaction: accept upstream `9466b6db9db` deletion of the sidebar onboarding checklist;
  no fork-only revival, no new design decision.

## Gates

| Gate                                                     | Result                                                                                                                                                                      |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm tc:node` / `tc:web` / `tc:cli`                     | 25,957 / 21,221 / 7,041 files, zero errors                                                                                                                                  |
| `node tests/fork/check-fork-contract.mjs`                | 8 capabilities, 85 anchors, 64 contains markers                                                                                                                             |
| localization suite (9 verifiers)                         | pass, `verify:localization-extraction` 0 named nowhere in source                                                                                                            |
| D4 three-way i18n audit                                  | 11 catalogs / 339,149 leaf keys; zero lost keys, zero changed fork-only values; one shared-changed key upstream-wins with `{{appName}}`                                     |
| `pnpm check:ratchets` / `pnpm verify:rpc-params-catalog` | pass                                                                                                                                                                        |
| Fork regression                                          | 66 files, 385 passed, 1 skipped; oxlint on changed code 0 findings                                                                                                          |
| Independent review                                       | 7/7 PASS (`claude` + `lightbox/hy4-eval.db46495ab794492b[1m]`/max); report `D:/tmp/orca-upgrade-327/review-report.md`                                                       |
| `pnpm check:changed --base=origin/main`                  | 66/70 checks pass; failures: registered Windows CRLF format exception, react-compiler baseline (fixed), `ENAMETOOLONG` / 30-min related-test timeout at 5,168 changed files |
| Windows x64 NSIS packaging                               | local 283,713,531 bytes (`80e8afbf…c90b5b`), unsigned, inert feed, 5,898 NSIS payload files verified                                                                        |
| Isolated install/launch/UI                               | see D11 continuation exception below; v1.4.323 round passed with `/S /D=C:\orca-v323-ui`, CDP 1440x900, `lang=zh`                                                           |

## Incremental maintenance (D9/D10/D11 continuation)

- D9 registered 28 additional retained keys (existing 226 untouched, now 254), plus 4
  `config/hand-typed-rpc-reply-baseline.txt` rows and 4 `config/method-missing-baseline.txt`
  rows for the upstream-introduced ratchets; all are per-key/per-file registrations of existing
  fork capabilities, with no verifier source, CI gate, catalog or release-policy change.
- D10 upstream new ratchet: 2 fork capability rows registered in the upstream baseline; the
  gate still fails on injected growth and CI `PR checks passed` remains the delivery criterion.
- D11 docs unchanged relative to fork main; no new exemption label, no CI-gate bypass.

## Local install/UI acceptance exception (D11 continuation)

The local isolated real silent-install / hidden-launch / Chinese-UI acceptance could not be
completed on this machine. Silent install `/S /D=` exits 2 in two approaches (plain isolated
directory; isolated `USERPROFILE`/`APPDATA`/`LOCALAPPDATA`/`TEMP`): Orcab recovery's install
preflight rejects the machine's real registration state and the machine-wide scan of 11 running
Orca processes from the user's current client. The user's registry, running client and data
were untouched, and the attempts were confined to `D:/tmp/orca-upgrade-327/install-a`,
`install-b` and their logs. This acceptance is NOT passed. Substitute evidence: installer
SHA-256 `80e8afbf4f306c756b76003f9181c26f3204ccf7ad9ac4de5166c99addc90b5b` (283,713,531 bytes,
unsigned, inert feed), `verify-windows-installer-archive` OK on 5,898 NSIS payload files, the
v1.4.323 round's real install/UI PASS, this round's independent review 7/7 PASS and all local
gates. Scoped to this machine state; no ratchet, verifier, CI workflow, release-policy change
or exemption label, no CI-gate bypass.

## Prerelease

- [v1.4.327-a1](https://github.com/wojzj57/orca/releases/tag/v1.4.327-a1), id `503531661`,
  published `2026-12-30T06:43:17Z`,
  `target_commitish=0e0e1785e19025b9eddcfe3143b9058db9d0b002` (the same merge commit),
  run `52694126417` (4/4 jobs success). Only asset `orca-windows-setup.exe`, 283,709,221 bytes;
  GitHub asset digest, Release body's Installer SHA-256 and the downloaded installer's computed
  SHA-256 are all
  `269f3de9191caad4ecad4856b2515731f208c483258069aa77bec0f568e2f726`.
  `verify-windows-installer-archive` OK on 5,898 NSIS payload files. Unsigned,
  `Public updates: disabled`, inert feed; no stable promotion, no public b release.

# v1.4.326 sync evidence

Companion to [sync-log.md](./sync-log.md) for the 2026-12-29 desktop stable sync. Evidence
files (review reports, check outputs, downloaded installer, install-attempt logs) are kept
outside the public repo; this file records only verifiable identifiers and outcomes.

## Locked release and source

- Release `v1.4.326`, id `501433451`, `draft=false`, `prerelease=false`,
  `published_at=2026-12-28T21:09:31Z`, `orca-windows-setup.exe` present.
- Annotated tag `b6f7007f4593eeb4324d9a1892c6e2f1779ff743` → source commit
  `27524a42ce82a97ec55cf1ea27f0c7c4179a1dd2`; parent `d3529f7f130` (revert of #89180 for
  STA-38733), whose parent is the merge-base `a7b547a580f64bdd5b6274ba390917a2da1057ca`.
- Fork main before merge `d07b6316b21ee196058ad2ec57475abdaed93496`; compare diverged
  (ahead 2 / behind 199). Upstream side 2 commits / 197 changed files (+4,233/-6,470), fork
  side 799 changed files, 8 both-modified paths, 7 content conflicts. Independently reviewed
  by `claude` + `lightbox/hy4-eval.db46495ab794492b[1m]` (review + re-review).

## Merge and PR

- Merge commit `79a0e7fc5dc6cf71e482c2d3bdf6d48d0d9ee936`, parents
  `d07b6316b21ee196058ad2ec57475abdaed93496` (fork main) and
  `27524a42ce82a97ec55cf1ea27f0c7c4179a1dd2` (upstream release); hooks isolated per D8.
  Follow-up `5e73ddc4c32` fixed the 3 upstream-revert design-system findings.
- PR [#35](https://github.com/wojzj57/orca/pull/35), head
  `5e73ddc4c329fd6521d25d396c6a263f0352f799`, merged as Merge Commit
  `75f03fed451d067c23373030bcc308b4717ebdb0` at `2026-12-29T01:38:13Z`; CI run
  `52425100194` (`PR checks passed` SUCCESS, 54 pass / 3 skipping).

## Gates

| Gate                                                     | Result                                                                                                                           |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm tc:node` / `tc:web` / `tc:cli`                     | 25,787 / 20,949 / 6,960 files, zero errors                                                                                       |
| `node tests/fork/check-fork-contract.mjs`                | 8 capabilities, 85 anchors, 64 contains markers                                                                                  |
| localization suite (9 verifiers)                         | pass, `verify:localization-extraction` 0 named nowhere in source                                                                 |
| three-way i18n audit                                     | 35 catalogs / 438,353 leaf keys; zero lost fork/upstream keys, zero changed fork-only values                                     |
| `pnpm check:ratchets` / `pnpm verify:rpc-params-catalog` | pass                                                                                                                             |
| Fork regression                                          | 66 files, 384 passed, 1 skipped; related unit tests 6 files / 34 passed                                                          |
| Independent review + re-review                           | PASS (`claude` + `lightbox/hy4-eval.db46495ab794492b[1m]`); six customization domains PASS, incremental fixes PASS               |
| `pnpm check:changed --base=origin/main`                  | 67/68 checks pass; only `format` fails as the registered Windows `core.autocrlf=true` exception (LF copies pass `oxfmt --check`) |
| Windows x64 NSIS packaging                               | local 292,082,511 bytes (`91d4032d…1d58`), prerelease 292,082,110 bytes (`ce159509…8db2`), unsigned, inert feed                  |
| Isolated install/launch/UI                               | see D11 continuation exception below; v1.4.323 round passed with `/S /D=C:\orca-v323-ui`, CDP 1440x900, `lang=zh`                |

## Incremental maintenance (D9/D10/D11 continuation)

- D9 per-key registration (`fork-retained-localization-keys.ts`, `config/unused-export-baseline.txt`),
  D10 ratchet (`check-runtime-shortcut-name-ratchet.mjs`) and D11 docs unchanged relative to
  fork main; no verifier, CI gate, catalog or release-policy change. The only ratchet baseline
  change is upstream's own `react-compiler-bailout-baseline.txt` `IssueTable.tsx` row, unioned
  with the fork's 3 rows (525 rows, no new exemption).
- D7 option A full semantic port: 8 both-modified files resolved with fork customizations intact
  on upstream's reverted contracts; `ui/collapse.tsx` primitive survives upstream and is still
  referenced; no duplicate feature or dangling import. Three upstream-revert lines were adapted to
  the fork's design-system tokens/classes by ordinary push `5e73ddc4c32`.

## Local install/UI acceptance exception (D11 continuation)

The local isolated real silent-install / hidden-launch / Chinese-UI acceptance could not be
completed on this machine. Silent install `/S /D=` exits 2: Orcab recovery's install preflight
rejects the user's real HKCU dual official/Orcab registration and the machine-wide scan of
running Orca processes from the user's current client. Two approaches (plain isolated directory;
isolated `USERPROFILE`/`APPDATA`/`LOCALAPPDATA`/`TEMP`) produced no result; the user's registry,
running client and data were untouched, and the attempts were confined to
`D:/tmp/orca-upgrade-326/`. This acceptance is NOT passed. Substitute evidence: installer
SHA-256 `91d4032ded8c6cdc6a35e31a76a55c046f8fdbeffa3a6eebe947ba1d01dc1d58` (292,082,511
bytes, unsigned, inert feed), `verify-windows-installer-archive` OK on 5,938 NSIS payload files,
the v1.4.323 round's real install/UI PASS, this round's independent review + re-review PASS and
all local gates. Scoped to this machine state; no ratchet, verifier, CI workflow,
release-policy change or exemption label, no CI-gate bypass.

## Prerelease

- [v1.4.326-a1](https://github.com/wojzj57/orca/releases/tag/v1.4.326-a1), id `501740002`,
  published `2026-12-29T02:00:10Z`,
  `target_commitish=75f03fed451d067c23373030bcc308b4717ebdb0` (the same merge commit),
  run `52426658973` (4/4 jobs success). Only asset `orca-windows-setup.exe`, 292,082,110 bytes;
  GitHub asset digest, Release body's Installer SHA-256 and downloaded installer's computed
  SHA-256 are all `ce15950947f7054f87766b67dad021eb93400dfd310c9672cd661b26c0718db2`. Unsigned,
  `Public updates: disabled`, inert feed; no stable promotion, no public b release.

# v1.4.325 sync evidence

Companion to [sync-log.md](./sync-log.md) for the 2026-12-29 desktop stable sync. Evidence
files (review reports, screenshots, ui-state, launch log, downloaded installer, check outputs)
are kept outside the public repo; this file records only verifiable identifiers and outcomes.

## Locked release and source

- Release `v1.4.325`, id `500910146`, `draft=false`, `prerelease=false`,
  `published_at=2026-12-28T14:46:36Z`, `orca-windows-setup.exe` present.
- Annotated tag `962397c2f252ece06f712f3812df784ba06e5cd4` → source commit
  `baae60bf2c9fa34f072c8b6b7c4863ec8859c8cb`; parent `a7b547a580f64bdd5b6274ba390917a2da1057ca`.
- Fork main before merge `ca3b8d80cd8f9238f06173b1bac38400893e4126`, merge base
  `3876b1899dce0eb37fd8f51a0e902d4be64b07fd`; upstream side 1,803 first-parent commits /
  14,175 changed files, fork side 850 changed files, 206 both-modified paths, 68 conflicts.
- Three domain workers, an independent reviewer and a re-reviewer, all `claude` +
  `lightbox/hy4-eval.db46495ab794492b[1m]`; D7 option A full semantic port.

## Merge and PR

- Merge commit `7f2ec8c01ec8f77a74c32ea7813db3d884ece193`, parents
  `ca3b8d80cd8f9238f06173b1bac38400893e4126` (fork main) and
  `baae60bf2c9fa34f072c8b6b7c4863ec8859c8cb` (upstream release); hooks isolated per D8.
  Follow-up adaptations `0f185121b86`, `84f054f84d0`, `25ee9a508da`.
- PR [#33](https://github.com/wojzj57/orca/pull/33), head `25ee9a508daa05f5c6d800e9537ae01b7e15d4b3`,
  merged as Merge Commit `a394dda50e0b5a714702528a472d9b587ceaac78` at
  `2026-12-28T23:46:48Z`; CI run `52403499490` attempt 2 (`PR checks passed` success).

## Gates

| Gate                                                     | Result                                                                                                                |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `pnpm tc:node` / `tc:web` / `tc:cli`                     | 25,787 / 20,949 / 6,960 files, zero errors                                                                            |
| `node tests/fork/check-fork-contract.mjs`                | 8 capabilities, 85 anchors, 64 contains markers                                                                       |
| localization suite (9 verifiers)                         | pass, `verify:localization-extraction` 0 named nowhere in source                                                      |
| D4 three-way i18n audit                                  | 357,698 leaf keys; zero lost fork-only/upstream keys, zero upstream-priority violations, zero fork-only value changes |
| `pnpm check:ratchets` / `pnpm verify:rpc-params-catalog` | pass                                                                                                                  |
| Fork regression                                          | 102 files, 540 passed, 1 skipped                                                                                      |
| Independent review + re-review                           | PASS (`claude` + `lightbox/hy4-eval.db46495ab794492b[1m]`); six customization domains PASS, incremental fixes PASS    |
| Windows x64 NSIS packaging                               | local 292,114,524 bytes (`2b8cc4f8…9265`) and prerelease 292,096,950 bytes (`74b395ed…20e`), unsigned, inert feed     |
| Isolated install/launch/UI                               | see D11 continuation exception below; v1.4.323 round passed with `/S /D=C:\orca-v323-ui`, CDP 1440x900, `lang=zh`     |

Windows exceptions: `check:changed` full run hits ENAMETOOLONG/CRLF format/30-minute timeout
with ~14,188 changed paths; equivalent single gates passed and CI ran the full aggregate
(`PR checks passed` is the required check under the `Protect main` ruleset). First-pass
independent review found 6/68 failing checks; the R075 CI path-list gap and three
changed-code quality findings were fixed by ordinary pushes, then re-review PASS.

## Incremental maintenance (D9/D10 continuation)

- D9 per-key registration: 76 new rows (70 fork-only keys whose upstream call sites were
  removed/rewritten, 6 unchanged keys registered as retained); existing 150 rows untouched,
  no verifier/CI/Catalog/release-policy change.
- D10 minimal gate fix `check-runtime-shortcut-name-ratchet.mjs` unchanged; four ratchet
  baselines prune-only, `react-compiler-bailout-baseline.txt` 558→524 rows with no new
  exemptions; `usage-scan-worker-entry` budget 5→5.05 MiB (measured 5,245,301 bytes vs
  old 5,242,880 cap), following the minimal-budget-adaptation precedent.
- D3 adaptations: `onStdout` observer restored on `ProcessSpec`/`runProcess`, stdout
  discard gate kept, Gongfeng RPC on `runtime.parts.catalog`, start-page composer keeps
  `initialForgeReviewStartPoint`, R075 renamed worker-view-results path wired back into
  `pr-package-test-paths.mjs` and `computer-e2e.yml`.

## Local install/UI acceptance exception (D11 continuation)

The local isolated real silent-install / hidden-launch / Chinese-UI acceptance could not be
completed on this machine. Silent install `/S /D=` exits 2: Orcab recovery's install preflight
rejects the user's real HKCU dual official/Orcab registration and the machine-wide scan of
14 running Orca processes from the user's current client. Two approaches (plain isolated
directory; isolated `USERPROFILE`/`APPDATA`/`LOCALAPPDATA`/`TEMP`) produced no result; the
user's registry, running client and data were untouched. This acceptance is NOT passed.
Substitute evidence: installer SHA-256
`2b8cc4f85eec5cf62d7b9cdd1e2766be46e6447bfaa756d00827ce1082fc9265` (292,114,524 bytes,
unsigned, inert feed), `verify-windows-installer-archive` OK on 5,938 NSIS payload files,
the v1.4.323 round's real install/UI PASS, this round's independent review 7/7 PASS and
all local gates. Scoped to this machine state; no ratchet, verifier, CI workflow,
release-policy change or exemption label, no CI-gate bypass.

## Prerelease

- [v1.4.325-a1](https://github.com/wojzj57/orca/releases/tag/v1.4.325-a1), id `501648521`,
  published `2026-12-29T00:10:45Z`, `target_commitish=a394dda50e0b5a714702528a472d9b587ceaac78`,
  run `52411197321` (4/4 jobs success: plan, Windows x64 NSIS build, installer/provenance
  verification, a-series publication).
- Asset `orca-windows-setup.exe`, id `961681083`, 292,096,950 bytes,
  `digest=sha256:74b395ed…20e`.
- SHA-256 `74b395ed2464df3b25e57b4f6af937e29c4c35888d639bdff1831315cbf2207e` identical in
  the GitHub asset digest, Release body and locally computed downloaded installer.
- Unsigned, `Public updates: disabled`, inert feed; no stable promotion, no public b release.

---

# v1.4.324 sync evidence

Companion to [sync-log.md](./sync-log.md) for the 2026-12-28 desktop stable sync. Evidence
files (review reports, screenshots, ui-state, launch log, downloaded installer, check outputs)
are kept outside the public repo; this file records only verifiable identifiers and outcomes.

## Locked release and source

- Release `v1.4.324`, id `499350429`, `draft=false`, `prerelease=false`,
  `published_at=2026-12-27T09:30:20Z`, `orca-windows-setup.exe` present.
- Annotated tag `8ec04f11634c128cf75baf4f7eef884c40efa00e` → source commit
  `d785a30f152398afcc3be6f59f7c3c41b3a38d4c`; parent `7e50ba410a29615a3453a16e00019d5ec22813f2`.
- Fork main before merge `5e5c64cff9ce2363ef83aa13ebabf31b804cdf56`, merge base
  `af87d6a083644e377a76bbe3c072ab43e92fdb06`; upstream side 2,031 first-parent commits /
  16,969 changed files.

## Merge and PR

- Merge commit `c63d6efaed4c447603d9b873724319e693c6f136`, parents
  `5e5c64cff9ce2363ef83aa13ebabf31b804cdf56` (fork main) and
  `d785a30f152398afcc3be6f59f7c3c41b3a38d4c` (upstream release); later merges of fork main
  `912e065a` / `c81286570ee` kept both histories. PR [#28](https://github.com/wojzj57/orca/pull/28),
  head `fc217c27b0e`, merged as `b757056345c80f4937f44bc37a7fe206d67e3ec0` at
  `2026-12-28T17:52:35Z`; CI run `52347850358` (`PR checks passed` success).

## Gates

| Gate                                      | Result                                                                                                           |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `pnpm tc:node` / `tc:web` / `tc:cli`      | 25,308 / 20,522 / 6,803 files, zero errors                                                                       |
| `node tests/fork/check-fork-contract.mjs` | 8 capabilities, 85 anchors                                                                                       |
| localization suite (6 verifiers)          | pass, `verify:localization-extraction` 0 named nowhere in source                                                 |
| `pnpm verify:rpc-params-catalog`          | pass                                                                                                             |
| Fork regression                           | 71 files, 374 passed, 1 skipped                                                                                  |
| Independent review + re-review            | PASS (`claude` + `lightbox/hy4-eval.db46495ab794492b[1m]`); D4 locale fix restored 60 keys per zh/ko/tr          |
| Windows x64 NSIS packaging                | local 291,245,668 bytes (`9d5313d6…e7b`) and prerelease 291,411,118 bytes (`46962406…e3b`), unsigned, inert feed |
| Isolated install/launch/UI                | see D11 exception below; v1.4.323 round passed with `/S /D=C:\orca-v323-ui`, CDP 1440x900, `lang=zh`             |

Windows exceptions: `check:changed` full run hits ENAMETOOLONG/CRLF format/30-minute timeout
with ~16,988 changed paths; equivalent single gates passed and CI ran the full aggregate.

## Registered environment exception (D10) and B follow-up

Upstream v1.4.324 introduces `check-runtime-shortcut-name-ratchet.mjs`, which compares `*_API`
shortcut names against the PR diff base. Local failure output:
`The number of runtime shortcut names grew by 551. New names: agentOrchestrationByPaneKey, ...`
`resolveComparisonBase` resolves to the pre-upgrade fork main (`5e5c64cf…` locally, the PR
merge ref's first parent in CI), which has none of the 27 `*_API` lists at the locked source
commit; all 551 names, including the fork-wired `resolveManagedForgeReviewBase`, come from
`d785a30f…`. Equivalent check: with `d785a30f…` as comparison base only that one required
fork wiring name remains (28 changed runtime files, before 35 / after 36 names). Two attempted
approaches (`GITHUB_EVENT_NAME=pull_request` CI path, `ORCA_CODE_QUALITY_BASE=<source commit>`)
did not change the ratchet's PR-mode base; full check outputs are kept outside the repo.

User decision (item 55, 2026-12-28, e3983): option A, register as environment exception, no
change to the ratchet, verifier, CI diff base or release policy, no exemption label, no bypass.
Acceptance authority is the CI `PR checks passed` aggregate; if the ratchets job fails in CI
this sync does not pass and waits for a new user decision.

### D10 follow-up (option B, 2026-12-28)

CI run `52220728075` on PR #28 failed `preflight_ratchets` with `The number of runtime shortcut names grew by 551`, making `PR checks passed` red, so the A registration did not deliver. With user direction (item 55 e4059), option B applies a minimal comparison-base correction: `check-runtime-shortcut-name-ratchet.mjs` resolves the locked release source commit as base only when HEAD merges an upstream release commit (second parent subject `release: vX.Y.Z`), leaving `resolveComparisonBase` for all other changes. Gate effectiveness proof: injecting `fakeNewShortcutForGateTest` into `RUNTIME_WORKSPACES_API` fails with `grew by 1`; removing it passes with 0. The fork-wired `resolveManagedForgeReviewBase` now uses `runtime.parts.workspaces` (ratchet guidance), no new shortcut name. Companion CI fixes: `.oxlintrc.json` adopts upstream 500-line cap; `oxfmt` on 8 files; `#shared` aliases on changed relative imports; casting suppression moved to its cast line; six `Rows.tsx` Button restyles replaced with `quiet-fill` variant and size classes. No exemption label, no gate disable, no verifier/CI workflow/release-policy change.

## Local install/UI acceptance exception (D11)

The local isolated real silent-install / hidden-launch / Chinese-UI acceptance could not be
completed on this machine (user decision e4256, item 55). Silent install `/S /D=` exits 2:
Orcab recovery's install preflight rejects the user's real HKCU dual official/Orcab
registration (`Install operation conflicts with the registered owner`), and under a fresh
temporary Windows user with empty HKCU, `runningImagesUnder` finds 14 running Orca processes
from the user's current client (`Orca or a background process is active or unreadable`).
Two diagnostic approaches produced no result; the user's registry, running client and data were
untouched; the temporary user, scheduled tasks and test artifacts were removed. This acceptance
is NOT passed. Substitute evidence: installer SHA-256
`9d5313d6e972536d99c3867e4ae58821d56c87c3ab53318f9d0168703b467e7b` (291,245,668 bytes,
unsigned, inert feed), `verify-windows-installer-archive` OK on 5,896 NSIS payload files,
the v1.4.323 round's real install/UI PASS (earlier section of this file), this round's
independent review 7/7 PASS and all local gates. Scoped to this machine state; no ratchet,
verifier, CI workflow, release-policy change or exemption label, no CI-gate bypass.

## Prerelease

- [v1.4.324-a1](https://github.com/wojzj57/orca/releases/tag/v1.4.324-a1), id `501274652`,
  published `2026-12-28T18:12:24Z`, `target_commitish=b757056345c80f4937f44bc37a7fe206d67e3ec0`,
  run `52351939612` (4/4 jobs success: plan, Windows x64 NSIS build, installer/provenance
  verification, a-series publication).
- Asset `orca-windows-setup.exe`, 291,411,118 bytes, `digest=sha256:46962406…e3b`.
- SHA-256 `46962406564ab7e0e1c2e07bb83562eb5b0d12636896830f26f2d1c1d08f4e3b` identical in
  the GitHub asset digest, Release body and locally computed downloaded installer.
- Unsigned, `Public updates: disabled`, inert feed; no stable promotion, no public b release.

---

# v1.4.323 sync evidence

Companion to [sync-log.md](./sync-log.md) for the 2026-12-27 desktop stable sync. Evidence
files (review reports, screenshots, ui-state, launch log, downloaded installer) are kept outside
the public repo; this file records only verifiable identifiers and outcomes.

## Locked release and source

- Release `v1.4.323`, id `497509843`, `draft=false`, `prerelease=false`,
  `published_at=2026-12-25T17:04:15Z`, `orca-windows-setup.exe` present.
- Annotated tag `971d5545d192cb725f7a73cc4be0cdbd8d7cd74f` → source commit
  `d0ea8932dcc60124d16507afa9c7b3b31a541d27`; parent `f934c7b69140e5ab7c48c23a43caa372de145f46`.
- Fork main before merge `0a1e44344984b279b8866ec2b20fac04d2b07303`, merge base
  `e3ca42d2654997dbd169a66050ae298637de5d90`.

## Merge and PR

- Merge commit `85865d298dc0d1fffd5376ca5410d124818a3b98`, parents
  `0a1e44344984b279b8866ec2b20fac04d2b07303`, `d0ea8932dcc60124d16507afa9c7b3b31a541d27`.
- PR [#26](https://github.com/wojzj57/orca/pull/26), head
  `9313fc74b79d438c5fa0fb617674100d40e3f017`, merged as Merge Commit
  `d7eb556ec83aff39128807de2e071ff6654fb33a` (parents `0a1e4434498…`, `9313fc74b79…`).
- CI run `52115622351` (`PR checks passed`); fork contract run `52115622393`;
  Windows typecheck parity `52108635319`.

## Gates

| Gate                                                    | Result                                                                                                           |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `pnpm tc:node` / `tc:web` / `tc:cli`                    | 23,872 / 20,068 / 6,660 files, zero errors                                                                       |
| `node tests/fork/check-fork-contract.mjs`               | 8 capabilities, 85 anchors                                                                                       |
| `pnpm check:ratchets`, localization suite (9 verifiers) | pass, incl. `verify:localization-extraction` 0 unreferenced                                                      |
| Fork regression                                         | 65 files, 317 passed, 1 skipped                                                                                  |
| Independent review + re-review                          | PASS (`claude` + `lightbox/hy4-eval.db46495ab794492b[1m]`)                                                       |
| Windows x64 NSIS packaging                              | 208,705,922 bytes, SHA-256 `d429171a9d8f8f6e12ad907b83aa875708919b6c0515343ce97683d5ea09790b`                    |
| Isolated install/launch/UI                              | `/S /D=C:\orca-v323-ui`, `ORCA_BACKGROUND_LAUNCH=1`, CDP 1440x900, `lang=zh`, screenshot + ui-state + launch.log |

Windows exceptions: `check:changed` full run hits ENAMETOOLONG/30-minute timeout with 21,502
changed paths; its `format` step fails on CRLF checkouts while LF blobs pass `oxfmt --check`.
Equivalent single gates passed and CI ran the full aggregate.

## Prerelease

- [v1.4.323-a1](https://github.com/wojzj57/orca/releases/tag/v1.4.323-a1), id `499630099`,
  published `2026-12-27T14:19:27Z`, `target_commitish=d7eb556ec83aff39128807de2e071ff6654fb33a`,
  run `52119057058` (4/4 jobs success).
- Asset `orca-windows-setup.exe`, id `952632269`, 208,684,922 bytes.
- SHA-256 `ee1678ff9a2eebe86b6eb3ba4b5af383fef6f7535514e7ffa56f477a2e1d4824` identical in
  GitHub asset digest, Release body and locally computed download.
- Unsigned, `Public updates: disabled`, inert feed; no stable promotion and no public b release.
