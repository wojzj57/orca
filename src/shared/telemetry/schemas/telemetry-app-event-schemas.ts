import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import { AUTOMATIC_UPDATE_MODES } from '../../updater/automatic-update-mode'
import { appStarSourceSchema } from '../../github/repositories/gh-star-source'
import {
  FEATURE_INTERACTION_CATEGORIES,
  getFeatureInteractionCategory
} from '../../feature-education/interactions/feature-interaction-categories'
import { FEATURE_INTERACTION_IDS } from '../../feature-education/interactions/feature-interaction-catalog'
import { FEATURE_INTERACTION_USAGE_BUCKETS } from '../../feature-education/interactions/feature-interaction-usage-buckets'
import {
  starNagAgentBucketSchema,
  starNagOutcomeSchema,
  starNagPromptModeSchema,
  starNagPromptSourceSchema
} from '../star-nag-telemetry'
import {
  agentKindSchema,
  errorClassSchema,
  launchSourceSchema,
  repoMethodSchema,
  requestKindSchema,
  workspaceSourceSchema
} from './telemetry-property-schemas'
import {
  agentHookProfileSchema,
  agentHookSetupSchema,
  agentHookStartHostSchema,
  agentHookStateSchema,
  agentHookSurfaceSchema
} from './telemetry-agent-hook-event-schemas'
import { workspaceCreatedTimingProperties } from './telemetry-workspace-create-schemas'
import { openPerformanceSummarySchema } from './telemetry-open-performance-schemas'

// Cohort signal (repo count at emit time); `.optional()` lets a fail-soft `undefined` validate.
export const nthRepoAddedSchema = lazyZodSchema(() => z.number().int().nonnegative().optional())

export const signingProviderSchema = lazyZodSchema(() => z.enum(['signpath', 'azure', 'unsigned']))

const LINUX_PACKAGE_TYPES = ['appimage', 'deb', 'rpm', 'unusable'] as const
export type LinuxPackageTypeTelemetry = (typeof LINUX_PACKAGE_TYPES)[number]
const linuxPackageTypeSchema = lazyZodSchema(() => z.enum(LINUX_PACKAGE_TYPES))

export const LINUX_DIRECT_DISTRO_IDS = [
  'ubuntu',
  'debian',
  'fedora',
  'arch',
  'omarchy',
  'cachyos',
  'endeavouros',
  'manjaro',
  'linuxmint',
  'pop',
  'zorin',
  'elementary',
  'kali',
  'nixos',
  'opensuse-tumbleweed',
  'opensuse-leap',
  'rhel',
  'centos',
  'rocky',
  'almalinux',
  'nobara',
  'bazzite',
  'amzn',
  'gentoo',
  'void',
  'alpine'
] as const
const LINUX_DISTRO_IDS = [
  ...LINUX_DIRECT_DISTRO_IDS,
  'other_debian',
  'other_rhel',
  'other_suse',
  'other_arch',
  'unlisted',
  'unreadable'
] as const
export type LinuxDistroId = (typeof LINUX_DISTRO_IDS)[number]
const linuxDistroIdSchema = lazyZodSchema(() => z.enum(LINUX_DISTRO_IDS))

const activityBarPositionSchema = lazyZodSchema(() => z.enum(['top', 'side']))

export const activityBarPositionChangedSchema = lazyZodSchema(() =>
  z.object({ position: activityBarPositionSchema }).strict()
)

export const USAGE_MACHINE_SWITCH_OUTCOMES = [
  'retained',
  'detached',
  'closed',
  'collapsed'
] as const

export const usageMachineSwitchOutcomeSchema = lazyZodSchema(() =>
  z.object({ outcome: z.enum(USAGE_MACHINE_SWITCH_OUTCOMES) }).strict()
)

const unifiedSidebarModeSchema = lazyZodSchema(() =>
  z.enum(['off', 'preview', 'workspaces', 'threads'])
)

