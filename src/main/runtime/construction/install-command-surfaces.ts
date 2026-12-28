import { RuntimeSessionSearchSettingsController } from '../integrations/ai-vault/runtime-session-search-settings'
import { installRuntimeGitCommandSurface } from '../integrations/git/runtime-git-command-surface'
import { installRuntimeSkillCommandSurface } from '../integrations/skill/runtime-skill-command-contract'
import type { OrcaRuntimeService } from '../orca-runtime'
import type { RuntimeParts } from '../parts/runtime-part-list'
import { RuntimeRepositoryCommitIdentity } from '../repositories/runtime-repository-commit-identity'
import { installRuntimeRepositoryCommandSurface } from '../repositories/runtime-repository-command-surface'
import { installRuntimeFileCommandSurface } from './runtime-file-command-surface'
import { installRuntimeReviewCommandSurface } from './runtime-review-command-surface'
import { installRuntimeServiceCommandSurface } from './runtime-service-command-surface'

/** Gives the service the commands that a part's controllers hold, each under its own name. */
export function installCommandSurfaces(
  service: OrcaRuntimeService,
  {
    host,
    catalog,
    events,
    input,
    browser,
    startupPrompts,
    commands,
    projects,
    workspaces
  }: RuntimeParts
): void {
  Object.assign(service, {
    repositoryCommitIdentity: new RuntimeRepositoryCommitIdentity({
      resolveRepo: (selector) => catalog.resolveRepoSelector(selector),
      getLocalGitOptions: (repo) => catalog.getLocalGitExecutionOptionArgs(repo)[0] ?? {},
      getStore: () => host.store
    })
  })
  installRuntimeFileCommandSurface(service, commands.files)
  installRuntimeGitCommandSurface(service, commands.gitCommands)
  installRuntimeRepositoryCommandSurface(service, {
    repositories: projects.repositories,
    projectGroups: projects.projectGroups,
    reviews: commands.reviews,
    repositoryHooks: commands.repositoryHooks,
    repositoryIssueCommand: commands.repositoryIssueCommand,
    workspaces
  })
  installRuntimeReviewCommandSurface(service, commands.reviews)
  installRuntimeServiceCommandSurface(service, {
    aiVault: commands.aiVault,
    sessionSearchSettings: new RuntimeSessionSearchSettingsController(
      host.store,
      host.inputs.applySessionSearchSettings
    ),
    clientEvents: events.clientEvents,
    nativeChatDraftResolutions: startupPrompts.nativeChatDraftResolutions,
    subscriptions: events.subscriptions,
    mobileNotifications: events.mobileNotifications,
    promptSettlements: events.promptSettlements,
    accounts: host.accounts,
    mobileSpeechOwners: commands.mobileSpeechOwners,
    browserDrivers: browser.browserDrivers,
    messageWaiters: input.messageWaiters
  })
  installRuntimeSkillCommandSurface(service, commands.skillCommands)
  Object.assign(service, browser.edgeCommands.surface, commands.automations)
}
