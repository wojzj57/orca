// Electron-builder NSIS defines for the independent Orcab recovery preflight payload.
// The payload is a single compiled exe carried by the installer itself; it is never an
// extraResource inside the client install dir, never loaded from a user-supplied path, and
// never executed from a user-writable directory before its self-check succeeds.

const { existsSync, statSync } = require('node:fs')
const { join, resolve } = require('node:path')
const {
  ORCAB_RECOVERY_EXE_NAME,
  ORCAB_RECOVERY_BUILD_OUTPUT,
  ORCAB_INSTALLER_PAYLOAD_DIR
} = require('./orcab-installer-contract.cjs')

/** Copies the verified compiled exe into resources/build where getResource()/File can see it. */
function stageRecoveryPayload({
  root = resolve(__dirname, '../../..'),
  copy = require('node:fs').copyFileSync,
  mkdir = require('node:fs').mkdirSync
} = {}) {
  const source = join(root, ORCAB_RECOVERY_BUILD_OUTPUT)
  if (!existsSync(source) || !statSync(source).isFile()) {
    return {
      ok: false,
      problems: [`Compiled recovery exe is missing at ${ORCAB_RECOVERY_BUILD_OUTPUT}.`]
    }
  }
  const dir = join(root, ORCAB_INSTALLER_PAYLOAD_DIR)
  mkdir(dir, { recursive: true })
  const dest = join(dir, ORCAB_RECOVERY_EXE_NAME)
  copy(source, dest)
  return { ok: true, path: dest, bytes: statSync(dest).size, problems: [] }
}

/** Injected through electron-builder's effectiveOptionComputed([defines, commands]) hook. */
function applyRecoveryNsisDefines(
  [defines, _commands],
  {
    root = resolve(__dirname, '../../..'),
    forkRelease = process.env.ORCA_FORK_RELEASE === '1'
  } = {}
) {
  if (!forkRelease) {
    if (defines?.ORCAB_RECOVERY_PAYLOAD) {
      return {
        ok: false,
        problems: ['Official builds must not carry the recovery preflight payload.']
      }
    }
    return { ok: true, problems: [] }
  }
  const payload = join(root, ORCAB_INSTALLER_PAYLOAD_DIR, ORCAB_RECOVERY_EXE_NAME)
  if (!existsSync(payload)) {
    return { ok: false, problems: ['Fork NSIS builds require the staged recovery preflight exe.'] }
  }
  // makensis runs with cwd=nsisTemplatesDir, so File needs the absolute staged payload path.
  defines.ORCAB_RECOVERY_PAYLOAD = payload
  // A Fork install verifies its own first-launch target; official rollback uses 'official'.
  defines.ORCAB_PREFLIGHT_TARGET = 'currentFork'
  defines.ORCAB_INSTALLER_BRANDING = '1'
  return { ok: true, problems: [], payload }
}

module.exports = { applyRecoveryNsisDefines, stageRecoveryPayload, ORCAB_RECOVERY_EXE_NAME }
