#!/usr/bin/env node
// Static checks over the fork's release workflows: syntax, trigger guards, permissions, concurrency and write-token placement.

import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { collectBootstrapModuleProblems } from './bootstrap-module-resolution.mjs'
import { FORK_REPOSITORY } from './fork-release-policy.mjs'

const ROOT = resolve(import.meta.dirname, '../../..')
const WORKFLOWS = join(ROOT, '.github/workflows')
const TARGET_WORKFLOWS = ['fork-windows-prerelease.yml', 'fork-windows-promotion.yml']
const FORBIDDEN_EVENTS = new Set(['pull_request_target', 'workflow_run', 'issue_comment'])
const PRE_INSTALL_SCRIPT = 'config/scripts/fork-release/prepare-windows-build-env.mjs'
const FROZEN_INSTALL = 'pnpm install --frozen-lockfile --ignore-scripts'

// Report a missing parser as a gate failure instead of failing at module import.
async function loadYamlParser() {
  const { parse } = await import('yaml')
  return parse
}

export async function collectWorkflowProblems({
  directory = WORKFLOWS,
  workflows = TARGET_WORKFLOWS,
  bootstrapProblems = collectBootstrapModuleProblems,
  loadParser = loadYamlParser
} = {}) {
  const problems = []
  const found = []
  for (const problem of bootstrapProblems({ root: ROOT, scripts: [PRE_INSTALL_SCRIPT] }).problems) {
    problems.push(`pre-install bootstrap: ${problem}`)
  }
  const parseYaml = await loadParser().catch(() => null)
  if (!parseYaml) {
    problems.push(
      'yaml parser is unavailable in this checkout; install dependencies before the verify gate.'
    )
    return { problems, found: [] }
  }
  for (const name of workflows) {
    let workflow
    try {
      workflow = parseYaml(readFileSync(join(directory, name), 'utf8'))
    } catch (error) {
      problems.push(`${name}: YAML parse failed: ${error.message}`)
      continue
    }
    found.push({ name, workflow })
    checkWorkflow(name, workflow, problems)
  }
  const allFiles = readdirSync(directory).filter((file) => /\.ya?ml$/.test(file))
  for (const file of allFiles) {
    const content = readFileSync(join(directory, file), 'utf8')
    let workflow
    try {
      workflow = parseYaml(content)
    } catch (error) {
      problems.push(`${file}: YAML parse failed: ${error.message}`)
      continue
    }
    const events = Object.keys(workflow.on ?? {})
    // Upstream-only workflows gated on the first job cannot run here; see decision D5.
    const upstreamOnly = /github\.repository == 'stablyai\/orca'/.test(content)
    for (const event of events) {
      if (FORBIDDEN_EVENTS.has(event) && !upstreamOnly) {
        problems.push(`${file}: privileged trigger "${event}" is forbidden.`)
      }
    }
    if (file.startsWith('fork-windows-')) {
      if (events.includes('pull_request')) {
        const permissions = workflow.permissions ?? {}
        if (permissions.contents !== undefined && permissions.contents !== 'read') {
          problems.push(`${file}: pull_request workflow must keep contents: read.`)
        }
      }
      for (const [jobId, job] of Object.entries(workflow.jobs ?? {})) {
        if (
          typeof job.if === 'string' &&
          !job.if.includes(`github.repository == '${FORK_REPOSITORY}'`)
        ) {
          problems.push(`${file}:${jobId}: job is missing the fork repository guard.`)
        }
        if (jobId === 'publish') {
          const group = String(job.concurrency?.group ?? '')
          if (!group.includes('needs.plan.outputs.base_version')) {
            problems.push(`${file}:${jobId}: publish concurrency must serialize per base version.`)
          }
          if (job.concurrency?.['cancel-in-progress'] !== false) {
            problems.push(`${file}:${jobId}: publish must not cancel an in-flight release.`)
          }
          if (job.permissions?.contents !== 'write') {
            problems.push(`${file}:${jobId}: publish needs a job-scoped contents: write token.`)
          }
        }
        const runText = (job.steps ?? []).map((step) => step.run ?? '').join('\n')
        if (jobId === 'package') {
          if (!runText.includes('prepare-windows-build-env.mjs')) {
            problems.push(`${file}:${jobId}: missing runner-discovered MSVC environment step.`)
          }
          if (!runText.includes('windows-linker-preflight.mjs')) {
            problems.push(`${file}:${jobId}: missing verified MSVC x64 linker preflight.`)
          }
          const packageStep = (job.steps ?? []).find((step) =>
            /build-fork-windows-x64\.mjs/.test(step.run ?? '')
          )
          if (
            packageStep &&
            !/export PATH=.*VCToolsInstallDir.*HostX64.*x64:\$PATH/.test(packageStep.run ?? '')
          ) {
            problems.push(
              `${file}:${jobId}: package step must restore the MSVC x64 linker in its own shell.`
            )
          }
        }
        const steps = job.steps ?? []
        const installIndex = steps.findIndex((step) => {
          const run = String(step.run ?? '')
          return jobId === 'publish' ? run.trim() === FROZEN_INSTALL : run.includes(FROZEN_INSTALL)
        })
        if (jobId === 'publish') {
          const setupIndex = steps.findIndex(
            (step) => step.uses === 'pnpm/setup@v2' && step.with?.install === false
          )
          const publishIndex = steps.findIndex((step) =>
            /publish-fork-release\.mjs\s+publish\b/.test(step.run ?? '')
          )
          if (setupIndex === -1 || setupIndex >= installIndex || installIndex >= publishIndex) {
            problems.push(
              `${file}:${jobId}: set up pnpm and install frozen dependencies before publication.`
            )
          }
        }
        const buildStepIndex = steps.findIndex((step) =>
          /build-fork-windows-x64\.mjs/.test(step.run ?? '')
        )
        if (jobId === 'package' && buildStepIndex !== -1) {
          if (installIndex === -1) {
            problems.push(
              `${file}:${jobId}: build entry needs a frozen-lockfile install before it.`
            )
          } else if (installIndex > buildStepIndex) {
            problems.push(`${file}:${jobId}: frozen-lockfile install must precede the build entry.`)
          }
        }
        const checkoutRefs = []
        if (jobId === 'verify') {
          const gatesAfterInstall = steps.some(
            (step, index) => index > installIndex && /fork-release.*\.mjs/.test(step.run ?? '')
          )
          if (installIndex === -1 || !gatesAfterInstall) {
            problems.push(
              `${file}:${jobId}: verification gates need a full-checkout install beforehand.`
            )
          }
          if (
            steps.some(
              (step) => step.uses?.startsWith('actions/checkout@') && step.with?.['sparse-checkout']
            )
          ) {
            problems.push(
              `${file}:${jobId}: sparse checkout cannot satisfy the packaging config's require graph.`
            )
          }
        }
        for (const step of job.steps ?? []) {
          if (typeof step.run === 'string') {
            if (/plan-fork-(prerelease|promotion)\.mjs/.test(step.run) && !step.env?.GH_TOKEN) {
              problems.push(`${file}:${jobId}: release-listing plan step needs GH_TOKEN.`)
            }
            if (/publish-fork-release\.mjs publish/.test(step.run) && !step.env?.GH_TOKEN) {
              problems.push(`${file}:${jobId}: publish step needs GH_TOKEN.`)
            }
          }
          if (step.uses?.startsWith('actions/checkout@')) {
            checkoutRefs.push(step.with?.ref)
            if (step.with?.['persist-credentials'] === true) {
              problems.push(`${file}:${jobId}: checkout must not persist credentials.`)
            }
          }
        }
        if (['verify', 'publish'].includes(jobId)) {
          if (checkoutRefs.some((ref) => ref !== '${{ github.workflow_sha }}')) {
            problems.push(
              `${file}:${jobId}: verification/publication scripts must come from github.workflow_sha.`
            )
          }
          const runText = (job.steps ?? []).map((step) => step.run ?? '').join('\n')
          for (const gate of [
            'fork-release-workflows.mjs',
            'verify-fork-release-config.mjs',
            'verify-fork-artifact.mjs'
          ]) {
            if (jobId === 'verify' && !runText.includes(gate)) {
              problems.push(`${file}:${jobId}: missing static/artifact gate ${gate}.`)
            }
          }
        }
      }
    }
  }
  return { problems, found: found.map(({ name }) => name) }
}

