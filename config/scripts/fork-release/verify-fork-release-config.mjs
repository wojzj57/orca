#!/usr/bin/env node
// Asserts the packaging config's actual identity matches the fork's Windows release policy; no build or network access.

import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { FORK_REPOSITORY } from './fork-release-policy.mjs'
import {
  collectForkIdentityConfigProblems,
  readForkIdentityFile
} from './fork-identity-contract.mjs'
const FORK_APP_ID = 'com.wojzj57.orca'
const UPSTREAM_APP_ID = 'com.stablyai.orca'

function forkReleaseAppId(env) {
  return env.ORCA_FORK_RELEASE === '1' ? FORK_APP_ID : UPSTREAM_APP_ID
}

const ROOT = resolve(import.meta.dirname, '../../..')

export function collectForkPackagingProblems({ env = process.env, config, argv = [] } = {}) {
  const problems = []
  if (env.ORCA_FORK_RELEASE !== '1') {
    problems.push('ORCA_FORK_RELEASE must be 1 for fork packaging.')
  }
  if (env.ORCA_WINDOWS_ARM64_BUILD === '1' || argv.includes('--arm64')) {
    problems.push('Only Windows x64 NSIS packages are supported.')
  }
  if (config.publish?.provider !== 'generic') {
    problems.push(
      `publish.provider is ${config.publish?.provider}; fork builds must have no GitHub publish target.`
    )
  }
  if (
    config.publish?.url !== 'https://127.0.0.1/fork-updates-disabled/' ||
    config.publish?.owner != null ||
    config.publish?.repo != null ||
    config.publish?.releaseType != null
  ) {
    problems.push('publish must be an inert local-only feed with no GitHub release identity.')
  }
  if (config.win?.appId !== forkReleaseAppId(env)) {
    problems.push(`win.appId is ${config.win?.appId}, expected ${forkReleaseAppId(env)}.`)
  }
  if (config.appId !== 'com.stablyai.orca' && config.appId !== 'com.wojzj57.orca') {
    problems.push(`Unexpected appId ${config.appId}.`)
  }
  if (config.win?.verifyUpdateCodeSignature !== false) {
    problems.push('win.verifyUpdateCodeSignature must be false on unsigned fork builds.')
  }
  if (config.win?.signtoolOptions?.publisherName != null) {
    problems.push('win.signtoolOptions.publisherName must be absent on unsigned fork builds.')
  }
  if (config.nsis?.artifactName !== 'orca-windows-setup.${ext}') {
    problems.push(`Unexpected NSIS artifactName ${config.nsis?.artifactName}.`)
  }
  if (!config.extraMetadata?.version) {
    problems.push('extraMetadata.version must stamp the a/b release version.')
  }
  problems.push(
    ...collectForkIdentityConfigProblems({ config, env, argv, identity: readForkIdentityFile() })
  )
  return problems
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const require = createRequire(resolve(ROOT, 'package.json'))
  const config = require(resolve(ROOT, 'config/electron-builder.config.cjs'))
  const env = { ...process.env, ORCA_FORK_RELEASE: '1' }
  const problems = collectForkPackagingProblems({ config, env })
  if (config.publish?.url !== 'https://127.0.0.1/fork-updates-disabled/') {
    console.error('Expected an inert local-only update feed URL.')
  }
  console.log(
    JSON.stringify(
      {
        repository: FORK_REPOSITORY,
        updateFeedInert: config.publish?.url === 'https://127.0.0.1/fork-updates-disabled/',
        publishProvider: config.publish?.provider,
        publishUrl: config.publish?.url ?? null,
        winAppId: config.win?.appId,
        verifyUpdateCodeSignature: config.win?.verifyUpdateCodeSignature,
        publisherName: config.win?.signtoolOptions?.publisherName ?? null,
        artifactName: config.nsis?.artifactName,
        problems
      },
      null,
      2
    )
  )
  if (problems.length) {
    process.exitCode = 1
  }
}
