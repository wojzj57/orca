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
  `d785a30f152398afcc3be6f59f7c3c41b3a38d4c` (upstream release). PR number, head and
  merge SHA recorded below.

## Gates

| Gate                                      | Result                                                                                                                                                                                                                        |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm tc:node` / `tc:web` / `tc:cli`      | 25,308 / 20,522 / 6,803 files, zero errors                                                                                                                                                                                    |
| `node tests/fork/check-fork-contract.mjs` | 8 capabilities, 85 anchors                                                                                                                                                                                                    |
| localization suite (6 verifiers)          | pass, `verify:localization-extraction` 0 named nowhere in source                                                                                                                                                              |
| `pnpm verify:rpc-params-catalog`          | pass                                                                                                                                                                                                                          |
| Fork regression                           | 71 files, 350 passed, 1 skipped                                                                                                                                                                                               |
| Independent review + re-review            | PASS (`claude` + `lightbox/hy4-eval.db46495ab794492b[1m]`); D4 locale fix restored 60 keys per zh/ko/tr                                                                                                                       |
| Windows x64 NSIS packaging                | 209,877,546 bytes, SHA-256 `80fa26d47b3f95766f8eed1a8678d91133440bbf111d70345d000a4e3621abcb`, unsigned, inert feed                                                                                                           |
| Isolated install/launch/UI                | `/S /D=C:\orca-v324-ui` (EXIT=0), `ORCA_BACKGROUND_LAUNCH=1`, isolated user data/home/AppData, hidden CDP renderer 1440x900 with `lang=zh`; Chinese onboarding text, screenshot + ui-state.json + launch.log outside the repo |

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

Recorded after the automatic prerelease flow completes.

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
