# Fork maintenance

This directory documents how `wojzj57/orca` diverges from upstream `stablyai/orca` and how to
sync a new upstream desktop release without losing those divergences. Read it before any sync.

| Document                                 | Purpose                                                                                          |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------ |
| [maintenance.md](./maintenance.md)       | Sync procedure, version locking, isolation, conflict policy, verification and release follow-up. |
| [customizations.md](./customizations.md) | Inventory of every fork capability, its code anchors and the behavior that must survive a sync.  |
| [decisions.md](./decisions.md)           | Recorded decisions and their rationale, for future AI maintainers.                               |
| [sync-log.md](./sync-log.md)             | Per-upgrade record of source commit, resolution and evidence.                                    |

The machine-checked counterpart is [`tests/fork/`](../../tests/fork/README.md): a contract check
that fails when a sync drops a protected customization, plus a CI workflow that runs it on every
pull request.