export const appOpenedSchema = lazyZodSchema(() =>
  z
    .object({
      nth_repo_added: nthRepoAddedSchema,
      activity_bar_position: activityBarPositionSchema.optional(),
      agent_dashboard_enabled: z.boolean().optional(),
      automatic_update_mode: z.enum(AUTOMATIC_UPDATE_MODES).optional(),
      bun_aot_runtime_enabled: z.boolean().optional(),
  app_update_outcome: appUpdateOutcomeSchema,
  opencode_account_removed_continued: lazyZodSchema(() =>
    z
      .object({
        result: z.enum([
          'answered',
          'no_account',
          'sign_in_failed',
          'start_failed',
          'context_missing',
          'turn_failed',
          'cancelled',
          'unconfirmed'
        ]),
        destination: z.enum(['saved', 'system']).optional()
      })
      .strict()
  ),
  unified_sidebar_changed: lazyZodSchema(() =>
    z.object({ previous_mode: unifiedSidebarModeSchema, mode: unifiedSidebarModeSchema }).strict()
  ),
  new_agent_loader_changed: lazyZodSchema(() => z.object({ enabled: z.boolean() }).strict()),
  unified_sidebar_threads_viewed: lazyZodSchema(() => z.object({}).strict()),
  main_window_launch_failed: mainWindowLaunchFailedSchema,
  open_performance_summary: openPerformanceSummarySchema
} as const

export const featureInteractionIdSchema = lazyZodSchema(() => z.enum(FEATURE_INTERACTION_IDS))
export const featureInteractionCategorySchema = lazyZodSchema(() =>
  z.enum(FEATURE_INTERACTION_CATEGORIES)
)
export const featureInteractionUsageBucketSchema = lazyZodSchema(() =>
  z.enum(FEATURE_INTERACTION_USAGE_BUCKETS)
)
export const featureInteractionUsageBucketSourceSchema = lazyZodSchema(() =>
  z.enum(['crossed_now', 'observed_existing'])
)
export const featureInteractionUsageBucketReachedSchema = lazyZodSchema(() =>
  z
    .object({
      feature_id: featureInteractionIdSchema,
      feature_category: featureInteractionCategorySchema,
      count_bucket: featureInteractionUsageBucketSchema,
      bucket_source: featureInteractionUsageBucketSourceSchema,
      nth_repo_added: nthRepoAddedSchema
    })
    .strict()
    .refine((value) => getFeatureInteractionCategory(value.feature_id) === value.feature_category, {
      message: 'feature_category must match feature_id',
      path: ['feature_category']
    })
)

export const repoAddedSchema = lazyZodSchema(() =>
  z
    // Unknown git-ness must omit rather than guess false; optional keeps undetectable paths valid.
    .object({
      method: repoMethodSchema,
      is_git_repo: z.boolean().optional(),
      nth_repo_added: nthRepoAddedSchema
    })
    .strict()
)

export const appStarredOrcaSchema = lazyZodSchema(() =>
  z
    .object({
      source: appStarSourceSchema,
      nth_repo_added: nthRepoAddedSchema
    })
    .strict()
)

export const starNagOutcomeEventSchema = lazyZodSchema(() =>
  z
    .object({
      outcome: starNagOutcomeSchema,
      source: starNagPromptSourceSchema,
      mode: starNagPromptModeSchema,
      threshold: z.number().int().positive(),
      agents_since_baseline: z.number().int().nonnegative(),
      agents_since_baseline_bucket: starNagAgentBucketSchema,
      nth_repo_added: nthRepoAddedSchema,
      next_threshold: z.number().int().positive().optional(),
      cooldown_days: z.number().int().positive().optional()
    })
    .strict()
    .refine(
      (payload) =>
        payload.next_threshold === undefined ||
        payload.outcome === 'dismissed' ||
        payload.outcome === 'later',
      {
        message: 'next_threshold is only valid for later or dismissed outcomes',
        path: ['next_threshold']
      }
    )
    .refine(
      (payload) =>
        payload.cooldown_days === undefined ||
        payload.outcome === 'later' ||
        payload.outcome === 'dismissed',
      {
        message: 'cooldown_days is only valid for later or dismissed outcomes',
        path: ['cooldown_days']
      }
    )
)

export const workspaceCreatedSchema = lazyZodSchema(() =>
  z
    .object({
      source: workspaceSourceSchema,
      from_existing_branch: z.boolean(),
      nth_repo_added: nthRepoAddedSchema,
      ...workspaceCreatedTimingProperties
    })
    .strict()
)

export const agentStartedSchema = lazyZodSchema(() =>
  z
    .object({
      semantics_version: z.literal(2).optional(),
      backend: z.enum(['pty', 'structured']).optional(),
      agent_kind: agentKindSchema,
      launch_source: launchSourceSchema,
      request_kind: requestKindSchema,
      nth_repo_added: nthRepoAddedSchema,
      hook_profile: agentHookProfileSchema.optional(),
      hooks: agentHookStateSchema.optional(),
      hook_setup: agentHookSetupSchema.optional(),
      host: agentHookStartHostSchema.optional()
    })
    .strict()
)
export const agentPromptSentSchema = lazyZodSchema(() =>
  z
    .object({
      agent_kind: agentKindSchema,
      launch_source: launchSourceSchema,
      request_kind: requestKindSchema,
      nth_repo_added: nthRepoAddedSchema,
      sample_rate: z.literal(0.01).optional()
    })
    .strict()
)

// Enum-only by design: `.strict()` blocks `error_message`/`error_stack`, keeping raw user/path content off the wire.
export const agentErrorSchema = lazyZodSchema(() =>
  z
    .object({
      error_class: errorClassSchema,
      agent_kind: agentKindSchema,
      nth_repo_added: nthRepoAddedSchema
    })
    .strict()
)

export const TERMINAL_AGENT_WAKE_RESULTS = ['resumed', 'shell_agent_ended', 'shell_other'] as const
export type TerminalAgentWakeResult = (typeof TERMINAL_AGENT_WAKE_RESULTS)[number]

export const terminalAgentWakeOutcomeSchema = lazyZodSchema(() =>
  z.object({ result: z.enum(TERMINAL_AGENT_WAKE_RESULTS), agent_kind: agentKindSchema }).strict()
)
