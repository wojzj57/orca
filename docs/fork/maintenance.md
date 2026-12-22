# Sync procedure

Applies to `wojzj57/orca` (public fork, default branch `main`, Windows x64 target) and upstream
`stablyai/orca` (read-only). Only desktop stable releases are eligible.

## 1. Before starting

- Verify identity and access: `gh auth status`, `gh api user` (expect `wojzj57`), and both repos'
  `default_branch`, `private`, and real fetch/push URLs.
- Create a fresh child worktree from the **current** `origin/main`. Never work in the main
  checkout (`D:/Arca/orca`) or another agent's worktree.
- Re-fetch `origin main` and `upstream` immediately before the merge and again before publishing
  the PR; if `main` moved, re-merge into the latest `main` and redo review, verification and CI.
- Set `ORCA_BACKGROUND_LAUNCH=1` for every test and app launch. Never reveal windows on the
  user's desktop; use CDP screenshots of hidden renderers.

## 2. Lock the version

Query published desktop stable releases with `gh api repos/stablyai/orca/releases/latest` (or the
release list), rejecting `draft`, `prerelease`, mobile and auxiliary tags. Resolve the annotated tag
object and dereference it to the **actual source commit**; record tag object SHA, source commit SHA,
tagger date and `published_at`.

Never infer "already integrated" from a tag name or date. Verify with fork history and ancestry:
`git merge-base --is-ancestor <source> origin/main`, plus the highest upstream release tag that is
an ancestor of fork `main`. Abnormality is not "no update".

## 3. Inventory before merging

- Fork side: `git diff --name-status <merge-base> HEAD` (all additions, modifications, deletions,
  renames, plus prior merge resolutions and CI/release flow changes).
- Upstream side: `git diff --name-status <merge-base> <source>`.
- Overlap: files both sides changed. These need explicit semantic review even when Git auto-merges.
- Protect every item in [customizations.md](./customizations.md). Read the decision log for items
  that require user approval before changing.

## 4. Merge

Merge the **fixed source commit** with a merge commit so both histories are preserved. Do not
rebase, squash, force-push, push directly to `main`, or write to upstream.

Conflict policy:

- Small conflicts, file moves, compatibility adaptations and test fixes may be handled
  autonomously.
- Fix only the pre-existing problems that block this upgrade.
- **Pause and report** when upstream adds a similar feature, deletes or changes a fork behavior,
  introduces a major architecture or interaction change, data migration, credential/permission
  change, or a substantive release-policy change. Wait for explicit user direction.
- If two approaches to the same blocker fail, preserve the scene and report; continue only
  independent tasks.

## 5. Verification gates (before commit, push, PR)

1. Independent review by a separate reviewer (the code author must not self-review).
2. `pnpm tc:node`, `pnpm tc:web`, `pnpm tc:cli`; `pnpm check:changed` once when done.
3. Build and Windows x64 packaging, plus `pnpm test tests/fork/...` fork regression.
4. Run `node tests/fork/check-fork-contract.mjs` and require zero problems.
5. When the installer, updater or key UI changed, add real install, launch and UI acceptance in an
   isolated environment with seeded data. Never overwrite the user's current client or data; if
   verification is impossible, report the gap honestly.

## 6. PR, CI, merge

- PR uses **Merge Commit**; description ends with
  `🤖 Generated with [Claude Code](https://claude.com/claude-code)`.
- Commit messages end with `Co-Authored-By: Claude Code <noreply@anthropic.com>`.
- Only merge this fork's own upgrade and associated fix PRs. Before merging, re-verify target
  repo, latest base/head, required checks, no conflicts and no unresolved reviews.
- Never bypass branch protection.

## 7. Post-merge release follow-up

Follow the existing automatic prerelease flow. Verify the source commit, Windows x64 installer and
SHA-256 of the produced assets. If it fails, investigate, fix, open a new PR and follow up. Do not
promote to stable or publish a public b release on your own initiative.

After acceptance, clean only the temporary resources created for this upgrade (worktree, local and
remote temporary branches, temporary build artifacts) and only after confirming the merge and that
no unsaved work remains. Keep the PR, records and acceptance evidence.

## 8. Records

Append one row to [sync-log.md](./sync-log.md) with source commit, PR, CI run, release assets and
SHA-256. Update [customizations.md](./customizations.md) and
[`tests/fork/fork-contract.json`](../../tests/fork/fork-contract.json) whenever a protected
capability's code anchors change.
