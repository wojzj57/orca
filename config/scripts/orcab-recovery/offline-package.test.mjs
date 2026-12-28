import { createUpdateManifestReleaseInfo } from '../release/publication/update-manifest-release-info.cjs'
import { describe, expect, it } from 'vitest'
import {
  FORK_INSTALLER_NAME,
  OFFICIAL_PUBLISHER_NAME,
  OFFICIAL_REPOSITORY,
  FORK_REPOSITORY,
  buildConfirmationToken,
  buildRecoveryTargets,
  collectOfficialBaselineIdentityProblems,
  collectRollbackInventoryProblems,
  matchesConfirmationToken,
  sha256Of,
  verifyOfflinePackage
} from './offline-package.mjs'

const OFFICIAL_BYTES = Buffer.from('official-orca-windows-setup-1.4.319')
const FORK_BYTES = Buffer.from('fork-orcab-windows-setup-1.4.319-b1')
const CAPTURED = '2026-12-20T10:00:00.000Z'

function official(overrides = {}) {
  const sha256 = sha256Of(OFFICIAL_BYTES)
  const pkgVersion = overrides.version ?? '1.4.319'
  return {
    kind: 'officialBaseline',
    product: 'com.stablyai.orca',
    installerName: FORK_INSTALLER_NAME,
    version: pkgVersion,
    arch: 'win32-x64',
    tag: `v${pkgVersion}`,
    source: `https://github.com/${OFFICIAL_REPOSITORY}/releases/download/v1.4.319/${FORK_INSTALLER_NAME}`,
    origin: 'https://github.com',
    repository: OFFICIAL_REPOSITORY,
    sha256,
    bytes: OFFICIAL_BYTES.length,
    capturedAt: CAPTURED,
    signature: 'signed',
    publisher: OFFICIAL_PUBLISHER_NAME,
    manifestSha512: 'sha512-from-official-latest-yml',
    manifestSize: OFFICIAL_BYTES.length,
    manifestDaemonProtocolVersion: createUpdateManifestReleaseInfo().vendor.daemonProtocolVersion,
    apiDigest: `sha256:${sha256}`,
    peCompanyName: 'stablyai',
    peProductName: 'Orca',
    peFileVersion: pkgVersion,
    peProductVersion: pkgVersion,
    authenticodePublisher: 'SignPath Foundation',
    signatureValid: true,
    verified: true,
    ...overrides
  }
}

function fork(overrides = {}) {
  const sha256 = sha256Of(FORK_BYTES)
  return {
    kind: 'verifiedFork',
    product: 'com.wojzj57.orca',
    installerName: FORK_INSTALLER_NAME,
    version: '1.4.319-b1',
    arch: 'win32-x64',
    tag: 'v1.4.319-b1',
    source: `https://github.com/${FORK_REPOSITORY}/releases/download/v1.4.319-b1/${FORK_INSTALLER_NAME}`,
    origin: 'https://github.com',
    repository: FORK_REPOSITORY,
    sha256,
    bytes: FORK_BYTES.length,
    capturedAt: CAPTURED,
    signature: 'unsigned',
    verified: true,
    ...overrides
  }
}

