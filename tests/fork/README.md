# Fork regression

Guards the fork's customizations against loss during an upstream sync.

- [`fork-contract.json`](./fork-contract.json) lists the protected capabilities and their
  code anchors (path plus optional semantic marker). Each group records the capability it
  preserves, its acceptance criteria, and the files that implement it.
- [`check-fork-contract.mjs`](./check-fork-contract.mjs) verifies every anchor exists,
  rejects unsafe paths and enforces the minimum anchor count. It prints
  `Fork contract OK: <capabilities> capabilities, <anchors> anchors checked`.

Run it locally with:

```bash
node tests/fork/check-fork-contract.mjs
```

[`.github/workflows/fork-regression.yml`](../../.github/workflows/fork-regression.yml) runs the
same checker on pull requests, pushes to `main` and manual dispatch. An upstream sync must not
remove an anchor without replacing it with an equivalent capability and updating the contract,
the customization inventory in [`docs/fork/customizations.md`](../../docs/fork/customizations.md)
and the decision record.