function checkWorkflow(name, workflow, problems) {
  const events = Object.keys(workflow.on ?? {})
  const jobs = Object.entries(workflow.jobs ?? {})
  if (jobs.length === 0) {
    problems.push(`${name}: no jobs.`)
  }
  for (const [jobId, job] of jobs) {
    if (job.permissions?.contents === 'write') {
      if (!events.includes('workflow_dispatch') && !events.includes('pull_request')) {
        problems.push(`${name}:${jobId}: write token on an unsupported event.`)
      }
      if (typeof job.if !== 'string' || !job.if.includes('github.repository')) {
        problems.push(`${name}:${jobId}: write token job is missing a repository guard.`)
      }
    }
    for (const step of job.steps ?? []) {
      if (typeof step.run === 'string') {
        if (
          /--publish\s+always/.test(step.run) ||
          /electron-builder[^\n]*--publish\s+always/.test(step.run)
        ) {
          problems.push(`${name}:${jobId}: electron-builder must never publish to upstream.`)
        }
        if (/gh release (upload|create|edit)[^\n]*--clobber/.test(step.run)) {
          problems.push(`${name}:${jobId}: --clobber would overwrite an existing release asset.`)
        }
      }
      if (step.with?.['persist-credentials'] === true) {
        problems.push(`${name}:${jobId}: checkout must not persist credentials.`)
      }
    }
  }
  // Both workflows must share one repository-wide run-level group; job-level concurrency
  // cannot serialize different runs or different workflow files.
  if (workflow.concurrency?.group !== RELEASE_CONCURRENCY_GROUP) {
    problems.push(`${name}: top-level concurrency group must be ${RELEASE_CONCURRENCY_GROUP}.`)
  }
  if (workflow.concurrency?.['cancel-in-progress'] !== false) {
    problems.push(
      `${name}: cancel-in-progress must be false to avoid dropping an in-flight release.`
    )
  }
  if (workflow.concurrency?.queue !== 'max') {
    problems.push(
      `${name}: queue: max is required; the default single pending slot drops a waiting run.`
    )
  }
}

export const RELEASE_CONCURRENCY_GROUP = 'fork-windows-release'

export function simulateRunQueue({ requests, group = RELEASE_CONCURRENCY_GROUP, queue = 'max' }) {
  // Models GitHub's run-level concurrency: at most one running, one pending by default,
  // or up to 100 queued with queue:max. Waiting order need not match trigger order.
  const capacity = queue === 'max' ? 100 : 1
  const running = []
  const pending = []
  const dropped = []
  const started = []
  const groupOf = (request) => request.group ?? group
  for (const request of requests) {
    if (groupOf(request) !== group) {
      running.push(request)
      started.push(request.id)
      continue
    }
    const active = running.find((item) => groupOf(item) === group)
    if (!active) {
      running.push(request)
      started.push(request.id)
      continue
    }
    if (pending.filter((item) => groupOf(item) === group).length >= capacity) {
      const replaced = pending.shift()
      dropped.push(replaced?.id)
    }
    pending.push(request)
  }
  while (pending.length) {
    const next = pending.shift()
    started.push(next.id)
  }
  return { started, dropped }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { problems, found } = await collectWorkflowProblems()
  console.log(JSON.stringify({ workflows: found, problems }, null, 2))
  if (problems.length) {
    process.exitCode = 1
  }
}