describe('offline rollback packages', () => {
  it('verifies the signed official baseline against its exact bytes and signature', () => {
    const pkg = official()
    expect(
      verifyOfflinePackage({
        pkg,
        bytes: OFFICIAL_BYTES,
        signature: 'authenticode-blob',
        verifier: (_bytes, signature, meta) =>
          signature === 'authenticode-blob' && meta.publisher === OFFICIAL_PUBLISHER_NAME
      }).ok
    ).toBe(true)
    expect(
      verifyOfflinePackage({
        pkg,
        bytes: Buffer.from('tampered'),
        signature: 'authenticode-blob',
        verifier: () => true
      }).problems
    ).toEqual(
      expect.arrayContaining([
        'Offline installer bytes do not match the recorded SHA-256.',
        'Offline installer bytes do not match the recorded size.'
      ])
    )
    expect(
      verifyOfflinePackage({ pkg, bytes: OFFICIAL_BYTES, signature: 'bad', verifier: () => false })
        .problems
    ).toContain('Official rollback package signature verification failed.')
    expect(
      verifyOfflinePackage({
        pkg,
        bytes: OFFICIAL_BYTES,
        signature: 'authenticode-blob',
        verifier: () => true
      }).problems
    ).toEqual([])
  })

  it('keeps the fork package explicitly unsigned and rejects relaxed signature checks', () => {
    const pkg = fork()
    expect(verifyOfflinePackage({ pkg, bytes: FORK_BYTES }).ok).toBe(true)
    expect(
      verifyOfflinePackage({ pkg: fork({ signature: 'signed' }), bytes: FORK_BYTES }).problems
    ).toContain(
      'A fork package from this pipeline must be explicitly unsigned; signature checks cannot be relaxed.'
    )
    expect(verifyOfflinePackage({ pkg, bytes: FORK_BYTES, signature: 'blob' }).problems).toContain(
      'An unsigned fork package must not carry an unverified signature blob.'
    )
  })

  it('pins the official baseline to the actually installed version, tag, asset, publisher and digest', () => {
    expect(
      collectOfficialBaselineIdentityProblems({ pkg: official(), installedVersion: '1.4.319' })
    ).toEqual([])
    for (const [overrides, expected] of [
      [
        {
          version: '1.4.316',
          tag: 'v1.4.316',
          source: `https://github.com/${OFFICIAL_REPOSITORY}/releases/download/v1.4.316/${FORK_INSTALLER_NAME}`
        },
        'is not the installed official version'
      ],
      [{ tag: 'latest' }, 'must name an exact official release tag'],
      [
        {
          source: `https://github.com/${FORK_REPOSITORY}/releases/download/v1.4.319/${FORK_INSTALLER_NAME}`,
          repository: FORK_REPOSITORY
        },
        'must be pinned to that exact official release asset'
      ],
      [{ publisher: 'Someone Else' }, 'publisher must be'],
      [{ apiDigest: 'sha256:deadbeef' }, 'asset digest must match'],
      [{ arch: 'win32-arm64' }, 'architecture'],
      [{ signature: 'unsigned' }, 'publisher signature'],
      [{ manifestSha512: null }, 'latest.yml version, sha512, size'],
      [{ peCompanyName: 'someone' }, 'PE CompanyName/ProductName'],
      [{ peFileVersion: '9.9.9' }, 'PE FileVersion/ProductVersion'],
      [{ authenticodePublisher: 'Unknown Signer' }, 'Authenticode signer'],
      [{ signatureValid: false }, 'signature is not valid']
    ]) {
      expect(
        collectOfficialBaselineIdentityProblems({
          pkg: official(overrides),
          installedVersion: '1.4.319'
        })
          .concat(
            verifyOfflinePackage({
              pkg: official(overrides),
              bytes: OFFICIAL_BYTES,
              signature: 'blob',
              verifier: () => true
            }).problems
          )
          .join(' ')
      ).toContain(expected)
    }
    expect(
      verifyOfflinePackage({
        pkg: official({
          source: `https://example.com/releases/download/v1.4.319/${FORK_INSTALLER_NAME}`
        }),
        bytes: OFFICIAL_BYTES,
        signature: 'blob',
        verifier: () => true
      }).problems.join(' ')
    ).toContain('not https://github.com over plain HTTPS')
  })

  it('requires both long-lived, verified rollback packages and the exact prior b version', () => {
    expect(
      collectRollbackInventoryProblems({
        packages: [official(), fork()],
        installedVersion: '1.4.319'
      })
    ).toEqual([])
    expect(collectRollbackInventoryProblems({ packages: [fork()] }).join(' ')).toContain(
      'Missing long-lived officialBaseline'
    )
    expect(
      collectRollbackInventoryProblems({ packages: [official(), fork({ verified: false })] }).join(
        ' '
      )
    ).toContain('not an offline-verified fixed copy')
    expect(
      collectRollbackInventoryProblems({ packages: [official(), fork(), fork()] }).join(' ')
    ).toContain('More than one verifiedFork')
    expect(
      collectRollbackInventoryProblems({
        packages: [official(), fork({ version: '1.4.319-a1' })]
      }).join(' ')
    ).toContain('verified b release')
  })

  it('only offers verified, non-newer targets and binds confirmation to one operation', () => {
    const targets = buildRecoveryTargets({ packages: [official(), fork()] })
    expect(targets.map((target) => [target.id, target.displayName, target.version])).toEqual([
      ['official', 'Orca', '1.4.319'],
      ['previousFork', 'Orcab', '1.4.319-b1']
    ])
    expect(
      buildRecoveryTargets({ packages: [official({ verified: false }), fork()] }).map(
        (target) => target.id
      )
    ).toEqual(['previousFork'])
    expect(
      buildRecoveryTargets({
        packages: [official(), fork()],
        currentVersion: '1.4.319-b1',
        compare: (left, right) => (left === right ? 0 : left === '1.4.319-b1' ? 1 : -1)
      }).map((target) => target.id)
    ).toEqual(['official'])
    const token = buildConfirmationToken({
      targetId: 'official',
      operationId: 'op-1',
      acknowledgedAt: CAPTURED
    })
    expect(
      matchesConfirmationToken({
        token,
        targetId: 'official',
        operationId: 'op-1',
        acknowledgedAt: CAPTURED
      })
    ).toBe(true)
    expect(
      matchesConfirmationToken({
        token,
        targetId: 'previousFork',
        operationId: 'op-1',
        acknowledgedAt: CAPTURED
      })
    ).toBe(false)
    expect(
      matchesConfirmationToken({
        token,
        targetId: 'official',
        operationId: 'op-2',
        acknowledgedAt: CAPTURED
      })
    ).toBe(false)
  })
})
