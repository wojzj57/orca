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
