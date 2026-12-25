// Packaged data adapter bridge: the standalone recovery exe loads only this fixed module.
// It uses the real in-tree adapter's own Node filesystem/free-space factory; no host-supplied
// adapter, no arbitrary path, no test doubles in the production call chain.

import * as data from './data/index.mjs'

function refuse(reason, detail) {
  return { ok: false, reason, detail }
}

function result(value) {
  return value && typeof value === 'object' && value.ok === true
    ? value
    : refuse(value?.reason ?? 'unknown', value?.detail ?? 'unexpected adapter shape')
}

/** The five-entry-point module shape the recovery transaction calls. */
export function createOrcabDataAdapter() {
  const { fs, freeSpace } = data.createRecoveryAdapter()
  return {
    fs,
    freeSpace,
    precheckAndSuspend: async (args) => {
      const value = await data.precheckAndSuspend({ ...args, fs })
      if (value?.ok !== true) {
        return result(value)
      }
      return {
        ...value,
        layoutOwnership: { resolved: true, roots: ['userData', 'orcaHome'], identityDomains: [] }
      }
    },
    createAndVerifyRecoveryPoint: async (args) =>
      result(await data.createAndVerifyRecoveryPoint({ ...args, fs, freeSpace })),
    evaluateCompatibility: async (args) => result(await data.evaluateCompatibility(args)),
    restoreWithConfirmation: async (args) =>
      result(await data.restoreWithConfirmation({ ...args, fs, freeSpace })),
    verifyAfterRestart: async (args) => result(await data.verifyAfterRestart({ ...args, fs })),
    collectInventory: async (args) => result(await data.collectInventory(args, fs)),
    sealLatestData: async (args) => result(await data.sealLatestData({ ...args, fs, freeSpace })),
    verifySeal: async (args) =>
      result({
        ok: (await data.verifySeal(fs, args.recoveryRoot, args.seal)) === null,
        seal: args.seal
      }),
    differencesHash: (args) => data.differencesHash(args),
    evaluatePublicRestore: async (args) =>
      result(await data.evaluatePublicRestore({ ...args, fs })),
    issueVerifiedRelease: async (args) => result(await data.issueVerifiedRelease({ ...args, fs })),
    verifyIssuedRelease: async (args) => result(await data.verifyIssuedRelease({ ...args, fs }))
  }
}
